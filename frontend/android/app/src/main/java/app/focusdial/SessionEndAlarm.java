package app.focusdial;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

/**
 * Wakes the phone at a session's planned end, even with the app closed and
 * the screen off. The in-app chime runs on JavaScript timers inside the
 * WebView, which Android pauses once the app is in the background; this is
 * the native alert that always fires. SessionEndReceiver shows it (and stays
 * quiet if the app is on screen, where the chime already plays).
 */
final class SessionEndAlarm {
    static final String ACTION_END = "app.focusdial.session.PLANNED_END";
    static final String EXTRA_SESSION_ID = "sessionId";
    private static final int REQUEST_CODE = 4203;

    private SessionEndAlarm() {}

    private static PendingIntent pending(Context ctx, String sessionId) {
        Intent i = new Intent(ctx, SessionEndReceiver.class).setAction(ACTION_END);
        if (sessionId != null) i.putExtra(EXTRA_SESSION_ID, sessionId);
        return PendingIntent.getBroadcast(ctx, REQUEST_CODE, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    /** Arms (or re-arms) the alert for this session's planned end. Safe to call again. */
    static void schedule(Context ctx, SessionNotifier.Session s) {
        try {
            if (s == null || s.id == null || s.plannedMinutes <= 0) return;
            long at = s.startedAt + s.plannedMinutes * 60_000L;
            // Already past (an old session found on launch): nothing to wake for.
            if (at <= System.currentTimeMillis()) return;
            AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
            if (am == null) return;
            PendingIntent pi = pending(ctx, s.id);
            if (Build.VERSION.SDK_INT >= 31 && !am.canScheduleExactAlarms()) {
                // Not allowed to be exact on this phone: still fires while
                // idle, just not to the second.
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
            } else if (Build.VERSION.SDK_INT >= 23) {
                am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
            } else {
                am.setExact(AlarmManager.RTC_WAKEUP, at, pi);
            }
        } catch (Throwable ignored) {
            // an alert is a nicety; never break starting a session over it
        }
    }

    // ---------- the end of a break ----------

    static final String ACTION_BREAK_END = "app.focusdial.session.BREAK_END";
    private static final int BREAK_REQUEST_CODE = 4204;

    private static PendingIntent breakPending(Context ctx) {
        Intent i = new Intent(ctx, SessionEndReceiver.class).setAction(ACTION_BREAK_END);
        return PendingIntent.getBroadcast(ctx, BREAK_REQUEST_CODE, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static void scheduleBreakEnd(Context ctx, long at) {
        try {
            AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
            if (am == null || at <= System.currentTimeMillis()) return;
            PendingIntent pi = breakPending(ctx);
            if (Build.VERSION.SDK_INT >= 31 && !am.canScheduleExactAlarms()) am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
            else am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
        } catch (Throwable ignored) {
            // a break without its alert is still a break
        }
    }

    static void cancelBreakEnd(Context ctx) {
        try {
            AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
            if (am != null) am.cancel(breakPending(ctx));
        } catch (Throwable ignored) {
            // nothing armed
        }
    }

    /** Disarms the alert (session stopped or replaced). */
    static void cancel(Context ctx) {
        try {
            AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
            if (am != null) am.cancel(pending(ctx, null));
        } catch (Throwable ignored) {
            // nothing armed
        }
    }
}
