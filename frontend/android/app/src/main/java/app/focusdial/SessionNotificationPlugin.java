package app.focusdial;

import android.content.Context;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Lets the web app show and clear the running-session notification
 * (src/native.js → showNativeSessionNotification). The notification itself
 * and its buttons live in SessionNotifier and SessionActionReceiver, so they
 * keep working after the app is closed.
 */
@CapacitorPlugin(name = "SessionNotification")
public class SessionNotificationPlugin extends Plugin {
    private static SessionNotificationPlugin instance;

    @Override
    public void load() {
        instance = this;
    }

    /**
     * show({ sessionId, startedAt (ms), tagName?, taskTitle?, quality?, apiBase })
     * Safe to call repeatedly (the app does on every refresh): it only
     * re-posts when something changed or the notification isn't showing.
     */
    @PluginMethod
    public void show(PluginCall call) {
        Context ctx = getContext();
        String id = call.getString("sessionId");
        // Accept any number (Integer, Long or Double): PluginCall.getDouble
        // returns null for a Long, which a millisecond timestamp is.
        Object rawStart = call.getData().opt("startedAt");
        Double startedAt = rawStart instanceof Number ? ((Number) rawStart).doubleValue() : null;
        String apiBase = call.getString("apiBase");
        if (id == null || startedAt == null || apiBase == null) {
            call.reject("sessionId, startedAt and apiBase are required");
            return;
        }
        // Do Not Disturb while focusing (FocusDnd). Before the notification
        // check, so it works even with this app's notifications turned off.
        FocusDnd.onSessionRunning(ctx, id);
        JSObject ret = new JSObject();
        if (!SessionNotifier.canNotify(ctx)) {
            // Notifications not allowed (Android 13+ asks first; that happens
            // from Settings → "Push on this device"). Never prompt from here.
            ret.put("shown", false);
            call.resolve(ret);
            return;
        }
        SessionNotifier.Session s = new SessionNotifier.Session();
        s.id = id;
        s.startedAt = startedAt.longValue();
        s.tagName = emptyToNull(call.getString("tagName"));
        s.taskTitle = emptyToNull(call.getString("taskTitle"));
        s.quality = emptyToNull(call.getString("quality"));
        Object rawPlan = call.getData().opt("plannedMinutes");
        s.plannedMinutes = rawPlan instanceof Number ? Math.max(0, Math.min(600, ((Number) rawPlan).intValue())) : 0;
        s.apiBase = apiBase;

        SessionNotifier.Session current = SessionNotifier.load(ctx);
        if (!s.sameAs(current) || !SessionNotifier.isRunningShown(ctx)) {
            SessionNotifier.save(ctx, s);
            // The app is open (this is called from the page), which is when
            // Android allows starting a foreground service.
            SessionNotifier.startTimer(ctx, s);
        }
        ret.put("shown", true);
        call.resolve(ret);
    }

    /** Removes the timer (the session was stopped in the app). Leaves any rating prompt alone. */
    @PluginMethod
    public void clear(PluginCall call) {
        Context ctx = getContext();
        SessionNotifier.forget(ctx);
        SessionNotifier.cancelRunning(ctx);
        FocusDnd.restore(ctx);
        call.resolve();
    }

    /** showBreak({ endsAt (ms), minutes }): the break countdown as a notification. */
    @PluginMethod
    public void showBreak(PluginCall call) {
        Object endsAt = call.getData().opt("endsAt");
        Object minutes = call.getData().opt("minutes");
        if (!(endsAt instanceof Number) || !(minutes instanceof Number)) {
            call.reject("endsAt and minutes are required");
            return;
        }
        SessionNotifier.showBreak(getContext(), ((Number) endsAt).longValue(), ((Number) minutes).intValue());
        call.resolve();
    }

    @PluginMethod
    public void clearBreak(PluginCall call) {
        SessionNotifier.endBreak(getContext());
        call.resolve();
    }

    /** -> { endsAt, minutes }, zeros when there's no break. */
    @PluginMethod
    public void getBreak(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("endsAt", SessionNotifier.breakEndsAt(getContext()));
        ret.put("minutes", SessionNotifier.breakMinutes(getContext()));
        call.resolve(ret);
    }

    static void emitStopped(String sessionId) {
        SessionNotificationPlugin p = instance;
        if (p == null) return;
        JSObject data = new JSObject();
        data.put("sessionId", sessionId);
        p.notifyListeners("stopped", data);
    }

    private static String emptyToNull(String v) {
        return v == null || v.isEmpty() ? null : v;
    }
}
