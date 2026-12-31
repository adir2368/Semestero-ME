package com.technion.semestero;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Bundle;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private static MainActivity instance;
    private long lastRootBackPressMs = 0L;
    private boolean webViewConfigured = false;
    private final PenButton penButton = new PenButton();
    private Runnable afterCalendarQuestion;
    private final androidx.activity.result.ActivityResultLauncher<String[]> calendarQuestion = registerForActivityResult(
        new androidx.activity.result.contract.ActivityResultContracts.RequestMultiplePermissions(), answer -> {
            Runnable next = afterCalendarQuestion; afterCalendarQuestion = null;
            if (next != null) next.run();
        });

    public static MainActivity getInstance() {
        return instance;
    }

    public static boolean isAllowedExternalUrl(String url) {
        if (url == null) return false;
        String trimmed = url.trim().toLowerCase(java.util.Locale.ROOT);
        return trimmed.startsWith("https://") || trimmed.startsWith("http://") || trimmed.startsWith("mailto:");
    }

    public static void triggerTasksSyncFromWear(String taskId, boolean isDone) {
        if (instance != null && instance.getBridge() != null && instance.getBridge().getWebView() != null) {
            final String quotedTaskId = org.json.JSONObject.quote(taskId != null ? taskId : "");
            instance.runOnUiThread(() -> {
                try {
                    String js = "(function() { " +
                        "if (typeof window.markTaskCompletedById === 'function') { " +
                        "  window.markTaskCompletedById(" + quotedTaskId + ", " + isDone + "); " +
                        "} else if (typeof gameState !== 'undefined') { " +
                        "  var modified = false; " +
                        "  Object.values(gameState.courses || {}).forEach(function(c) { " +
                        "    (c.tasks || []).forEach(function(t) { " +
                        "      if (t.id === " + quotedTaskId + ") { t.completed = " + isDone + "; t.status = " + (isDone ? "'done'" : "'todo'") + "; modified = true; } " +
                        "    }); " +
                        "  }); " +
                        "  if (modified) { " +
                        "    if (typeof saveState === 'function') saveState(); " +
                        "    if (typeof syncNativeAndroidWidgets === 'function') syncNativeAndroidWidgets(); " +
                        "  } " +
                        "} " +
                        "})();";
                    instance.getBridge().getWebView().evaluateJavascript(js, null);
                } catch (Exception ignored) {}
            });
        }
    }

    /** An answer on a notification can now be saved. When the app is closed, the page finds it at the next start. */
    static void remindersChanged() {
        MainActivity activity = instance;
        if (activity == null || activity.getBridge() == null || activity.getBridge().getWebView() == null) return;
        activity.getBridge().getWebView().evaluateJavascript("window.PhoneReminders && window.PhoneReminders.changed()", null);
    }

    public static void requestWidgetRefreshFromWear() {
        if (instance != null && instance.getBridge() != null && instance.getBridge().getWebView() != null) {
            instance.runOnUiThread(() -> {
                try {
                    String js = "(function(){ " +
                        "if (typeof syncNativeAndroidWidgets === 'function') syncNativeAndroidWidgets(); " +
                        "if (window.AuthSync && typeof window.AuthSync.pullLatestStateFromCloud === 'function' && window.AuthSync.isLoggedIn && window.AuthSync.isLoggedIn()) { " +
                        "  var now = Date.now(); " +
                        "  if (!window._lastWearCloudPullAt || (now - window._lastWearCloudPullAt) >= 8000) { " +
                        "    window._lastWearCloudPullAt = now; " +
                        "    Promise.resolve(window.AuthSync.pullLatestStateFromCloud(false)).then(function(){ " +
                        "      if (typeof syncNativeAndroidWidgets === 'function') syncNativeAndroidWidgets(); " +
                        "    }).catch(function(){}); " +
                        "  } " +
                        "} " +
                        "})();";
                    instance.getBridge().getWebView().evaluateJavascript(js, null);
                } catch (Exception ignored) {}
            });
        }
    }
    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        instance = this;
        
        if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.LOLLIPOP) {
            android.view.Window window = getWindow();
            window.addFlags(android.view.WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
            window.clearFlags(android.view.WindowManager.LayoutParams.FLAG_TRANSLUCENT_STATUS);
            window.setStatusBarColor(android.graphics.Color.parseColor("#020617"));
            window.setNavigationBarColor(android.graphics.Color.parseColor("#020617"));
            window.setBackgroundDrawable(new android.graphics.drawable.ColorDrawable(android.graphics.Color.parseColor("#07080d")));
            if (window.getDecorView() != null) {
                window.getDecorView().setBackgroundColor(android.graphics.Color.parseColor("#07080d"));
            }
        }

        configureWebView();
        handleWidgetIntent(getIntent());
        WearSyncManager.syncAllToWatch(this);

        getOnBackPressedDispatcher().addCallback(this, new androidx.activity.OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                handleAppBackNavigation();
            }
        });
    }

    @Override
    public boolean dispatchTouchEvent(android.view.MotionEvent event) {
        android.view.MotionEvent plain = penButton.read(event);
        boolean used = super.dispatchTouchEvent(plain);
        if (plain != event) plain.recycle();
        return used;
    }

    @Override
    public boolean dispatchKeyEvent(android.view.KeyEvent event) {
        String movement = PenButton.movementOf(event);
        if (movement == null || getBridge() == null || getBridge().getWebView() == null) return super.dispatchKeyEvent(event);
        if (event.getAction() == android.view.KeyEvent.ACTION_DOWN && event.getRepeatCount() == 0) {
            getBridge().getWebView().evaluateJavascript("window.SemesteroPenNotes && window.SemesteroPenNotes.movement('" + movement + "')", null);
        }
        return true;
    }

    private void handleAppBackNavigation() {
        if (getBridge() != null && getBridge().getWebView() != null) {
            WebView webView = getBridge().getWebView();
            webView.evaluateJavascript(
                "(function(){ try { return (typeof window.handleMobileBackAction === 'function') ? Boolean(window.handleMobileBackAction()) : false; } catch(e) { return false; } })()",
                result -> {
                    if ("true".equals(result)) {
                        lastRootBackPressMs = 0L;
                        return;
                    }
                    long now = android.os.SystemClock.elapsedRealtime();
                    long elapsed = now - lastRootBackPressMs;
                    if (lastRootBackPressMs > 0L && elapsed >= 250L && elapsed <= 2200L) {
                        moveTaskToBack(true);
                    } else if (elapsed >= 250L || lastRootBackPressMs == 0L) {
                        lastRootBackPressMs = now;
                        android.widget.Toast.makeText(
                            MainActivity.this,
                            "לחץ שוב ליציאה מהאפליקציה",
                            android.widget.Toast.LENGTH_SHORT
                        ).show();
                    }
                }
            );
        } else {
            moveTaskToBack(true);
        }
    }

    @Override
    public void onDestroy() {
        if (instance == this) instance = null;
        super.onDestroy();
    }

    @Override
    public void onStart() {
        super.onStart();
        configureWebView();
        handleWidgetIntent(getIntent());
        WearSyncManager.syncAllToWatch(this);
    }

    @Override
    public void onResume() {
        super.onResume();
        if (getBridge() != null && getBridge().getWebView() != null) {
            getBridge().getWebView().postDelayed(MainActivity::requestWidgetRefreshFromWear, 600);
        }
    }

    @Override
    public void onNewIntent(android.content.Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleWidgetIntent(intent);
    }

    private void handleWidgetIntent(android.content.Intent intent) {
        if (intent != null) {
            String action = intent.getStringExtra("widget_action");
            String tab = intent.getStringExtra("target_tab");
            String filter = intent.getStringExtra("filter");
            boolean pomodoroActive = intent.getBooleanExtra("pomodoro_active", false);
            String tabId = null;
            if ("timetable".equals(tab)) tabId = "timetable";
            else if ("tasks".equals(tab)) tabId = "tasks";
            else if ("calendar".equals(tab) || "runway".equals(tab)) tabId = "calendar";
            else if ("curriculum".equals(tab) || "flowchart".equals(tab)) tabId = "curriculum";
            else if ("planner".equals(tab)) tabId = "planner";
            else if ("settings".equals(tab)) tabId = "settings";

            // Consume extras immediately so background onStart() does not replay stale widget jumps
            intent.removeExtra("widget_action");
            intent.removeExtra("target_tab");
            intent.removeExtra("filter");
            intent.removeExtra("pomodoro_active");

            final String resolvedTabId = tabId;
            if (getBridge() != null && getBridge().getWebView() != null) {
                getBridge().getWebView().postDelayed(() -> {
                    if ("add_task".equals(action)) {
                        getBridge().getWebView().evaluateJavascript(
                            "if (typeof window.setActiveMainTab === 'function') { window.setActiveMainTab('tasks'); } if (typeof window.openAddCustomTaskModal === 'function') { window.openAddCustomTaskModal('', 'course'); }",
                            null
                        );
                    } else if ("miluim".equals(filter)) {
                        getBridge().getWebView().evaluateJavascript(
                            "if (typeof window.setActiveMainTab === 'function') { window.setActiveMainTab('tasks'); } setTimeout(() => { const pill = document.querySelector('.organit-pill[data-category=\"miluim\"]'); if (pill) pill.click(); }, 150);",
                            null
                        );
                    } else if (pomodoroActive) {
                        getBridge().getWebView().evaluateJavascript(
                            "if (typeof window.setActiveMainTab === 'function') { window.setActiveMainTab('tasks'); }",
                            null
                        );
                    } else if (resolvedTabId != null) {
                        getBridge().getWebView().evaluateJavascript(
                            "if (typeof window.setActiveMainTab === 'function') { window.setActiveMainTab('" + resolvedTabId + "'); }",
                            null
                        );
                    }
                }, 450);
            }
        }
    }

    private void configureWebView() {
        if (getBridge() != null && getBridge().getWebView() != null) {
            WebView webView = getBridge().getWebView();
            WebSettings settings = webView.getSettings();
            settings.setTextZoom(100);
            webView.setBackgroundColor(android.graphics.Color.parseColor("#020617"));
            if (webView.getParent() instanceof android.view.View) {
                ((android.view.View) webView.getParent()).setBackgroundColor(android.graphics.Color.parseColor("#07080d"));
            }
            if (webViewConfigured) return;
            webViewConfigured = true;
            webView.addJavascriptInterface(new SemesteroWidgetBridge(this), "SemesteroWidgetBridge");
            webView.addJavascriptInterface(penButton, "SemesteroPenButton");

            webView.setDownloadListener((url, userAgent, contentDisposition, mimetype, contentLength) -> {
                if (!isAllowedExternalUrl(url)) {
                    android.util.Log.w("SemesteroWebView", "Blocked non-http/mailto download URL");
                    return;
                }
                try {
                    android.content.Intent intent = new android.content.Intent(android.content.Intent.ACTION_VIEW);
                    intent.setData(android.net.Uri.parse(url.trim()));
                    intent.addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(intent);
                } catch (Exception e) {
                    android.util.Log.e("SemesteroWebView", "Download listener error: " + e.getMessage());
                }
            });
        }
    }

    public static class SemesteroWidgetBridge {
        private final Context context;

        public SemesteroWidgetBridge(Context context) {
            this.context = context;
        }

        @JavascriptInterface
        public void openExternalUrl(String url) {
            if (!isAllowedExternalUrl(url)) {
                android.util.Log.w("SemesteroBridge", "Blocked external URL with disallowed scheme");
                return;
            }
            try {
                android.content.Intent intent = new android.content.Intent(android.content.Intent.ACTION_VIEW);
                intent.setData(android.net.Uri.parse(url.trim()));
                intent.addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK);
                context.startActivity(intent);
            } catch (Exception e) {
                android.util.Log.e("SemesteroBridge", "Error opening external URL: " + e.getMessage());
            }
        }

        @JavascriptInterface
        public String getNativeApkVersion() {
            try {
                android.content.pm.PackageInfo pInfo = context.getPackageManager().getPackageInfo(context.getPackageName(), 0);
                return pInfo != null && pInfo.versionName != null ? pInfo.versionName : "0.0.0";
            } catch (Exception e) {
                return "0.0.0";
            }
        }

        @JavascriptInterface
        public String getNativePackageName() {
            try {
                String pkg = context.getPackageName();
                return pkg != null ? pkg : "";
            } catch (Exception e) {
                return "";
            }
        }

        @JavascriptInterface
        public boolean isTabletEdition() {
            try {
                String pkg = context.getPackageName();
                return pkg != null && pkg.endsWith(".tablet");
            } catch (Exception e) {
                return false;
            }
        }

        // The strength (1-255) counts only on phones whose motor supports it
        @JavascriptInterface
        public void vibrateSwipe(int ms, int strength) {
            android.os.Vibrator vibrator = (android.os.Vibrator) context.getSystemService(Context.VIBRATOR_SERVICE);
            if (vibrator == null || !vibrator.hasVibrator()) return;
            long length = Math.max(1, Math.min(60, ms));
            if (android.os.Build.VERSION.SDK_INT < android.os.Build.VERSION_CODES.O) {
                vibrator.vibrate(length);
                return;
            }
            int amplitude = vibrator.hasAmplitudeControl() ? Math.max(1, Math.min(255, strength)) : android.os.VibrationEffect.DEFAULT_AMPLITUDE;
            vibrator.vibrate(android.os.VibrationEffect.createOneShot(length, amplitude));
        }

        // Wi-Fi sync with the computer (wifi_sync.js). The work runs in the background; when it is done the page is told, and reads
        // the result once with wifiTake. An empty line only asks for the greeting; an empty host searches the whole Wi-Fi.
        // Shared, because Android can make a new screen, with a new bridge, while the app runs.
        private static final java.util.Map<String, String> wifiResults = new java.util.concurrent.ConcurrentHashMap<>();

        private static boolean isRequestId(String id) { return id != null && id.matches("[a-z0-9]{1,40}"); }

        // Tells a page script that the result of its request can be read
        private static void tellPage(String script, String id) {
            MainActivity activity = instance;
            if (activity == null) return;
            activity.runOnUiThread(() -> {
                if (activity.getBridge() != null && activity.getBridge().getWebView() != null) {
                    activity.getBridge().getWebView().evaluateJavascript("window." + script + " && window." + script + ".nativeDone('" + id + "')", null);
                }
            });
        }

        @JavascriptInterface
        public void wifiAsk(String id, String host, String line) {
            if (!isRequestId(id)) return;
            new Thread(() -> {
                String result;
                try {
                    result = host == null || host.isEmpty() ? WifiSync.find(context) : WifiSync.ask(context, host, line == null ? "" : line);
                } catch (Exception e) {
                    result = "";
                }
                wifiResults.put(id, result);
                tellPage("WifiSync", id);
            }, "wifi-sync").start();
        }

        @JavascriptInterface
        public String wifiTake(String id) {
            String result = id == null ? null : wifiResults.remove(id);
            return result == null ? "" : result;
        }

        // Another phone or tablet can sync with this one. Its lines reach the page the same way, with ids that start with "in",
        // and the page answers with wifiReply. An empty line asks for the greeting.
        private static final WifiListener wifiListener = new WifiListener(wifiResults, id -> tellPage("WifiSync", id));
        private static final java.util.concurrent.ExecutorService wifiSwitch = java.util.concurrent.Executors.newSingleThreadExecutor(); // on and off, in order

        @JavascriptInterface
        public void wifiListen(boolean on) {
            wifiSwitch.execute(() -> {
                try {
                    if (on) wifiListener.start(WifiSync.ownAddress(context), WifiSync.PORT);
                    else wifiListener.stop();
                } catch (Exception e) {
                    wifiListener.stop(); // no Wi-Fi now; the page asks again every two minutes
                }
            });
        }

        @JavascriptInterface
        public void wifiReply(String id, String line) { wifiListener.reply(id, line); }

        // The student's Google calendar (phone_calendar.js), read back the same way with calendarTake.
        // Turning it on or off needs access to the calendar, so Android asks the student first.
        private final java.util.Map<String, String> calendarResults = new java.util.concurrent.ConcurrentHashMap<>();

        @JavascriptInterface
        public void calendarAsk(String id, String action, String json) {
            if (!isRequestId(id) || action == null) return;
            Runnable work = () -> new Thread(() -> {
                calendarResults.put(id, CalendarSync.run(context, action, json));
                tellPage("PhoneCalendar", id);
            }, "calendar-sync").start();
            MainActivity activity = instance;
            if (activity == null || CalendarSync.allowed(context) || !(action.equals("on") || action.equals("off"))) { work.run(); return; }
            activity.runOnUiThread(() -> { activity.afterCalendarQuestion = work; activity.calendarQuestion.launch(CalendarSync.PERMISSIONS); });
        }

        @JavascriptInterface
        public String calendarTake(String id) {
            String result = id == null ? null : calendarResults.remove(id);
            return result == null ? "" : result;
        }

        // After two refusals Android no longer asks, and only its own settings can allow it
        @JavascriptInterface
        public void openAppPermissions() {
            android.content.Intent intent = new android.content.Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS, android.net.Uri.fromParts("package", context.getPackageName(), null));
            intent.addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(intent);
        }

        // Android Auto Backup snapshot (AutoBackup.java, android_backup.js)
        @JavascriptInterface
        public String autoBackupSavedAt() { return String.valueOf(AutoBackup.savedAt(context.getApplicationContext())); }

        @JavascriptInterface
        public String autoBackupRead() { return AutoBackup.read(context.getApplicationContext()); }

        @JavascriptInterface
        public boolean autoBackupWrite(String json) { return AutoBackup.write(context.getApplicationContext(), json); }

        @JavascriptInterface
        public void autoBackupClear() { AutoBackup.clear(context.getApplicationContext()); }

        // Reminders that work while the app is closed (phone_reminders.js, Reminders.java)
        @JavascriptInterface
        public void remindersPlan(String json) { Reminders.setPlan(context.getApplicationContext(), json); }

        @JavascriptInterface
        public String remindersMarks() { return Reminders.marks(context); }

        @JavascriptInterface
        public void remindersMarksSaved(String idsJson) { Reminders.marksSaved(context, idsJson); }

        @JavascriptInterface
        public void remindersTest(String itemsJson) { Reminders.test(context, itemsJson); }

        @JavascriptInterface
        public void syncAllToWatch() {
            WearSyncManager.syncAllToWatch(context);
        }
        @JavascriptInterface
        public void sendTestNotificationToWatch(String title, String message) {
            WearSyncManager.sendTestNotificationToWatch(context, title, message);
        }


        @JavascriptInterface
        public void updateWatchSource(String account, String changedAt) {
            WearSyncManager.setSource(context, account, changedAt.matches("\\d{1,18}") ? Long.parseLong(changedAt) : 0L);
        }

        @JavascriptInterface
        public void updateClassWidget(String title, String time, String details, String lecturer, String status, int totalClasses, String classesJson) {
            SharedPreferences prefs = context.getSharedPreferences(SemesteroNextClassWidget.PREFS_NAME, Context.MODE_PRIVATE);
            int safeTotal = Math.max(1, totalClasses);
            int clampedIndex = Math.max(0, Math.min(prefs.getInt("class_index", 0), safeTotal - 1));
            prefs.edit()
                .putString("class_title", title)
                .putString("class_time", time)
                .putString("class_details", details)
                .putString("class_lecturer", lecturer)
                .putString("class_status", status)
                .putInt("all_classes_count", safeTotal)
                .putInt("class_index", clampedIndex)
                .putString("all_classes_json", classesJson != null ? classesJson : "")
                .apply();

            SemesteroNextClassWidget.pushUpdate(context);
            WearSyncManager.syncClassToWatch(context, title, time, details, lecturer, status);
        }

        @JavascriptInterface
        public void updateTasksWidget(String examDays, String examTitle, String examSub, String task1, String task1Id, String task2, String task2Id, String tasksSummary) {
            updateTasksWidget(examDays, examTitle, examSub, task1, task1Id, task2, task2Id, tasksSummary, "[]");
        }

        @JavascriptInterface
        public void updateTasksWidget(String examDays, String examTitle, String examSub, String task1, String task1Id, String task2, String task2Id, String tasksSummary, String allTasksJson) {
            SharedPreferences prefs = context.getSharedPreferences(SemesteroTasksExamWidget.PREFS_NAME, Context.MODE_PRIVATE);
            SharedPreferences.Editor editor = prefs.edit()
                .putString("exam_days", examDays)
                .putString("exam_title", examTitle)
                .putString("exam_sub", examSub)
                .putString("task_1", task1)
                .putString("task_1_id", task1Id != null ? task1Id : "")
                .putBoolean("task_1_done", false)
                .putString("task_2", task2)
                .putString("task_2_id", task2Id != null ? task2Id : "")
                .putBoolean("task_2_done", false)
                .putString("tasks_summary", tasksSummary)
                .putString("all_tasks_json", (allTasksJson != null && !allTasksJson.trim().isEmpty()) ? allTasksJson : "[]");

            try {
                org.json.JSONArray arr = new org.json.JSONArray(allTasksJson);
                if (arr.length() > 2) {
                    org.json.JSONObject o3 = arr.getJSONObject(2);
                    String t3Course = o3.optString("course", "");
                    String t3Title = o3.optString("title", "");
                    String fullT3 = (!t3Course.isEmpty() && !t3Title.startsWith("[")) ? ("\uD83D\uDCCC [" + t3Course + "] " + t3Title) : t3Title;
                    editor.putString("task_3", fullT3);
                    editor.putString("task_3_id", o3.optString("id", ""));
                    editor.putBoolean("task_3_done", false);
                } else {
                    editor.putString("task_3", "");
                    editor.putString("task_3_id", "");
                    editor.putBoolean("task_3_done", false);
                }
            } catch (Exception ignored) {
                editor.putString("task_3", "");
                editor.putString("task_3_id", "");
                editor.putBoolean("task_3_done", false);
            }
            editor.apply();

            SemesteroTasksExamWidget.pushUpdate(context);
            WearSyncManager.markDataFresh(context);
            WearSyncManager.syncTasksToWatch(context, examDays + " - " + examTitle, tasksSummary, allTasksJson);
        }

        @JavascriptInterface
        public String getPendingCompletedTaskIds() {
            SharedPreferences prefs = context.getSharedPreferences(SemesteroTasksExamWidget.PREFS_NAME, Context.MODE_PRIVATE);
            String completed = prefs.getString("completed_from_widget_ids", "");
            if (!completed.isEmpty()) {
                prefs.edit().remove("completed_from_widget_ids").apply();
            }
            return completed;
        }

        @JavascriptInterface
        public int getPendingMiluimDays() {
            SharedPreferences prefs = context.getSharedPreferences(SemesteroMiluimWidget.PREFS_NAME, Context.MODE_PRIVATE);
            int days = prefs.getInt("pending_miluim_days_sync", -1);
            if (days >= 0) {
                prefs.edit().remove("pending_miluim_days_sync").apply();
            }
            return days;
        }

        @JavascriptInterface
        public void updateMiluimWidget(String days, String badge, String right1, String right2, String right3) {
            SharedPreferences prefs = context.getSharedPreferences(SemesteroMiluimWidget.PREFS_NAME, Context.MODE_PRIVATE);
            prefs.edit()
                .putString("miluim_days", days)
                .putString("miluim_badge", badge)
                .putString("miluim_right_1", right1)
                .putString("miluim_right_2", right2)
                .putString("miluim_right_3", right3)
                .apply();
            SemesteroMiluimWidget.pushUpdate(context);
        }

        @JavascriptInterface
        public void updateScheduleWidget(String totalHours, String sun, String mon, String tue, String wed, String thu) {
            updateScheduleWidget(totalHours, sun, mon, tue, wed, thu, "[]");
        }

        @JavascriptInterface
        public void updateScheduleWidget(String totalHours, String sun, String mon, String tue, String wed, String thu, String fullTimetableJson) {
            SharedPreferences prefs = context.getSharedPreferences(SemesteroScheduleWidget.PREFS_NAME, Context.MODE_PRIVATE);
            SharedPreferences.Editor editor = prefs.edit()
                .putString("sched_total_hours", totalHours)
                .putString("sched_sun", sun)
                .putString("sched_mon", mon)
                .putString("sched_tue", tue)
                .putString("sched_wed", wed)
                .putString("sched_thu", thu);
            if (fullTimetableJson != null && !fullTimetableJson.trim().isEmpty() && !fullTimetableJson.equals("[]")) {
                editor.putString("full_timetable_json", fullTimetableJson);
            }
            WearSyncManager.markDataFresh(context);
            editor.apply();
            SemesteroScheduleWidget.pushUpdate(context);
            WearSyncManager.syncAllToWatch(context);
        }

        @JavascriptInterface
        public void updateFinalsGpaWidget(String gpaCurrent, String gpaTarget, String badge, String examDays, String examName, String examCourse) {
            SharedPreferences prefs = context.getSharedPreferences(SemesteroFinalsGpaWidget.PREFS_NAME, Context.MODE_PRIVATE);
            prefs.edit()
                .putString("gpa_current", gpaCurrent)
                .putString("gpa_target", gpaTarget)
                .putString("gpa_badge", badge)
                .putString("finals_exam_days", examDays)
                .putString("finals_exam_name", examName)
                .putString("finals_exam_course", examCourse)
                .apply();
            SemesteroFinalsGpaWidget.pushUpdate(context);
            WearSyncManager.syncGpaToWatch(context, gpaCurrent, badge);
        }

        @JavascriptInterface
        public void updatePomodoroWidget(String time, String mode, String task, String goal, boolean isRunning) {
            SharedPreferences prefs = context.getSharedPreferences(SemesteroPomodoroWidget.PREFS_NAME, Context.MODE_PRIVATE);
            prefs.edit()
                .putString("pomodoro_time", time)
                .putString("pomodoro_mode", mode)
                .putString("pomodoro_task", task)
                .putString("pomodoro_goal", goal)
                .putBoolean("pomodoro_running", isRunning)
                .apply();
            SemesteroPomodoroWidget.pushUpdate(context);
        }

        @JavascriptInterface
        public void clearWidgetData() {
            SharedPreferences prefs = context.getSharedPreferences(SemesteroNextClassWidget.PREFS_NAME, Context.MODE_PRIVATE);
            prefs.edit().clear().apply();
            WearSyncManager.setSource(context, "", 0L);
            Reminders.setPlan(context.getApplicationContext(), "{}");
            refreshAllWidgets();
            WearSyncManager.syncAllToWatch(context);
        }

        @JavascriptInterface
        public void updateLaunchpadCheeseForkUrl(String url) {
            SharedPreferences prefs = context.getSharedPreferences(SemesteroLaunchpadWidget.PREFS_NAME, Context.MODE_PRIVATE);
            String safeUrl = (url != null && url.trim().startsWith("http")) ? url.trim() : "https://cheesefork.cf/";
            prefs.edit().putString("launchpad_cheesefork_url", safeUrl).apply();
            SemesteroLaunchpadWidget.pushUpdate(context);
        }

        @JavascriptInterface
        public void refreshAllWidgets() {
            SemesteroNextClassWidget.pushUpdate(context);
            SemesteroTasksExamWidget.pushUpdate(context);
            SemesteroLaunchpadWidget.pushUpdate(context);
            SemesteroMiluimWidget.pushUpdate(context);
            SemesteroScheduleWidget.pushUpdate(context);
            SemesteroFinalsGpaWidget.pushUpdate(context);
            SemesteroPomodoroWidget.pushUpdate(context);
        }

        @JavascriptInterface
        public String fetchMoodleIcs(String targetUrl) {
            String trimmedUrl = targetUrl != null ? targetUrl.trim() : "";
            if (!trimmedUrl.matches("(?i)^https://moodle\\d*\\.technion\\.ac\\.il/calendar/export_execute\\.php.*")) {
                return "ERROR: Only Technion Moodle ICS URLs are allowed";
            }
            java.net.HttpURLConnection conn = null;
            java.io.BufferedReader reader = null;
            try {
                java.net.URL url = new java.net.URL(trimmedUrl);
                conn = (java.net.HttpURLConnection) url.openConnection();
                conn.setRequestMethod("GET");
                conn.setConnectTimeout(15000);
                conn.setReadTimeout(20000);
                conn.setRequestProperty("Accept", "text/calendar, text/plain, */*");
                conn.setRequestProperty("User-Agent", "SemesteroME-Android/3.2.1");
                conn.setInstanceFollowRedirects(true);
                int code = conn.getResponseCode();
                if (code >= 200 && code < 300) {
                    reader = new java.io.BufferedReader(new java.io.InputStreamReader(conn.getInputStream(), java.nio.charset.StandardCharsets.UTF_8));
                    StringBuilder sb = new StringBuilder();
                    String line;
                    while ((line = reader.readLine()) != null) {
                        sb.append(line).append("\n");
                    }
                    return sb.toString();
                } else {
                    return "ERROR: HTTP " + code;
                }
            } catch (Exception e) {
                return "ERROR: " + e.getMessage();
            } finally {
                if (reader != null) {
                    try { reader.close(); } catch (Exception ignored) {}
                }
                if (conn != null) {
                    try { conn.disconnect(); } catch (Exception ignored) {}
                }
            }
        }
    }
}
