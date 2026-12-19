package app.focusdial;

import android.content.Intent;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * "Share → FocusDial" from any app (a link, a selected sentence, an email
 * subject) becomes a new task. MainActivity receives the ACTION_SEND
 * intent and hands it here; the web app (src/native.js) picks it up with
 * takePending() at start-up, or through the "shared" event while open,
 * and opens the add-task form filled in.
 */
@CapacitorPlugin(name = "ShareTarget")
public class ShareTargetPlugin extends Plugin {
    private static ShareTargetPlugin instance;
    private static JSObject pending;

    @Override
    public void load() {
        instance = this;
    }

    /** From MainActivity, for a launch or a new intent. True if it was a share. */
    static boolean handle(Intent intent) {
        if (intent == null || !Intent.ACTION_SEND.equals(intent.getAction())) return false;
        String type = intent.getType();
        if (type == null || !type.startsWith("text/")) return false;
        String text = intent.getStringExtra(Intent.EXTRA_TEXT);
        String subject = intent.getStringExtra(Intent.EXTRA_SUBJECT);
        if ((text == null || text.trim().isEmpty()) && (subject == null || subject.trim().isEmpty())) return false;
        JSObject data = new JSObject();
        data.put("text", text == null ? "" : text);
        data.put("subject", subject == null ? "" : subject);
        ShareTargetPlugin p = instance;
        if (p != null && p.hasListeners("shared")) {
            // The app is open and listening: deliver now, keep nothing.
            p.notifyListeners("shared", data);
            pending = null;
        } else {
            // Cold start: the app asks for it once it has loaded.
            pending = data;
        }
        return true;
    }

    /** The last share not yet handled, or {} ; clears it. */
    @PluginMethod
    public void takePending(PluginCall call) {
        JSObject ret = pending != null ? pending : new JSObject();
        pending = null;
        call.resolve(ret);
    }
}
