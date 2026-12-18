package app.focusdial;

import android.app.NotificationManager;
import android.content.Context;
import android.content.SharedPreferences;

/**
 * "Do Not Disturb while focusing". Turns Do Not Disturb on (priority only,
 * so alarms and whatever the person already lets through in priority mode
 * still ring) when a session starts, and puts it back when the session
 * ends - including when it's stopped from the notification with the app
 * closed, since SessionNotifier.cancelRunning() calls restore().
 *
 * Rules that keep it from fighting the person:
 *  - Only acts with "Do Not Disturb access", which the person grants once
 *    in system settings (FocusModePlugin.openSettings).
 *  - If Do Not Disturb was already on when the session started, it isn't
 *    touched, and isn't turned off afterwards either.
 *  - If the person changes Do Not Disturb themselves mid-session, their
 *    change is kept: restore() only undoes the exact state it set.
 *
 * State lives in SharedPreferences so it survives the app being closed.
 */
final class FocusDnd {
    private static final String PREFS = "focusdial_dnd";
    private static final String KEY_ENABLED = "enabled";
    private static final String KEY_SESSION = "session";
    private static final String KEY_PREVIOUS = "previous";
    private static final String KEY_SET_TO = "setTo";

    private FocusDnd() {}

    private static SharedPreferences prefs(Context ctx) {
        return ctx.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private static NotificationManager nm(Context ctx) {
        return (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
    }

    /** Whether the person has granted Do Not Disturb access. */
    static boolean isGranted(Context ctx) {
        NotificationManager m = nm(ctx);
        return m != null && m.isNotificationPolicyAccessGranted();
    }

    /** The person's "Do Not Disturb while focusing" choice (this device). */
    static boolean isEnabled(Context ctx) {
        return prefs(ctx).getBoolean(KEY_ENABLED, false);
    }

    static void setEnabled(Context ctx, boolean enabled) {
        prefs(ctx).edit().putBoolean(KEY_ENABLED, enabled).apply();
        // Switched off mid-session: give notifications back now.
        if (!enabled) restore(ctx);
    }

    /** Whether FocusDial turned Do Not Disturb on for the current session. */
    static boolean isActive(Context ctx) {
        return prefs(ctx).getString(KEY_SESSION, null) != null;
    }

    /**
     * Called whenever the app reports a running session. Idempotent: the
     * app re-reports the same session on every refresh, and only the first
     * call for a session does anything.
     */
    static void onSessionRunning(Context ctx, String sessionId) {
        if (sessionId == null || !isEnabled(ctx) || !isGranted(ctx)) return;
        SharedPreferences p = prefs(ctx);
        String current = p.getString(KEY_SESSION, null);
        if (sessionId.equals(current)) return;
        if (current != null) restore(ctx); // a different session: start clean
        NotificationManager m = nm(ctx);
        if (m == null) return;
        try {
            int before = m.getCurrentInterruptionFilter();
            if (before != NotificationManager.INTERRUPTION_FILTER_ALL) {
                // Already quiet (the person's own Do Not Disturb, bedtime
                // mode...): leave it alone, and remember not to undo it.
                return;
            }
            int target = NotificationManager.INTERRUPTION_FILTER_PRIORITY;
            m.setInterruptionFilter(target);
            p.edit()
                .putString(KEY_SESSION, sessionId)
                .putInt(KEY_PREVIOUS, before)
                .putInt(KEY_SET_TO, target)
                .apply();
        } catch (SecurityException ignored) {
            // Access was revoked between the check and the call.
        }
    }

    /** Session over (or the feature switched off): undo what we set. */
    static void restore(Context ctx) {
        SharedPreferences p = prefs(ctx);
        if (p.getString(KEY_SESSION, null) == null) return;
        int previous = p.getInt(KEY_PREVIOUS, NotificationManager.INTERRUPTION_FILTER_ALL);
        int setTo = p.getInt(KEY_SET_TO, NotificationManager.INTERRUPTION_FILTER_PRIORITY);
        p.edit().remove(KEY_SESSION).remove(KEY_PREVIOUS).remove(KEY_SET_TO).apply();
        NotificationManager m = nm(ctx);
        if (m == null || !isGranted(ctx)) return;
        try {
            // Only if it's still what we set: a change the person made
            // during the session wins.
            if (m.getCurrentInterruptionFilter() == setTo) m.setInterruptionFilter(previous);
        } catch (SecurityException ignored) {
            // nothing we can do
        }
    }
}
