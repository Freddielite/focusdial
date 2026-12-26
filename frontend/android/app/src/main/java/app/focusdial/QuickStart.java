package app.focusdial;

import android.content.Context;
import android.content.SharedPreferences;

/**
 * What the home-screen widget and the Quick Settings tile need to know
 * when the app isn't open: where the API is, whether someone is signed in,
 * which tag and length a one-tap start should use, and what to show
 * (today's total, the next task). The app writes it whenever any of that
 * changes (HomeWidgetPlugin.update, from src/native.js).
 */
final class QuickStart {
    private static final String PREFS = "focusdial_quickstart";

    String apiBase;
    boolean signedIn;
    String tagId;
    String tagName;
    int plannedMinutes;
    long todaySeconds;
    String dayKey; // the phone's local date todaySeconds is for, "2026-12-19"
    String nextUpTitle;
    long goalSeconds;
    String dial; // JSON for FocusDialWidget: { segments: [[from, to, colour, planned]], peak }

    private QuickStart() {}

    static QuickStart load(Context ctx) {
        SharedPreferences p = prefs(ctx);
        QuickStart q = new QuickStart();
        q.apiBase = p.getString("apiBase", null);
        q.signedIn = p.getBoolean("signedIn", false);
        q.tagId = p.getString("tagId", null);
        q.tagName = p.getString("tagName", null);
        q.plannedMinutes = p.getInt("plannedMinutes", 0);
        q.todaySeconds = p.getLong("todaySeconds", 0);
        q.dayKey = p.getString("dayKey", null);
        q.nextUpTitle = p.getString("nextUpTitle", null);
        q.goalSeconds = p.getLong("goalSeconds", 0);
        q.dial = p.getString("dial", null);
        return q;
    }

    void save(Context ctx) {
        prefs(ctx).edit()
            .putString("apiBase", apiBase)
            .putBoolean("signedIn", signedIn)
            .putString("tagId", tagId)
            .putString("tagName", tagName)
            .putInt("plannedMinutes", plannedMinutes)
            .putLong("todaySeconds", todaySeconds)
            .putString("dayKey", dayKey)
            .putString("nextUpTitle", nextUpTitle)
            .putLong("goalSeconds", goalSeconds)
            .putString("dial", dial)
            .apply();
    }

    static void setSignedIn(Context ctx, boolean signedIn) {
        prefs(ctx).edit().putBoolean("signedIn", signedIn).apply();
    }

    /** Sign-out: nothing of the last person's stays on the home screen. */
    static void clear(Context ctx) {
        prefs(ctx).edit().clear().apply();
    }

    private static SharedPreferences prefs(Context ctx) {
        return ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }
}
