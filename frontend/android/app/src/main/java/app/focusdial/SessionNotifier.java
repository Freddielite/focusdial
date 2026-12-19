package app.focusdial;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.SystemClock;
import android.service.notification.StatusBarNotification;
import android.text.format.DateFormat;
import android.widget.RemoteViews;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;

import java.util.Date;

/**
 * The "session running" notification in the Android app, plus the
 * "How focused were you?" one that follows a stop.
 *
 * - Shows a live timer (drawn by Android itself, so it keeps ticking with
 *   the app closed), the tag, the task and when the session started.
 * - Can't be cleared while the session runs: it's ongoing, and on Android
 *   14+, where users may swipe ongoing notifications away anyway, swiping
 *   it re-posts it (SessionActionReceiver, ACTION_DISMISSED).
 * - Stop works without opening the app: SessionActionReceiver calls the
 *   API with the WebView's login cookie.
 *
 * The running session is kept in SharedPreferences so the receiver can act
 * on it when the app's process isn't alive. The web side drives it through
 * SessionNotificationPlugin (src/native.js).
 */
final class SessionNotifier {
    // v2: normal importance so it ranks above silent notifications. A
    // channel's importance can't be raised after it's created, hence a new id;
    // the old low-importance "focus_session" is deleted in ensureChannel.
    static final String CHANNEL_ID = "focus_session_live";
    private static final String OLD_CHANNEL_ID = "focus_session";
    static final int RUNNING_ID = 4201;
    static final int RATING_ID = 4202;

    private static final String PREFS = "focusdial_session";

    private SessionNotifier() {}

    /** What the running notification shows. */
    static final class Session {
        String id;
        long startedAt;
        String tagName;
        String taskTitle;
        String quality;
        String apiBase;

        boolean sameAs(Session o) {
            return o != null && eq(id, o.id) && startedAt == o.startedAt && eq(tagName, o.tagName)
                && eq(taskTitle, o.taskTitle) && eq(quality, o.quality) && eq(apiBase, o.apiBase);
        }

        private static boolean eq(String a, String b) {
            return a == null ? b == null : a.equals(b);
        }
    }

    // ---------- stored state ----------

    static void save(Context ctx, Session s) {
        prefs(ctx).edit()
            .putString("id", s.id)
            .putLong("startedAt", s.startedAt)
            .putString("tagName", s.tagName)
            .putString("taskTitle", s.taskTitle)
            .putString("quality", s.quality)
            .putString("apiBase", s.apiBase)
            .apply();
        redrawOutsideViews(ctx);
    }

    static Session load(Context ctx) {
        SharedPreferences p = prefs(ctx);
        String id = p.getString("id", null);
        if (id == null) return null;
        Session s = new Session();
        s.id = id;
        s.startedAt = p.getLong("startedAt", System.currentTimeMillis());
        s.tagName = p.getString("tagName", null);
        s.taskTitle = p.getString("taskTitle", null);
        s.quality = p.getString("quality", null);
        s.apiBase = p.getString("apiBase", null);
        return s;
    }

    static void forget(Context ctx) {
        prefs(ctx).edit().clear().apply();
        redrawOutsideViews(ctx);
    }

    /** The widget and the Quick Settings tile show whether a session runs. */
    private static void redrawOutsideViews(Context ctx) {
        FocusWidget.refresh(ctx);
        FocusTileService.refresh(ctx);
    }

    private static SharedPreferences prefs(Context ctx) {
        return ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    // ---------- channel ----------

    static void ensureChannel(Context ctx) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = ctx.getSystemService(NotificationManager.class);
        if (nm == null) return;
        if (nm.getNotificationChannel(OLD_CHANNEL_ID) != null) nm.deleteNotificationChannel(OLD_CHANNEL_ID);
        if (nm.getNotificationChannel(CHANNEL_ID) != null) return;
        // Default importance, so it sits with the normal notifications instead
        // of sinking into the "Silent" group, but with no sound and no
        // vibration (and default importance never pops up as a banner).
        NotificationChannel ch = new NotificationChannel(CHANNEL_ID, "Focus session", NotificationManager.IMPORTANCE_DEFAULT);
        ch.setDescription("The timer for a running session, and the rating after you stop");
        ch.setSound(null, null);
        ch.enableVibration(false);
        ch.enableLights(false);
        ch.setShowBadge(false);
        nm.createNotificationChannel(ch);
    }

    static boolean canNotify(Context ctx) {
        return NotificationManagerCompat.from(ctx).areNotificationsEnabled();
    }

    static boolean isRunningShown(Context ctx) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return false;
        NotificationManager nm = ctx.getSystemService(NotificationManager.class);
        if (nm == null) return false;
        for (StatusBarNotification n : nm.getActiveNotifications()) {
            if (n.getId() == RUNNING_ID) return true;
        }
        return false;
    }

    // ---------- the running notification ----------

    /**
     * Shows or updates the timer. While SessionTimerService runs, this same
     * id is its foreground notification, so updating it here updates that.
     * state: null = running normally; otherwise a status line ("Stopping…").
     */
    static void showRunning(Context ctx, Session s, String state, boolean withStop) {
        if (!canNotify(ctx)) return;
        try {
            NotificationManagerCompat.from(ctx).notify(RUNNING_ID, buildRunning(ctx, s, state, withStop));
        } catch (SecurityException ignored) {
            // permission revoked in between
        }
    }

    static android.app.Notification buildRunning(Context ctx, Session s, String state, boolean withStop) {
        ensureChannel(ctx);
        String title = s.tagName != null && !s.tagName.isEmpty() ? s.tagName : "Focus session";
        String started = "Started " + DateFormat.getTimeFormat(ctx).format(new Date(s.startedAt));
        StringBuilder sub = new StringBuilder(started);
        if (s.taskTitle != null && !s.taskTitle.isEmpty()) sub.append(" · ").append(s.taskTitle);
        if (state == null && s.quality != null) sub.append(" · ").append(qualityLabel(s.quality));
        String line = state != null ? state : sub.toString();

        // Big live timer. Chronometer counts from an elapsedRealtime base, so
        // convert the wall-clock start time into that clock.
        long base = SystemClock.elapsedRealtime() - (System.currentTimeMillis() - s.startedAt);
        // Collapsed: one row (a collapsed custom view has a fixed short height,
        // and three stacked rows got the last one cut off). Expanded: big timer.
        RemoteViews small = sessionView(ctx, R.layout.notification_session_small, title, line, base);
        RemoteViews big = sessionView(ctx, R.layout.notification_session, title, line, base);

        NotificationCompat.Builder b = new NotificationCompat.Builder(ctx, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_focusdial)
            .setColor(ContextCompat.getColor(ctx, R.color.notification_accent))
            // Plain title/text too: used on the lock screen and by screen readers.
            .setContentTitle(title)
            .setContentText(line)
            .setCustomContentView(small)
            .setCustomBigContentView(big)
            .setStyle(new NotificationCompat.DecoratedCustomViewStyle())
            .setWhen(s.startedAt)
            .setShowWhen(false)
            .setOngoing(true)
            .setAutoCancel(false)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setCategory(NotificationCompat.CATEGORY_STOPWATCH)
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            // Foreground-service notifications are normally held back ~10s
            // on Android 12+; show this one straight away.
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setContentIntent(openApp(ctx))
            .setDeleteIntent(action(ctx, SessionActionReceiver.ACTION_DISMISSED, s.id, null, null));
        if (withStop) {
            b.addAction(0, "Stop", action(ctx, SessionActionReceiver.ACTION_STOP, s.id, null, s.apiBase));
        }
        return b.build();
    }

    /**
     * Starts the timer as a foreground service, which Android ranks near the
     * top of the shade (like navigation or a stopwatch) instead of letting
     * newer notifications push it down. Only allowed while the app is in
     * the foreground; if Android refuses, falls back to a plain notification.
     */
    static void startTimer(Context ctx, Session s) {
        try {
            ContextCompat.startForegroundService(ctx, new Intent(ctx, SessionTimerService.class));
        } catch (Exception e) {
            showRunning(ctx, s, null, true);
        }
    }

    private static RemoteViews sessionView(Context ctx, int layout, String title, String line, long base) {
        RemoteViews v = new RemoteViews(ctx.getPackageName(), layout);
        v.setTextViewText(R.id.session_title, title);
        v.setTextViewText(R.id.session_subtitle, line);
        v.setChronometer(R.id.session_timer, base, null, true);
        return v;
    }

    static void cancelRunning(Context ctx) {
        try {
            ctx.stopService(new Intent(ctx, SessionTimerService.class));
        } catch (Exception ignored) {
            // not running
        }
        NotificationManagerCompat.from(ctx).cancel(RUNNING_ID);
        // The session is over however it ended (in the app, or Stop on the
        // notification with the app closed): give notifications back.
        FocusDnd.restore(ctx);
    }

    // ---------- after stopping: rate it ----------

    static void showRatingPrompt(Context ctx, String sessionId, String apiBase, long seconds, String tagName, String current) {
        ensureChannel(ctx);
        String title = "Saved · " + formatDuration(seconds) + (tagName != null && !tagName.isEmpty() ? " · " + tagName : "");
        String text = current != null
            ? "You said " + qualityLabel(current).toLowerCase() + ". Change it?"
            : "How focused were you?";
        NotificationCompat.Builder b = new NotificationCompat.Builder(ctx, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_focusdial)
            .setColor(ContextCompat.getColor(ctx, R.color.notification_accent))
            .setContentTitle(title)
            .setContentText(text)
            .setAutoCancel(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setContentIntent(openApp(ctx))
            .addAction(0, "Focused", action(ctx, SessionActionReceiver.ACTION_RATE, sessionId, "focused", apiBase))
            .addAction(0, "Okay", action(ctx, SessionActionReceiver.ACTION_RATE, sessionId, "neutral", apiBase))
            .addAction(0, "Distracted", action(ctx, SessionActionReceiver.ACTION_RATE, sessionId, "distracted", apiBase));
        notify(ctx, RATING_ID, b);
    }

    /** One-line result that clears itself after a few seconds. */
    static void showRatingResult(Context ctx, String title, String text, boolean autoHide) {
        ensureChannel(ctx);
        NotificationCompat.Builder b = new NotificationCompat.Builder(ctx, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_focusdial)
            .setColor(ContextCompat.getColor(ctx, R.color.notification_accent))
            .setContentTitle(title)
            .setContentText(text)
            .setAutoCancel(true)
            .setSilent(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setContentIntent(openApp(ctx));
        if (autoHide) b.setTimeoutAfter(4000);
        notify(ctx, RATING_ID, b);
    }

    // ---------- helpers ----------

    static String qualityLabel(String q) {
        if ("focused".equals(q)) return "Focused";
        if ("distracted".equals(q)) return "Distracted";
        if ("neutral".equals(q)) return "Okay";
        return "";
    }

    static String formatDuration(long seconds) {
        long h = seconds / 3600;
        long m = (seconds % 3600) / 60;
        if (h == 0) return Math.max(m, 1) + "m";
        return m == 0 ? h + "h" : h + "h " + m + "m";
    }

    private static void notify(Context ctx, int id, NotificationCompat.Builder b) {
        if (!canNotify(ctx)) return;
        try {
            NotificationManagerCompat.from(ctx).notify(id, b.build());
        } catch (SecurityException ignored) {
            // POST_NOTIFICATIONS revoked between the check and the call.
        }
    }

    private static PendingIntent openApp(Context ctx) {
        Intent launch = ctx.getPackageManager().getLaunchIntentForPackage(ctx.getPackageName());
        if (launch == null) launch = new Intent(ctx, MainActivity.class);
        launch.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(ctx, 0, launch, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static PendingIntent action(Context ctx, String action, String sessionId, String quality, String apiBase) {
        Intent i = new Intent(ctx, SessionActionReceiver.class).setAction(action);
        i.putExtra(SessionActionReceiver.EXTRA_SESSION_ID, sessionId);
        if (quality != null) i.putExtra(SessionActionReceiver.EXTRA_QUALITY, quality);
        if (apiBase != null) i.putExtra(SessionActionReceiver.EXTRA_API_BASE, apiBase);
        // A distinct request code per action/rating, so the three rating
        // buttons don't overwrite each other's extras.
        int code = (action + ":" + quality).hashCode();
        return PendingIntent.getBroadcast(ctx, code, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
}
