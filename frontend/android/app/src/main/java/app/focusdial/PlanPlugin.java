package app.focusdial;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * The day's reminders from the open app (src/native.js syncPlanReminders). That
 * this plugin exists also tells the app, and through it the server, that this
 * phone can show buttons.
 *
 *   set({ reminders })  a JSON list, replacing the last one
 *   clear()             on sign-out
 */
@CapacitorPlugin(name = "PlanReminders")
public class PlanPlugin extends Plugin {
    @PluginMethod
    public void set(PluginCall call) {
        PlanReminders.set(getContext(), call.getString("reminders", "[]"));
        call.resolve();
    }

    @PluginMethod
    public void clear(PluginCall call) {
        PlanReminders.clear(getContext());
        for (int id : new int[] {PlanNotifier.BLOCK_ID, PlanNotifier.ASK_ID, PlanNotifier.MORNING_ID}) PlanNotifier.cancel(getContext(), id);
        call.resolve();
    }
}
