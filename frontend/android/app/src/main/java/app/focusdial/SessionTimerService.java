package app.focusdial;

import android.app.Notification;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;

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
    // Android 16 Live Update: the progress bar can't move by itself, so
    // re-post the notification once a minute while the service holds it.
    private static final long TICK_MS = 60_000L;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable tick = new Runnable() {
        @Override
        public void run() {
            SessionNotifier.Session s = SessionNotifier.load(SessionTimerService.this);
            if (s == null) return;
            if (Build.VERSION.SDK_INT >= 36 && s.plannedMinutes > 0) {
                SessionNotifier.showRunning(SessionTimerService.this, s, null, true);
            }
            // The dial widget grows with the session.
            FocusDialWidget.refresh(SessionTimerService.this);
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
        handler.postDelayed(tick, TICK_MS);
        // If Android ever kills it, bring it back from the saved session (a
        // null intent then; the session comes from SharedPreferences anyway).
        return START_STICKY;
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
