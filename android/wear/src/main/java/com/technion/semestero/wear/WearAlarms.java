package com.technion.semestero.wear;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.BatteryManager;
import android.os.Build;
import android.util.Log;
import com.google.android.gms.tasks.Task;
import com.google.android.gms.tasks.Tasks;
import com.google.android.gms.wearable.Node;
import com.google.android.gms.wearable.Wearable;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.List;
import java.util.Locale;

/**
 * Sets two separate alarms: one for the next class reminder, and one that refreshes the tiles and the watch face.
 * They are separate so that a refresh can never replace a reminder that is about to fire.
 */
public final class WearAlarms {
    private static final String TAG = "WearAlarms";
    private static final int REQUEST_REFRESH = 1402;
    private static final int REQUEST_REMINDER = 1403;
    private static final String PATH_REMINDED = "/semestero/reminded";
    private static final int DAYS_AHEAD = 14;
    private static final String PREF_LAST_REMINDED = "last_reminded_class"; // "2026-12-28|630"

    private WearAlarms() {}

    public static void schedule(Context context) {
        if (context == null) return;
        AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        try {
            Calendar now = Calendar.getInstance();
            int nowMin = minutesOf(now);

            int[][] startsByDay = new int[DAYS_AHEAD][];
            int[][] today = new int[0][];
            for (int day = 0; day < DAYS_AHEAD; day++) {
                Calendar date = (Calendar) now.clone();
                date.add(Calendar.DAY_OF_YEAR, day);
                List<WearScheduleHelper.CourseSlot> slots = attendedClasses(context, date);
                startsByDay[day] = new int[slots.size()];
                if (day == 0) today = new int[slots.size()][];
                for (int i = 0; i < slots.size(); i++) {
                    startsByDay[day][i] = slots.get(i).startMin;
                    if (day == 0) today[i] = new int[] {slots.get(i).startMin, slots.get(i).endMin};
                }
            }

            setAlarm(am, timeOf(now, 0, WearReminderTimes.nextRefresh(today, nowMin), 2),
                alarmIntent(context, REQUEST_REFRESH, WearNotificationReceiver.ACTION_BOUNDARY_REFRESH));

            PendingIntent reminder = alarmIntent(context, REQUEST_REMINDER, WearNotificationReceiver.ACTION_CLASS_REMINDER);
            int[] next = WearReminderTimes.nextReminder(startsByDay, nowMin, lastRemindedStart(context, now));
            if (next == null) {
                am.cancel(reminder);
                return;
            }
            setAlarm(am, timeOf(now, next[0], next[1], 0), reminder);
        } catch (Exception e) {
            Log.w(TAG, "Could not set the class alarms: " + e.getMessage());
        }
    }

    /** Android may deliver an inexact alarm up to an hour late, so exact ones are used wherever they are allowed. */
    private static void setAlarm(AlarmManager am, long at, PendingIntent intent) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S || am.canScheduleExactAlarms()) {
            am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, intent);
        } else {
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, intent);
        }
    }

    /** Sends the reminder that is due now, and returns whether there was one. The timetable is read again, so a removed class is not announced. */
    public static boolean remindIfDue(Context context) {
        Calendar now = Calendar.getInstance();
        int nowMin = minutesOf(now);
        int last = lastRemindedStart(context, now);
        for (WearScheduleHelper.CourseSlot slot : attendedClasses(context, now)) {
            if (!WearReminderTimes.isDue(slot.startMin, nowMin, last)) continue;
            prefs(context).edit().putString(PREF_LAST_REMINDED, ymd(now) + "|" + slot.startMin).apply();
            WearNotificationHelper.sendUpcomingClass(context, slot, slot.startMin - nowMin);
            return true;
        }
        return false;
    }

    /** The phone stays silent about a class that the watch has just announced (Reminders.java). A watch on its charger isn't worn, so it says nothing. */
    static void tellPhone(Context context, Runnable done) {
        BatteryManager battery = (BatteryManager) context.getSystemService(Context.BATTERY_SERVICE);
        if ((battery != null && battery.isCharging()) || !WearNotificationHelper.hasNotificationPermission(context)) { done.run(); return; }
        Wearable.getNodeClient(context).getConnectedNodes().onSuccessTask(nodes -> {
            List<Task<Integer>> sent = new ArrayList<>();
            for (Node node : nodes) sent.add(Wearable.getMessageClient(context).sendMessage(node.getId(), PATH_REMINDED, new byte[0]));
            return Tasks.whenAll(sent);
        }).addOnCompleteListener(task -> done.run());
    }

    private static List<WearScheduleHelper.CourseSlot> attendedClasses(Context context, Calendar date) {
        List<WearScheduleHelper.CourseSlot> result = new ArrayList<>();
        for (WearScheduleHelper.CourseSlot slot : WearScheduleHelper.getScheduleForDate(context, date)) {
            if (!slot.isDitched) result.add(slot);
        }
        return result;
    }

    private static int lastRemindedStart(Context context, Calendar now) {
        String[] parts = prefs(context).getString(PREF_LAST_REMINDED, "").split("\\|");
        return (parts.length == 2 && parts[0].equals(ymd(now))) ? Integer.parseInt(parts[1]) : -1;
    }

    private static PendingIntent alarmIntent(Context context, int requestCode, String action) {
        Intent intent = new Intent(context, WearNotificationReceiver.class).setAction(action);
        return PendingIntent.getBroadcast(context, requestCode, intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static long timeOf(Calendar now, int daysAhead, int minute, int second) {
        Calendar at = (Calendar) now.clone();
        at.add(Calendar.DAY_OF_YEAR, daysAhead + minute / (24 * 60));
        at.set(Calendar.HOUR_OF_DAY, (minute / 60) % 24);
        at.set(Calendar.MINUTE, minute % 60);
        at.set(Calendar.SECOND, second);
        at.set(Calendar.MILLISECOND, 0);
        return at.getTimeInMillis();
    }

    private static int minutesOf(Calendar time) {
        return time.get(Calendar.HOUR_OF_DAY) * 60 + time.get(Calendar.MINUTE);
    }

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(MainActivity.PREFS_NAME, Context.MODE_PRIVATE);
    }

    static String ymd(Calendar date) {
        return String.format(Locale.US, "%04d-%02d-%02d",
            date.get(Calendar.YEAR), date.get(Calendar.MONTH) + 1, date.get(Calendar.DAY_OF_MONTH));
    }
}
