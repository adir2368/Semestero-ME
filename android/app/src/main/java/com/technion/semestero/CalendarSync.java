package com.technion.semestero;

import android.Manifest;
import android.annotation.SuppressLint;
import android.content.ContentProviderOperation;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.provider.CalendarContract;
import android.provider.CalendarContract.Calendars;
import android.provider.CalendarContract.Events;
import android.provider.Settings;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.text.ParseException;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.TimeZone;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Writes classes, homework and exams into a Google calendar on this device; Google copies them to the student's other devices.
 * phone_calendar.js decides what the events are, CalendarPlan what has to change. Only events with Semestero's mark are touched.
 */
public final class CalendarSync {
    static final String[] PERMISSIONS = { Manifest.permission.READ_CALENDAR, Manifest.permission.WRITE_CALENDAR };
    private static final String PREFS = "SemesteroCalendar", GOOGLE = "com.google", ZONE = "Asia/Jerusalem";
    private static final int BATCH = 50; // one call to the calendar has a size limit

    private static final class Target {
        long id; String ref, name, account; boolean primary;
    }

    private final Context context;
    private final SharedPreferences prefs;

    CalendarSync(Context context) {
        this.context = context.getApplicationContext();
        prefs = this.context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static boolean allowed(Context context) {
        for (String permission : PERMISSIONS) if (context.checkSelfPermission(permission) != PackageManager.PERMISSION_GRANTED) return false;
        return true;
    }

    /** One request at a time: two at once could write everything twice. */
    static String run(Context context, String action, String json) {
        synchronized (CalendarSync.class) {
            CalendarSync sync = new CalendarSync(context);
            String problem = "";
            try {
                JSONObject request = new JSONObject(json == null || json.isEmpty() ? "{}" : json);
                if (!allowed(context)) problem = sync.isOn() || action.equals("on") ? "permission" : "";
                else if (action.equals("on")) problem = sync.turnOn(request);
                else if (action.equals("sync")) problem = sync.isOn() ? sync.write(request) : "";
                else if (action.equals("off")) sync.turnOff();
                return sync.status(problem).toString();
            } catch (Exception e) {
                android.util.Log.e("SemesteroCalendar", "Calendar " + action + " failed", e);
                try { return sync.status("failed").toString(); } catch (Exception again) { return ""; }
            }
        }
    }

    private boolean isOn() { return prefs.contains("calendar"); }

    private String turnOn(JSONObject request) throws Exception {
        String ref = request.optString("calendar", prefs.getString("calendar", ""));
        Target target = null;
        for (Target one : calendars()) {
            if (one.ref.equals(ref)) { target = one; break; }
            if (ref.isEmpty() && (target == null || one.primary && !target.primary)) target = one;
        }
        if (target == null) return "calendar";

        // Another calendar was chosen: take the events out of the old one
        if (isOn() && !target.ref.equals(prefs.getString("calendar", ""))) turnOff();

        // since 0: another device already fills this calendar, so this one only says so until the student decides (takeOver)
        List<CalendarPlan.Row> rows = rows(target.id);
        boolean wait = !request.optBoolean("takeOver") && CalendarPlan.hasOtherDevice(rows, device(), prefs.getLong("since", 0));
        prefs.edit().putString("calendar", target.ref).putString("uid", request.optString("uid"))
            .putLong("since", wait ? 0 : System.currentTimeMillis()).remove("written").apply();
        return write(request);
    }

    private void turnOff() throws Exception {
        Target target = target();
        if (target != null) {
            List<CalendarPlan.Row> rows = rows(target.id);
            if (!CalendarPlan.hasOtherDevice(rows, device(), prefs.getLong("since", 0))) {
                ArrayList<ContentProviderOperation> work = new ArrayList<>();
                for (CalendarPlan.Row row : rows) work.add(ContentProviderOperation.newDelete(event(row.id)).build());
                apply(work);
            }
        }
        prefs.edit().clear().apply();
    }

    private String write(JSONObject request) throws Exception {
        if (!request.optString("uid").equals(prefs.getString("uid", ""))) return "account";
        Target target = target();
        if (target == null) return "calendar";
        List<CalendarPlan.Row> rows = rows(target.id);
        long since = prefs.getLong("since", 0);
        if (since == 0) {
            if (CalendarPlan.hasOtherDevice(rows, device(), 0)) return "device";
            prefs.edit().clear().apply(); // the other device was turned off, and so is this one
            return "";
        }
        JSONArray events = request.optJSONArray("events");
        if (events == null || events.length() == 0) return CalendarPlan.hasOtherDevice(rows, device(), since) ? "device" : ""; // nothing loaded yet is no reason to delete

        Map<String, JSONObject> items = new LinkedHashMap<>();
        Map<String, String> wanted = new LinkedHashMap<>(), written = new HashMap<>();
        for (int i = 0; i < events.length(); i++) {
            JSONObject item = events.getJSONObject(i); String key = item.optString("key");
            if (!CalendarPlan.isKey(key)) continue;
            items.put(key, item); wanted.put(key, hash(item.toString(), 16));
        }
        JSONObject before = new JSONObject(prefs.getString("written", "{}"));
        for (java.util.Iterator<String> keys = before.keys(); keys.hasNext();) { String key = keys.next(); written.put(key, before.getString(key)); }

        CalendarPlan plan = CalendarPlan.make(rows, wanted, written, device(), since, System.currentTimeMillis());
        if (plan.otherDevice) return "device";
        if (plan.gone) return "gone";

        ArrayList<ContentProviderOperation> work = new ArrayList<>();
        for (long id : plan.delete) work.add(ContentProviderOperation.newDelete(event(id)).build());
        for (Map.Entry<String, Long> one : plan.update.entrySet()) work.add(fill(ContentProviderOperation.newUpdate(event(one.getValue())), items.get(one.getKey()), since).build());
        for (String key : plan.insert) work.add(fill(ContentProviderOperation.newInsert(Events.CONTENT_URI).withValue(Events.CALENDAR_ID, target.id), items.get(key), since).build());
        apply(work);
        prefs.edit().putString("written", new JSONObject(wanted).toString()).putLong("at", System.currentTimeMillis()).apply();
        return "";
    }

    // Every field is set each time, also to nothing: an item can change from a whole day to an hour.
    private ContentProviderOperation.Builder fill(ContentProviderOperation.Builder row, JSONObject item, long since) throws JSONException, ParseException {
        boolean allDay = item.optBoolean("allDay"); String until = item.optString("until");
        long start = millis(item.getString("start"), allDay), end = millis(item.getString("end"), allDay);
        String text = item.optString("text"), skip = null, rule = null;
        if (!until.isEmpty()) {
            rule = "FREQ=WEEKLY;UNTIL=" + utc(millis(until + "T23:59", false));
            JSONArray days = item.optJSONArray("skip");
            StringBuilder list = new StringBuilder();
            for (int i = 0; days != null && i < days.length(); i++) {
                list.append(list.length() == 0 ? "" : ",").append(utc(millis(days.getString(i) + item.getString("start").substring(10), false)));
            }
            if (list.length() > 0) skip = list.toString();
        }
        return row.withValue(Events.TITLE, item.optString("title"))
            .withValue(Events.EVENT_LOCATION, item.optString("place"))
            .withValue(Events.DESCRIPTION, (text.isEmpty() ? "" : text + "\n\n") + CalendarPlan.mark(item.getString("key"), device(), since))
            .withValue(Events.EVENT_TIMEZONE, allDay ? "UTC" : ZONE)
            .withValue(Events.ALL_DAY, allDay ? 1 : 0)
            .withValue(Events.DTSTART, start)
            .withValue(Events.DTEND, rule == null ? end : null)
            .withValue(Events.DURATION, rule == null ? null : "P" + (end - start) / 1000 + "S")
            .withValue(Events.RRULE, rule).withValue(Events.EXDATE, skip)
            .withValue(Events.AVAILABILITY, item.optBoolean("free") ? Events.AVAILABILITY_FREE : Events.AVAILABILITY_BUSY);
    }

    static long millis(String local, boolean allDay) throws ParseException {
        SimpleDateFormat format = new SimpleDateFormat(allDay ? "yyyy-MM-dd" : "yyyy-MM-dd'T'HH:mm", Locale.US);
        format.setTimeZone(TimeZone.getTimeZone(allDay ? "UTC" : ZONE)); format.setLenient(false);
        return format.parse(local).getTime();
    }

    private static String utc(long at) {
        SimpleDateFormat format = new SimpleDateFormat("yyyyMMdd'T'HHmmss'Z'", Locale.US); format.setTimeZone(TimeZone.getTimeZone("UTC"));
        return format.format(at);
    }

    private static android.net.Uri event(long id) { return ContentUris.withAppendedId(Events.CONTENT_URI, id); }

    private void apply(ArrayList<ContentProviderOperation> work) throws Exception {
        ContentResolver resolver = context.getContentResolver();
        for (int i = 0; i < work.size(); i += BATCH) resolver.applyBatch(CalendarContract.AUTHORITY, new ArrayList<>(work.subList(i, Math.min(work.size(), i + BATCH))));
    }

    // A change to one week of a repeated event is a row of its own with the same text. It belongs to the student, so it is left out.
    private List<CalendarPlan.Row> rows(long calendar) {
        List<CalendarPlan.Row> rows = new ArrayList<>();
        try (Cursor c = context.getContentResolver().query(Events.CONTENT_URI, new String[] { Events._ID, Events.DESCRIPTION, Events.DTEND, Events.LAST_DATE },
                Events.CALENDAR_ID + "=? AND " + Events.DELETED + "=0 AND " + Events.ORIGINAL_ID + " IS NULL AND " + Events.ORIGINAL_SYNC_ID + " IS NULL AND " + Events.DESCRIPTION + " LIKE '%Semestero:%'",
                new String[] { String.valueOf(calendar) }, null)) {
            if (c == null) throw new IllegalStateException("no calendar storage"); // not the same as an empty calendar
            while (c.moveToNext()) {
                long end = !c.isNull(3) ? c.getLong(3) : c.isNull(2) ? Long.MAX_VALUE : c.getLong(2);
                CalendarPlan.Row row = CalendarPlan.read(c.getLong(0), end, c.getString(1));
                if (row != null) rows.add(row);
            }
        }
        return rows;
    }

    private Target target() {
        String ref = prefs.getString("calendar", "");
        for (Target one : calendars()) if (one.ref.equals(ref)) return one;
        return null;
    }

    // Google calendars the student can write to and that the device keeps in sync
    private List<Target> calendars() {
        List<Target> found = new ArrayList<>();
        try (Cursor c = context.getContentResolver().query(Calendars.CONTENT_URI,
                new String[] { Calendars._ID, Calendars.ACCOUNT_NAME, Calendars.OWNER_ACCOUNT, Calendars.CALENDAR_DISPLAY_NAME },
                Calendars.ACCOUNT_TYPE + "=? AND " + Calendars.CALENDAR_ACCESS_LEVEL + ">=? AND " + Calendars.SYNC_EVENTS + "=1",
                new String[] { GOOGLE, String.valueOf(Calendars.CAL_ACCESS_CONTRIBUTOR) }, Calendars._ID)) {
            if (c == null) throw new IllegalStateException("no calendar storage");
            while (c.moveToNext()) {
                Target one = new Target();
                one.id = c.getLong(0); one.account = String.valueOf(c.getString(1)); one.name = String.valueOf(c.getString(3));
                one.primary = one.account.equalsIgnoreCase(c.getString(2)); // a Google account's main calendar is owned by its own address
                one.ref = one.account + " " + c.getString(2);
                found.add(one);
            }
        }
        return found;
    }

    private JSONObject status(String problem) throws JSONException {
        JSONArray list = new JSONArray();
        if (allowed(context)) for (Target one : calendars()) list.put(new JSONObject().put("ref", one.ref).put("name", one.name).put("account", one.account).put("primary", one.primary));
        return new JSONObject().put("on", isOn()).put("problem", problem).put("calendar", prefs.getString("calendar", "")).put("uid", prefs.getString("uid", ""))
            .put("at", prefs.getLong("at", 0)).put("calendars", list);
    }

    // The same after a reinstall, so the app recognizes its own events, and different on every device
    @SuppressLint("HardwareIds")
    private String device() { return hash("semestero-calendar|" + Settings.Secure.getString(context.getContentResolver(), Settings.Secure.ANDROID_ID), 8); }

    private static String hash(String text, int length) {
        try {
            StringBuilder hex = new StringBuilder();
            for (byte b : MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8))) hex.append(String.format(Locale.US, "%02x", b));
            return hex.substring(0, length);
        } catch (java.security.NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }
}
