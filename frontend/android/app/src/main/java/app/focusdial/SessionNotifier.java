package app.focusdial;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.drawable.Icon;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.os.Build;
import android.os.SystemClock;
import android.service.notification.StatusBarNotification;
import android.text.format.DateFormat;
import android.widget.RemoteViews;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;

import java.util.ArrayList;
import java.util.Date;
import java.util.List;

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
    static final int TIMEUP_ID = 4203;
    static final int BREAK_ID = 4204;
    static final int PAUSED_ID = 4205;
    // "Time's up" gets its own loud channel: the session channel above is
    // silent on purpose. It uses the alarm audio usage so it still sounds
    // while Do Not Disturb (which a focus session can switch on) is on.
    static final String END_CHANNEL_ID = "focus_session_end";

    private static final String PREFS = "focusdial_session";
    // A running break, and a paused session that can be resumed.
    private static final String BREAK_PREFS = "focusdial_break";
    private static final String PAUSED_PREFS = "focusdial_paused";

    private SessionNotifier() {}

    /** What the running notification shows. */
    static final class Session {
        String id;
        long startedAt;
        String tagName;
        String taskTitle;
        String quality;
        String apiBase;
        /** Planned length in minutes; 0 for an open-ended session. */
        int plannedMinutes;

        boolean sameAs(Session o) {
            return o != null && eq(id, o.id) && startedAt == o.startedAt && eq(tagName, o.tagName)
                && eq(taskTitle, o.taskTitle) && eq(quality, o.quality) && eq(apiBase, o.apiBase)
                && plannedMinutes == o.plannedMinutes;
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
            .putInt("plannedMinutes", s.plannedMinutes)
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
        s.plannedMinutes = p.getInt("plannedMinutes", 0);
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

    static void ensureEndChannel(Context ctx) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = ctx.getSystemService(NotificationManager.class);
        if (nm == null || nm.getNotificationChannel(END_CHANNEL_ID) != null) return;
        NotificationChannel ch = new NotificationChannel(END_CHANNEL_ID, "Session finished", NotificationManager.IMPORTANCE_HIGH);
        ch.setDescription("A sound and a banner when a session reaches its planned length");
        AudioAttributes attrs = new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_ALARM)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build();
        ch.setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION), attrs);
        ch.enableVibration(true);
        ch.setVibrationPattern(new long[] {0, 250, 150, 250});
        ch.setShowBadge(false);
        nm.createNotificationChannel(ch);
    }

    /** The planned length is up (fired by SessionEndReceiver with the app closed). */
    static void showTimeUp(Context ctx, Session s) {
        ensureEndChannel(ctx);
        String tag = s.tagName != null && !s.tagName.isEmpty() ? " · " + s.tagName : "";
        NotificationCompat.Builder b = new NotificationCompat.Builder(ctx, END_CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_focusdial)
            .setColor(ContextCompat.getColor(ctx, R.color.notification_accent))
            .setContentTitle(formatDuration(s.plannedMinutes * 60L) + " done" + tag)
            .setContentText("Take a break, or keep going if you're in the zone.")
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setTimeoutAfter(10 * 60 * 1000L)
            .setContentIntent(openApp(ctx))
            .addAction(0, "Start break", action(ctx, SessionActionReceiver.ACTION_BREAK, s.id, null, s.apiBase))
            .addAction(0, "+10 min", action(ctx, SessionActionReceiver.ACTION_EXTEND, s.id, null, s.apiBase))
            .addAction(0, "Stop", action(ctx, SessionActionReceiver.ACTION_STOP, s.id, null, s.apiBase));
        notify(ctx, TIMEUP_ID, b);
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
        // Android 16+: a Live Update (progress bar, lock screen, status-bar
        // chip). Anything unexpected there falls back to the notification below.
        if (Build.VERSION.SDK_INT >= 36) {
            android.app.Notification live = buildLiveUpdate(ctx, s, state, withStop);
            if (live != null) return live;
        }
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
            // Android shows at most three. A session started offline has only
            // Stop: the server doesn't know it yet, so it can't be changed.
            if (!isLocal(s)) {
                b.addAction(0, "+10 min", action(ctx, SessionActionReceiver.ACTION_EXTEND, s.id, null, s.apiBase));
                b.addAction(0, "Pause", action(ctx, SessionActionReceiver.ACTION_PAUSE, s.id, null, s.apiBase));
            }
            b.addAction(0, "Stop", action(ctx, SessionActionReceiver.ACTION_STOP, s.id, null, s.apiBase));
        }
        return b.build();
    }

    static boolean isLocal(Session s) {
        return s.id != null && s.id.startsWith("local-");
    }

    // ---------- breaks ----------

    /** 5, 10 or 15 minutes, sized to the session like the app does. */
    static int breakMinutesFor(long sessionSeconds) {
        long m = sessionSeconds / 60;
        return m >= 75 ? 15 : m >= 35 ? 10 : 5;
    }

    /** When the running break ends, or 0. */
    static long breakEndsAt(Context ctx) {
        return ctx.getSharedPreferences(BREAK_PREFS, Context.MODE_PRIVATE).getLong("endsAt", 0);
    }

    static int breakMinutes(Context ctx) {
        return ctx.getSharedPreferences(BREAK_PREFS, Context.MODE_PRIVATE).getInt("minutes", 0);
    }

    /** A countdown drawn by Android, and an alert when it's over. */
    static void showBreak(Context ctx, long endsAt, int minutes) {
        ctx.getSharedPreferences(BREAK_PREFS, Context.MODE_PRIVATE).edit().putLong("endsAt", endsAt).putInt("minutes", minutes).apply();
        SessionEndAlarm.scheduleBreakEnd(ctx, endsAt);
        ensureChannel(ctx);
        NotificationCompat.Builder b = new NotificationCompat.Builder(ctx, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_focusdial)
            .setColor(ContextCompat.getColor(ctx, R.color.notification_accent))
            .setContentTitle("On a break")
            .setContentText(minutes + " minutes. Step away from the screen.")
            .setWhen(endsAt)
            .setShowWhen(true)
            .setUsesChronometer(true)
            .setChronometerCountDown(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setTimeoutAfter(Math.max(1000, endsAt - System.currentTimeMillis()))
            .setContentIntent(openApp(ctx))
            .addAction(0, "Skip break", action(ctx, SessionActionReceiver.ACTION_SKIP_BREAK, "break", null, null));
        notify(ctx, BREAK_ID, b);
    }

    static void endBreak(Context ctx) {
        ctx.getSharedPreferences(BREAK_PREFS, Context.MODE_PRIVATE).edit().clear().apply();
        SessionEndAlarm.cancelBreakEnd(ctx);
        NotificationManagerCompat.from(ctx).cancel(BREAK_ID);
    }

    static void showBreakOver(Context ctx) {
        ensureEndChannel(ctx);
        QuickStart q = QuickStart.load(ctx);
        NotificationCompat.Builder b = new NotificationCompat.Builder(ctx, END_CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_focusdial)
            .setColor(ContextCompat.getColor(ctx, R.color.notification_accent))
            .setContentTitle("Break's over")
            .setContentText(q.nextUpTitle != null ? "Next up: " + q.nextUpTitle : "Ready for the next block?")
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setTimeoutAfter(10 * 60 * 1000L)
            .setContentIntent(openApp(ctx));
        notify(ctx, BREAK_ID, b);
    }

    // ---------- paused ----------

    /** Paused from the notification: what Resume should start again. */
    static void showPaused(Context ctx, String sessionId, String resumeJson, String name, int minutesLeft, String apiBase) {
        ctx.getSharedPreferences(PAUSED_PREFS, Context.MODE_PRIVATE).edit()
            .putString("id", sessionId).putString("json", resumeJson).putString("apiBase", apiBase).apply();
        ensureChannel(ctx);
        NotificationCompat.Builder b = new NotificationCompat.Builder(ctx, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_focusdial)
            .setColor(ContextCompat.getColor(ctx, R.color.notification_accent))
            .setContentTitle("Paused" + (name != null && !name.isEmpty() ? " · " + name : ""))
            .setContentText(minutesLeft > 0 ? minutesLeft + "m left. Time away isn't counted." : "Time away isn't counted.")
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setTimeoutAfter(6 * 3600_000L)
            .setContentIntent(openApp(ctx))
            .addAction(0, "Resume", action(ctx, SessionActionReceiver.ACTION_RESUME, sessionId, null, apiBase));
        notify(ctx, PAUSED_ID, b);
    }

    /** { json, apiBase } of the paused session, or null if it isn't this one. */
    static String[] pausedFor(Context ctx, String sessionId) {
        SharedPreferences p = ctx.getSharedPreferences(PAUSED_PREFS, Context.MODE_PRIVATE);
        String json = p.getString("json", null);
        if (json == null || !sessionId.equals(p.getString("id", null))) return null;
        return new String[] {json, p.getString("apiBase", null)};
    }

    static void clearPaused(Context ctx) {
        ctx.getSharedPreferences(PAUSED_PREFS, Context.MODE_PRIVATE).edit().clear().apply();
        NotificationManagerCompat.from(ctx).cancel(PAUSED_ID);
    }

    // ---------- Android 16 Live Update ----------

    /**
     * The same session as an Android 16 "Live Update": a standard (no custom
     * layout) ongoing notification with Notification.ProgressStyle, which the
     * system can promote to the lock screen and a status-bar chip. The bar
     * fills toward the planned length, followed by a dimmer segment for the
     * break. The timer is still a Chronometer, so it ticks with the app
     * closed; the bar itself is refreshed once a minute by SessionTimerService.
     *
     * ProgressStyle is looked up by reflection and the whole method is wrapped:
     * if this device's API differs in any detail, it returns null and the
     * caller shows the regular notification instead of failing.
     */
    private static android.app.Notification buildLiveUpdate(Context ctx, Session s, String state, boolean withStop) {
        try {
            String title = s.tagName != null && !s.tagName.isEmpty() ? s.tagName : "Focus session";
            long elapsedSec = Math.max(0, (System.currentTimeMillis() - s.startedAt) / 1000);
            StringBuilder text = new StringBuilder();
            if (state != null) {
                text.append(state);
            } else {
                if (s.plannedMinutes > 0) {
                    long leftMin = Math.max(0, (s.plannedMinutes * 60L - elapsedSec + 59) / 60);
                    text.append(leftMin > 0 ? leftMin + "m left" : "Time's up");
                } else {
                    text.append("Started ").append(DateFormat.getTimeFormat(ctx).format(new Date(s.startedAt)));
                }
                if (s.taskTitle != null && !s.taskTitle.isEmpty()) text.append(" · ").append(s.taskTitle);
                if (s.quality != null) text.append(" · ").append(qualityLabel(s.quality));
            }
            int accent = ContextCompat.getColor(ctx, R.color.notification_accent);

            Notification.Builder b = new Notification.Builder(ctx, CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_stat_focusdial)
                .setColor(accent)
                .setContentTitle(title)
                .setContentText(text.toString())
                .setWhen(s.startedAt)
                .setShowWhen(true)
                .setUsesChronometer(true)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setCategory(Notification.CATEGORY_PROGRESS)
                .setVisibility(Notification.VISIBILITY_PUBLIC)
                .setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
                .setContentIntent(openApp(ctx))
                .setDeleteIntent(action(ctx, SessionActionReceiver.ACTION_DISMISSED, s.id, null, null));
            if (withStop) {
                if (!isLocal(s)) {
                    Icon icon = Icon.createWithResource(ctx, R.drawable.ic_stat_focusdial);
                    b.addAction(new Notification.Action.Builder(icon, "+10 min", action(ctx, SessionActionReceiver.ACTION_EXTEND, s.id, null, s.apiBase)).build());
                    b.addAction(new Notification.Action.Builder(icon, "Pause", action(ctx, SessionActionReceiver.ACTION_PAUSE, s.id, null, s.apiBase)).build());
                }
                PendingIntent stop = action(ctx, SessionActionReceiver.ACTION_STOP, s.id, null, s.apiBase);
                b.addAction(new Notification.Action.Builder(Icon.createWithResource(ctx, R.drawable.ic_stat_focusdial), "Stop", stop).build());
            }
            if (s.plannedMinutes > 0) {
                Notification.Style style = progressStyle(accent, s.plannedMinutes, elapsedSec);
                if (style != null) b.setStyle(style);
            }
            // Ask Android to promote it (needs POST_PROMOTED_NOTIFICATIONS, in
            // the manifest). The extra is the documented key; the setter is
            // tried too in case this build exposes it.
            b.getExtras().putBoolean("android.requestPromotedOngoing", true);
            try {
                Notification.Builder.class.getMethod("setRequestPromotedOngoing", boolean.class).invoke(b, true);
            } catch (Throwable ignored) {
                // the extra above is enough
            }
            return b.build();
        } catch (Throwable t) {
            return null;
        }
    }

    /** Session segment + break segment, with progress = time elapsed (seconds). */
    private static Notification.Style progressStyle(int accent, int plannedMinutes, long elapsedSec) {
        try {
            int plannedSec = plannedMinutes * 60;
            int breakSec = (plannedMinutes >= 50 ? 10 : 5) * 60;
            Class<?> styleC = Class.forName("android.app.Notification$ProgressStyle");
            Class<?> segC = Class.forName("android.app.Notification$ProgressStyle$Segment");
            Object style = styleC.getConstructor().newInstance();

            Object session = segC.getConstructor(int.class).newInstance(plannedSec);
            segC.getMethod("setColor", int.class).invoke(session, accent);
            Object rest = segC.getConstructor(int.class).newInstance(breakSec);
            int dim = Color.argb(110, Color.red(accent), Color.green(accent), Color.blue(accent));
            segC.getMethod("setColor", int.class).invoke(rest, dim);
            List<Object> segments = new ArrayList<>();
            segments.add(session);
            segments.add(rest);
            styleC.getMethod("setProgressSegments", List.class).invoke(style, segments);

            // The bar fills to the end of the session; the break stays as
            // the dimmer stretch ahead.
            int progress = (int) Math.min(elapsedSec, plannedSec);
            styleC.getMethod("setProgress", int.class).invoke(style, progress);

            try {
                Class<?> pointC = Class.forName("android.app.Notification$ProgressStyle$Point");
                Object end = pointC.getConstructor(int.class).newInstance(plannedSec);
                pointC.getMethod("setColor", int.class).invoke(end, accent);
                List<Object> points = new ArrayList<>();
                points.add(end);
                styleC.getMethod("setProgressPoints", List.class).invoke(style, points);
            } catch (Throwable ignored) {
                // the finish marker is optional
            }
            return (Notification.Style) style;
        } catch (Throwable t) {
            return null;
        }
    }

    /**
     * Starts the timer as a foreground service, which Android ranks near the
     * top of the shade (like navigation or a stopwatch) instead of letting
     * newer notifications push it down. Only allowed while the app is in
     * the foreground; if Android refuses, falls back to a plain notification.
     */
    static void startTimer(Context ctx, Session s) {
        // Back to work: a break or a pause is over.
        endBreak(ctx);
        clearPaused(ctx);
        // Wake the phone at the planned end, app open or not.
        SessionEndAlarm.schedule(ctx, s);
        try {
            ContextCompat.startForegroundService(ctx, new Intent(ctx, SessionTimerService.class));
        } catch (Exception e) {
            showRunning(ctx, s, null, true);
        }
    }

    static void dismissTimeUp(Context ctx) {
        NotificationManagerCompat.from(ctx).cancel(TIMEUP_ID);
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
        NotificationManagerCompat.from(ctx).cancel(TIMEUP_ID);
        SessionEndAlarm.cancel(ctx);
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
        if ("great".equals(q)) return "Great";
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
