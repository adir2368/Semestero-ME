package com.technion.semestero.wear;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.util.AttributeSet;
import android.view.View;

/** The ring around the next class. In the last hour before the class it empties, like the hand of a timer. */
public class CountdownRingView extends View {
    private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final float dp = getResources().getDisplayMetrics().density;
    private int minutesLeft = 0;
    private int color;

    public CountdownRingView(Context context, AttributeSet attrs) {
        super(context, attrs);
        paint.setStyle(Paint.Style.STROKE);
        paint.setStrokeCap(Paint.Cap.ROUND);
        paint.setStrokeWidth(5 * dp);
    }

    /** @param minutesLeft minutes until the class, or -1 when it is more than an hour away */
    public void show(int minutesLeft, int color) {
        this.color = color;
        this.minutesLeft = Math.max(0, Math.min(60, minutesLeft));
        invalidate();
    }

    @Override
    protected void onDraw(Canvas canvas) {
        float cx = getWidth() / 2f, cy = getHeight() / 2f, r = Math.min(cx, cy) - 5 * dp;
        paint.setColor(0xFF1E293B);
        canvas.drawCircle(cx, cy, r, paint);
        if (minutesLeft == 0) return;
        paint.setColor(color);
        canvas.drawArc(cx - r, cy - r, cx + r, cy + r, -90, minutesLeft * 6, false, paint);
    }
}
