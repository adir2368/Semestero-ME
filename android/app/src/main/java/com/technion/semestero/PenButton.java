package com.technion.semestero;

import android.view.KeyEvent;
import android.view.MotionEvent;
import android.webkit.JavascriptInterface;

/**
 * The pen's side button, for the handwritten notes in the book reader (pen_notes.js).
 * Android's browser engine keeps a pen stroke with the held button for selecting text, and the page never sees it. So the
 * stroke is passed on as one without the button, and the page asks here whether the button was held.
 */
public final class PenButton {
    private static final int BUTTONS = MotionEvent.BUTTON_STYLUS_PRIMARY | MotionEvent.BUTTON_STYLUS_SECONDARY | MotionEvent.BUTTON_SECONDARY;
    private volatile boolean held;

    /** Called for every touch before the page gets it. */
    public MotionEvent read(MotionEvent e) {
        int tool = e.getToolType(0);
        if (tool != MotionEvent.TOOL_TYPE_STYLUS && tool != MotionEvent.TOOL_TYPE_ERASER) return e;
        int action = plainAction(e.getAction());
        boolean pressed = (e.getButtonState() & BUTTONS) != 0 || tool == MotionEvent.TOOL_TYPE_ERASER || action != e.getAction();
        if (action == MotionEvent.ACTION_DOWN) held = pressed;
        else if (pressed) held = true; // pressed in the middle of a stroke: the rest of it counts
        return pressed ? withoutButton(e, action) : e;
    }

    /** Samsung sends the pen's movements in the air as these keys, see res/xml/pen_actions.xml. Null for any other key. */
    public static String movementOf(KeyEvent e) {
        switch (e.getKeyCode()) {
            case KeyEvent.KEYCODE_F7: return "single";
            case KeyEvent.KEYCODE_F8: return "double";
            case KeyEvent.KEYCODE_F9: return "left";
            case KeyEvent.KEYCODE_F10: return "right";
            case KeyEvent.KEYCODE_F11: return "up";
            case KeyEvent.KEYCODE_F5: return "down";
            case KeyEvent.KEYCODE_F12: return "circle"; // clockwise
            case KeyEvent.KEYCODE_F6: return "pick"; // the other way
            default: return null;
        }
    }

    // Some Samsung devices report a stroke with the held button as actions 211 to 214
    private static int plainAction(int action) {
        switch (action) {
            case 211: return MotionEvent.ACTION_DOWN;
            case 212: return MotionEvent.ACTION_UP;
            case 213: return MotionEvent.ACTION_MOVE;
            case 214: return MotionEvent.ACTION_CANCEL;
            default: return action;
        }
    }

    private static MotionEvent withoutButton(MotionEvent e, int action) {
        int count = e.getPointerCount();
        int history = e.getHistorySize();
        MotionEvent.PointerProperties[] pointers = new MotionEvent.PointerProperties[count];
        for (int i = 0; i < count; i++) {
            pointers[i] = new MotionEvent.PointerProperties();
            e.getPointerProperties(i, pointers[i]);
            if (pointers[i].toolType == MotionEvent.TOOL_TYPE_ERASER) pointers[i].toolType = MotionEvent.TOOL_TYPE_STYLUS;
        }
        MotionEvent plain = null;
        for (int h = 0; h <= history; h++) {
            MotionEvent.PointerCoords[] at = new MotionEvent.PointerCoords[count];
            for (int i = 0; i < count; i++) {
                at[i] = new MotionEvent.PointerCoords();
                if (h < history) e.getHistoricalPointerCoords(i, h, at[i]);
                else e.getPointerCoords(i, at[i]);
            }
            long time = h < history ? e.getHistoricalEventTime(h) : e.getEventTime();
            if (plain == null) {
                plain = MotionEvent.obtain(e.getDownTime(), time, action, count, pointers, at, e.getMetaState(), 0,
                    e.getXPrecision(), e.getYPrecision(), e.getDeviceId(), e.getEdgeFlags(), e.getSource(), e.getFlags());
            } else {
                plain.addBatch(time, at, e.getMetaState());
            }
        }
        return plain;
    }

    @JavascriptInterface
    public boolean held() { return held; }

    /** Whether the device may have Samsung's Air actions, which the student has to turn on for each app. */
    @JavascriptInterface
    public boolean airActions() { return "samsung".equalsIgnoreCase(android.os.Build.MANUFACTURER); }
}
