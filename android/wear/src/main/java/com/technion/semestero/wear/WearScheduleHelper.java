package com.technion.semestero.wear;

import android.content.ComponentName;
import android.content.Context;
import android.content.SharedPreferences;
import androidx.wear.tiles.TileService;
import androidx.wear.watchface.complications.datasource.ComplicationDataSourceUpdateRequester;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.List;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * The timetable on the watch. Every class comes from the phone ("full_timetable_json"); nothing is built in,
 * so a student never sees classes that are not theirs.
 *
 * Which class is shown (ADR-062):
 * - During the first 15 minutes of a class it is shown as active.
 * - After 15 minutes the next class of the day is shown, if there is one.
 * - The last class of the day stays until it ends, and only then the next study day is shown.
 */
public class WearScheduleHelper {

    public static final String[] HEBREW_DAYS = {
        "", "יום ראשון", "יום שני", "יום שלישי", "יום רביעי", "יום חמישי", "יום שישי", "שבת"
    };

    public static final String[] HEBREW_DAYS_SHORT = {
        "", "ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"
    };

    public static class CourseSlot {
        public final String title;
        public final String time;
        public final int startMin;
        public final int endMin;
        public final String room;
        public final String lecturer;
        public final String type;
        public final boolean isDitched;
        /** The course's color, or 0 for the calm look. */
        public final int color;

        public CourseSlot(String title, String time, int startMin, int endMin, String room, String lecturer, String type) {
            this(title, time, startMin, endMin, room, lecturer, type, false, 0);
        }

        public CourseSlot(String title, String time, int startMin, int endMin, String room, String lecturer, String type, boolean isDitched, int color) {
            this.color = color;
            this.title = title != null ? title : "";
            this.time = time != null ? time : "";
            this.startMin = startMin;
            this.endMin = endMin;
            this.room = room != null ? room : "";
            this.lecturer = lecturer != null ? lecturer : "";
            this.type = type != null ? type : "";
            this.isDitched = isDitched;
        }
    }

    public static class ScheduleResolution {
        public String statusText = "";
        public String courseTitle = "";
        public String timeText = "";
        public String roomText = "";
        public String lecturerText = "";
        /** The same class for the large screen: no emoji, short names. */
        public String headline = "";
        public String screenTitle = "";
        public String screenRoom = "";
        public String screenDetail = "";
        /** The course's color, or 0 for the calm look. */
        public int color = 0;
        /** Minutes until the class starts, only when it is an hour or less away; otherwise -1. */
        public int minutesLeft = -1;
        /** For the tile: a line above the class, and how much of the ring is full (0 to 1). */
        public String tileHeadline = "";
        public float ringLeft = 0;
        /** For the watch face: the day of a class that is not today ("מחר", "שלישי" or "4.1"). */
        public String otherDay = "";
        public boolean isActive = false;
        public boolean isStartingSoon = false;
        public boolean isFreeDay = false;
    }

    private static String parsedJson = null;
    private static JSONArray parsedDays = null;

    /** All days of the timetable that the phone sent, or null when it has not sent any class. */
    private static synchronized JSONArray syncedDays(Context context) {
        if (context == null) return null;
        try {
            SharedPreferences prefs = context.getSharedPreferences(MainActivity.PREFS_NAME, Context.MODE_PRIVATE);
            String fullJson = prefs.getString("full_timetable_json", "");
            if (fullJson == null || fullJson.trim().isEmpty() || MainActivity.isCorruptedText(fullJson)) return null;
            if (fullJson.equals(parsedJson)) return parsedDays;
            JSONArray days = new JSONArray(fullJson);
            boolean hasAnySyncedClassAcrossWeek = false;
            for (int i = 0; i < days.length(); i++) {
                JSONArray classes = days.getJSONObject(i).optJSONArray("classes");
                if (classes != null && classes.length() > 0) hasAnySyncedClassAcrossWeek = true;
            }
            parsedJson = fullJson;
            parsedDays = hasAnySyncedClassAcrossWeek ? days : null;
            return parsedDays;
        } catch (Exception e) {
            return null;
        }
    }

    public static boolean hasTimetable(Context context) {
        return syncedDays(context) != null;
    }

    private static JSONObject syncedDay(Context context, int dayOfWeek) {
        JSONArray days = syncedDays(context);
        for (int i = 0; days != null && i < days.length(); i++) {
            JSONObject day = days.optJSONObject(i);
            if (day != null && day.optInt("dayIndex", -1) == dayOfWeek - 1) return day;
        }
        return null;
    }

    /** The weekly classes of a Calendar day of week (1=Sunday .. 7=Saturday), sorted by start time. */
    public static List<CourseSlot> getScheduleForDay(Context context, int dayOfWeek) {
        List<CourseSlot> slots = new ArrayList<>();
        JSONObject day = syncedDay(context, dayOfWeek);
        JSONArray classes = day != null ? day.optJSONArray("classes") : null;
        for (int j = 0; classes != null && j < classes.length(); j++) {
            JSONObject c = classes.optJSONObject(j);
            if (c == null) continue;
            String title = c.optString("title", c.optString("courseName", ""));
            if (title.isEmpty() || MainActivity.isCorruptedText(title)) continue;
            String start = c.optString("startTime", "");
            String end = c.optString("endTime", "");
            String time = c.optString("time", (!start.isEmpty() && !end.isEmpty()) ? (start + " - " + end) : "");
            int startMin = c.optInt("startMin", parseMinutes(start, 510));
            int endMin = c.optInt("endMin", parseMinutes(end, startMin + 120));
            slots.add(new CourseSlot(title, time, startMin, endMin, c.optString("room", ""),
                c.optString("lecturer", ""), c.optString("type", ""), c.optBoolean("isDitched", false),
                CourseColors.of(context, c)));
        }
        slots.sort((a, b) -> Integer.compare(a.startMin, b.startMin));
        return slots;
    }

    /** The classes on a date: none on holidays, between semesters and during exams. */
    public static List<CourseSlot> getScheduleForDate(Context context, Calendar date) {
        if (!dayOffReason(context, date).isEmpty()) return new ArrayList<>();
        return getScheduleForDay(context, date.get(Calendar.DAY_OF_WEEK));
    }

    /**
     * Why there are no classes on a date: "holiday", "exams", "break", or "" on a normal day.
     * The phone sends the dates from its academic calendar. An older phone app does not, and then only
     * the exam periods below are known.
     */
    public static String dayOffReason(Context context, Calendar date) {
        JSONObject day = syncedDay(context, date.get(Calendar.DAY_OF_WEEK));
        JSONObject offDates = day != null ? day.optJSONObject("offDates") : null;
        if (offDates != null) return offDates.optString(WearAlarms.ymd(date), "");
        return isExamPeriod(date) ? "exams" : "";
    }

    private static int parseMinutes(String hhmm, int fallback) {
        if (hhmm == null || !hhmm.contains(":")) return fallback;
        try {
            String[] parts = hhmm.trim().split(":");
            return Integer.parseInt(parts[0].trim()) * 60 + Integer.parseInt(parts[1].trim());
        } catch (Exception e) {
            return fallback;
        }
    }

    /** Today and the following six days, for the timetable screen. Empty days are left out, except today. */
    public static List<WearCarouselAdapter.DayItem> buildWeek(Context context, Calendar now) {
        List<WearCarouselAdapter.DayItem> days = new ArrayList<>();
        if (!hasTimetable(context)) return days;
        int nowMin = now.get(Calendar.HOUR_OF_DAY) * 60 + now.get(Calendar.MINUTE);
        for (int offset = 0; offset < 7; offset++) {
            Calendar date = (Calendar) now.clone();
            date.add(Calendar.DAY_OF_YEAR, offset);
            int dayOfWeek = date.get(Calendar.DAY_OF_WEEK);
            String off = dayOffReason(context, date);
            boolean isWeekend = dayOfWeek >= Calendar.FRIDAY;
            List<CourseSlot> slots = getScheduleForDate(context, date);
            if (slots.isEmpty() && offset > 0 && (off.isEmpty() || isWeekend)) continue;

            String prefix = offset == 0 ? "היום, " : (offset == 1 ? "מחר, " : "");
            WearCarouselAdapter.DayItem day = new WearCarouselAdapter.DayItem(prefix + HEBREW_DAYS[dayOfWeek]);
            for (CourseSlot cs : slots) {
                boolean active = offset == 0 && nowMin >= cs.startMin && nowMin < cs.endMin;
                String more = "\u2066" + cs.time + "\u2069" + (cs.type.isEmpty() ? "" : " • " + cs.type)
                    + (cs.lecturer.isEmpty() ? "" : "\n" + cs.lecturer)
                    + (cs.isDitched ? "\nלמידה עצמית" : "");
                day.classes.add(new WearCarouselAdapter.ClassItem(
                    screenCourseName(cs.title), startOf(cs), screenRoomName(cs.room), more, active, cs.color));
            }
            if (slots.isEmpty()) day.emptyText = offText(off);
            days.add(day);
        }
        return days;
    }

    private static String offText(String reason) {
        switch (reason) {
            case "holiday": return "חופשה, אין שיעורים";
            case "exams": return "תקופת מבחנים";
            case "break": return "חופשה בין סמסטרים";
            default: return "אין שיעורים";
        }
    }

    private static String endOf(CourseSlot slot) {
        return String.format(Locale.US, "%02d:%02d", slot.endMin / 60, slot.endMin % 60);
    }

    private static String startOf(CourseSlot slot) {
        return slot.time.split(" - ")[0].trim();
    }

    /** Known long names get their usual short name. Any other name stays whole; the screen wraps it. */
    static String screenCourseName(String title) {
        String shortName = MainActivity.shortenCourseForWatch(title);
        return shortName.endsWith("…") ? title.trim() : shortName;
    }

    /** Short building name with the room number, for example "אולמן 205". Unknown places stay whole. */
    static String screenRoomName(String room) {
        String clean = formatRoom(room);
        String shortName = SemesteroComplicationService.getShortRoomName(clean);
        // A name that was only cut off, and not shortened to a known building, is shown whole
        return (shortName.length() >= 9 && clean.contains(shortName)) ? clean : shortName;
    }

    private static void fillScreen(ScheduleResolution res, CourseSlot slot, String headline) {
        res.headline = headline;
        res.color = slot.color;
        res.screenTitle = screenCourseName(slot.title);
        res.screenRoom = screenRoomName(slot.room);
        res.screenDetail = slot.type + (!slot.type.isEmpty() && !slot.lecturer.isEmpty() ? " • " : "") + slot.lecturer;
    }

    private static void fillFreeDay(ScheduleResolution res, String status, String title, String time, String room, String detail) {
        res.isFreeDay = true;
        res.statusText = status;
        res.courseTitle = title;
        res.timeText = time;
        res.roomText = room;
        res.lecturerText = detail;
        res.screenTitle = title;
        res.screenDetail = detail;
    }

    /**
     * Returns true during Technion exam prep & Moed A/B windows when regular lectures/tutorials stop.
     */
    public static boolean isExamPeriod(Calendar cal) {
        if (cal == null) return false;
        int ymd = cal.get(Calendar.YEAR) * 10000 + (cal.get(Calendar.MONTH) + 1) * 100 + cal.get(Calendar.DAY_OF_MONTH);
        return (ymd >= 20260130 && ymd <= 20260324)
            || (ymd >= 20260710 && ymd <= 20260910)
            || (ymd >= 20270129 && ymd <= 20270323)
            || (ymd >= 20270709 && ymd <= 20270909);
    }

    /**
     * Resolves current class status, active course, upcoming course, or tomorrow's preview.
     */
    public static ScheduleResolution resolve(Context context, Calendar now) {
        ScheduleResolution res = new ScheduleResolution();

        int dayOfWeek = now.get(Calendar.DAY_OF_WEEK);
        int curHour = now.get(Calendar.HOUR_OF_DAY);
        int curMin = now.get(Calendar.MINUTE);
        int curTotalMin = curHour * 60 + curMin;

        if (!hasTimetable(context)) {
            fillFreeDay(res, "אין מערכת שעות", "אין מערכת שעות", "--:--", "", "פתח את סמסטרו בטלפון כדי לשלוח אותה לשעון");
            return res;
        }

        String offToday = dayOffReason(context, now);
        if (offToday.equals("exams")) {
            fillFreeDay(res, "📝 תקופת מבחנים", "תקופת מבחנים", "אין הרצאות ותרגולים", "בהצלחה במבחנים!", "מועדי הבחינות במסך המשימות");
            return res;
        }

        List<CourseSlot> allTodaysCourses = getScheduleForDate(context, now);

        // Filter non-ditched classes for Radar & Complication (fallback to all if all are ditched)
        List<CourseSlot> todaysCourses = new ArrayList<>();
        for (CourseSlot cs : allTodaysCourses) {
            if (!cs.isDitched) todaysCourses.add(cs);
        }
        if (todaysCourses.isEmpty() && !allTodaysCourses.isEmpty()) {
            todaysCourses = allTodaysCourses;
        }

        // User Rule (ADR-062):
        // - During first 15 minutes of a class (startMin <= curTotalMin < startMin + 15): show as ACTIVE.
        // - After 15 minutes (curTotalMin >= startMin + 15): if there is a next class today, switch to next class!
        // - If it is the LAST class of the day and still ongoing (curTotalMin < endMin): keep showing it as ACTIVE
        //   so we never jump to tomorrow while the last class of today is still in session.
        CourseSlot radarSlot = null;
        boolean slotIsActiveNow = false;
        int slotIndex = -1;

        for (int i = 0; i < todaysCourses.size(); i++) {
            CourseSlot cs = todaysCourses.get(i);
            boolean isLastClassToday = (i == todaysCourses.size() - 1);
            if (curTotalMin < cs.startMin + 15) {
                radarSlot = cs;
                slotIndex = i;
                slotIsActiveNow = (curTotalMin >= cs.startMin);
                break;
            } else if (isLastClassToday && curTotalMin < cs.endMin) {
                radarSlot = cs;
                slotIndex = i;
                slotIsActiveNow = true;
                break;
            }
        }

        if (radarSlot != null) {
            String nextHint = "";
            if (slotIndex >= 0 && slotIndex + 1 < todaysCourses.size()) {
                CourseSlot afterSlot = todaysCourses.get(slotIndex + 1);
                String shortAfter = SemesteroComplicationService.getShortCourseName(afterSlot.title);
                String shortAfterRoom = SemesteroComplicationService.getShortRoomName(afterSlot.room);
                String afterStart = afterSlot.time.contains(" - ") ? afterSlot.time.split(" - ")[0].trim() : afterSlot.time;
                nextHint = " (הבא: " + shortAfter + " ב-" + afterStart + (!shortAfterRoom.isEmpty() ? ", " + shortAfterRoom : "") + ")";
            }

            if (slotIsActiveNow) {
                res.isActive = true;
                res.statusText = "🟢 מתקיים כעת!";
            } else {
                int diff = radarSlot.startMin - curTotalMin;
                if (diff <= 60) {
                    res.isStartingSoon = true;
                    res.statusText = "⏰ מתחיל בעוד " + diff + " דקות";
                } else {
                    res.statusText = "⏳ השיעור הבא היום (" + radarSlot.time.split(" - ")[0] + ")";
                }
            }
            int minutesToStart = radarSlot.startMin - curTotalMin;
            if (res.isStartingSoon) res.minutesLeft = minutesToStart;
            fillScreen(res, radarSlot, slotIsActiveNow ? "מתקיים עכשיו"
                : (!res.isStartingSoon ? "היום ב-" + startOf(radarSlot)
                : (minutesToStart == 1 ? "בעוד דקה" : "בעוד " + minutesToStart + " דקות")));
            res.tileHeadline = slotIsActiveNow ? "עכשיו, עד " + endOf(radarSlot) : res.headline;
            if (res.isStartingSoon) res.ringLeft = minutesToStart / 60f;
            // During a class the ring moves in steps of five minutes
            else if (slotIsActiveNow && radarSlot.endMin > radarSlot.startMin) res.ringLeft = Math.min(1f, (radarSlot.endMin - curTotalMin + 4) / 5 * 5f / (radarSlot.endMin - radarSlot.startMin));
            res.courseTitle = radarSlot.title;
            res.timeText = radarSlot.time;
            res.roomText = formatRoom(radarSlot.room);
            res.lecturerText = "👨‍🏫 " + radarSlot.lecturer + " • " + radarSlot.type + nextHint;
            return res;
        }

        // 3. Nothing more today: look for the first class of the next study day.
        CourseSlot nextSlot = null;
        int nextOffset = 0;
        String nextDayName = "";
        for (int offset = 1; offset <= 14 && nextSlot == null; offset++) {
            Calendar date = (Calendar) now.clone();
            date.add(Calendar.DAY_OF_YEAR, offset);
            nextSlot = pickFirstPreferredSlot(getScheduleForDate(context, date));
            nextOffset = offset;
            nextDayName = HEBREW_DAYS[date.get(Calendar.DAY_OF_WEEK)];
        }

        if (allTodaysCourses.isEmpty()) {
            String title = offToday.isEmpty()
                ? (dayOfWeek == Calendar.SATURDAY ? "שבת שלום!" : (dayOfWeek == Calendar.FRIDAY ? "סוף שבוע נעים!" : "יום חופשי"))
                : offText(offToday);
            String next = nextSlot == null ? "אין שיעורים בשבועיים הקרובים"
                : "השיעור הבא ב" + nextDayName + " ב-" + startOf(nextSlot)
                    + (nextSlot.room.isEmpty() ? "" : " (" + screenRoomName(nextSlot.room) + ")");
            fillFreeDay(res, "אין שיעורים היום", title, "יום חופשי", "אין שיעורים היום", next);
            return res;
        }

        // 4. All of today's classes have ended.
        if (nextSlot != null) {
            String day = nextOffset == 1 ? "מחר" : nextDayName;
            Calendar nextDate = (Calendar) now.clone();
            nextDate.add(Calendar.DAY_OF_YEAR, nextOffset);
            res.tileHeadline = nextOffset == 1 ? "מחר, " + nextDayName : nextOffset < 7 ? nextDayName
                : nextDayName + ", " + nextDate.get(Calendar.DAY_OF_MONTH) + "." + (nextDate.get(Calendar.MONTH) + 1);
            res.otherDay = nextOffset == 1 ? "מחר" : nextOffset < 7 ? HEBREW_DAYS_SHORT[nextDate.get(Calendar.DAY_OF_WEEK)]
                : nextDate.get(Calendar.DAY_OF_MONTH) + "." + (nextDate.get(Calendar.MONTH) + 1);
            res.statusText = (nextOffset == 1 ? "מחר (" + nextDayName + ") ב-" : "השיעור הבא ב" + nextDayName + " ב-") + startOf(nextSlot);
            res.courseTitle = nextSlot.title;
            res.timeText = nextSlot.time;
            res.roomText = formatRoom(nextSlot.room);
            res.lecturerText = "👨‍🏫 " + nextSlot.lecturer + " • " + nextSlot.type;
            fillScreen(res, nextSlot, day + " ב-" + startOf(nextSlot));
        } else {
            fillFreeDay(res, "אין עוד שיעורים", "אין עוד שיעורים", "--:--", "", "אין שיעורים בשבועיים הקרובים");
        }

        return res;
    }

    /** Sets the next class reminder and the next refresh of the tiles and the watch face. */
    public static void scheduleNextBoundaryUpdate(Context context) {
        WearAlarms.schedule(context);
    }

    /**
     * Triggers an immediate update of all Watch Tiles and Watch Face Complications.
     */
    public static void requestComplicationAndTileRefresh(Context context) {
        if (context == null) return;
        try {
            TileService.getUpdater(context).requestUpdate(SemesteroClassTileService.class);
            TileService.getUpdater(context).requestUpdate(SemesteroTasksTileService.class);
        } catch (Exception ignored) {}
        try {
            ComplicationDataSourceUpdateRequester
                .create(context, new ComponentName(context, SemesteroComplicationService.class))
                .requestUpdateAll();
            ComplicationDataSourceUpdateRequester
                .create(context, new ComponentName(context, SemesteroTasksComplicationService.class))
                .requestUpdateAll();
        } catch (Exception ignored) {}
    }

    private static CourseSlot pickFirstPreferredSlot(List<CourseSlot> slots) {
        if (slots == null || slots.isEmpty()) return null;
        for (CourseSlot cs : slots) {
            if (!cs.isDitched) return cs;
        }
        return slots.get(0);
    }

    public static String formatRoom(String room) {
        if (room == null || room.trim().isEmpty()) return "";
        String r = room.trim();
        if (r.startsWith("📍")) {
            r = r.substring(2).trim();
        }
        if (r.startsWith("חדר:") || r.startsWith("חדר ")) {
            if (!r.contains("כושר")) {
                r = r.replaceFirst("^חדר[:\\s]+", "").trim();
            }
        }
        return r;
    }
}
