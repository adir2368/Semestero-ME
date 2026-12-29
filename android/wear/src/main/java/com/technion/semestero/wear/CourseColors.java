package com.technion.semestero.wear;

import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Color;
import org.json.JSONObject;

/**
 * The switch "צבעי הקורסים" on the last screen: the same course colors as on the phone, or the calm look (off, the default).
 * The phone sends a color with each class and task. A color of 0 means the calm look: the switch is off, or an older phone app sent none.
 */
final class CourseColors {
    private static final String KEY = "course_colors";

    private CourseColors() {}

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(MainActivity.PREFS_NAME, Context.MODE_PRIVATE);
    }

    static boolean isOn(Context context) {
        return prefs(context).getBoolean(KEY, false);
    }

    static void set(Context context, boolean on) {
        prefs(context).edit().putBoolean(KEY, on).apply();
        WearScheduleHelper.requestComplicationAndTileRefresh(context);
    }

    /** The color that came with a class or a task ("#a855f7"). */
    static int of(Context context, JSONObject item) {
        String hex = item.optString("color", "");
        return hex.matches("#[0-9a-fA-F]{6}") && isOn(context) ? Color.parseColor(hex) : 0;
    }

    /** The color of a course by its name, for the exam, which comes without a color. */
    static int ofName(Context context, String name) {
        for (int day = 1; day <= 7; day++) {
            for (WearScheduleHelper.CourseSlot slot : WearScheduleHelper.getScheduleForDay(context, day)) {
                if (slot.title.trim().equals(name.trim())) return slot.color;
            }
        }
        return 0;
    }

    /** The color for words on the black screen: dark colors get lighter until they are easy to read. */
    static int text(int color, int calm) {
        if (color == 0) return calm;
        int shown = color;
        while (Color.luminance(shown) < 0.3f) shown = mix(Color.WHITE, 0.1f, shown);
        return shown;
    }

    /** The background of a card: the calm one with a little of the course's color. */
    static int card(int color, float strength, int calm) {
        return color == 0 ? calm : mix(color, strength, calm);
    }

    private static int mix(int color, float share, int base) {
        return Color.rgb(
            Math.round(Color.red(color) * share + Color.red(base) * (1 - share)),
            Math.round(Color.green(color) * share + Color.green(base) * (1 - share)),
            Math.round(Color.blue(color) * share + Color.blue(base) * (1 - share)));
    }
}
