package app.focusdial;

import android.app.Notification;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;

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
        // If Android ever kills it, bring it back from the saved session (a
        // null intent then; the session comes from SharedPreferences anyway).
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE);
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
