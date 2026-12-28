package app.focusdial;

/** The rules for reminders, without any Android in them. */
final class PlanLogic {
    static final long MIN = 60_000L;
    /** This long after a session should have begun, reminding is pointless. */
    static final long TOO_LATE = 45 * MIN;
    static final long SNOOZE = 15 * MIN;
    /** How long a shown reminder is remembered, so the other copy stays away. */
    static final long REMEMBER = 24 * 60 * MIN;

    private PlanLogic() {}

    /** Should a reminder for a session planned at `start` still be shown? */
    static boolean worthShowing(long now, long start, boolean sessionRunning, boolean shownBefore) {
        return !sessionRunning && !shownBefore && now - start < TOO_LATE;
    }

    /** The same words the server uses (backend lib/brain.js remind). */
    static String blockTitle(long now, long start, String title, int minutes) {
        String what = title + ", " + duration(minutes);
        long soon = Math.round((start - now) / (double) MIN);
        if (soon >= 3) return "In " + soon + " minutes: " + what;
        return now - start < 8 * MIN ? "Now: " + what : "Still time for " + what;
    }

    static String duration(int minutes) {
        int h = minutes / 60;
        int m = minutes % 60;
        return h == 0 ? m + "m" : m == 0 ? h + "h" : h + "h " + m + "m";
    }

    /** "In 15 min", on a whole minute so the phone and server write the same time. */
    static long snoozeTo(long now) {
        return ((now + SNOOZE) / MIN) * MIN;
    }

    /** A notification button needs its own number, or Android mixes up two of them. */
    static int code(String action, String id, String extra) {
        return (action + "|" + id + "|" + extra).hashCode();
    }
}
