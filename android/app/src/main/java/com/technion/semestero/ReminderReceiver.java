package com.technion.semestero;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** The time of a reminder, a tap on one of its buttons, and a restart or a clock change, after which the alarm must be set again. */
public class ReminderReceiver extends BroadcastReceiver {
    static final String ACTION_ALARM = "com.technion.semestero.REMINDER_ALARM";
    static final String ACTION_BUTTON = "com.technion.semestero.REMINDER_BUTTON";
    static final String ACTION_UNDO = "com.technion.semestero.REMINDER_UNDO";

    @Override
    public void onReceive(Context context, Intent intent) {
        String action = intent == null ? null : intent.getAction();
        if (ACTION_BUTTON.equals(action)) Reminders.onButton(context, intent.getStringExtra("item"), intent.getIntExtra("button", -1));
        else if (ACTION_UNDO.equals(action)) Reminders.onUndo(context, intent.getStringExtra("item"));
        else {
            PendingResult result = goAsync(); // the phone may wait a few seconds for the watch
            Reminders.fire(context.getApplicationContext(), () -> { if (result != null) result.finish(); });
        }
    }
}
