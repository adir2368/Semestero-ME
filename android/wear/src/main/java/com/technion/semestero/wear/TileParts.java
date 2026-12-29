package com.technion.semestero.wear;

import android.content.Context;
import android.graphics.Paint;
import android.graphics.Typeface;
import androidx.wear.protolayout.ActionBuilders;
import androidx.wear.protolayout.ColorBuilders;
import androidx.wear.protolayout.DimensionBuilders;
import androidx.wear.protolayout.LayoutElementBuilders;
import androidx.wear.protolayout.ModifiersBuilders;
import androidx.wear.protolayout.ResourceBuilders;
import java.util.ArrayList;
import java.util.List;

/**
 * What the two tiles share, so that they look like the screens of the watch app.
 * Rows are avoided: the watch turns them around by its own language. Parts are placed on a fixed side instead.
 */
final class TileParts {
    static final int WHITE = 0xFFF8FAFC;
    static final int SOFT = 0xFFB6C2D4;
    static final int BLUE = 0xFF7DD3FC;
    static final int AMBER = 0xFFFBBF24;
    static final int GREEN = 0xFF34D399;
    static final int RED = 0xFFFCA5A5;
    static final int CARD = 0xFF141D33;
    private static final int TRACK = 0xFF1E293B;

    static final String RESOURCES_VERSION = "10";
    static final String ICON_PIN = "pin";
    static final String ICON_CHECK = "check";

    private TileParts() {}

    static ResourceBuilders.Resources resources() {
        return new ResourceBuilders.Resources.Builder()
            .setVersion(RESOURCES_VERSION)
            .addIdToImageMapping(ICON_PIN, drawable(R.drawable.ic_room_pin))
            .addIdToImageMapping(ICON_CHECK, drawable(R.drawable.ic_check_circle))
            .build();
    }

    private static ResourceBuilders.ImageResource drawable(int id) {
        return new ResourceBuilders.ImageResource.Builder()
            .setAndroidResourceByResId(new ResourceBuilders.AndroidImageResourceByResId.Builder().setResourceId(id).build())
            .build();
    }

    static LayoutElementBuilders.Image icon(String id, float sizeDp) {
        return new LayoutElementBuilders.Image.Builder()
            .setResourceId(id)
            .setWidth(DimensionBuilders.dp(sizeDp))
            .setHeight(DimensionBuilders.dp(sizeDp))
            .build();
    }

    /** The whole tile: black, centred, and a tap anywhere opens the given page of the app. */
    static LayoutElementBuilders.Box root(int page, LayoutElementBuilders.LayoutElement... layers) {
        ModifiersBuilders.Clickable open = new ModifiersBuilders.Clickable.Builder()
            .setId("open_page_" + page)
            .setOnClick(new ActionBuilders.LaunchAction.Builder()
                .setAndroidActivity(new ActionBuilders.AndroidActivity.Builder()
                    .setPackageName("com.technion.semestero")
                    .setClassName("com.technion.semestero.wear.MainActivity")
                    .addKeyToExtraMapping("page", new ActionBuilders.AndroidIntExtra.Builder().setValue(page).build())
                    .build())
                .build())
            .build();
        LayoutElementBuilders.Box.Builder box = new LayoutElementBuilders.Box.Builder()
            .setWidth(DimensionBuilders.expand())
            .setHeight(DimensionBuilders.expand())
            .setHorizontalAlignment(LayoutElementBuilders.HORIZONTAL_ALIGN_CENTER)
            .setVerticalAlignment(LayoutElementBuilders.VERTICAL_ALIGN_CENTER)
            .setModifiers(new ModifiersBuilders.Modifiers.Builder()
                .setClickable(open)
                .setBackground(new ModifiersBuilders.Background.Builder().setColor(ColorBuilders.argb(0xFF000000)).build())
                .build());
        for (LayoutElementBuilders.LayoutElement layer : layers) box.addContent(layer);
        return box.build();
    }

    static LayoutElementBuilders.Column.Builder column() {
        return new LayoutElementBuilders.Column.Builder()
            .setHorizontalAlignment(LayoutElementBuilders.HORIZONTAL_ALIGN_CENTER);
    }

    static LayoutElementBuilders.Spacer gap(float heightDp) {
        return new LayoutElementBuilders.Spacer.Builder().setHeight(DimensionBuilders.dp(heightDp)).build();
    }

    static LayoutElementBuilders.Text text(Context context, String text, float size, int color, boolean bold, int maxLines) {
        return textBuilder(context, text, size, color, bold, maxLines).build();
    }

    static LayoutElementBuilders.Text.Builder textBuilder(Context context, String text, float size, int color, boolean bold, int maxLines) {
        return new LayoutElementBuilders.Text.Builder()
            .setText(text)
            .setMaxLines(maxLines)
            .setOverflow(LayoutElementBuilders.TEXT_OVERFLOW_ELLIPSIZE_END)
            .setMultilineAlignment(LayoutElementBuilders.TEXT_ALIGN_CENTER)
            .setFontStyle(new LayoutElementBuilders.FontStyle.Builder()
                .setSize(DimensionBuilders.sp(size * textScale(context)))
                .setColor(ColorBuilders.argb(color))
                .setWeight(bold ? LayoutElementBuilders.FONT_WEIGHT_BOLD : LayoutElementBuilders.FONT_WEIGHT_NORMAL)
                .build());
    }

    /** A tile can't scroll, so a larger text size of the watch enlarges it by at most 8 percent. */
    private static float textScale(Context context) {
        float chosen = context.getResources().getConfiguration().fontScale;
        return chosen > 1.08f ? 1.08f / chosen : 1f;
    }

    /** Width of a line on this watch, in dp. */
    static float widthOf(Context context, String text, float size, boolean bold) {
        Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        paint.setTypeface(bold ? Typeface.DEFAULT_BOLD : Typeface.DEFAULT);
        paint.setTextSize(size * Math.min(1.08f, context.getResources().getConfiguration().fontScale) * 10); // ten times larger, for precision
        return paint.measureText(text) / 10;
    }

    /** The course name as large as it fits, in lines of similar length. A plain line break would leave "2מ'" alone. */
    static LayoutElementBuilders.LayoutElement title(Context context, String name, int maxLinesLarge, int color) {
        float[] sizes = {25, 20, 17};
        for (float size : sizes) {
            int most = size == 25 ? maxLinesLarge : 3;
            for (int lines = 1; lines <= most; lines++) {
                List<String> split = balance(context, name, size, lines);
                if (split.isEmpty() || widest(context, split, size) > 186) continue;
                LayoutElementBuilders.Column.Builder column = column();
                for (String line : split) column.addContent(text(context, line, size, color, true, 1));
                return column.build();
            }
        }
        return new LayoutElementBuilders.Box.Builder()
            .setWidth(DimensionBuilders.dp(186))
            .addContent(text(context, name, 17, color, true, 3))
            .build();
    }

    private static float widest(Context context, List<String> lines, float size) {
        float widest = 0;
        for (String line : lines) widest = Math.max(widest, widthOf(context, line, size, true));
        return widest;
    }

    /** The words in exactly this many lines, with the longest line as short as possible. Empty when there are too few words. */
    private static List<String> balance(Context context, String name, float size, int lines) {
        String text = name.trim();
        List<String> best = new ArrayList<>();
        if (lines == 1) {
            best.add(text);
            return best;
        }
        for (int space = text.indexOf(' '); space > 0; space = text.indexOf(' ', space + 1)) {
            List<String> rest = balance(context, text.substring(space + 1), size, lines - 1);
            if (rest.isEmpty()) continue;
            List<String> candidate = new ArrayList<>();
            candidate.add(text.substring(0, space));
            candidate.addAll(rest);
            if (best.isEmpty() || widest(context, candidate, size) < widest(context, best, size)) best = candidate;
        }
        return best;
    }

    /** The place with its pin on the right. A long place gets two smaller lines without a pin. */
    static LayoutElementBuilders.LayoutElement room(Context context, String full, String shortName) {
        for (String name : new String[] {full, shortName}) {
            float width = widthOf(context, name, 19, true) + 4;
            if (width > 150) continue;
            return new LayoutElementBuilders.Box.Builder()
                .setWidth(DimensionBuilders.dp(width + 23))
                .setHeight(DimensionBuilders.wrap())
                .setVerticalAlignment(LayoutElementBuilders.VERTICAL_ALIGN_CENTER)
                .addContent(side(text(context, name, 19, BLUE, true, 1), false))
                .addContent(side(icon(ICON_PIN, 19), true))
                .build();
        }
        return new LayoutElementBuilders.Box.Builder()
            .setWidth(DimensionBuilders.dp(176))
            .addContent(text(context, shortName, 15, BLUE, true, 2))
            .build();
    }

    private static LayoutElementBuilders.Box side(LayoutElementBuilders.LayoutElement content, boolean right) {
        return new LayoutElementBuilders.Box.Builder()
            .setWidth(DimensionBuilders.expand())
            .setHeight(DimensionBuilders.wrap())
            .setHorizontalAlignment(right ? LayoutElementBuilders.HORIZONTAL_ALIGN_RIGHT : LayoutElementBuilders.HORIZONTAL_ALIGN_LEFT)
            .setVerticalAlignment(LayoutElementBuilders.VERTICAL_ALIGN_CENTER)
            .addContent(content)
            .build();
    }

    /** A task: name and course on the right, the due day on the left. */
    static LayoutElementBuilders.LayoutElement card(Context context, String title, String sub, String due, int dueColor, int courseColor) {
        float inner = 194 - 26;
        float dueWidth = due.isEmpty() ? 0 : widthOf(context, due, 15, true) + 10;
        LayoutElementBuilders.Column.Builder words = new LayoutElementBuilders.Column.Builder()
            .setWidth(DimensionBuilders.dp(inner - dueWidth))
            .setHorizontalAlignment(LayoutElementBuilders.HORIZONTAL_ALIGN_RIGHT)
            .addContent(textBuilder(context, title, 15.5f, WHITE, true, 2)
                .setMultilineAlignment(LayoutElementBuilders.TEXT_ALIGN_START).build());
        if (!sub.isEmpty()) words.addContent(text(context, sub, 13, CourseColors.text(courseColor, SOFT), false, 1));
        LayoutElementBuilders.Box.Builder card = new LayoutElementBuilders.Box.Builder()
            .setWidth(DimensionBuilders.dp(194))
            .setHeight(DimensionBuilders.wrap())
            .setVerticalAlignment(LayoutElementBuilders.VERTICAL_ALIGN_CENTER)
            .setModifiers(new ModifiersBuilders.Modifiers.Builder()
                .setBackground(new ModifiersBuilders.Background.Builder()
                    .setColor(ColorBuilders.argb(CourseColors.card(courseColor, 0.12f, CARD)))
                    .setCorner(new ModifiersBuilders.Corner.Builder().setRadius(DimensionBuilders.dp(18)).build())
                    .build())
                .setPadding(new ModifiersBuilders.Padding.Builder()
                    .setStart(DimensionBuilders.dp(13)).setEnd(DimensionBuilders.dp(13))
                    .setTop(DimensionBuilders.dp(5)).setBottom(DimensionBuilders.dp(5))
                    .build())
                .build())
            .addContent(side(words.build(), true));
        if (!due.isEmpty()) card.addContent(side(text(context, due, 15, dueColor, true, 1), false));
        return card.build();
    }

    /** The ring at the edge, as in the app: a dark circle, and on it the time that is left (0 to 1). */
    static LayoutElementBuilders.LayoutElement ring(float left, int color) {
        LayoutElementBuilders.Box.Builder box = new LayoutElementBuilders.Box.Builder()
            .setWidth(DimensionBuilders.expand())
            .setHeight(DimensionBuilders.expand())
            .setModifiers(new ModifiersBuilders.Modifiers.Builder()
                .setPadding(new ModifiersBuilders.Padding.Builder().setAll(DimensionBuilders.dp(2.5f)).build())
                .build())
            .addContent(arc(360, TRACK));
        if (left > 0) box.addContent(arc(Math.min(1f, left) * 360, color));
        return box.build();
    }

    private static LayoutElementBuilders.Arc arc(float degrees, int color) {
        return new LayoutElementBuilders.Arc.Builder()
            .setAnchorAngle(DimensionBuilders.degrees(0))
            .setAnchorType(LayoutElementBuilders.ARC_ANCHOR_START)
            .setArcDirection(LayoutElementBuilders.ARC_DIRECTION_CLOCKWISE)
            .addContent(new LayoutElementBuilders.ArcLine.Builder()
                .setArcDirection(LayoutElementBuilders.ARC_DIRECTION_CLOCKWISE)
                .setLength(DimensionBuilders.degrees(degrees))
                .setThickness(DimensionBuilders.dp(5))
                .setColor(ColorBuilders.argb(color))
                .build())
            .build();
    }
}
