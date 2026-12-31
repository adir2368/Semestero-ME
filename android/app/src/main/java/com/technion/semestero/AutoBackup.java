package com.technion.semestero;

import android.app.backup.BackupManager;
import android.content.Context;
import android.util.Log;

/**
 * Thin Android wrapper around AutoBackupStore.
 * Notifies Android's BackupManager whenever the allowlisted snapshot changes or is cleared.
 */
final class AutoBackup {
    private static final String TAG = "AutoBackup";

    private AutoBackup() {}

    static boolean write(Context context, String json) {
        if (context == null) return false;
        boolean changed = AutoBackupStore.write(context.getFilesDir(), json);
        if (changed) notifyBackupManager(context);
        return changed;
    }

    static long savedAt(Context context) {
        if (context == null) return 0L;
        return AutoBackupStore.peekSavedAt(context.getFilesDir());
    }

    static String read(Context context) {
        if (context == null) return "";
        return AutoBackupStore.read(context.getFilesDir());
    }

    static void clear(Context context) {
        if (context == null) return;
        if (AutoBackupStore.clear(context.getFilesDir())) {
            notifyBackupManager(context);
        }
    }

    private static void notifyBackupManager(Context context) {
        try {
            BackupManager.dataChanged(context.getPackageName());
        } catch (Exception e) {
            Log.w(TAG, "BackupManager.dataChanged failed: " + e.getMessage());
        }
    }
}
