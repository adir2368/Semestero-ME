package com.technion.semestero.wear;

/**
 * When the watch reminds about a class, and when it refreshes the tiles and the watch face.
 * Plain Java without Android, so tests/watch_reminders.test.js can run it.
 */
final class WearReminderTimes {

    static final int REMIND_BEFORE_MIN = 10;
    private static final int DAY_MIN = 24 * 60;

    private WearReminderTimes() {}

    /**
     * The next class to remind about.
     *
     * @param startsByDay start minutes of the classes of each day, sorted; day 0 is today
     * @param nowMin minutes since midnight
     * @param lastRemindedStart start minute of the last class already reminded today, or -1
     * @return {days from today, minute to remind at, class start minute}, or null when there is no class
     */
    static int[] nextReminder(int[][] startsByDay, int nowMin, int lastRemindedStart) {
        for (int day = 0; day < startsByDay.length; day++) {
            for (int start : startsByDay[day]) {
                if (day == 0 && (start <= nowMin || start <= lastRemindedStart)) continue;
                int remindAt = Math.max(0, start - REMIND_BEFORE_MIN);
                if (day == 0) remindAt = Math.max(remindAt, nowMin); // the watch woke up late: remind right away
                return new int[] {day, remindAt, start};
            }
        }
        return null;
    }

    /** True when a class is close enough for its reminder and has not been reminded yet. */
    static boolean isDue(int start, int nowMin, int lastRemindedStart) {
        return start > nowMin && start - nowMin <= REMIND_BEFORE_MIN && start > lastRemindedStart;
    }

    /** The next minute at which the shown class can change. After the last class that is just after midnight. */
    static int nextRefresh(int[][] startsAndEnds, int nowMin) {
        int next = DAY_MIN + 1;
        for (int[] slot : startsAndEnds) {
            for (int minute : new int[] {slot[0] - 60, slot[0], slot[0] + 15, slot[1]}) {
                if (minute > nowMin && minute < next) next = minute;
            }
        }
        return next;
    }
}
