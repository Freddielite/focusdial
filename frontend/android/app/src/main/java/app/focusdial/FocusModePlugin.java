package app.focusdial;

import android.content.Context;
import android.content.Intent;
import android.provider.Settings;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * The Settings side of "Do Not Disturb while focusing" (see FocusDnd).
 * JS: frontend/src/native.js (FocusMode).
 */
@CapacitorPlugin(name = "FocusMode")
public class FocusModePlugin extends Plugin {

    /** { granted, enabled, active } */
    @PluginMethod
    public void status(PluginCall call) {
        Context ctx = getContext();
        JSObject ret = new JSObject();
        ret.put("granted", FocusDnd.isGranted(ctx));
        ret.put("enabled", FocusDnd.isEnabled(ctx));
        ret.put("active", FocusDnd.isActive(ctx));
        call.resolve(ret);
    }

    /** { enabled: boolean } */
    @PluginMethod
    public void setEnabled(PluginCall call) {
        Boolean enabled = call.getBoolean("enabled");
        if (enabled == null) {
            call.reject("enabled is required");
            return;
        }
        FocusDnd.setEnabled(getContext(), enabled);
        status(call);
    }

    /** Opens the system page where the person grants Do Not Disturb access. */
    @PluginMethod
    public void openSettings(PluginCall call) {
        try {
            Intent i = new Intent(Settings.ACTION_NOTIFICATION_POLICY_ACCESS_SETTINGS);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            call.resolve();
        } catch (Exception e) {
            call.reject("Couldn't open Do Not Disturb settings");
        }
    }
}
