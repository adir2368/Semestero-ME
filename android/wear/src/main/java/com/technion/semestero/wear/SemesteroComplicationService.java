package com.technion.semestero.wear;

import android.app.PendingIntent;
import android.content.Intent;
import android.os.RemoteException;
import android.util.Log;
import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.wear.watchface.complications.data.ComplicationData;
import androidx.wear.watchface.complications.data.ComplicationType;
import androidx.wear.watchface.complications.data.LongTextComplicationData;
import androidx.wear.watchface.complications.data.PlainComplicationText;
import androidx.wear.watchface.complications.data.ShortTextComplicationData;
import androidx.wear.watchface.complications.datasource.ComplicationDataSourceService;
import androidx.wear.watchface.complications.datasource.ComplicationRequest;
import java.util.Calendar;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * The next class on the watch face: place, course and hour, with the day when it is not today.
 * A wide spot shows it in one line, "אולמן 506 מד\"ח 11:30". A small spot shows two short lines: the hour, and the place or the day.
 * No status words, countdown or icons.
 */
public class SemesteroComplicationService extends ComplicationDataSourceService {

    private static final String TAG = "SemesteroComplication";

    @Nullable
    @Override
    public ComplicationData getPreviewData(@NonNull ComplicationType type) {
        PendingIntent tapIntent = getLaunchIntent();
        if (type == ComplicationType.SHORT_TEXT) return shortText("11:30", "אולמן 506", "אולמן 506 מד\"ח 11:30", tapIntent);
        if (type == ComplicationType.LONG_TEXT) return longText("אולמן 506 מד\"ח 11:30", tapIntent);
        return null;
    }

    /** A small spot: one short line, and a second one under or over it when there is a title. A screen reader gets the whole sentence. */
    static ComplicationData shortText(String text, String title, String whole, PendingIntent tap) {
        ShortTextComplicationData.Builder data = new ShortTextComplicationData.Builder(plain(text), plain(whole)).setTapAction(tap);
        if (!title.isEmpty()) data.setTitle(plain(title));
        return data.build();
    }

    static ComplicationData longText(String whole, PendingIntent tap) {
        return new LongTextComplicationData.Builder(plain(whole), plain(whole)).setTapAction(tap).build();
    }

    private static PlainComplicationText plain(String text) {
        return new PlainComplicationText.Builder(text).build();
    }

    @Override
    public void onComplicationRequest(@NonNull ComplicationRequest request, @NonNull ComplicationRequestListener listener) {
        Calendar now = Calendar.getInstance();
        WearScheduleHelper.ScheduleResolution res = WearScheduleHelper.resolve(this, now);
        WearScheduleHelper.scheduleNextBoundaryUpdate(this);

        PendingIntent tapIntent = getLaunchIntent();

        String shortName = getShortCourseName(res.courseTitle);
        String shortRoom = getShortRoomName(res.roomText);

        String timeStart = "";
        if (res.timeText != null && !res.timeText.trim().isEmpty()) {
            String trimmed = res.timeText.trim();
            if (trimmed.contains(" - ")) {
                timeStart = trimmed.split(" - ")[0].trim();
            } else {
                Matcher tm = Pattern.compile("^(\\d{1,2}:\\d{2})").matcher(trimmed);
                if (tm.find()) {
                    timeStart = tm.group(1);
                }
            }
        }

        boolean hasValidClass = !res.isFreeDay 
            && !timeStart.isEmpty() 
            && !timeStart.equals("--:--")
            && (res.courseTitle != null)
            && !res.courseTitle.contains("שבת")
            && !res.courseTitle.contains("סיום")
            && !res.courseTitle.contains("סוף שבוע")
            && !res.courseTitle.contains("חופשי");

        String text;
        String small;
        String smallTitle = "";
        if (hasValidClass) {
            // Without its day, a class of tomorrow looks like one of today
            small = timeStart;
            if (!res.otherDay.isEmpty()) timeStart = res.otherDay + " " + timeStart;
            if (!shortRoom.isEmpty()) {
                text = shortRoom + " " + shortName + " " + timeStart;
                smallTitle = tinyRoomName(shortRoom);
            } else {
                text = shortName + " " + timeStart;
                smallTitle = shortName;
            }
            // A small spot has no space for both the day and the place. The day matters more; a tap shows the place
            if (!res.otherDay.isEmpty()) smallTitle = res.otherDay;
        } else {
            text = WearScheduleHelper.hasTimetable(this) ? "אין שיעורים" : (MainActivity.hasSynced(this) ? "אין מערכת" : "אין נתונים");
            small = "אין";
            smallTitle = text.substring(4);
        }

        ComplicationData data = null;
        ComplicationType type = request.getComplicationType();
        if (type == ComplicationType.SHORT_TEXT) data = shortText(small, smallTitle, text, tapIntent);
        else if (type == ComplicationType.LONG_TEXT) data = longText(text, tapIntent);

        try {
            listener.onComplicationData(data);
        } catch (RemoteException e) {
            Log.e(TAG, "Error returning complication data: ", e);
        }
    }

    private PendingIntent getLaunchIntent() {
        Intent intent = new Intent(this, MainActivity.class);
        intent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return PendingIntent.getActivity(
            this,
            1201,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }

    /**
     * Translates long Technion course titles to ultra-concise watch complication names
     * to prevent truncation on Samsung Galaxy Watch 8 corner dial widgets.
     */
    public static String getShortCourseName(String title) {
        if (title == null || title.trim().isEmpty()) return "שיעור";
        String t = title.toLowerCase();

        if (t.contains("דיפרנציאליות חלקיות") || t.contains("מד\"ר ח") || t.contains("מד\"ח") || t.contains("מדח") || t.contains("104228")) {
            return "מד\"ח";
        }
        if (t.contains("מוצקים") || t.contains("034053") || t.contains("34053")) {
            return "מוצקים";
        }
        if (t.contains("חישוב") || t.contains("מדעי והנדסי") || t.contains("מלמ\"ה") || t.contains("מלמה") || t.contains("034056") || t.contains("34056")) {
            return "חישוב הנדסי";
        }
        if (t.contains("תרמו") || t.contains("תרמודינמיקה") || t.contains("034035") || t.contains("34035")) {
            return "תרמו" + courseNumber(title);
        }
        if (t.contains("פיסיקה") || t.contains("פיזיקה") || t.contains("114052")) {
            return "פיסיקה" + courseNumber(title);
        }
        if (t.contains("יוגה") || t.contains("אתלטיקה") || t.contains("גופני") || t.contains("03940805") || t.contains("3940805")) {
            return "יוגה";
        }
        if (t.contains("חדו\"א") || t.contains("חדוא") || t.contains("104043") || t.contains("104041")) {
            return "חדו\"א";
        }
        if (t.contains("כימיה") || t.contains("125013") || t.contains("125001")) {
            return "כימיה";
        }
        if (t.contains("חומרים") || t.contains("034028") || t.contains("34028")) {
            return "חומרים";
        }
        if (t.contains("זורמים") || t.contains("זרימה") || t.contains("034055") || t.contains("34055")) {
            return "זרימה" + courseNumber(title);
        }

        if (title.length() > 8) {
            return title.substring(0, 8);
        }
        return title;
    }

    /** "אול׳ 506" for "אולמן 506": in a small spot a longer name would push the room number out. */
    static String tinyRoomName(String room) {
        Matcher m = Pattern.compile("^(\\D{3})\\D* (\\d+)$").matcher(room);
        return room.length() > 7 && m.find() ? m.group(1).trim() + "׳ " + m.group(2) : room;
    }

    /** " 2" for "פיסיקה 2", or nothing when the name has no number of its own. */
    private static String courseNumber(String title) {
        Matcher m = Pattern.compile("(?<!\\d)[1-9](?!\\d)").matcher(title);
        return m.find() ? " " + m.group() : "";
    }

    /**
     * Translates and compresses Technion classroom and building names to ultra-short
     * formats for Samsung Galaxy Watch 8 complications, handling both established and new locations.
     */
    public static String getShortRoomName(String room) {
        if (room == null || room.trim().isEmpty()) return "";
        String r = room.replace("📍", "")
                       .replace("חדר:", "").replace("חדר", "")
                       .replace("בניין:", "").replace("בניין", "")
                       .replace("אולם:", "").replace("אולם", "")
                       .replace("\"", "").replace("'", "")
                       .replace("-", " ").trim().replaceAll("\\s+", " ");

        if (r.isEmpty() || r.equals("טכניון") || r.equalsIgnoreCase("technion") 
            || r.contains("אין שיעורים") || r.contains("יום חופשי") || r.equals("כללי")) {
            return "";
        }

        // 1. Ullmann
        if (r.contains("אולמן")) {
            Matcher m = Pattern.compile("\\d+").matcher(r);
            if (m.find()) return "אולמן " + m.group();
            return "אולמן";
        }

        // 2. Dan Kahn / Mechanical
        if (r.contains("קאהן") || r.contains("מכונות")) {
            Matcher m = Pattern.compile("\\d+").matcher(r);
            if (m.find()) return "קאהן " + m.group();
            return "קאהן";
        }

        // 3. Sherman (Education in Science and Technology)
        if (r.contains("שרמן")) {
            Matcher m = Pattern.compile("\\d+").matcher(r);
            if (m.find()) return "שרמן " + m.group();
            return "שרמן";
        }

        // 4. Chemical Engineering
        if (r.contains("כימית")) {
            Matcher m = Pattern.compile("\\d+").matcher(r);
            if (m.find()) {
                try {
                    int num = Integer.parseInt(m.group());
                    return "כימית " + num;
                } catch (NumberFormatException ignored) {
                    return "כימית " + m.group();
                }
            }
            return "כימית";
        }

        // 5. Taub / CS
        if (r.contains("טאוב") || r.contains("מדמ\"ח") || r.contains("מדמח")) {
            Matcher m = Pattern.compile("\\d+").matcher(r);
            if (m.find()) return "טאוב " + m.group();
            return "טאוב";
        }

        // 6. Sego
        if (r.contains("סגו")) {
            Matcher m = Pattern.compile("\\d+").matcher(r);
            if (m.find()) return "סגו " + m.group();
            return "סגו";
        }

        // 7. Lady Davis
        if (r.contains("דיוויס") || r.contains("דייויס")) {
            Matcher m = Pattern.compile("\\d+").matcher(r);
            if (m.find()) return "דייויס " + m.group();
            return "דייויס";
        }

        // 8. Physics
        if (r.contains("פיסיקה") || r.contains("פיזיקה")) {
            Matcher m = Pattern.compile("\\d+").matcher(r);
            if (m.find()) return "פיסיקה " + m.group();
            return "פיסיקה";
        }

        // 9. Sports / Athletics / Pool / Gym
        if (r.contains("אתלטיקה") || r.contains("חינוך גופני") || r.contains("גופני")) {
            return "אתלטיקה";
        }
        if (r.contains("בריכה")) return "בריכה";
        if (r.contains("כושר")) return "כושר";
        if (r.contains("ספורט")) return "ספורט";

        // 10. Bloomfield / Rabin / Silver
        if (r.contains("בלומפילד")) {
            Matcher m = Pattern.compile("\\d+").matcher(r);
            if (m.find()) return "בלומפילד " + m.group();
            return "בלומפילד";
        }
        if (r.contains("רבין")) {
            Matcher m = Pattern.compile("\\d+").matcher(r);
            if (m.find()) return "רבין " + m.group();
            return "רבין";
        }

        // 11. Fallback for any other new room: clean and keep under 10 chars
        if (r.length() > 10) {
            return r.substring(0, 10).trim();
        }
        return r;
    }
}
