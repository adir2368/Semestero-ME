package com.technion.semestero.wear;

import android.app.Activity;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.Vibrator;
import android.view.InputDevice;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.ScrollView;
import android.widget.Toast;

import androidx.viewpager2.widget.ViewPager2;

import com.google.android.gms.wearable.Node;
import com.google.android.gms.wearable.Wearable;

import org.json.JSONArray;
import org.json.JSONObject;

import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.Date;
import java.util.List;
import java.util.Locale;

/**
 * The watch app: next class, timetable, tasks and the connection to the phone. The crown scrolls or changes screens.
 */
public class MainActivity extends Activity implements WearCarouselAdapter.OnCarouselActionListener {

    public static final String PREFS_NAME = "semestero_wear_prefs";
    public static final String PATH_REQUEST_SYNC = "/semestero/request_sync";
    public static final String ACTION_SET_PAGE = "com.technion.semestero.wear.SET_PAGE";
    private static final int PERMISSION_REQ_NOTIF = 201;

    private ViewPager2 wearViewPager;
    private WearCarouselAdapter adapter;
    private View[] dotViews;
    private Vibrator vibrator;

    private float bezelAccumulatedScroll = 0f;
    private static final long SYNC_ANSWER_MS = 8000;
    private static final long SYNC_ANSWER_WITH_PC_MS = 40000; // turning on the Wi-Fi and searching it takes longer
    private final Runnable syncTimeout = () -> endSync("לא הגיעה תשובה");

    private final Handler liveTickHandler = new Handler(Looper.getMainLooper());
    private final Runnable liveTickRunnable = new Runnable() {
        @Override
        public void run() {
            updateUIFromPrefsAndSchedule();
            liveTickHandler.postDelayed(this, 30000); // Refresh live countdown every 30s
        }
    };

    private final BroadcastReceiver syncReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            if (intent != null && ACTION_SET_PAGE.equals(intent.getAction())) {
                int page = intent.getIntExtra("page", 0);
                if (wearViewPager != null && page >= 0 && page <= 3) {
                    wearViewPager.setCurrentItem(page, true);
                }
                return;
            }
            if (intent != null && WatchPcSync.ACTION_PC_STATE.equals(intent.getAction())) {
                onComputerState();
                return;
            }
            endSync("עודכן");
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_main);

        vibrator = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
        wearViewPager = findViewById(R.id.wear_view_pager);

        dotViews = new View[] {
            findViewById(R.id.dot_0),
            findViewById(R.id.dot_1),
            findViewById(R.id.dot_2),
            findViewById(R.id.dot_3)
        };

        adapter = new WearCarouselAdapter(this, this);
        wearViewPager.setUserInputEnabled(true);
        wearViewPager.setAdapter(adapter);

        wearViewPager.registerOnPageChangeCallback(new ViewPager2.OnPageChangeCallback() {
            @Override
            public void onPageSelected(int position) {
                super.onPageSelected(position);
                updatePaginationDots(position);
                if (vibrator != null) vibrator.vibrate(12);
            }
        });

        for (int i = 0; i < dotViews.length; i++) {
            final int targetPage = i;
            if (dotViews[i] != null) {
                dotViews[i].setOnClickListener(v -> {
                    if (vibrator != null) vibrator.vibrate(15);
                    wearViewPager.setCurrentItem(targetPage, true);
                });
            }
        }

        WearNotificationHelper.ensureNotificationChannel(this);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (checkSelfPermission("android.permission.POST_NOTIFICATIONS") != PackageManager.PERMISSION_GRANTED) {
                requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, PERMISSION_REQ_NOTIF);
            }
        }

        WearScheduleHelper.scheduleNextBoundaryUpdate(this);

        handleIntent(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleIntent(intent);
    }

    private void handleIntent(Intent intent) {
        if (intent == null) return;
        int targetPage = intent.getIntExtra("page", -1);
        if (targetPage >= 0 && targetPage <= 3 && wearViewPager != null) {
            wearViewPager.setCurrentItem(targetPage, false);
        }
    }

    private void updatePaginationDots(int activeIndex) {
        if (dotViews == null) return;
        int activeWidth = dpToPx(14);
        int inactiveWidth = dpToPx(5);
        int height = dpToPx(5);

        for (int i = 0; i < dotViews.length; i++) {
            View dot = dotViews[i];
            if (dot == null) continue;
            ViewGroup.LayoutParams lp = dot.getLayoutParams();
            if (i == activeIndex) {
                dot.setBackgroundResource(R.drawable.dot_active);
                lp.width = activeWidth;
            } else {
                dot.setBackgroundResource(R.drawable.dot_inactive);
                lp.width = inactiveWidth;
            }
            lp.height = height;
            dot.setLayoutParams(lp);
        }
    }

    private int dpToPx(int dp) {
        float density = getResources().getDisplayMetrics().density;
        return Math.round(dp * density);
    }

    @Override
    public void onRefreshRequested() {
        if (vibrator != null) vibrator.vibrate(35);
        adapter.isSyncing = true;
        adapter.refresh();
        liveTickHandler.postDelayed(syncTimeout, WatchPcSync.isLinked(this) ? SYNC_ANSWER_WITH_PC_MS : SYNC_ANSWER_MS);
        WatchPcSync.sync(this, true, null);
        requestSyncFromPhone();
    }

    @Override
    public void onComputerButton() {
        if (vibrator != null) vibrator.vibrate(35);
        if (WatchPcSync.isJoining()) WatchPcSync.stopJoining(this);
        else if (WatchPcSync.isLinked(this)) WatchPcSync.leave(this);
        else WatchPcSync.join(this);
    }

    @Override
    public void onCourseColorsSwitched(boolean on) {
        if (vibrator != null) vibrator.vibrate(12);
        CourseColors.set(this, on);
        updateUIFromPrefsAndSchedule();
    }

    /** The connection to the computer changed: joining, a number to compare, or the end of a sync. */
    private void onComputerState() {
        if (WatchPcSync.isJoining()) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        if (adapter.isSyncing && !adapter.phoneConnected && !WatchPcSync.isSyncing()) endSync(WatchPcSync.problem().isEmpty() ? "עודכן" : "לא עודכן");
        else updateUIFromPrefsAndSchedule();
    }

    /** Ends a sync that was started with the button. New data that arrives by itself only updates the screens. */
    private void endSync(String message) {
        liveTickHandler.removeCallbacks(syncTimeout);
        if (adapter.isSyncing) {
            adapter.isSyncing = false;
            Toast.makeText(this, message, Toast.LENGTH_SHORT).show();
        }
        updateUIFromPrefsAndSchedule();
    }

    @Override
    public void onTestNotificationRequested() {
        if (vibrator != null) vibrator.vibrate(50);
        WearNotificationHelper.sendTestNotification(this);
        Toast.makeText(this, "התזכורת נשלחה", Toast.LENGTH_SHORT).show();
    }

    @Override
    protected void onResume() {
        super.onResume();
        IntentFilter filter = new IntentFilter();
        filter.addAction(WearDataSyncService.ACTION_DATA_SYNCED);
        filter.addAction(ACTION_SET_PAGE);
        filter.addAction(WatchPcSync.ACTION_PC_STATE);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            registerReceiver(syncReceiver, filter, RECEIVER_EXPORTED);
        } else {
            registerReceiver(syncReceiver, filter);
        }
        requestSyncFromPhone();
        WatchPcSync.scheduleWhileCharging(this);
        WatchPcSync.sync(this, false, null);
        updateUIFromPrefsAndSchedule();
        liveTickHandler.removeCallbacks(liveTickRunnable);
        liveTickHandler.postDelayed(liveTickRunnable, 30000);
    }

    @Override
    protected void onPause() {
        super.onPause();
        liveTickHandler.removeCallbacks(liveTickRunnable);
        try {
            unregisterReceiver(syncReceiver);
        } catch (Exception ignored) {}
    }

    /**
     * Samsung Galaxy Watch 8 Physical / Virtual Rotating Bezel Support.
     */
    @Override
    public boolean onGenericMotionEvent(MotionEvent event) {
        if (event.getAction() == MotionEvent.ACTION_SCROLL && 
            (event.isFromSource(InputDevice.SOURCE_ROTARY_ENCODER) || event.isFromSource(InputDevice.SOURCE_CLASS_POINTER))) {
            
            float delta = -event.getAxisValue(MotionEvent.AXIS_SCROLL);
            int currentItem = wearViewPager.getCurrentItem();

            ScrollView scrollView = adapter.scrollViewOf(currentItem);
            if (scrollView != null) {
                scrollView.smoothScrollBy(0, Math.round(delta * dpToPx(48)));
                if (vibrator != null) vibrator.vibrate(8);
                return true;
            } else {
                bezelAccumulatedScroll += delta;
                if (bezelAccumulatedScroll > 0.8f && currentItem < 3) {
                    wearViewPager.setCurrentItem(currentItem + 1, true);
                    bezelAccumulatedScroll = 0f;
                    if (vibrator != null) vibrator.vibrate(12);
                } else if (bezelAccumulatedScroll < -0.8f && currentItem > 0) {
                    wearViewPager.setCurrentItem(currentItem - 1, true);
                    bezelAccumulatedScroll = 0f;
                    if (vibrator != null) vibrator.vibrate(12);
                }
                return true;
            }
        }
        return super.onGenericMotionEvent(event);
    }

    public void requestSyncFromPhone() {
        try {
            Wearable.getNodeClient(this).getConnectedNodes().addOnSuccessListener(nodes -> {
                adapter.phoneConnected = !nodes.isEmpty();
                adapter.refresh();
                if (adapter.phoneConnected) {
                    for (Node node : nodes) {
                        Wearable.getMessageClient(this).sendMessage(
                            node.getId(),
                            PATH_REQUEST_SYNC,
                            "SYNC".getBytes(StandardCharsets.UTF_8)
                        );
                    }
                } else if (adapter.isSyncing && !WatchPcSync.isSyncing()) {
                    endSync("הטלפון לא מחובר");
                }
            });
        } catch (Exception ignored) {}
    }

    /** Fills all screens from the stored phone data and the clock. */
    public void updateUIFromPrefsAndSchedule() {
        SharedPreferences prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        Calendar now = Calendar.getInstance();

        adapter.nextClass = WearScheduleHelper.resolve(this, now);
        adapter.week = WearScheduleHelper.buildWeek(this, now);

        // Screen 3: Academic Status & Sync Timestamp
        String gpaCurrent = prefs.getString("gpa_current", "--");
        if (gpaCurrent == null || gpaCurrent.trim().isEmpty() || gpaCurrent.equals("0.0") || isCorruptedText(gpaCurrent)) {
            gpaCurrent = "--";
        }
        // Only the average: the label that the phone sends with it reads like academic probation
        adapter.gpaSummaryText = gpaCurrent.equals("--") ? "" : "ממוצע " + gpaCurrent;

        String schedHours = prefs.getString("sched_total_hours", "");
        long lastSyncMs = prefs.getLong("last_sync_timestamp", 0L);
        if (schedHours != null && !schedHours.trim().isEmpty() && !schedHours.startsWith("0") && !isCorruptedText(schedHours)) {
            adapter.schedSummaryText = schedHours;
        } else if (lastSyncMs > 0L) {
            int totalMinutes = 0;
            java.util.Set<String> uniqueCourses = new java.util.HashSet<>();
            for (int dow = Calendar.SUNDAY; dow <= Calendar.THURSDAY; dow++) {
                List<WearScheduleHelper.CourseSlot> slots = WearScheduleHelper.getScheduleForDay(this, dow);
                for (WearScheduleHelper.CourseSlot cs : slots) {
                    if (cs.isDitched) continue;
                    totalMinutes += Math.max(0, cs.endMin - cs.startMin);
                    if (!cs.title.trim().isEmpty()) {
                        uniqueCourses.add(cs.title.trim());
                    }
                }
            }
            if (!uniqueCourses.isEmpty() && totalMinutes > 0) {
                String hoursFormatted = (totalMinutes % 60 == 0)
                    ? String.valueOf(totalMinutes / 60)
                    : String.format(Locale.US, "%.1f", totalMinutes / 60.0);
                adapter.schedSummaryText = uniqueCourses.size() + " קורסים • " + hoursFormatted + " ש״ס השבוע";
            } else {
                adapter.schedSummaryText = "";
            }
        } else {
            adapter.schedSummaryText = "";
        }

        adapter.dataTimeText = lastSyncMs > 0
            ? "הנתונים מ-" + new SimpleDateFormat("dd/MM HH:mm", Locale.US).format(new Date(lastSyncMs))
            : "עוד לא הגיעו נתונים";

        adapter.computerLinked = WatchPcSync.isLinked(this);
        adapter.computerJoining = WatchPcSync.isJoining();
        adapter.computerNumber = WatchPcSync.number();
        long computerAt = WatchPcSync.lastAt(this);
        adapter.computerText = !WatchPcSync.problem().isEmpty() ? WatchPcSync.problem()
            : adapter.computerJoining ? (adapter.computerNumber.isEmpty() ? "מחפש את המחשב..." : "אשר במחשב, אם מופיע בו:")
            : !adapter.computerLinked ? "אפשר לעדכן גם ישר מהמחשב, ב-Wi-Fi הביתי"
            : computerAt == 0 ? "המחשב מחובר" : "עודכן מהמחשב ב-" + new SimpleDateFormat("dd/MM HH:mm", Locale.US).format(new Date(computerAt));

        // Screen 2: Tasks & Exams (recalculate live days against today's date so countdowns never go stale overnight)
        adapter.examTitle = examLine(this);
        adapter.examSub = adapter.examTitle.isEmpty() ? "" : prefs.getString("exam_sub", "");

        adapter.examColor = CourseColors.ofName(this, prefs.getString("exam_title", ""));
        adapter.courseColorsOn = CourseColors.isOn(this);
        adapter.courseColorsMissing = adapter.courseColorsOn
            && !(prefs.getString("full_timetable_json", "") + prefs.getString("all_tasks_json", "")).contains("\"color\"");

        adapter.hasSyncedWithPhone = hasSynced(this);
        adapter.tasks = openTasks(this);

        adapter.refresh();
    }

    static boolean hasSynced(Context context) {
        return context.getSharedPreferences(PREFS_NAME, MODE_PRIVATE).getLong("last_sync_timestamp", 0L) > 0L;
    }

    /** The next exam and the days until today's date, for example "תרמו 1 בעוד 35 ימים". Empty when there is none. */
    static String examLine(Context context) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        String title = prefs.getString("exam_title", "");
        Integer days = computeLiveDaysDiff(prefs.getString("exam_sub", ""));
        if (days == null || days < 0 || title.trim().isEmpty() || isCorruptedText(title)) return "";
        return shortenCourseForWatch(title) + (days == 0 ? " היום" : (days == 1 ? " מחר" : " בעוד " + days + " ימים"));
    }

    /** The open tasks, for the app and for the tile. */
    static List<WearCarouselAdapter.TaskItem> openTasks(Context context) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        List<WearCarouselAdapter.TaskItem> tasks = new ArrayList<>();
        java.util.Set<String> seenTaskKeys = new java.util.HashSet<>();
        long lastSyncTs = prefs.getLong("last_sync_timestamp", 0L);
        int daysSinceSync = computeDaysElapsedSince(lastSyncTs);
        String allTasksJson = prefs.getString("all_tasks_json", "[]");
        try {
            JSONArray arr = new JSONArray(allTasksJson);
            for (int i = 0; i < arr.length(); i++) {
                JSONObject obj = arr.getJSONObject(i);
                String course = obj.optString("course", "").trim();
                String title = obj.optString("title", "").trim();
                if (title.isEmpty() || isCorruptedText(title)) {
                    continue;
                }
                if (isCorruptedText(course)) course = "";
                // Strip redundant [Course] prefix so full task title is readable across 2 lines
                if (title.startsWith("[")) {
                    int closeIdx = title.indexOf(']');
                    if (closeIdx > 1 && closeIdx < title.length() - 1) {
                        if (course.isEmpty()) course = title.substring(1, closeIdx).trim();
                        title = title.substring(closeIdx + 1).trim();
                    }
                }
                String shortCourse = shortenCourseForWatch(course);
                String dedupKey = buildTaskDedupKey(shortCourse, title);
                if (!dedupKey.isEmpty() && seenTaskKeys.contains(dedupKey)) {
                    continue;
                }
                if (!dedupKey.isEmpty()) seenTaskKeys.add(dedupKey);

                String dueDateIso = obj.optString("dueDate", "").trim();
                String rawDue = obj.optString("dueFormatted", obj.optString("due", "בקרוב")).trim();
                if (isCorruptedText(rawDue)) rawDue = "בקרוב";

                String compactDue;
                int urgency;
                Integer liveDays = computeLiveDaysDiff(dueDateIso);
                if (liveDays == null && daysSinceSync > 0) {
                    liveDays = adjustRelativeDueDays(rawDue, daysSinceSync);
                }
                if (liveDays != null) {
                    compactDue = formatDueForScreen(liveDays);
                    urgency = (liveDays <= 0) ? 2 : (liveDays <= 3 ? 1 : 0);
                } else {
                    compactDue = formatCompactDueForWatch(rawDue);
                    urgency = resolveUrgencyForWatch(rawDue);
                }
                if (obj.optBoolean("completed", false)) {
                    continue;
                }
                tasks.add(new WearCarouselAdapter.TaskItem(title, shortCourse, compactDue, urgency, CourseColors.of(context, obj)));
            }
        } catch (Exception ignored) {}

        if (tasks.isEmpty()) {
            for (int i = 1; i <= 3; i++) {
                String t = prefs.getString("task_" + i, "");
                if (t != null && !t.trim().isEmpty() && !isCorruptedText(t) && !t.contains("אין משימות")) {
                    boolean done = prefs.getBoolean("wear_task_" + i + "_done", prefs.getBoolean("task_" + i + "_done", false));
                    String cleaned = t.replace("📌", "").replace("⚡", "").trim();
                    String course = "";
                    if (cleaned.startsWith("[")) {
                        int closeIdx = cleaned.indexOf(']');
                        if (closeIdx > 1 && closeIdx < cleaned.length() - 1) {
                            course = shortenCourseForWatch(cleaned.substring(1, closeIdx).trim());
                            cleaned = cleaned.substring(closeIdx + 1).trim();
                        }
                    }
                    if (!done) tasks.add(new WearCarouselAdapter.TaskItem(cleaned, course, "", 0, 0));
                }
            }
        }
        return tasks;
    }

    public static String buildTaskDedupKey(String shortCourse, String title) {
        if (title == null || title.trim().isEmpty()) return "";
        String base = title.replaceAll("\\([^)]*\\)", "").replaceAll("\\s+", " ").trim().toLowerCase(Locale.ROOT);
        if (base.length() < 4) return "";
        boolean isDig = title.contains("אלקטרוני") || title.contains("שאלון") || title.contains("דיגיטלי")
            || title.contains("מקוון") || title.contains("לומדה") || base.contains("webwork") || base.contains("scorm");
        return (shortCourse != null ? shortCourse : "") + "|" + base + "|" + (isDig ? "dig" : "std");
    }

    public static Integer computeLiveDaysDiff(String textWithDate) {
        if (textWithDate == null || textWithDate.trim().isEmpty()) return null;
        int year = -1, month = -1, day = -1;
        java.util.regex.Matcher ymd = java.util.regex.Pattern.compile("(\\d{4})-(\\d{2})-(\\d{2})").matcher(textWithDate);
        if (ymd.find()) {
            year = Integer.parseInt(ymd.group(1));
            month = Integer.parseInt(ymd.group(2));
            day = Integer.parseInt(ymd.group(3));
        } else {
            java.util.regex.Matcher dmy = java.util.regex.Pattern.compile("(\\d{1,2})[./-](\\d{1,2})[./-](\\d{2,4})").matcher(textWithDate);
            if (dmy.find()) {
                day = Integer.parseInt(dmy.group(1));
                month = Integer.parseInt(dmy.group(2));
                int yr = Integer.parseInt(dmy.group(3));
                year = (yr < 100) ? (2000 + yr) : yr;
            }
        }
        if (year < 2020 || month < 1 || month > 12 || day < 1 || day > 31) return null;
        Calendar today = Calendar.getInstance();
        today.set(Calendar.HOUR_OF_DAY, 0);
        today.set(Calendar.MINUTE, 0);
        today.set(Calendar.SECOND, 0);
        today.set(Calendar.MILLISECOND, 0);

        Calendar target = Calendar.getInstance();
        target.set(Calendar.YEAR, year);
        target.set(Calendar.MONTH, month - 1);
        target.set(Calendar.DAY_OF_MONTH, day);
        target.set(Calendar.HOUR_OF_DAY, 0);
        target.set(Calendar.MINUTE, 0);
        target.set(Calendar.SECOND, 0);
        target.set(Calendar.MILLISECOND, 0);

        long diffMs = target.getTimeInMillis() - today.getTimeInMillis();
        return (int) Math.round(diffMs / 86400000.0);
    }

    public static int computeDaysElapsedSince(long timestampMs) {
        if (timestampMs <= 0L) return 0;
        Calendar today = Calendar.getInstance();
        today.set(Calendar.HOUR_OF_DAY, 0);
        today.set(Calendar.MINUTE, 0);
        today.set(Calendar.SECOND, 0);
        today.set(Calendar.MILLISECOND, 0);

        Calendar then = Calendar.getInstance();
        then.setTimeInMillis(timestampMs);
        then.set(Calendar.HOUR_OF_DAY, 0);
        then.set(Calendar.MINUTE, 0);
        then.set(Calendar.SECOND, 0);
        then.set(Calendar.MILLISECOND, 0);

        int days = (int) Math.round((today.getTimeInMillis() - then.getTimeInMillis()) / 86400000.0);
        return Math.max(0, days);
    }

    public static Integer adjustRelativeDueDays(String rawDue, int daysElapsed) {
        if (rawDue == null || rawDue.isEmpty() || daysElapsed <= 0) return null;
        if (rawDue.contains("היום")) return -daysElapsed;
        if (rawDue.contains("מחר")) return 1 - daysElapsed;
        java.util.regex.Matcher m = java.util.regex.Pattern.compile("(\\d+)").matcher(rawDue);
        if (rawDue.contains("בעוד") && m.find()) {
            return Integer.parseInt(m.group(1)) - daysElapsed;
        }
        if (rawDue.contains("באיחור") && m.find()) {
            return -(Integer.parseInt(m.group(1)) + daysElapsed);
        }
        return null;
    }

    /** Short text for the side of a task row. */
    private static String formatDueForScreen(int days) {
        if (days < 0) return "באיחור";
        if (days == 0) return "היום";
        if (days == 1) return "מחר";
        return days + " ימים";
    }

    public static String formatDaysDiffLabel(int daysDiff) {
        if (daysDiff < 0) return "באיחור " + Math.abs(daysDiff) + " י׳";
        if (daysDiff == 0) return "היום!";
        if (daysDiff == 1) return "מחר";
        return "בעוד " + daysDiff + " י׳";
    }

    private static int resolveUrgencyForWatch(String dueText) {
        if (dueText == null || dueText.isEmpty()) return 0;
        if (dueText.contains("באיחור") || dueText.contains("היום")) return 2;
        if (dueText.contains("מחר")) return 1;
        java.util.regex.Matcher m = java.util.regex.Pattern.compile("(\\d+)").matcher(dueText);
        if (dueText.contains("בעוד") && m.find()) {
            try {
                int days = Integer.parseInt(m.group(1));
                if (days <= 0) return 2;
                if (days <= 3) return 1;
            } catch (Exception ignored) {}
        }
        return 0;
    }

    private static String formatCompactDueForWatch(String dueText) {
        if (dueText == null || dueText.trim().isEmpty()) return "בקרוב";
        String d = dueText.trim();
        if (d.contains("להגשה היום") || d.contains("היום")) return "היום!";
        if (d.contains("להגשה מחר") || d.contains("מחר")) return "מחר";
        if (d.contains("באיחור")) {
            java.util.regex.Matcher m = java.util.regex.Pattern.compile("(\\d+)").matcher(d);
            return m.find() ? ("באיחור " + m.group(1) + " י׳") : "באיחור!";
        }
        if (d.contains("בעוד")) {
            java.util.regex.Matcher m = java.util.regex.Pattern.compile("(\\d+)").matcher(d);
            if (m.find()) return "בעוד " + m.group(1) + " י׳";
        }
        if (d.contains("ללא תאריך")) return "פתוחה";
        return d;
    }

    public static String shortenCourseForWatch(String course) {
        if (course == null || course.trim().isEmpty()) return "";
        String c = course.trim();
        if (c.contains("משוואות דיפרנציאליות חלקיות") || c.contains("104228")) return "מד״ח מ׳";
        if (c.contains("מוצקים 2") || c.contains("034053")) return "מוצקים 2מ׳";
        if (c.contains("חישוב מדעי") || c.contains("חישוב הנדסי") || c.contains("034056")) return "חישוב הנדסי";
        if (c.contains("תרמודינמיקה 1") || c.contains("034035")) return "תרמו 1";
        if (c.contains("פיסיקה 2") || c.contains("114052")) return "פיסיקה 2";
        if (c.contains("יוגה") || c.contains("חינוך גופני") || c.contains("03940805")) return "יוגה";
        return c.length() > 14 ? c.substring(0, 13) + "…" : c;
    }

    public static boolean isCorruptedText(String s) {
        if (s == null || s.trim().isEmpty()) return false;
        return s.contains("?") && !s.matches(".*[\\u0590-\\u05FF].*");
    }
}
