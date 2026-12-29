package com.technion.semestero;

import java.util.Calendar;

/** When a reminder is due and when it comes back. Plain Java without Android, so tests/phone_reminders.test.js can run it. */
final class ReminderTimes {
    private static final long HOUR = 60 * 60000L;
    private static final int NIGHT = 22, MORNING = 8;

    private ReminderTimes() {}

    /** From its time until it no longer helps: a class that has started, homework that is past its due time. */
    static boolean isDue(long at, long until, long now) { return at <= now + 1000 && now < until; }

    /** The first time after now, or 0. */
    static long next(long[] times, long now) {
        long next = 0;
        for (long at : times) if (at > now + 1000 && (next == 0 || at < next)) next = at;
        return next;
    }

    /** "Remind me later": in two hours, or at 8:00 instead of at night. Always before the due time. */
    static long later(long now, long until) {
        Calendar time = Calendar.getInstance();
        time.setTimeInMillis(now + 2 * HOUR);
        int hour = time.get(Calendar.HOUR_OF_DAY);
        if (hour >= NIGHT || hour < MORNING) {
            if (hour >= NIGHT) time.add(Calendar.DAY_OF_YEAR, 1);
            time.set(Calendar.HOUR_OF_DAY, MORNING); time.set(Calendar.MINUTE, 0); time.set(Calendar.SECOND, 0); time.set(Calendar.MILLISECOND, 0);
        }
        return time.getTimeInMillis() < until ? time.getTimeInMillis() : now + (until - now) / 2;
    }
}
