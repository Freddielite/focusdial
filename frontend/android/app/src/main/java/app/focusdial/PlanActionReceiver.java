package app.focusdial;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Handler;
import android.os.Looper;

import org.json.JSONObject;

import java.text.DateFormat;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;

/**
 * A reminder's alarm going off, the buttons on the brain's messages
 * (PlanNotifier), and setting the alarms again after a restart. Requests carry
 * the WebView's login cookie, like SessionActionReceiver's.
 */
public class PlanActionReceiver extends BroadcastReceiver {
    static final String ACTION_ALARM = "app.focusdial.plan.ALARM";
    static final String ACTION_START = "app.focusdial.plan.START";
    static final String ACTION_LATER = "app.focusdial.plan.LATER";
    static final String ACTION_CANT = "app.focusdial.plan.CANT";
    static final String ACTION_REASON = "app.focusdial.plan.REASON";
    static final String ACTION_YES = "app.focusdial.plan.YES";
    static final String ACTION_NO = "app.focusdial.plan.NO";
    static final String ACTION_SLEEP = "app.focusdial.plan.SLEEP";
    static final String ACTION_ENERGY = "app.focusdial.plan.ENERGY";
    static final String EXTRA_ID = "id";
    static final String EXTRA_ACT = "act";
    static final String EXTRA_VALUE = "value";

    /** A call that can fail, run off the main thread. */
    private interface Work {
        void run() throws Exception;
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        final Context ctx = context.getApplicationContext();
        final String action = intent == null ? null : intent.getAction();
        if (action == null) return;
        if (Intent.ACTION_BOOT_COMPLETED.equals(action) || Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)) {
            PlanReminders.armAll(ctx);
            return;
        }
        if (ACTION_ALARM.equals(action)) {
            JSONObject r = PlanReminders.find(ctx, intent.getStringExtra(EXTRA_ID));
            if (r != null && QuickStart.load(ctx).signedIn) PlanNotifier.block(ctx, r, null, null);
            return;
        }
        final JSONObject act;
        try {
            act = new JSONObject(intent.getStringExtra(EXTRA_ACT));
        } catch (Exception e) {
            return;
        }
        final String value = intent.getStringExtra(EXTRA_VALUE);
        final QuickStart q = QuickStart.load(ctx);
        final boolean about = act.optString("id").startsWith("ask:");
        final int note = ACTION_SLEEP.equals(action) || ACTION_ENERGY.equals(action) ? PlanNotifier.MORNING_ID : about ? PlanNotifier.ASK_ID : PlanNotifier.BLOCK_ID;
        if (q.apiBase == null || !q.signedIn) {
            PlanNotifier.result(ctx, note, "You're signed out", "Open FocusDial to sign in.", false);
            return;
        }

        if (ACTION_START.equals(action)) {
            start(ctx, q, act, note);
        } else if (ACTION_LATER.equals(action)) {
            later(ctx, q, act, note);
        } else if (ACTION_CANT.equals(action)) {
            // Ask why at once; the plan is remade meanwhile.
            PlanNotifier.reasons(ctx, note, act);
            work(ctx, note, () -> {
                SessionApi.Response r = post(q, "/brain/skip", new JSONObject().put("start", act.optString("start")));
                if (r.code >= 400 && r.code != 409) failed(ctx, note, r.code);
            });
        } else if (ACTION_REASON.equals(action)) {
            PlanNotifier.result(ctx, note, "Thanks", "That helps the next plan.", true);
            work(ctx, note, () -> {
                JSONObject body = new JSONObject().put("start", act.optString("start")).put("reason", value);
                SessionApi.Response r = post(q, "/brain/reason", body);
                if (r.code == 409) {
                    // "Can't now" didn't get there (yet): do that first. It changes
                    // nothing if it did.
                    post(q, "/brain/skip", new JSONObject().put("start", act.optString("start")));
                    r = post(q, "/brain/reason", body);
                }
                if (r.code >= 400 && r.code != 409) failed(ctx, note, r.code);
            });
        } else if (ACTION_YES.equals(action) || ACTION_NO.equals(action)) {
            final boolean yes = ACTION_YES.equals(action);
            if (yes) PlanNotifier.result(ctx, note, "Adding it…", act.optString("title"), false);
            else PlanNotifier.reasons(ctx, note, act);
            work(ctx, note, () -> {
                SessionApi.Response r = post(q, "/brain/answer", new JSONObject().put("start", act.optString("start")).put("yes", yes));
                if (r.code == 200 && yes) {
                    PlanNotifier.result(ctx, note, "Added", act.optString("title") + " is in your log.", true);
                    refreshApp();
                } else if (r.code == 409 && yes) {
                    PlanNotifier.result(ctx, note, "Already there", "That time is in your log.", true);
                } else if (r.code >= 400 && r.code != 409) {
                    failed(ctx, note, r.code);
                }
            });
        } else if (ACTION_SLEEP.equals(action) || ACTION_ENERGY.equals(action)) {
            final boolean sleep = ACTION_SLEEP.equals(action);
            if (sleep) PlanNotifier.energy(ctx, act);
            else PlanNotifier.result(ctx, note, "Thanks", "Have a good day.", true);
            work(ctx, note, () -> {
                JSONObject body = new JSONObject().put(sleep ? "sleep" : "energy", Integer.parseInt(value));
                SessionApi.Response r = SessionApi.send("PUT", q.apiBase + "/checkins/" + act.optString("day"), body.toString(), SessionApi.cookieFor(q.apiBase));
                if (r.code >= 400) failed(ctx, note, r.code);
            });
        }
    }

    private void start(Context ctx, QuickStart q, JSONObject act, int note) {
        if (SessionNotifier.load(ctx) != null) {
            PlanNotifier.cancel(ctx, note); // one is running already
            return;
        }
        PlanNotifier.result(ctx, note, "Starting…", act.optString("title"), false);
        work(ctx, note, () -> {
            JSONObject body = new JSONObject();
            body.put("tag_id", act.isNull("tag_id") ? JSONObject.NULL : act.optString("tag_id"));
            body.put("task_id", act.isNull("task_id") ? JSONObject.NULL : act.optString("task_id"));
            body.put("planned_minutes", act.optInt("minutes", 25));
            body.put("device_name", SessionApi.deviceName());
            body.put("reminder", act.optString("id")); // which one was answered
            SessionApi.Result r = SessionApi.startWith(ctx, q.apiBase, body);
            if (r.ok) {
                PlanNotifier.cancel(ctx, note); // the timer notification takes over
                refreshApp();
            } else {
                PlanNotifier.result(ctx, note, "Couldn't start", r.message, false);
            }
            FocusWidget.refresh(ctx);
            FocusTileService.refresh(ctx);
        });
    }

    /** Set on the phone first, so it comes even if the server can't be reached. */
    private void later(Context ctx, QuickStart q, JSONObject act, int note) {
        final long to = PlanLogic.snoozeTo(System.currentTimeMillis());
        final String iso = iso(to);
        try {
            JSONObject next = new JSONObject(act.toString());
            next.put("id", "block:" + iso).put("start", iso).put("at", iso);
            PlanReminders.snooze(ctx, next);
        } catch (Exception e) {
            return;
        }
        PlanNotifier.result(ctx, note, "Moved to " + DateFormat.getTimeInstance(DateFormat.SHORT).format(new Date(to)), act.optString("title"), true);
        work(ctx, note, () -> {
            // 409: no longer in the plan. The reminder still comes, as asked.
            post(q, "/brain/snooze", new JSONObject().put("start", act.optString("start")).put("to", iso));
        }, true);
    }

    // ---------- helpers ----------

    private static SessionApi.Response post(QuickStart q, String path, JSONObject body) throws Exception {
        return SessionApi.post(q.apiBase + path, body.toString(), SessionApi.cookieFor(q.apiBase));
    }

    private void work(Context ctx, int note, Work w) {
        work(ctx, note, w, false);
    }

    private void work(final Context ctx, final int note, final Work w, final boolean quiet) {
        final PendingResult pending = goAsync();
        new Thread(() -> {
            try {
                w.run();
            } catch (Exception e) {
                if (!quiet) PlanNotifier.result(ctx, note, "No connection", "That wasn't saved. Open FocusDial to try again.", false);
            } finally {
                pending.finish();
            }
        }).start();
    }

    private static void failed(Context ctx, int note, int code) {
        PlanNotifier.result(ctx, note, "That wasn't saved", code == 401 ? "You're signed out. Open FocusDial." : "Open FocusDial to try again.", false);
    }

    /** As JavaScript's toISOString writes it: the server compares these. */
    static String iso(long t) {
        SimpleDateFormat f = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
        f.setTimeZone(TimeZone.getTimeZone("UTC"));
        return f.format(new Date(t));
    }

    /** An open app loads what changed. */
    private static void refreshApp() {
        new Handler(Looper.getMainLooper()).post(() -> SessionNotificationPlugin.emitStopped(""));
    }
}
