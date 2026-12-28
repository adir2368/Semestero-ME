package com.technion.semestero;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Decides what to change in the phone's calendar. No Android code here, so tests/phone_calendar.test.js can run it.
 * Every event Semestero writes ends with a mark: which item it is, which device wrote it, and since when that device writes.
 * Google copies the mark to the student's other devices, so they can see that one of them already does the work.
 */
final class CalendarPlan {
    private static final Pattern MARK = Pattern.compile("Semestero:([a-z][0-9a-f]{14})-([0-9a-f]{8})-([0-9a-z]{1,11})(?![0-9a-z])");

    /** An event in the calendar that carries a mark. */
    static final class Row {
        final long id, end, since; final String key, device;
        Row(long id, long end, String key, String device, long since) { this.id = id; this.end = end; this.key = key; this.device = device; this.since = since; }
    }

    boolean otherDevice; // another device took over: change nothing
    boolean gone;        // everything written earlier is no longer in the calendar: change nothing, ask the student
    final List<String> insert = new ArrayList<>();
    final Map<String, Long> update = new HashMap<>();
    final List<Long> delete = new ArrayList<>();

    static String mark(String key, String device, long since) { return "Semestero:" + key + "-" + device + "-" + Long.toString(since, 36); }

    static boolean isKey(String key) { return key != null && key.matches("[a-z][0-9a-f]{14}"); }

    /** Null when Semestero did not write this event. */
    static Row read(long id, long end, String description) {
        if (description == null) return null;
        Matcher found = MARK.matcher(description);
        if (!found.find()) return null;
        try {
            return new Row(id, end, found.group(1), found.group(2), Long.parseLong(found.group(3), 36));
        } catch (NumberFormatException e) {
            return null;
        }
    }

    static boolean hasOtherDevice(List<Row> rows, String device, long since) {
        for (Row row : rows) if (!row.device.equals(device) && row.since > since) return true;
        return false;
    }

    /**
     * @param wanted  what should be in the calendar: key and fingerprint of the content
     * @param written what this device wrote last time, the same way
     */
    static CalendarPlan make(List<Row> rows, Map<String, String> wanted, Map<String, String> written, String device, long since, long now) {
        CalendarPlan plan = new CalendarPlan();
        if (hasOtherDevice(rows, device, since)) { plan.otherDevice = true; return plan; }
        if (rows.isEmpty() && !written.isEmpty()) { plan.gone = true; return plan; }

        // Two copies of one item: two devices were turned on before Google brought them together. Keep this device's copy.
        Map<String, Row> kept = new HashMap<>();
        Set<Long> extra = new HashSet<>();
        for (Row row : rows) {
            Row before = kept.get(row.key);
            if (before == null) { kept.put(row.key, row); continue; }
            boolean rowMine = row.device.equals(device), beforeMine = before.device.equals(device);
            boolean better = rowMine != beforeMine ? rowMine : row.id < before.id;
            extra.add(better ? before.id : row.id);
            if (better) kept.put(row.key, row);
        }
        plan.delete.addAll(extra);

        for (Map.Entry<String, String> item : wanted.entrySet()) {
            String key = item.getKey(); Row row = kept.get(key);
            boolean same = item.getValue().equals(written.get(key));
            if (row == null) { if (!same) plan.insert.add(key); } // written and missing: the student deleted it, so it stays deleted
            else if (!same || !row.device.equals(device)) plan.update.put(key, row.id);
        }
        // No longer in Semestero. What is already over stays, as a record of the semester.
        for (Row row : kept.values()) if (!wanted.containsKey(row.key) && row.end >= now) plan.delete.add(row.id);
        return plan;
    }
}
