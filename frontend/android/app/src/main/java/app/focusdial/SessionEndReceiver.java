package app.focusdial;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Fires at a session's planned end (see SessionEndAlarm) and shows the "time's up" alert. */
public class SessionEndReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context ctx, Intent intent) {
        if (intent != null && SessionEndAlarm.ACTION_BREAK_END.equals(intent.getAction())) {
            boolean onBreak = SessionNotifier.breakEndsAt(ctx) > 0;
            SessionNotifier.endBreak(ctx);
            // On screen, the app's own chime and card already say it.
            if (onBreak && !MainActivity.isInForeground()) SessionNotifier.showBreakOver(ctx);
            return;
        }
        if (intent == null || !SessionEndAlarm.ACTION_END.equals(intent.getAction())) return;
        String id = intent.getStringExtra(SessionEndAlarm.EXTRA_SESSION_ID);
        SessionNotifier.Session s = SessionNotifier.load(ctx);
        // Only for the session this alarm was set for, and only if it's still running.
        if (s == null || id == null || !id.equals(s.id) || s.plannedMinutes <= 0) return;
        // On screen, the in-app chime and the room already say it.
        if (MainActivity.isInForeground()) return;
        SessionNotifier.showTimeUp(ctx, s);
    }
}
