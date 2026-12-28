package com.technion.semestero;

import android.app.AlarmManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.service.notification.StatusBarNotification;
import android.util.Log;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Class and homework reminders that also work while the app is closed.
 * phone_reminders.js decides what to remind about, for four weeks ahead, and hands the list over ("plan"). This class shows each one
 * at its time, and keeps every answer given on a notification ("marks") until the page has saved it.
 */
public final class Reminders {
    private static final String TAG = "Reminders", PREFS = "semestero_reminders";
    private static final String LOUD = "semestero_alerts", QUIET = "semestero_quiet"; // LOUD is the channel of app.js, so the student's choices for it stay
    private static final int ID = 7300; // together with a tag for each reminder
    private static final int REQUEST_ALARM = 7301, REQUEST_WINDOW = 7302;
    private static final String TEST = "test";
    static final long UNDO_MS = 8000;
    private static final long MINUTE = 60000L, DAY = 24 * 60 * MINUTE;
    private static final long WATCH_WAIT_MS = 5000;
    private static final Handler handler = new Handler(Looper.getMainLooper());

    private static boolean planSet;

    private Reminders() {}

    // ---- From the page ----

    /** {uid, items: [{id, kind, at, until, title, text, tab, buttons, data}]}. A reminder that left the list also leaves the screen. */
    static void setPlan(Context context, String json) {
        synchronized (Reminders.class) {
            if (planSet && json.equals(prefs(context).getString("plan", ""))) return;
            planSet = true; // once after every start, because closing the app by force also removes its alarms
            JSONObject plan = object(json);
            prefs(context).edit().putString("plan", json).apply();
            NotificationManager manager = manager(context);
            for (StatusBarNotification shown : manager.getActiveNotifications()) {
                String id = shown.getTag();
                if (shown.getId() == ID && id != null && !id.startsWith(TEST) && find(plan, id) == null) manager.cancel(id, ID);
            }
        }
        fire(context, null);
    }

    /** The answers that can no longer be taken back. The page saves each one once, and says so with marksSaved. */
    static synchronized String marks(Context context) {
        JSONArray ready = new JSONArray();
        for (JSONObject mark : list(context, "marks")) if (System.currentTimeMillis() - mark.optLong("at") >= UNDO_MS) ready.put(mark);
        return ready.toString();
    }

    /** The browser writes to the disk with a delay. A saved answer is kept for another day, in case the app is closed before that. */
    static synchronized void marksSaved(Context context, String idsJson) {
        long now = System.currentTimeMillis();
        List<JSONObject> kept = new ArrayList<>();
        for (JSONObject mark : list(context, "marks")) {
            try {
                if (mark.optLong("saved") == 0 && idsJson != null && idsJson.contains(JSONObject.quote(mark.optString("key")))) mark.put("saved", now);
            } catch (JSONException ignored) {}
            if (mark.optLong("saved") == 0 || now - mark.optLong("saved") < DAY) kept.add(mark);
        }
        save(context, "marks", kept);
    }

    /** Shows examples right away. Their buttons work, but save nothing. */
    static void test(Context context, String itemsJson) {
        try {
            JSONArray items = new JSONArray(itemsJson);
            for (int i = 0; i < items.length(); i++) show(context, items.getJSONObject(i), false, false);
        } catch (JSONException e) { Log.w(TAG, "Bad test: " + e.getMessage()); }
    }

    // ---- At the right time ----

    /** Shows what is due and sets the next alarm. */
    static void fire(Context context, Runnable done) {
        long now = System.currentTimeMillis();
        SharedPreferences prefs = prefs(context);
        boolean classDue = false;
        for (JSONObject item : due(context, now)) classDue |= "class".equals(item.optString("kind"));
        // A worn watch that has just reminded about the class says so within seconds. The phone then stays silent.
        boolean askWatch = classDue && hasWatch(prefs, now) && !watchReminded(prefs, now);
        Runnable work = () -> {
            showDue(context);
            if (done != null) done.run();
        };
        if (askWatch) handler.postDelayed(work, WATCH_WAIT_MS); else work.run();
    }

    static void watchReminded(Context context) {
        prefs(context).edit().putLong("watch_reminded_at", System.currentTimeMillis()).apply();
    }

    private static boolean hasWatch(SharedPreferences prefs, long now) { return now - prefs.getLong("watch_reminded_at", 0L) < 14 * DAY; }
    private static boolean watchReminded(SharedPreferences prefs, long now) { return now - prefs.getLong("watch_reminded_at", 0L) < 3 * MINUTE; }

    private static synchronized void showDue(Context context) {
        long now = System.currentTimeMillis();
        SharedPreferences prefs = prefs(context);
        if (NotificationManagerCompat.from(context).areNotificationsEnabled()) {
            JSONObject shown = object(prefs.getString("shown", ""));
            List<JSONObject> due = due(context, now), later = list(context, "later");
            boolean rang = false;
            for (JSONObject item : due) {
                boolean isClass = "class".equals(item.optString("kind"));
                boolean silent = isClass ? watchReminded(prefs, now) : rang; // several homework reminders at once ring once
                show(context, item, silent, isClass && hasWatch(prefs, now));
                rang |= !isClass;
                try { shown.put(item.optString("id"), now); } catch (JSONException ignored) {}
                later.removeIf(other -> other.optString("id").equals(item.optString("id")));
            }
            for (Iterator<String> ids = shown.keys(); ids.hasNext(); ) if (now - shown.optLong(ids.next()) > 40 * DAY) ids.remove();
            prefs.edit().putString("shown", shown.toString()).apply();
            save(context, "later", later);
        }
        schedule(context, now);
    }

    /** What the student should see now and hasn't seen yet. */
    private static synchronized List<JSONObject> due(Context context, long now) {
        List<JSONObject> due = new ArrayList<>();
        for (JSONObject item : waiting(context)) {
            if (ReminderTimes.isDue(startOf(context, item), item.optLong("until"), now)) due.add(item);
        }
        return due;
    }

    /** Reminders that were not shown yet, and those the student asked to see later, as long as the page still lists them. */
    private static List<JSONObject> waiting(Context context) {
        JSONObject plan = object(prefs(context).getString("plan", "")), shown = object(prefs(context).getString("shown", ""));
        String doneOnWidget = "," + context.getSharedPreferences(SemesteroTasksExamWidget.PREFS_NAME, Context.MODE_PRIVATE).getString("completed_from_widget_ids", "") + ",";
        List<JSONObject> all = new ArrayList<>(), waiting = new ArrayList<>();
        JSONArray items = plan.optJSONArray("items");
        for (int i = 0; items != null && i < items.length(); i++) {
            JSONObject item = items.optJSONObject(i);
            if (item != null && !shown.has(item.optString("id"))) all.add(item);
        }
        for (JSONObject item : list(context, "later")) if (find(plan, item.optString("id")) != null) all.add(item);
        for (JSONObject item : all) {
            JSONObject data = item.optJSONObject("data");
            if (data == null || !data.has("task") || !doneOnWidget.contains("," + data.optString("task") + ",")) waiting.add(item);
        }
        return waiting;
    }

    // Without the permission for exact alarms, Android chooses the minute. A class is then aimed 5 minutes earlier, so that it isn't late.
    private static boolean exact(Context context) {
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.S || ((AlarmManager) context.getSystemService(Context.ALARM_SERVICE)).canScheduleExactAlarms();
    }

    private static long startOf(Context context, JSONObject item) {
        return item.optLong("at") - ("class".equals(item.optString("kind")) && !exact(context) ? 5 * MINUTE : 0);
    }

    private static void schedule(Context context, long now) {
        List<JSONObject> waiting = waiting(context);
        long[] times = new long[waiting.size()];
        for (int i = 0; i < times.length; i++) times[i] = startOf(context, waiting.get(i));
        long next = ReminderTimes.next(times, now);
        AlarmManager alarms = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        PendingIntent alarm = alarm(context, REQUEST_ALARM), window = alarm(context, REQUEST_WINDOW);
        alarms.cancel(window);
        if (next == 0) { alarms.cancel(alarm); return; }
        try {
            if (exact(context)) { alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, alarm); return; }
        } catch (SecurityException e) { Log.w(TAG, "No exact alarm: " + e.getMessage()); }
        // One of the two arrives in time: the first while the device sleeps, the second while it is in use
        alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, alarm);
        alarms.setWindow(AlarmManager.RTC_WAKEUP, next, 10 * MINUTE, window);
    }

    private static PendingIntent alarm(Context context, int request) {
        return PendingIntent.getBroadcast(context, request, new Intent(context, ReminderReceiver.class).setAction(ReminderReceiver.ACTION_ALARM), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    // ---- The notification ----

    private static void show(Context context, JSONObject item, boolean silent, boolean phoneOnly) {
        long now = System.currentTimeMillis(), until = item.optLong("until");
        boolean isClass = "class".equals(item.optString("kind")), quiet = "attend".equals(item.optString("kind"));
        NotificationCompat.Builder builder = builder(context, item, quiet ? QUIET : LOUD)
            .setContentTitle(item.optString("title")).setContentText(item.optString("text"))
            .setStyle(new NotificationCompat.BigTextStyle().bigText(item.optString("text")))
            .setSilent(silent || quiet).setLocalOnly(phoneOnly).setTimeoutAfter(Math.max(1000, until - now));
        if (isClass) builder.setWhen(until).setShowWhen(true).setUsesChronometer(true).setChronometerCountDown(true); // counts down to the start, and leaves then
        JSONArray buttons = item.optJSONArray("buttons");
        for (int i = 0; buttons != null && i < buttons.length(); i++) {
            builder.addAction(0, buttons.optJSONObject(i).optString("label"), tap(context, item, ReminderReceiver.ACTION_BUTTON, i));
        }
        post(context, item, builder);
    }

    private static NotificationCompat.Builder builder(Context context, JSONObject item, String channel) {
        Intent open = new Intent(context, MainActivity.class).setData(uri(item, "open")).putExtra("target_tab", item.optString("tab"))
            .setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return new NotificationCompat.Builder(context, channel).setSmallIcon(R.drawable.ic_stat_notification).setColor(0xFF38BDF8)
            .setAutoCancel(true).setPriority(QUIET.equals(channel) ? NotificationCompat.PRIORITY_LOW : NotificationCompat.PRIORITY_HIGH).setCategory(NotificationCompat.CATEGORY_REMINDER)
            .setContentIntent(PendingIntent.getActivity(context, 0, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
    }

    private static void post(Context context, JSONObject item, NotificationCompat.Builder builder) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager manager = manager(context);
            if (manager.getNotificationChannel(LOUD) == null) {
                NotificationChannel loud = new NotificationChannel(LOUD, "התראות סמסטרו (לו״ז ומשימות)", NotificationManager.IMPORTANCE_HIGH);
                loud.enableVibration(true);
                manager.createNotificationChannel(loud);
            }
            manager.createNotificationChannel(new NotificationChannel(QUIET, "שאלות נוכחות (בלי צליל)", NotificationManager.IMPORTANCE_LOW));
        }
        try {
            NotificationManagerCompat.from(context).notify(item.optString("id"), ID, builder.build());
        } catch (SecurityException e) { Log.w(TAG, "Notifications are not allowed: " + e.getMessage()); }
    }

    private static Uri uri(JSONObject item, String part) { return new Uri.Builder().scheme("semestero").authority("reminder").appendPath(item.optString("id")).appendPath(part).build(); }

    private static PendingIntent tap(Context context, JSONObject item, String action, int button) {
        Intent intent = new Intent(context, ReminderReceiver.class).setAction(action).setData(uri(item, String.valueOf(button))).putExtra("item", item.toString()).putExtra("button", button);
        return PendingIntent.getBroadcast(context, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    // ---- A tap on a button ----

    static synchronized void onButton(Context context, String itemJson, int index) {
        JSONObject item = object(itemJson);
        JSONArray buttons = item.optJSONArray("buttons");
        JSONObject button = buttons == null ? null : buttons.optJSONObject(index);
        if (button == null) return;
        long now = System.currentTimeMillis();
        boolean later = button.optBoolean("later"), test = item.optString("id").startsWith(TEST);
        String answer;
        try {
            if (later) {
                long at = ReminderTimes.later(now, item.optLong("until"));
                item.put("at", at);
                if (!test) {
                    List<JSONObject> waiting = list(context, "later");
                    waiting.removeIf(other -> other.optString("id").equals(item.optString("id")));
                    waiting.add(item);
                    save(context, "later", waiting);
                    schedule(context, now);
                }
                answer = "אזכיר שוב " + (day(at).equals(day(now)) ? "" : "מחר ") + "ב-" + new SimpleDateFormat("HH:mm", Locale.US).format(new Date(at));
            } else {
                answer = "✓ " + button.optString("answer");
                if (!test) {
                    List<JSONObject> marks = list(context, "marks");
                    marks.add(new JSONObject().put("key", item.optString("id") + "#" + now).put("id", item.optString("id")).put("at", now).put("value", button.optString("mark"))
                        .put("uid", object(prefs(context).getString("plan", "")).optString("uid")).put("data", item.optJSONObject("data")));
                    save(context, "marks", marks);
                    showOnWidget(context, item, true);
                }
            }
        } catch (JSONException e) { Log.e(TAG, "The tap was not saved", e); return; }

        NotificationCompat.Builder builder = builder(context, item, QUIET).setContentTitle(answer).setContentText(item.optString("title")).setSilent(true).setTimeoutAfter(later ? UNDO_MS / 2 : UNDO_MS);
        if (!later) builder.addAction(0, "בטל", tap(context, item, ReminderReceiver.ACTION_UNDO, index));
        post(context, item, builder);
        if (!later && !test) handler.postDelayed(MainActivity::remindersChanged, UNDO_MS + 500);
    }

    /** Only while the answer still waits here. The page never gets it. */
    static synchronized void onUndo(Context context, String itemJson) {
        JSONObject item = object(itemJson);
        long now = System.currentTimeMillis();
        if (!item.optString("id").startsWith(TEST)) {
            List<JSONObject> marks = list(context, "marks");
            boolean undone = marks.removeIf(mark -> mark.optString("id").equals(item.optString("id")) && now - mark.optLong("at") < UNDO_MS);
            if (!undone) { manager(context).cancel(item.optString("id"), ID); return; }
            save(context, "marks", marks);
            showOnWidget(context, item, false);
        }
        show(context, item, true, false);
    }

    private static void showOnWidget(Context context, JSONObject item, boolean done) {
        JSONObject data = item.optJSONObject("data");
        if (data != null && data.has("task")) SemesteroTasksExamWidget.showTaskDone(context, data.optString("task"), done);
    }

    // ---- Storage ----

    private static String day(long time) { return new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(new Date(time)); }
    private static NotificationManager manager(Context context) { return (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE); }
    private static SharedPreferences prefs(Context context) { return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE); }

    private static JSONObject object(String json) {
        try { return new JSONObject(json == null || json.isEmpty() ? "{}" : json); } catch (JSONException e) { return new JSONObject(); }
    }

    private static JSONObject find(JSONObject plan, String id) {
        JSONArray items = plan.optJSONArray("items");
        for (int i = 0; items != null && i < items.length(); i++) if (id.equals(items.optJSONObject(i).optString("id"))) return items.optJSONObject(i);
        return null;
    }

    private static List<JSONObject> list(Context context, String name) {
        List<JSONObject> result = new ArrayList<>();
        try {
            JSONArray array = new JSONArray(prefs(context).getString(name, "[]"));
            for (int i = 0; i < array.length(); i++) result.add(array.getJSONObject(i));
        } catch (JSONException e) { Log.w(TAG, "Could not read " + name); }
        return result;
    }

    /** Written before the call returns: Android may end the app right after a tap on a notification. */
    private static void save(Context context, String name, List<JSONObject> list) {
        prefs(context).edit().putString(name, new JSONArray(list).toString()).commit();
    }
}
