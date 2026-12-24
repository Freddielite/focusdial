package app.focusdial;

import android.app.Notification;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;

import org.json.JSONObject;

import androidx.core.app.ServiceCompat;

/**
 * Keeps the running-session notification pinned near the top of the
 * notification shade. Android ranks foreground-service notifications
 * above ordinary ones; without this, every newer notification pushed the
 * timer further down.
 *
 * It does no work: the timer is drawn by Android (Chronometer) and the
 * buttons are handled by SessionActionReceiver. It only holds the
 * notification while a session runs and stops when it ends
 * (SessionNotifier.cancelRunning). Started by SessionNotifier.startTimer
 * from the open app, as Android requires.
 */
public class SessionTimerService extends Service {
    // Every tick: (Android 16) refresh the Live Update's progress bar, which
    // can't move by itself, and check with the server that this session is
    // still the one running. A session that ended some other way (another
    // device, a stop that never reached this phone) must not leave a ticking
    // notification behind until the app is next opened.
    private static final long FIRST_TICK_MS = 15_000L;
    private static final long TICK_MS = 30_000L;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable tick = new Runnable() {
        @Override
        public void run() {
            SessionNotifier.Session s = SessionNotifier.load(SessionTimerService.this);
            if (s == null) return;
            if (Build.VERSION.SDK_INT >= 36 && s.plannedMinutes > 0) {
                SessionNotifier.showRunning(SessionTimerService.this, s, null, true);
            }
            verifyStillRunning(s);
            handler.postDelayed(this, TICK_MS);
        }
    };

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        SessionNotifier.Session s = SessionNotifier.load(this);
        if (s == null || !SessionNotifier.canNotify(this)) {
            stopSelf();
            return START_NOT_STICKY;
        }
        Notification n = SessionNotifier.buildRunning(this, s, null, true);
        int type = Build.VERSION.SDK_INT >= 34 ? ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE : 0;
        try {
            ServiceCompat.startForeground(this, SessionNotifier.RUNNING_ID, n, type);
        } catch (Exception e) {
            // Not allowed right now: keep the plain notification and step aside.
            SessionNotifier.showRunning(this, s, null, true);
            stopSelf();
            return START_NOT_STICKY;
        }
        // Gentle distraction blocking watches only while this service lives.
        DistractionGuard.start(getApplicationContext());
        handler.removeCallbacks(tick);
        handler.postDelayed(tick, FIRST_TICK_MS);
        // If Android ever kills it, bring it back from the saved session (a
        // null intent then; the session comes from SharedPreferences anyway).
        return START_STICKY;
    }

    /**
     * Asks the server what is running (GET /sessions/running) and, if it
     * isn't this session any more, clears the notification, the timer service
     * and Do Not Disturb. Off the main thread; on any error (offline, signed
     * out, server asleep) it does nothing, because not knowing is not a
     * reason to drop a timer.
     */
    private void verifyStillRunning(final SessionNotifier.Session s) {
        if (s.id == null || s.apiBase == null) return;
        final Context app = getApplicationContext();
        new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    SessionApi.Response r = SessionApi.get(s.apiBase + "/sessions/running", SessionApi.cookieFor(s.apiBase));
                    if (r.code != 200) return;
                    String body = r.body == null ? "" : r.body.trim();
                    boolean gone = body.isEmpty() || body.equals("null");
                    if (!gone) gone = !s.id.equals(new JSONObject(body).optString("id"));
                    if (!gone) return;
                    handler.post(new Runnable() {
                        @Override
                        public void run() {
                            SessionNotifier.Session now = SessionNotifier.load(app);
                            // Only if it is still the same session (the person may have just started another).
                            if (now != null && s.id.equals(now.id)) {
                                SessionNotifier.forget(app);
                                SessionNotifier.cancelRunning(app);
                            }
                        }
                    });
                } catch (Throwable ignored) {
                    // offline or unreadable: leave the notification alone
                }
            }
        }, "fd-verify-session").start();
    }

    @Override
    public void onDestroy() {
        handler.removeCallbacks(tick);
        DistractionGuard.stop(getApplicationContext());
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE);
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
