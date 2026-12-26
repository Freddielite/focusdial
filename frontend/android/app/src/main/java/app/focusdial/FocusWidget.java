package app.focusdial;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.os.SystemClock;
import android.view.View;
import android.widget.RemoteViews;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

/**
 * The home-screen widget: today's focus time, what's next, and one big
 * Start / Stop button that works without opening the app.
 *
 * - Idle: "Today 2h 15m", the next task from Next up, "Start 50m".
 * - Running: the tag, a live timer (drawn by Android, so it ticks with
 *   the app closed), "Stop".
 *
 * Start and Stop go to SessionActionReceiver (ACTION_START / ACTION_STOP),
 * which calls the API through SessionApi. Tapping anywhere else opens the
 * app. The widget is redrawn whenever a session starts or stops (from the
 * app, the notification, the tile or here) and whenever the app has new
 * numbers (HomeWidgetPlugin.update); there's no polling.
 */
public class FocusWidget extends AppWidgetProvider {

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        for (int id : ids) manager.updateAppWidget(id, build(context));
    }

    /** Redraws every FocusDial widget on the home screen. Safe to call any time. */
    static void refresh(Context ctx) {
        // Everything that changes this widget changes the dial too.
        FocusDialWidget.refresh(ctx);
        try {
            AppWidgetManager m = AppWidgetManager.getInstance(ctx);
            int[] ids = m.getAppWidgetIds(new ComponentName(ctx, FocusWidget.class));
            if (ids == null || ids.length == 0) return;
            RemoteViews v = build(ctx);
            for (int id : ids) m.updateAppWidget(id, v);
        } catch (Exception ignored) {
            // A widget host hiccup must never break a start or stop.
        }
    }

    static RemoteViews build(Context ctx) {
        RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget_focus);
        QuickStart q = QuickStart.load(ctx);
        SessionNotifier.Session running = SessionNotifier.load(ctx);

        v.setOnClickPendingIntent(R.id.widget_root, openApp(ctx));

        if (!q.signedIn) {
            v.setTextViewText(R.id.widget_today, "FocusDial");
            v.setTextViewText(R.id.widget_title, ctx.getString(R.string.widget_signed_out));
            v.setViewVisibility(R.id.widget_timer, View.GONE);
            v.setTextViewText(R.id.widget_subtitle, "");
            v.setTextViewText(R.id.widget_button, ctx.getString(R.string.widget_open));
            v.setInt(R.id.widget_button, "setBackgroundResource", R.drawable.widget_button);
            v.setTextColor(R.id.widget_button, 0xFF16130F);
            v.setOnClickPendingIntent(R.id.widget_button, openApp(ctx));
            return v;
        }

        String today = todayKey().equals(q.dayKey) ? hoursMinutes(q.todaySeconds) : "0m";
        v.setTextViewText(R.id.widget_today, "Today " + today);

        if (running != null) {
            String title = running.tagName != null && !running.tagName.isEmpty() ? running.tagName : "Focus session";
            v.setTextViewText(R.id.widget_title, title);
            long base = SystemClock.elapsedRealtime() - (System.currentTimeMillis() - running.startedAt);
            v.setChronometer(R.id.widget_timer, base, null, true);
            v.setViewVisibility(R.id.widget_timer, View.VISIBLE);
            v.setTextViewText(R.id.widget_subtitle, running.taskTitle != null ? running.taskTitle : "");
            v.setTextViewText(R.id.widget_button, ctx.getString(R.string.widget_stop));
            v.setInt(R.id.widget_button, "setBackgroundResource", R.drawable.widget_button_stop);
            v.setTextColor(R.id.widget_button, 0xFFF2EEE6);
            v.setOnClickPendingIntent(R.id.widget_button, action(ctx, SessionActionReceiver.ACTION_STOP, running.id));
        } else {
            v.setTextViewText(R.id.widget_title, q.nextUpTitle != null && !q.nextUpTitle.isEmpty()
                ? q.nextUpTitle
                : ctx.getString(R.string.widget_ready));
            v.setViewVisibility(R.id.widget_timer, View.GONE);
            v.setTextViewText(R.id.widget_subtitle, q.nextUpTitle != null && !q.nextUpTitle.isEmpty()
                ? "Next up" + (q.tagName != null ? " · " + q.tagName : "")
                : (q.tagName != null ? q.tagName : ""));
            String label = q.plannedMinutes > 0
                ? ctx.getString(R.string.widget_start_minutes, q.plannedMinutes)
                : ctx.getString(R.string.widget_start);
            v.setTextViewText(R.id.widget_button, label);
            v.setInt(R.id.widget_button, "setBackgroundResource", R.drawable.widget_button);
            v.setTextColor(R.id.widget_button, 0xFF16130F);
            v.setOnClickPendingIntent(R.id.widget_button, action(ctx, SessionActionReceiver.ACTION_START, "new"));
        }
        return v;
    }

    /** "0m", "45m", "2h", "2h 15m". */
    static String hoursMinutes(long seconds) {
        long h = seconds / 3600;
        long m = (seconds % 3600) / 60;
        if (h == 0) return m + "m";
        return m == 0 ? h + "h" : h + "h " + m + "m";
    }

    static String todayKey() {
        return new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(new Date());
    }

    private static PendingIntent openApp(Context ctx) {
        Intent launch = ctx.getPackageManager().getLaunchIntentForPackage(ctx.getPackageName());
        if (launch == null) launch = new Intent(ctx, MainActivity.class);
        launch.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(ctx, 7, launch, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static PendingIntent action(Context ctx, String action, String sessionId) {
        Intent i = new Intent(ctx, SessionActionReceiver.class).setAction(action);
        i.putExtra(SessionActionReceiver.EXTRA_SESSION_ID, sessionId);
        i.putExtra(SessionActionReceiver.EXTRA_FROM_WIDGET, true);
        int code = ("widget:" + action).hashCode();
        return PendingIntent.getBroadcast(ctx, code, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
}
