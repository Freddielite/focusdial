package app.focusdial;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.Iterator;

/**
 * Today's reminders, kept on the phone and set as alarms, so they come on time
 * with the app closed, the server asleep or no connection. The server decides
 * which and when (backend lib/brain.js syncPhone); the list arrives with a
 * silent push (FocusMessagingService) or from the open app (PlanPlugin), and
 * each new list replaces the last. The server also sends every reminder itself:
 * whichever comes first is shown, the other has the same id and is dropped.
 *
 * A reminder: { id, at, start, title, minutes, tag_id, task_id }
 */
final class PlanReminders {
    private static final String PREFS = "focusdial_plan";
    private static final String KEY_LIST = "reminders";
    private static final String KEY_SNOOZED = "snoozed";
    private static final String KEY_SHOWN = "shown";

    private PlanReminders() {}

    private static SharedPreferences prefs(Context ctx) {
        return ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static synchronized void set(Context ctx, String json) {
        JSONArray next;
        try {
            next = new JSONArray(json == null || json.isEmpty() ? "[]" : json);
        } catch (Exception e) {
            return; // not a list: keep what's there
        }
        cancelAll(ctx, list(ctx, KEY_LIST));
        prefs(ctx).edit().putString(KEY_LIST, next.toString()).apply();
        armAll(ctx);
    }

    /** "In 15 min": the phone's own, kept until it's shown or a day is over. */
    static synchronized void snooze(Context ctx, JSONObject reminder) {
        JSONArray one = new JSONArray();
        one.put(reminder);
        cancelAll(ctx, list(ctx, KEY_SNOOZED));
        prefs(ctx).edit().putString(KEY_SNOOZED, one.toString()).apply();
        armAll(ctx);
    }

    /** Also after a restart or an update, when Android has forgotten the alarms. */
    static synchronized void armAll(Context ctx) {
        for (String key : new String[] {KEY_LIST, KEY_SNOOZED}) {
            JSONArray a = list(ctx, key);
            for (int i = 0; i < a.length(); i++) {
                JSONObject r = a.optJSONObject(i);
                if (r != null) arm(ctx, r);
            }
        }
    }

    /** Signed out, or reminders switched off. */
    static synchronized void clear(Context ctx) {
        cancelAll(ctx, list(ctx, KEY_LIST));
        cancelAll(ctx, list(ctx, KEY_SNOOZED));
        prefs(ctx).edit().clear().apply();
    }

    /** The stored reminder with this id, or null if a newer list dropped it. */
    static synchronized JSONObject find(Context ctx, String id) {
        for (String key : new String[] {KEY_LIST, KEY_SNOOZED}) {
            JSONArray a = list(ctx, key);
            for (int i = 0; i < a.length(); i++) {
                JSONObject r = a.optJSONObject(i);
                if (r != null && id != null && id.equals(r.optString("id"))) return r;
            }
        }
        return null;
    }

    /** True the first time only: the alarm and the server's push race for it. */
    static synchronized boolean claim(Context ctx, String id) {
        long now = System.currentTimeMillis();
        JSONObject shown = shown(ctx);
        if (shown.has(id)) return false;
        try {
            for (Iterator<String> it = shown.keys(); it.hasNext(); ) {
                if (now - shown.optLong(it.next()) > PlanLogic.REMEMBER) it.remove();
            }
            shown.put(id, now);
        } catch (Exception ignored) {
            // at worst it's shown twice
        }
        prefs(ctx).edit().putString(KEY_SHOWN, shown.toString()).commit();
        return true;
    }

    static synchronized boolean wasShown(Context ctx, String id) {
        return shown(ctx).has(id);
    }

    private static JSONObject shown(Context ctx) {
        try {
            return new JSONObject(prefs(ctx).getString(KEY_SHOWN, "{}"));
        } catch (Exception e) {
            return new JSONObject();
        }
    }

    private static JSONArray list(Context ctx, String key) {
        try {
            return new JSONArray(prefs(ctx).getString(key, "[]"));
        } catch (Exception e) {
            return new JSONArray();
        }
    }

    // ---------- alarms ----------

    private static PendingIntent pending(Context ctx, String id) {
        Intent i = new Intent(ctx, PlanActionReceiver.class).setAction(PlanActionReceiver.ACTION_ALARM);
        i.putExtra(PlanActionReceiver.EXTRA_ID, id);
        return PendingIntent.getBroadcast(ctx, PlanLogic.code(PlanActionReceiver.ACTION_ALARM, id, ""), i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static void arm(Context ctx, JSONObject r) {
        try {
            String id = r.getString("id");
            long at = SessionApi.parseIso(r.getString("at"));
            if (at <= System.currentTimeMillis() || wasShown(ctx, id)) return;
            AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
            if (am == null) return;
            PendingIntent pi = pending(ctx, id);
            if (Build.VERSION.SDK_INT >= 31 && !am.canScheduleExactAlarms()) am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
            else if (Build.VERSION.SDK_INT >= 23) am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
            else am.setExact(AlarmManager.RTC_WAKEUP, at, pi);
        } catch (Throwable ignored) {
            // the server's own message still comes
        }
    }

    private static void cancelAll(Context ctx, JSONArray a) {
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        for (int i = 0; i < a.length(); i++) {
            JSONObject r = a.optJSONObject(i);
            if (r == null) continue;
            try {
                am.cancel(pending(ctx, r.optString("id")));
            } catch (Throwable ignored) {
                // nothing armed
            }
        }
    }
}
