package app.focusdial;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Handler;
import android.os.Looper;

import org.json.JSONObject;


/**
 * Handles taps on the session notification's buttons, with or without the
 * app open (see SessionNotifier):
 *
 * - ACTION_START: from the home-screen widget's Start button: start a
 *   session with the last-used tag and length (SessionApi.start).
 * - ACTION_STOP: POST /api/sessions/:id/stop, then swap the timer for a
 *   "How focused were you?" notification.
 * - ACTION_RATE: POST /api/sessions/:id/quality.
 * - ACTION_DISMISSED: the timer was swiped away (possible on Android 14+)
 *   while the session still runs, so put it straight back.
 *
 * Requests carry the WebView's login cookie, the same way MainActivity's
 * download handler does, so they're made as the signed-in user. They send
 * no Origin header, which the backend's CSRF check allows.
 */
public class SessionActionReceiver extends BroadcastReceiver {
    static final String ACTION_START = "app.focusdial.session.START";
    static final String ACTION_STOP = "app.focusdial.session.STOP";
    static final String ACTION_RATE = "app.focusdial.session.RATE";
    static final String ACTION_DISMISSED = "app.focusdial.session.DISMISSED";
    static final String EXTRA_SESSION_ID = "sessionId";
    static final String EXTRA_QUALITY = "quality";
    static final String EXTRA_API_BASE = "apiBase";
    static final String EXTRA_FROM_WIDGET = "fromWidget";

    @Override
    public void onReceive(Context context, Intent intent) {
        Context ctx = context.getApplicationContext();
        String action = intent.getAction();
        String sessionId = intent.getStringExtra(EXTRA_SESSION_ID);
        if (action == null) return;
        if (ACTION_START.equals(action)) {
            start(ctx);
            return;
        }
        if (sessionId == null) return;

        if (ACTION_DISMISSED.equals(action)) {
            SessionNotifier.Session s = SessionNotifier.load(ctx);
            if (s != null && sessionId.equals(s.id)) SessionNotifier.showRunning(ctx, s, null, true);
            return;
        }
        if (ACTION_STOP.equals(action)) {
            stop(ctx, sessionId, intent.getStringExtra(EXTRA_API_BASE));
        } else if (ACTION_RATE.equals(action)) {
            rate(ctx, sessionId, intent.getStringExtra(EXTRA_QUALITY), intent.getStringExtra(EXTRA_API_BASE));
        }
    }

    private void start(Context ctx) {
        if (SessionNotifier.load(ctx) != null) {
            FocusWidget.refresh(ctx); // already running: just show it
            return;
        }
        PendingResult pending = goAsync();
        new Thread(() -> {
            try {
                SessionApi.Result r = SessionApi.start(ctx);
                if (!r.ok && r.message != null) SessionNotifier.showRatingResult(ctx, "Couldn't start", r.message, false);
            } finally {
                FocusWidget.refresh(ctx);
                FocusTileService.refresh(ctx);
                pending.finish();
            }
        }).start();
    }

    private void stop(Context ctx, String sessionId, String apiBaseExtra) {
        SessionNotifier.Session s = SessionNotifier.load(ctx);
        if (s == null || !sessionId.equals(s.id)) {
            // Already stopped (from the app or another tap): nothing to do.
            SessionNotifier.cancelRunning(ctx);
            return;
        }
        if (s.id.startsWith("local-")) {
            // Started offline in the app (offline.js) and not synced yet:
            // the server doesn't know it, so only the app can stop it.
            SessionNotifier.showRunning(ctx, s, "Open FocusDial to stop this session", true);
            return;
        }
        String apiBase = s.apiBase != null ? s.apiBase : apiBaseExtra;
        if (apiBase == null) {
            SessionNotifier.showRunning(ctx, s, "Open the app to stop this session", true);
            return;
        }
        SessionNotifier.showRunning(ctx, s, "Stopping…", false);
        String cookie = SessionApi.cookieFor(apiBase);
        PendingResult pending = goAsync();
        new Thread(() -> {
            try {
                SessionApi.Response r = SessionApi.post(apiBase + "/sessions/" + sessionId + "/stop", "{}", cookie);
                if (r.code == 200) {
                    JSONObject j = new JSONObject(r.body);
                    String tag = j.isNull("tag_name") ? s.tagName : j.optString("tag_name", s.tagName);
                    String quality = j.isNull("quality") ? null : j.optString("quality", null);
                    long seconds = Math.max(0, (System.currentTimeMillis() - s.startedAt) / 1000);
                    SessionNotifier.forget(ctx);
                    SessionNotifier.cancelRunning(ctx);
                    SessionNotifier.showRatingPrompt(ctx, sessionId, apiBase, seconds, tag, quality);
                    emitStopped(sessionId);
                } else if (r.code == 404) {
                    // Stopped somewhere else already.
                    SessionNotifier.forget(ctx);
                    SessionNotifier.cancelRunning(ctx);
                    emitStopped(sessionId);
                } else if (r.code == 401) {
                    SessionNotifier.showRunning(ctx, s, "You're signed out. Open the app to stop.", true);
                } else {
                    SessionNotifier.showRunning(ctx, s, "Couldn't stop. Try again or open the app.", true);
                }
            } catch (Exception e) {
                SessionNotifier.showRunning(ctx, s, "No connection. Try again or open the app.", true);
            } finally {
                FocusWidget.refresh(ctx);
                FocusTileService.refresh(ctx);
                pending.finish();
            }
        }).start();
    }

    private void rate(Context ctx, String sessionId, String quality, String apiBase) {
        if (quality == null || apiBase == null) return;
        String label = SessionNotifier.qualityLabel(quality);
        SessionNotifier.showRatingResult(ctx, "Saving…", label, false);
        String cookie = SessionApi.cookieFor(apiBase);
        PendingResult pending = goAsync();
        new Thread(() -> {
            try {
                SessionApi.Response r = SessionApi.post(apiBase + "/sessions/" + sessionId + "/quality",
                    new JSONObject().put("quality", quality).toString(), cookie);
                if (r.code == 200) {
                    SessionNotifier.showRatingResult(ctx, "Session rated", label + " ✓", true);
                    emitStopped(sessionId);
                } else {
                    SessionNotifier.showRatingResult(ctx, "Couldn't save the rating", "Open the app to rate this session.", false);
                }
            } catch (Exception e) {
                SessionNotifier.showRatingResult(ctx, "Couldn't save the rating", "No connection. Rate it in the app.", false);
            } finally {
                pending.finish();
            }
        }).start();
    }

    /** Lets an open app refresh its timer (SessionNotificationPlugin "stopped" event). */
    private static void emitStopped(String sessionId) {
        new Handler(Looper.getMainLooper()).post(() -> SessionNotificationPlugin.emitStopped(sessionId));
    }
}
