package app.focusdial;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.RectF;
import android.graphics.Typeface;
import android.widget.RemoteViews;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.Calendar;

/**
 * The day dial as a home-screen widget: the same 24-hour ring as the app's
 * Today screen, midnight at the top. Solid blocks are done, faded ones
 * planned, the band outside is the best (or main) hours, the hand is now.
 *
 * The app sends the blocks (HomeWidgetPlugin.update "dial", from App.jsx
 * widgetDial); this draws them into a picture, since a widget can't draw by
 * itself. Redrawn whenever the app has news, once a minute while a session
 * runs (SessionTimerService), and by Android every 30 minutes for the hand
 * (focus_dial_widget_info.xml). Tapping it opens the app.
 */
public class FocusDialWidget extends AppWidgetProvider {
    private static final int SIZE = 480;
    private static final int DAY_MIN = 1440;

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        RemoteViews v = build(context);
        for (int id : ids) manager.updateAppWidget(id, v);
    }

    static int count(Context ctx) {
        try {
            int[] ids = AppWidgetManager.getInstance(ctx).getAppWidgetIds(new ComponentName(ctx, FocusDialWidget.class));
            return ids == null ? 0 : ids.length;
        } catch (Exception e) {
            return 0;
        }
    }

    /** Redraws every dial on the home screen. Safe to call any time. */
    static void refresh(Context ctx) {
        try {
            AppWidgetManager m = AppWidgetManager.getInstance(ctx);
            int[] ids = m.getAppWidgetIds(new ComponentName(ctx, FocusDialWidget.class));
            if (ids == null || ids.length == 0) return;
            RemoteViews v = build(ctx);
            for (int id : ids) m.updateAppWidget(id, v);
        } catch (Exception ignored) {
            // A widget host hiccup must never break a start or stop.
        }
    }

    private static RemoteViews build(Context ctx) {
        RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget_dial);
        v.setImageViewBitmap(R.id.dial_image, draw(ctx));
        Intent launch = ctx.getPackageManager().getLaunchIntentForPackage(ctx.getPackageName());
        if (launch == null) launch = new Intent(ctx, MainActivity.class);
        launch.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        v.setOnClickPendingIntent(R.id.dial_root,
            PendingIntent.getActivity(ctx, 8, launch, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
        return v;
    }

    private static int minuteOf(long ms) {
        Calendar c = Calendar.getInstance();
        c.setTimeInMillis(ms);
        return c.get(Calendar.HOUR_OF_DAY) * 60 + c.get(Calendar.MINUTE);
    }

    private static void arc(Canvas c, Paint p, float r, float from, float to) {
        RectF box = new RectF(SIZE / 2f - r, SIZE / 2f - r, SIZE / 2f + r, SIZE / 2f + r);
        c.drawArc(box, from / DAY_MIN * 360f - 90f, Math.max(to - from, 7f) / DAY_MIN * 360f, false, p);
    }

    private static int color(String hex) {
        try {
            return Color.parseColor(hex);
        } catch (Exception e) {
            return 0xFFA39B8E;
        }
    }

    /** `c` mixed into the ring's own colour: planned, not done yet. */
    private static int faded(int c) {
        int b = 0xFF2E2923;
        return Color.rgb((Color.red(c) * 46 + Color.red(b) * 54) / 100, (Color.green(c) * 46 + Color.green(b) * 54) / 100,
            (Color.blue(c) * 46 + Color.blue(b) * 54) / 100);
    }

    static Bitmap draw(Context ctx) {
        QuickStart q = QuickStart.load(ctx);
        SessionNotifier.Session running = SessionNotifier.load(ctx);
        long now = System.currentTimeMillis();
        boolean today = q.signedIn && FocusWidget.todayKey().equals(q.dayKey);
        Bitmap bmp = Bitmap.createBitmap(SIZE, SIZE, Bitmap.Config.ARGB_8888);
        Canvas c = new Canvas(bmp);
        float mid = SIZE / 2f;
        float r = 176f;
        float w = 38f;

        Paint ring = new Paint(Paint.ANTI_ALIAS_FLAG);
        ring.setStyle(Paint.Style.STROKE);
        ring.setStrokeWidth(w);
        ring.setColor(0xFF2E2923);
        c.drawCircle(mid, mid, r, ring);

        long seconds = today ? q.todaySeconds : 0;
        try {
            JSONObject dial = today && q.dial != null ? new JSONObject(q.dial) : new JSONObject();
            JSONArray segs = dial.optJSONArray("segments");
            for (int i = 0; segs != null && i < segs.length(); i++) {
                JSONArray s = segs.getJSONArray(i);
                int col = color(s.optString(2));
                boolean planned = s.optInt(3) == 1;
                // A plan block whose time has gone by is history, not a plan.
                if (planned && s.optInt(1) <= minuteOf(now)) continue;
                ring.setColor(planned ? faded(col) : col);
                arc(c, ring, r, s.optInt(0), s.optInt(1));
            }
            JSONArray peak = dial.optJSONArray("peak");
            if (peak != null && peak.length() == 2) {
                Paint band = new Paint(Paint.ANTI_ALIAS_FLAG);
                band.setStyle(Paint.Style.STROKE);
                band.setStrokeWidth(6f);
                band.setStrokeCap(Paint.Cap.ROUND);
                band.setColor(0xFFF2B640);
                float a = peak.getInt(0) * 60f;
                float b = peak.getInt(1) * 60f;
                arc(c, band, r + w / 2 + 14f, a, b > a ? b : b + DAY_MIN);
            }
        } catch (Exception ignored) {
            // Unreadable data: the ring, the hand and the total still show.
        }
        if (running != null) {
            long midnight = now - (minuteOf(now) * 60_000L + now % 60_000L);
            ring.setColor(ctx.getColor(R.color.notification_accent));
            arc(c, ring, r, running.startedAt < midnight ? 0 : minuteOf(running.startedAt), minuteOf(now));
        }

        Paint hand = new Paint(Paint.ANTI_ALIAS_FLAG);
        hand.setColor(0xFFF2EEE6);
        hand.setStrokeWidth(6f);
        hand.setStrokeCap(Paint.Cap.ROUND);
        double angle = minuteOf(now) / (double) DAY_MIN * 2 * Math.PI - Math.PI / 2;
        float inner = r - w / 2 - 12f;
        float outer = r + w / 2 + 4f;
        float hx = mid + (float) (inner * Math.cos(angle));
        float hy = mid + (float) (inner * Math.sin(angle));
        c.drawLine(hx, hy, mid + (float) (outer * Math.cos(angle)), mid + (float) (outer * Math.sin(angle)), hand);
        c.drawCircle(hx, hy, 9f, hand);

        Paint text = new Paint(Paint.ANTI_ALIAS_FLAG);
        text.setTextAlign(Paint.Align.CENTER);
        text.setColor(0xFFF2EEE6);
        text.setTypeface(Typeface.create("sans-serif", Typeface.BOLD));
        text.setTextSize(68f);
        String big = q.signedIn ? FocusWidget.hoursMinutes(seconds) : "FocusDial";
        while (text.measureText(big) > 250f) text.setTextSize(text.getTextSize() - 4f);
        c.drawText(big, mid, mid + 14f, text);
        text.setTypeface(Typeface.create("sans-serif", Typeface.NORMAL));
        text.setColor(0xFFB8AE9F);
        text.setTextSize(28f);
        String sub = !q.signedIn ? "Sign in to see your day"
            : running != null ? "in focus since " + android.text.format.DateFormat.getTimeFormat(ctx).format(new java.util.Date(running.startedAt))
            : q.goalSeconds > 0 ? (seconds >= q.goalSeconds ? "goal met" : "of " + FocusWidget.hoursMinutes(q.goalSeconds)) : "focused today";
        while (text.measureText(sub) > 260f) text.setTextSize(text.getTextSize() - 2f);
        c.drawText(sub, mid, mid + 56f, text);
        return bmp;
    }
}
