package com.technion.semestero.wear;

import android.app.Activity;
import android.app.NotificationManager;
import android.content.Intent;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.widget.TextView;

/** The large class reminder. A tap opens the app; without a tap it closes by itself and stays as a notification. */
public class ReminderActivity extends Activity {
    private static final long CLOSE_AFTER_MS = 20000;
    private final Handler handler = new Handler(Looper.getMainLooper());

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_reminder);
        findViewById(R.id.reminder_root).setOnClickListener(v -> {
            getSystemService(NotificationManager.class).cancel(WearNotificationHelper.NOTIF_ID_CLASS);
            startActivity(new Intent(this, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            finish();
        });
        show(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        show(intent);
    }

    private void show(Intent intent) {
        setText(R.id.reminder_when, intent.getStringExtra("when"));
        setText(R.id.reminder_name, intent.getStringExtra("name"));
        ((TextView) findViewById(R.id.reminder_name)).setTextColor(CourseColors.text(intent.getIntExtra("color", 0), TileParts.WHITE));
        setText(R.id.reminder_room, intent.getStringExtra("room"));
        setText(R.id.reminder_start, intent.getStringExtra("start"));
        handler.removeCallbacksAndMessages(null);
        handler.postDelayed(this::finish, CLOSE_AFTER_MS);
    }

    private void setText(int id, String text) {
        TextView view = findViewById(id);
        view.setText(text);
        view.setVisibility(text == null || text.isEmpty() ? View.GONE : View.VISIBLE);
    }

    @Override
    protected void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        super.onDestroy();
    }
}
