package com.technion.semestero.wear;

import android.content.Context;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.Switch;
import android.widget.TextView;

import androidx.annotation.NonNull;
import androidx.recyclerview.widget.RecyclerView;

import java.util.ArrayList;
import java.util.List;

/**
 * The four screens of the watch app: next class, timetable of the week, tasks and exam, connection to the phone.
 * MainActivity fills the fields below and calls refresh(), which redraws only screens whose content changed.
 */
public class WearCarouselAdapter extends RecyclerView.Adapter<WearCarouselAdapter.PageHolder> {

    public static final int TYPE_RADAR = 0;
    public static final int TYPE_TIMELINE = 1;
    public static final int TYPE_TASKS = 2;
    public static final int TYPE_SYNC = 3;
    private static final int PAGE_COUNT = 4;
    private static final int LONG_NAME = 14; // longer names get a smaller size, so two lines fit

    private static final String DISCONNECT_SURE = "לנתק? לחץ שוב";

    private static final int COLOR_LATE = 0xFFFCA5A5;
    private static final int COLOR_SOON = 0xFFFBBF24;
    private static final int COLOR_LATER = 0xFFE2E8F0;

    public interface OnCarouselActionListener {
        void onRefreshRequested();
        void onTestNotificationRequested();
        void onComputerButton();
        void onCourseColorsSwitched(boolean on);
    }

    public static class ClassItem {
        final String title;
        final String start;
        final String room;
        final String more;
        final boolean isActive;
        final int color;

        public ClassItem(String title, String start, String room, String more, boolean isActive, int color) {
            this.color = color;
            this.title = title;
            this.start = start;
            this.room = room;
            this.more = more;
            this.isActive = isActive;
        }

        @NonNull
        @Override
        public String toString() {
            return title + "|" + start + "|" + room + "|" + more + "|" + isActive + "|" + color;
        }
    }

    public static class DayItem {
        final String header;
        final List<ClassItem> classes = new ArrayList<>();
        String emptyText = "";

        public DayItem(String header) {
            this.header = header;
        }

        @NonNull
        @Override
        public String toString() {
            return header + "|" + emptyText + classes;
        }
    }

    public static class TaskItem {
        final String title;
        final String course;
        final String due;
        final int urgency; // 0 = later, 1 = in 3 days or less, 2 = today or late
        final int color;

        public TaskItem(String title, String course, String due, int urgency, int color) {
            this.color = color;
            this.title = title;
            this.course = course != null ? course : "";
            this.due = due != null ? due : "";
            this.urgency = urgency;
        }

        @NonNull
        @Override
        public String toString() {
            return title + "|" + course + "|" + due + "|" + urgency + "|" + color;
        }
    }

    public WearScheduleHelper.ScheduleResolution nextClass = new WearScheduleHelper.ScheduleResolution();
    public List<DayItem> week = new ArrayList<>();
    public List<TaskItem> tasks = new ArrayList<>();
    public String examTitle = "";
    public String examSub = "";
    public int examColor = 0;
    public boolean courseColorsOn = false;
    public boolean courseColorsMissing = false;
    public boolean hasSyncedWithPhone = false;
    public boolean phoneConnected = false;
    public boolean isSyncing = false;
    public String dataTimeText = "";
    public boolean computerLinked = false;
    public boolean computerJoining = false;
    public String computerNumber = "";
    public String computerText = "";
    public String gpaSummaryText = "";
    public String schedSummaryText = "";

    private final LayoutInflater inflater;
    private final OnCarouselActionListener listener;
    private final String[] shownContent = new String[PAGE_COUNT];
    private final ScrollView[] scrollViews = new ScrollView[PAGE_COUNT];

    public WearCarouselAdapter(Context context, OnCarouselActionListener listener) {
        this.inflater = LayoutInflater.from(context);
        this.listener = listener;
    }

    /** Redraws only the screens whose content is different from what they show now. */
    public void refresh() {
        for (int page = 0; page < PAGE_COUNT; page++) {
            // The payload keeps the same views, so the screen neither flashes nor scrolls back up
            if (!contentOf(page).equals(shownContent[page])) notifyItemChanged(page, "content");
        }
    }

    private String contentOf(int page) {
        switch (page) {
            case TYPE_RADAR:
                return nextClass.headline + "|" + nextClass.screenTitle + "|" + nextClass.screenRoom + "|" + nextClass.timeText
                    + "|" + nextClass.screenDetail + "|" + nextClass.isActive + "|" + nextClass.isFreeDay + "|" + nextClass.minutesLeft + "|" + nextClass.color;
            case TYPE_TIMELINE:
                return week.toString();
            case TYPE_TASKS:
                return tasks + examTitle + "|" + examSub + "|" + examColor + "|" + hasSyncedWithPhone;
            default:
                return phoneConnected + "|" + isSyncing + "|" + dataTimeText + "|" + computerLinked + "|" + computerJoining + "|" + computerNumber + "|" + computerText + "|" + gpaSummaryText + "|" + schedSummaryText + "|" + courseColorsOn + "|" + courseColorsMissing;
        }
    }

    /** The part of a screen that the crown scrolls, or null when the crown should change the screen. */
    public ScrollView scrollViewOf(int page) {
        return scrollViews[page];
    }

    @Override
    public int getItemCount() {
        return PAGE_COUNT;
    }

    @Override
    public int getItemViewType(int position) {
        return position;
    }

    @NonNull
    @Override
    public PageHolder onCreateViewHolder(@NonNull ViewGroup parent, int page) {
        int[] layouts = {R.layout.page_radar, R.layout.page_timeline, R.layout.page_tasks, R.layout.page_sync};
        int[] scrolls = {0, R.id.timeline_scroll_view, R.id.tasks_scroll_view, R.id.scroll_sync};
        View view = inflater.inflate(layouts[page], parent, false);
        if (scrolls[page] != 0) scrollViews[page] = view.findViewById(scrolls[page]);
        return new PageHolder(view);
    }

    @Override
    public void onBindViewHolder(@NonNull PageHolder holder, int page) {
        shownContent[page] = contentOf(page);
        switch (page) {
            case TYPE_RADAR: bindRadar(holder.itemView); break;
            case TYPE_TIMELINE: bindTimeline(holder.itemView.findViewById(R.id.timeline_container)); break;
            case TYPE_TASKS: bindTasks(holder.itemView.findViewById(R.id.tasks_items_container)); break;
            default: bindSync(holder.itemView); break;
        }
    }

    private void bindRadar(View page) {
        ((CountdownRingView) page.findViewById(R.id.countdown_ring)).show(nextClass.minutesLeft, CourseColors.text(nextClass.color, COLOR_SOON));
        TextView headline = page.findViewById(R.id.radar_status_badge);
        setText(headline, nextClass.headline);
        headline.setTextColor(nextClass.isActive ? 0xFF34D399 : (nextClass.isStartingSoon ? COLOR_SOON : 0xFF7DD3FC));
        TextView title = page.findViewById(R.id.radar_course_title);
        setText(title, nextClass.screenTitle);
        title.setTextColor(CourseColors.text(nextClass.color, TileParts.WHITE));
        title.setTextSize(nextClass.screenTitle.length() > LONG_NAME ? 17 : 22);
        TextView room = page.findViewById(R.id.radar_room_tag);
        setText(room, nextClass.screenRoom);
        room.setTextSize(nextClass.screenRoom.length() > LONG_NAME ? 15 : 19);
        setText(page.findViewById(R.id.radar_time_pill), nextClass.isFreeDay ? "" : nextClass.timeText);
        TextView detail = page.findViewById(R.id.radar_lecturer);
        setText(detail, nextClass.screenDetail);
        detail.setMaxLines(nextClass.isFreeDay ? 3 : (nextClass.screenTitle.length() > LONG_NAME ? 1 : 2));
    }

    private void bindTimeline(LinearLayout list) {
        list.removeAllViews();
        for (DayItem day : week) {
            addHeader(list, day.header);
            if (day.classes.isEmpty()) addNote(list, day.emptyText);
            for (ClassItem c : day.classes) {
                addRow(list, c.title, c.room, c.more, c.start,
                    c.isActive ? (c.color != 0 ? TileParts.WHITE : 0xFF7DD3FC) : CourseColors.text(c.color, COLOR_LATER), c.isActive, c.color);
            }
        }
        if (week.isEmpty()) {
            addHeader(list, "אין מערכת שעות");
            addNote(list, "פתח את סמסטרו בטלפון כדי לשלוח אותה לשעון");
        }
    }

    private void bindTasks(LinearLayout list) {
        list.removeAllViews();
        if (!tasks.isEmpty()) {
            addHeader(list, tasks.size() == 1 ? "משימה פתוחה אחת" : tasks.size() + " משימות פתוחות");
        } else {
            addHeader(list, hasSyncedWithPhone ? "אין משימות פתוחות" : "עוד אין נתונים");
            if (!hasSyncedWithPhone) addNote(list, "פתח את סמסטרו בטלפון כדי לשלוח אותם לשעון");
        }
        for (TaskItem t : tasks) {
            int color = t.urgency >= 2 ? COLOR_LATE : (t.urgency == 1 ? COLOR_SOON : COLOR_LATER);
            addRow(list, t.title, t.course, "", t.due, color, false, t.color);
        }
        if (!examTitle.isEmpty()) {
            addHeader(list, "המבחן הקרוב");
            addRow(list, examTitle, examSub, "", "", COLOR_SOON, false, examColor);
        }
    }

    private void bindSync(View page) {
        TextView status = page.findViewById(R.id.tv_phone_status_text);
        status.setText(phoneConnected ? "הטלפון מחובר" : "הטלפון לא מחובר");
        status.setTextColor(phoneConnected ? 0xFF34D399 : COLOR_LATE);
        setText(page.findViewById(R.id.tv_last_synced_time), dataTimeText);
        setText(page.findViewById(R.id.tv_sync_gpa_badge), gpaSummaryText);
        setText(page.findViewById(R.id.tv_sync_sched_summary), schedSummaryText);

        TextView button = page.findViewById(R.id.btn_trigger_sync);
        button.setText(isSyncing ? "מתעדכן..." : "עדכון עכשיו");
        button.setOnClickListener(v -> {
            if (!isSyncing) listener.onRefreshRequested();
        });
        setText(page.findViewById(R.id.tv_pc_text), computerText);
        setText(page.findViewById(R.id.tv_pc_number), computerNumber.isEmpty() ? "" : computerNumber.substring(0, 3) + " " + computerNumber.substring(3));
        TextView pcButton = page.findViewById(R.id.btn_pc);
        pcButton.setText(computerJoining ? "ביטול" : (computerLinked ? "ניתוק מהמחשב" : "חיבור למחשב"));
        pcButton.setOnClickListener(v -> {
            // Disconnecting needs a second tap, because connecting again needs the computer
            if (computerLinked && !DISCONNECT_SURE.contentEquals(pcButton.getText())) pcButton.setText(DISCONNECT_SURE);
            else listener.onComputerButton();
        });
        Switch colors = page.findViewById(R.id.switch_course_colors);
        colors.setChecked(courseColorsOn);
        colors.setOnClickListener(v -> listener.onCourseColorsSwitched(colors.isChecked()));
        setText(page.findViewById(R.id.tv_course_colors_missing), courseColorsMissing ? "כדי לקבל את הצבעים, פתח את סמסטרו בטלפון" : "");
        page.findViewById(R.id.btn_test_notification).setOnClickListener(v -> listener.onTestNotificationRequested());
    }

    private void addHeader(LinearLayout list, String text) {
        TextView header = (TextView) inflater.inflate(R.layout.item_header, list, false);
        header.setText(text);
        if (list.getChildCount() > 0) header.setPadding(0, header.getPaddingBottom() * 2, 0, header.getPaddingBottom());
        list.addView(header);
    }

    private void addNote(LinearLayout list, String text) {
        TextView note = (TextView) inflater.inflate(R.layout.item_header, list, false);
        note.setText(text);
        note.setTextColor(COLOR_LATER);
        list.addView(note);
    }

    /** A tap opens the row: the whole title, and the details if there are any. */
    private void addRow(LinearLayout list, String title, String sub, String more, String side, int sideColor, boolean highlight, int courseColor) {
        View row = inflater.inflate(R.layout.item_row, list, false);
        TextView titleView = row.findViewById(R.id.row_title);
        TextView moreView = row.findViewById(R.id.row_more);
        TextView sideView = row.findViewById(R.id.row_side);
        titleView.setText(title);
        setText(row.findViewById(R.id.row_sub), sub);
        moreView.setText(more);
        setText(sideView, side);
        sideView.setTextColor(sideColor);
        if (highlight) row.setBackgroundResource(R.drawable.card_row_active);
        if (courseColor != 0) {
            GradientDrawable card = (GradientDrawable) ((RippleDrawable) row.getBackground().mutate()).getDrawable(0);
            card.setColor(CourseColors.card(courseColor, highlight ? 0.28f : 0.12f, TileParts.CARD));
            ((TextView) row.findViewById(R.id.row_sub)).setTextColor(highlight ? COLOR_LATER : CourseColors.text(courseColor, TileParts.SOFT));
        }
        row.setOnClickListener(v -> {
            boolean open = titleView.getMaxLines() == 2;
            titleView.setMaxLines(open ? 10 : 2);
            moreView.setVisibility(open && !more.isEmpty() ? View.VISIBLE : View.GONE);
        });
        list.addView(row);
    }

    private static void setText(TextView view, String text) {
        view.setText(text);
        view.setVisibility(text == null || text.isEmpty() ? View.GONE : View.VISIBLE);
    }

    public static class PageHolder extends RecyclerView.ViewHolder {
        public PageHolder(@NonNull View itemView) {
            super(itemView);
        }
    }
}
