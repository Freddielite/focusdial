package app.focusdial;

import com.capacitorjs.plugins.pushnotifications.MessagingService;
import com.google.firebase.messaging.RemoteMessage;

import org.json.JSONObject;

import java.util.Map;

/**
 * Receives pushes, in place of the Capacitor plugin's own service (removed in
 * AndroidManifest.xml: Android delivers to one only). Messages with `fd` are
 * for this app's native code (backend lib/fcm.js): a notification with buttons,
 * or the day's reminders to set. Everything else goes on to the plugin.
 */
public class FocusMessagingService extends MessagingService {
    @Override
    public void onMessageReceived(RemoteMessage message) {
        Map<String, String> data = message.getData();
        String fd = data == null ? null : data.get("fd");
        if (fd == null) {
            super.onMessageReceived(message);
            return;
        }
        // Signed out here: these are about someone's day.
        if (!QuickStart.load(this).signedIn) return;
        try {
            if ("plan".equals(fd)) PlanReminders.set(getApplicationContext(), data.get("reminders"));
            else if ("note".equals(fd)) PlanNotifier.show(getApplicationContext(), data.get("title"), data.get("body"), new JSONObject(data.get("act")));
        } catch (Exception ignored) {
            // a message this version can't read
        }
    }
}
