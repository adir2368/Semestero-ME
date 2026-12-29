package com.technion.semestero.wear;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * Wakes up for class reminders and for refreshing the tiles and the watch face. Android drops all alarms on a
 * restart, an app update or a clock change, so they are set again then.
 */
public class WearNotificationReceiver extends BroadcastReceiver {
    public static final String ACTION_TRIGGER_TEST = "com.technion.semestero.wear.TRIGGER_TEST_NOTIF";
    public static final String ACTION_BOUNDARY_REFRESH = "com.technion.semestero.wear.BOUNDARY_REFRESH";
    public static final String ACTION_CLASS_REMINDER = "com.technion.semestero.wear.CLASS_REMINDER";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || context == null) return;
        if (ACTION_TRIGGER_TEST.equals(intent.getAction())) {
            WearNotificationHelper.sendTestNotification(context);
            return;
        }
        if (WearAlarms.remindIfDue(context)) {
            PendingResult result = goAsync();
            WearAlarms.tellPhone(context, () -> { if (result != null) result.finish(); });
        }
        WearScheduleHelper.requestComplicationAndTileRefresh(context);
        WearAlarms.schedule(context);
    }
}
