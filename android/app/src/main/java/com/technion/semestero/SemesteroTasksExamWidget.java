package com.technion.semestero;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.widget.RemoteViews;

public class SemesteroTasksExamWidget extends AppWidgetProvider {

    public static final String PREFS_NAME = "SemesteroWidgetPrefs";
    public static final String ACTION_COMPLETE_TASK_1 = "com.technion.semestero.ACTION_COMPLETE_TASK_1";
    public static final String ACTION_COMPLETE_TASK_2 = "com.technion.semestero.ACTION_COMPLETE_TASK_2";

    @Override
    public void onReceive(Context context, Intent intent) {
        super.onReceive(context, intent);

        String action = intent != null ? intent.getAction() : null;
        if (ACTION_COMPLETE_TASK_1.equals(action)) {
            markTaskComplete(context, 1);
        } else if (ACTION_COMPLETE_TASK_2.equals(action)) {
            markTaskComplete(context, 2);
        }
    }

    private void markTaskComplete(Context context, int taskNum) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String taskIdKey = taskNum == 1 ? "task_1_id" : (taskNum == 2 ? "task_2_id" : "task_3_id");
        String doneKey = taskNum == 1 ? "task_1_done" : (taskNum == 2 ? "task_2_done" : "task_3_done");
        String taskId = prefs.getString(taskIdKey, "");

        boolean isDone = prefs.getBoolean(doneKey, false);
        boolean newDone = !isDone;

        if (newDone) {
            if (!taskId.isEmpty()) {
                String pending = prefs.getString("completed_from_widget_ids", "");
                String updatedPending = pending.isEmpty() ? taskId : pending + "," + taskId;
                prefs.edit()
                    .putString("completed_from_widget_ids", updatedPending)
                    .putBoolean(doneKey, true)
                    .apply();
            } else {
                prefs.edit().putBoolean(doneKey, true).apply();
            }
        } else {
            // Undo task completion toggle
            if (!taskId.isEmpty()) {
                String pending = prefs.getString("completed_from_widget_ids", "");
                String[] parts = pending.split(",");
                StringBuilder sb = new StringBuilder();
                for (String p : parts) {
                    if (!p.trim().isEmpty() && !p.equals(taskId)) {
                        if (sb.length() > 0) sb.append(",");
                        sb.append(p);
                    }
                }
                prefs.edit()
                    .putString("completed_from_widget_ids", sb.toString())
                    .putBoolean(doneKey, false)
                    .apply();
            } else {
                prefs.edit().putBoolean(doneKey, false).apply();
            }
        }

        if (!taskId.isEmpty()) {
            try {
                String existingJson = prefs.getString("all_tasks_json", "[]");
                org.json.JSONArray arr = new org.json.JSONArray(existingJson);
                boolean updatedJson = false;
                for (int i = 0; i < arr.length(); i++) {
                    org.json.JSONObject obj = arr.getJSONObject(i);
                    if (taskId.equals(obj.optString("id", ""))) {
                        obj.put("completed", newDone);
                        updatedJson = true;
                    }
                }
                if (updatedJson) {
                    prefs.edit().putString("all_tasks_json", arr.toString()).apply();
                }
            } catch (Exception ignored) {}
            MainActivity.triggerTasksSyncFromWear(taskId, newDone);
        }

        pushUpdate(context);
        WearSyncManager.syncAllToWatch(context);
    }

    /** A task was marked, or unmarked, on its notification. The widget and the watch show it before the app is opened. */
    static void showTaskDone(Context context, String taskId, boolean done) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        SharedPreferences.Editor editor = prefs.edit();
        for (int i = 1; i <= 3; i++) if (taskId.equals(prefs.getString("task_" + i + "_id", ""))) editor.putBoolean("task_" + i + "_done", done);
        try {
            org.json.JSONArray tasks = new org.json.JSONArray(prefs.getString("all_tasks_json", "[]"));
            for (int i = 0; i < tasks.length(); i++) if (taskId.equals(tasks.getJSONObject(i).optString("id"))) tasks.getJSONObject(i).put("completed", done);
            editor.putString("all_tasks_json", tasks.toString());
        } catch (org.json.JSONException ignored) {}
        editor.apply();
        pushUpdate(context);
        WearSyncManager.syncAllToWatch(context);
    }

    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        for (int appWidgetId : appWidgetIds) {
            updateAppWidget(context, appWidgetManager, appWidgetId);
        }
    }

    public static void updateAppWidget(Context context, AppWidgetManager appWidgetManager, int appWidgetId) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);

        String examDays = prefs.getString("exam_days", "--");
        String examTitle = prefs.getString("exam_title", "אין בחינות קרובות");
        String examSub = prefs.getString("exam_sub", "סמסטר חורף תשפ״ז");
        String task1 = prefs.getString("task_1", "אין משימות פתוחות 🎉");
        String task2 = prefs.getString("task_2", "");
        String tasksSummary = prefs.getString("tasks_summary", "הכל מעודכן!");
        boolean task1Done = prefs.getBoolean("task_1_done", false);
        boolean task2Done = prefs.getBoolean("task_2_done", false);

        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_tasks_exam);
        views.setTextViewText(R.id.widget_exam_huge_days, examDays);
        views.setTextViewText(R.id.widget_exam_title, examTitle);
        views.setTextViewText(R.id.widget_exam_sub, examSub);
        views.setTextViewText(R.id.widget_task_item_1, (task1 != null && !task1.isEmpty()) ? task1 : "אין משימות פתוחות 🎉");

        views.setTextViewText(R.id.btn_complete_task_1, task1Done ? "✓" : "○");
        views.setTextColor(R.id.btn_complete_task_1, task1Done ? android.graphics.Color.parseColor("#34d399") : android.graphics.Color.parseColor("#94a3b8"));

        if (task2 != null && !task2.trim().isEmpty()) {
            views.setTextViewText(R.id.widget_task_item_2, task2);
            views.setViewVisibility(R.id.widget_task_row_2, android.view.View.VISIBLE);
            views.setTextViewText(R.id.btn_complete_task_2, task2Done ? "✓" : "○");
            views.setTextColor(R.id.btn_complete_task_2, task2Done ? android.graphics.Color.parseColor("#34d399") : android.graphics.Color.parseColor("#94a3b8"));
        } else {
            views.setViewVisibility(R.id.widget_task_row_2, android.view.View.GONE);
        }
        views.setTextViewText(R.id.widget_tasks_count_summary, tasksSummary);

        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.M) {
            flags |= PendingIntent.FLAG_IMMUTABLE;
        }

        // Tap root to open Tasks tab
        Intent openTasksIntent = new Intent(context, MainActivity.class);
        openTasksIntent.setAction(Intent.ACTION_VIEW);
        openTasksIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        openTasksIntent.putExtra("target_tab", "tasks");
        PendingIntent pendingOpenTasks = PendingIntent.getActivity(context, 102, openTasksIntent, flags);
        views.setOnClickPendingIntent(R.id.widget_tasks_root, pendingOpenTasks);

        // Tap "+ הוסף משימה" to open app directly into Add Task modal
        Intent addTaskIntent = new Intent(context, MainActivity.class);
        addTaskIntent.setAction(Intent.ACTION_VIEW);
        addTaskIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        addTaskIntent.putExtra("target_tab", "tasks");
        addTaskIntent.putExtra("widget_action", "add_task");
        PendingIntent pendingAddTask = PendingIntent.getActivity(context, 103, addTaskIntent, flags);
        views.setOnClickPendingIntent(R.id.btn_widget_add_task, pendingAddTask);

        // Tap checkmark 1 to complete task 1 directly from home screen
        Intent complete1Intent = new Intent(context, SemesteroTasksExamWidget.class);
        complete1Intent.setAction(ACTION_COMPLETE_TASK_1);
        PendingIntent pendingComplete1 = PendingIntent.getBroadcast(context, 104, complete1Intent, flags);
        views.setOnClickPendingIntent(R.id.btn_complete_task_1, pendingComplete1);

        // Tap checkmark 2 to complete task 2 directly from home screen
        Intent complete2Intent = new Intent(context, SemesteroTasksExamWidget.class);
        complete2Intent.setAction(ACTION_COMPLETE_TASK_2);
        PendingIntent pendingComplete2 = PendingIntent.getBroadcast(context, 105, complete2Intent, flags);
        views.setOnClickPendingIntent(R.id.btn_complete_task_2, pendingComplete2);

        appWidgetManager.updateAppWidget(appWidgetId, views);
    }

    public static void pushUpdate(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        ComponentName component = new ComponentName(context, SemesteroTasksExamWidget.class);
        int[] ids = manager.getAppWidgetIds(component);
        if (ids != null && ids.length > 0) {
            for (int id : ids) {
                updateAppWidget(context, manager, id);
            }
        }
    }
}
