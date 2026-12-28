package app.focusdial;

import android.app.AppOpsManager;
import android.app.usage.UsageEvents;
import android.app.usage.UsageStatsManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.Process;
import android.provider.Settings;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

import androidx.core.content.ContextCompat;

import java.util.Collection;
import java.util.HashSet;
import java.util.Set;

/**
 * Gentle distraction blocking. While a session runs, and only if the person
 * switched it on and picked apps, this watches which app is in front. When one
 * of the picked apps comes forward it covers the screen with "You're 18
 * minutes into Deep Work" and two buttons: Back to work, or Take 5 minutes.
 *
 * It uses Usage Access (UsageStatsManager) to see the foreground app and
 * "Display over other apps" to draw the card. It deliberately does not use an
 * accessibility service. Nothing runs unless a session is running: the loop
 * is started and stopped by SessionTimerService.
 *
 * Settings side: DistractionPlugin.java. JS: frontend/src/native.js.
 */
final class DistractionGuard {
    private static final String PREFS = "focusdial_distraction";
    private static final String KEY_ENABLED = "enabled";
    private static final String KEY_PACKAGES = "packages";
    private static final String KEY_SNOOZE_UNTIL = "snoozeUntil";

    // How often to look at the foreground app. Slow while nothing is going
    // on (battery), quick while a picked app is in front, and very quick while
    // the card is up so it follows you out the moment you leave.
    private static final long POLL_MS = 1500L;
    private static final long WATCH_MS = 500L;
    private static final long FAST_MS = 150L;
    private static final long LOOKBACK_MS = 10_000L;
    private static final long SNOOZE_MS = 5L * 60L * 1000L;

    // All of this is touched on the main thread only (see start()).
    private static Handler handler;
    private static Runnable loop;
    private static String lastForeground;
    /** Set by "Take 5 minutes": check again when the snooze ends. */
    private static boolean recheckAfterSnooze;
    private static View overlay;
    /** The picked app the card is covering. */
    private static String overlayPackage;
    /** A picked app was in front at the last look. */
    private static boolean inPickedApp;

    private DistractionGuard() {}

    // ---------- settings ----------

    private static SharedPreferences prefs(Context ctx) {
        return ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static boolean isEnabled(Context ctx) {
        return prefs(ctx).getBoolean(KEY_ENABLED, false);
    }

    static void setEnabled(Context ctx, boolean on) {
        prefs(ctx).edit().putBoolean(KEY_ENABLED, on).apply();
    }

    static Set<String> packages(Context ctx) {
        // A copy: the set SharedPreferences returns must not be modified.
        return new HashSet<>(prefs(ctx).getStringSet(KEY_PACKAGES, new HashSet<String>()));
    }

    static void setPackages(Context ctx, Collection<String> pkgs) {
        prefs(ctx).edit().putStringSet(KEY_PACKAGES, new HashSet<>(pkgs)).apply();
    }

    static boolean hasUsageAccess(Context ctx) {
        try {
            AppOpsManager ops = (AppOpsManager) ctx.getSystemService(Context.APP_OPS_SERVICE);
            int mode = Build.VERSION.SDK_INT >= 29
                ? ops.unsafeCheckOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), ctx.getPackageName())
                : ops.checkOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), ctx.getPackageName());
            return mode == AppOpsManager.MODE_ALLOWED;
        } catch (Throwable t) {
            return false;
        }
    }

    static boolean hasOverlayAccess(Context ctx) {
        return Settings.canDrawOverlays(ctx);
    }

    // ---------- the watcher ----------

    /** Starts watching (idempotent). Called when a session's timer service starts. */
    static void start(Context ctx) {
        final Context app = ctx.getApplicationContext();
        if (Looper.myLooper() != Looper.getMainLooper()) {
            new Handler(Looper.getMainLooper()).post(new Runnable() {
                @Override
                public void run() {
                    start(app);
                }
            });
            return;
        }
        if (loop != null) return;
        handler = new Handler(Looper.getMainLooper());
        lastForeground = null;
        recheckAfterSnooze = false;
        inPickedApp = false;
        loop = new Runnable() {
            @Override
            public void run() {
                try {
                    poll(app);
                } catch (Throwable ignored) {
                    // never let a surprise stop the loop or crash the service
                }
                if (loop == this) {
                    handler.postDelayed(this, overlay != null ? FAST_MS : (inPickedApp ? WATCH_MS : POLL_MS));
                }
            }
        };
        handler.postDelayed(loop, POLL_MS);
    }

    /** Stops watching and removes any card on screen. */
    static void stop(Context ctx) {
        final Context app = ctx.getApplicationContext();
        if (Looper.myLooper() != Looper.getMainLooper()) {
            new Handler(Looper.getMainLooper()).post(new Runnable() {
                @Override
                public void run() {
                    stop(app);
                }
            });
            return;
        }
        if (handler != null && loop != null) handler.removeCallbacks(loop);
        loop = null;
        lastForeground = null;
        recheckAfterSnooze = false;
        inPickedApp = false;
        hideOverlay(app);
    }

    private static void poll(Context ctx) {
        if (!isEnabled(ctx) || !hasUsageAccess(ctx) || !hasOverlayAccess(ctx)) {
            inPickedApp = false;
            return;
        }
        Set<String> blocked = packages(ctx);
        if (blocked.isEmpty()) {
            inPickedApp = false;
            return;
        }

        Scan sc = scan(ctx, overlayPackage);
        String fg = sc.latestForeground != null ? sc.latestForeground : lastForeground;
        if (fg == null) return;

        if (overlay != null) {
            // Follow the person out: the picked app started closing (swipe
            // home or to recents), or another app came to the front.
            boolean closing = sc.targetBackgroundAt > sc.targetForegroundAt;
            boolean other = !fg.equals(overlayPackage);
            if (closing || other) {
                hideOverlay(ctx);
                // After a close with no new app yet, forget where we were so
                // coming straight back to the same app counts as entering it.
                lastForeground = closing && !other ? null : fg;
                inPickedApp = blocked.contains(fg);
            }
            return;
        }

        boolean entered = !fg.equals(lastForeground);
        lastForeground = fg;
        inPickedApp = blocked.contains(fg);
        if (!inPickedApp) {
            recheckAfterSnooze = false;
            return;
        }
        if (System.currentTimeMillis() < prefs(ctx).getLong(KEY_SNOOZE_UNTIL, 0L)) return;
        if (!entered && !recheckAfterSnooze) return;

        SessionNotifier.Session s = SessionNotifier.load(ctx);
        if (s == null) return;
        recheckAfterSnooze = false;
        showOverlay(ctx, s, fg, labelOf(ctx, fg));
    }

    /** What the last few seconds of usage events say. */
    private static final class Scan {
        String latestForeground;
        long targetForegroundAt;
        long targetBackgroundAt;
    }

    /**
     * One pass over recent usage events: the app most recently brought to the
     * front, and (for `target`) when it last came forward and last went away.
     */
    @SuppressWarnings("deprecation")
    private static Scan scan(Context ctx, String target) {
        Scan out = new Scan();
        UsageStatsManager usm = (UsageStatsManager) ctx.getSystemService(Context.USAGE_STATS_SERVICE);
        if (usm == null) return out;
        long now = System.currentTimeMillis();
        UsageEvents events = usm.queryEvents(now - LOOKBACK_MS, now);
        if (events == null) return out;
        UsageEvents.Event e = new UsageEvents.Event();
        while (events.hasNextEvent()) {
            events.getNextEvent(e);
            int type = e.getEventType();
            String pkg = e.getPackageName();
            if (type == UsageEvents.Event.MOVE_TO_FOREGROUND) {
                out.latestForeground = pkg;
                if (pkg != null && pkg.equals(target)) out.targetForegroundAt = e.getTimeStamp();
            } else if (type == UsageEvents.Event.MOVE_TO_BACKGROUND) {
                if (pkg != null && pkg.equals(target)) out.targetBackgroundAt = e.getTimeStamp();
            }
        }
        return out;
    }

    static String labelOf(Context ctx, String pkg) {
        try {
            PackageManager pm = ctx.getPackageManager();
            return pm.getApplicationLabel(pm.getApplicationInfo(pkg, 0)).toString();
        } catch (Throwable t) {
            return "That app";
        }
    }

    // ---------- the card ----------

    private static int dp(Context ctx, float v) {
        return (int) TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, ctx.getResources().getDisplayMetrics());
    }

    private static String minutesText(long minutes) {
        if (minutes < 1) return "just getting started";
        if (minutes < 60) return minutes + (minutes == 1 ? " minute" : " minutes") + " in";
        long h = minutes / 60;
        long m = minutes % 60;
        return h + "h" + (m > 0 ? " " + m + "m" : "") + " in";
    }

    private static Button pill(final Context ctx, String label, int fill, int stroke, int textColor) {
        Button b = new Button(ctx);
        b.setText(label);
        b.setAllCaps(false);
        b.setTextSize(TypedValue.COMPLEX_UNIT_SP, 17);
        b.setTypeface(Typeface.DEFAULT_BOLD);
        b.setTextColor(textColor);
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(fill);
        bg.setCornerRadius(dp(ctx, 30));
        if (stroke != 0) bg.setStroke(dp(ctx, 2), stroke);
        b.setBackground(bg);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(ctx, 60));
        lp.topMargin = dp(ctx, 12);
        b.setLayoutParams(lp);
        return b;
    }

    private static void showOverlay(final Context ctx, SessionNotifier.Session s, String pkg, String appLabel) {
        try {
            WindowManager wm = (WindowManager) ctx.getSystemService(Context.WINDOW_SERVICE);
            if (wm == null) return;

            int accent = ContextCompat.getColor(ctx, R.color.notification_accent);
            long elapsedMin = Math.max(0, (System.currentTimeMillis() - s.startedAt) / 60000L);
            String what = s.tagName != null && !s.tagName.isEmpty() ? s.tagName : "your focus session";

            LinearLayout root = new LinearLayout(ctx);
            root.setOrientation(LinearLayout.VERTICAL);
            root.setGravity(Gravity.CENTER_VERTICAL);
            root.setBackgroundColor(Color.argb(247, 16, 16, 22));
            int pad = dp(ctx, 32);
            root.setPadding(pad, pad, pad, pad);

            TextView kicker = new TextView(ctx);
            kicker.setText("FOCUS SESSION");
            kicker.setTextColor(Color.argb(150, 255, 255, 255));
            kicker.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
            kicker.setLetterSpacing(0.14f);
            root.addView(kicker);

            TextView title = new TextView(ctx);
            title.setText("You're " + minutesText(elapsedMin) + " on " + what);
            title.setTextColor(Color.WHITE);
            title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 32);
            title.setTypeface(Typeface.create("serif", Typeface.NORMAL));
            title.setPadding(0, dp(ctx, 14), 0, dp(ctx, 10));
            root.addView(title);

            StringBuilder body = new StringBuilder(appLabel).append(" can wait.");
            if (s.plannedMinutes > 0) {
                long left = Math.max(0, s.plannedMinutes - elapsedMin);
                if (left > 0) body.append(" ").append(left).append(" min to go.");
            }
            TextView sub = new TextView(ctx);
            sub.setText(body.toString());
            sub.setTextColor(Color.argb(190, 255, 255, 255));
            sub.setTextSize(TypedValue.COMPLEX_UNIT_SP, 18);
            sub.setPadding(0, 0, 0, dp(ctx, 28));
            root.addView(sub);

            Button back = pill(ctx, "Back to work", accent, 0, Color.WHITE);
            back.setOnClickListener(new View.OnClickListener() {
                @Override
                public void onClick(View v) {
                    hideOverlay(ctx);
                    openFocusDial(ctx);
                }
            });
            root.addView(back);

            Button rest = pill(ctx, "Take 5 minutes", Color.TRANSPARENT, Color.argb(120, 255, 255, 255), Color.WHITE);
            rest.setOnClickListener(new View.OnClickListener() {
                @Override
                public void onClick(View v) {
                    prefs(ctx).edit().putLong(KEY_SNOOZE_UNTIL, System.currentTimeMillis() + SNOOZE_MS).apply();
                    recheckAfterSnooze = true;
                    hideOverlay(ctx);
                }
            });
            root.addView(rest);

            int type = Build.VERSION.SDK_INT >= 26
                ? WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
                : WindowManager.LayoutParams.TYPE_PHONE;
            WindowManager.LayoutParams lp = new WindowManager.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
                type,
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN
                    | WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS
                    | WindowManager.LayoutParams.FLAG_FULLSCREEN,
                PixelFormat.TRANSLUCENT);
            wm.addView(root, lp);
            overlay = root;
            overlayPackage = pkg;
            reportPulledAway(s, labelOf(ctx, pkg));
        } catch (Throwable t) {
            overlay = null; // couldn't draw it: carry on, try again on the next entry
            overlayPackage = null;
        }
    }

    /**
     * Tells the backend this session just needed pulling back (POST
     * /sessions/:id/pulled-away). The quality model reads two or more as a
     * distracted session; the session list shows the count. Best effort, off
     * the main thread, with a couple of retries because the free backend can
     * be asleep; a count that never gets through is simply lost.
     */
    private static void reportPulledAway(final SessionNotifier.Session s, final String app) {
        if (s.id == null || s.apiBase == null) return;
        final String url = s.apiBase + "/sessions/" + s.id + "/pulled-away";
        final String cookie = SessionApi.cookieFor(s.apiBase);
        // Which app it was: always one the person picked in Settings.
        final String body = "That app".equals(app) ? "{}" : "{\"app\":" + org.json.JSONObject.quote(app) + "}";
        new Thread(new Runnable() {
            @Override
            public void run() {
                for (int attempt = 0; attempt < 3; attempt++) {
                    try {
                        SessionApi.Response r = SessionApi.post(url, body, cookie);
                        if (r.code < 500) return; // counted, or a refusal that retrying won't fix
                    } catch (Throwable ignored) {
                        // offline or waking up: try again shortly
                    }
                    try {
                        Thread.sleep(4000);
                    } catch (InterruptedException e) {
                        return;
                    }
                }
            }
        }, "fd-pulled-away").start();
    }

    private static void hideOverlay(Context ctx) {
        View v = overlay;
        overlay = null;
        overlayPackage = null;
        if (v == null) return;
        try {
            WindowManager wm = (WindowManager) ctx.getSystemService(Context.WINDOW_SERVICE);
            if (wm != null) wm.removeViewImmediate(v);
        } catch (Throwable ignored) {
            // already gone
        }
    }

    /** "Back to work": bring FocusDial forward (or fall back to the home screen). */
    private static void openFocusDial(Context ctx) {
        try {
            Intent i = ctx.getPackageManager().getLaunchIntentForPackage(ctx.getPackageName());
            if (i == null) throw new IllegalStateException("no launch intent");
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
            ctx.startActivity(i);
        } catch (Throwable t) {
            try {
                Intent home = new Intent(Intent.ACTION_MAIN);
                home.addCategory(Intent.CATEGORY_HOME);
                home.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(home);
            } catch (Throwable ignored) {
                // nothing more to try
            }
        }
    }
}
