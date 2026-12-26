package app.focusdial;

import android.app.StatusBarManager;
import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Context;
import android.graphics.drawable.Icon;
import android.os.Build;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Keeps the home-screen widget and Quick Settings tile up to date from the
 * app (src/native.js syncHomeWidget). JS:
 *
 *   update({ apiBase, signedIn, tagId?, tagName?, plannedMinutes?,
 *            todaySeconds, dayKey, nextUpTitle?, goalSeconds?, dial? })
 *   clear()   on sign-out
 *   status()  -> { widgets, dialWidgets, canPinWidget, canAddTile, tileAdded }
 *   pinWidget({ kind: "focus" | "dial" })  Android's own "Add to home screen?" dialog (8+)
 *   addTile()    Android's own "Add tile?" dialog (13+) -> { result }
 */
@CapacitorPlugin(name = "HomeWidget")
public class HomeWidgetPlugin extends Plugin {

    @PluginMethod
    public void update(PluginCall call) {
        Context ctx = getContext();
        String apiBase = call.getString("apiBase");
        if (apiBase == null) {
            call.reject("apiBase is required");
            return;
        }
        // Rebuilt from what the app sends each time, so a field it leaves
        // out (no tag picked, nothing next) is cleared rather than kept stale.
        QuickStart q = QuickStart.load(ctx);
        q.apiBase = apiBase;
        q.signedIn = Boolean.TRUE.equals(call.getBoolean("signedIn", true));
        q.tagId = emptyToNull(call.getString("tagId"));
        q.tagName = emptyToNull(call.getString("tagName"));
        Object planned = call.getData().opt("plannedMinutes");
        q.plannedMinutes = planned instanceof Number ? ((Number) planned).intValue() : 0;
        Object today = call.getData().opt("todaySeconds");
        q.todaySeconds = today instanceof Number ? ((Number) today).longValue() : 0;
        q.dayKey = emptyToNull(call.getString("dayKey"));
        q.nextUpTitle = emptyToNull(call.getString("nextUpTitle"));
        Object goal = call.getData().opt("goalSeconds");
        q.goalSeconds = goal instanceof Number ? ((Number) goal).longValue() : 0;
        q.dial = emptyToNull(call.getString("dial"));
        q.save(ctx);
        FocusWidget.refresh(ctx);
        FocusTileService.refresh(ctx);
        call.resolve();
    }

    @PluginMethod
    public void clear(PluginCall call) {
        Context ctx = getContext();
        QuickStart.clear(ctx);
        FocusWidget.refresh(ctx);
        FocusTileService.refresh(ctx);
        call.resolve();
    }

    @PluginMethod
    public void status(PluginCall call) {
        int count = 0;
        try {
            int[] ids = AppWidgetManager.getInstance(getContext())
                .getAppWidgetIds(new ComponentName(getContext(), FocusWidget.class));
            count = ids == null ? 0 : ids.length;
        } catch (Exception ignored) {
            // no widget host
        }
        JSObject ret = new JSObject();
        ret.put("widgets", count);
        ret.put("dialWidgets", FocusDialWidget.count(getContext()));
        ret.put("canPinWidget", canPinWidget());
        ret.put("canAddTile", Build.VERSION.SDK_INT >= 33);
        ret.put("tileAdded", FocusTileService.isAdded(getContext()));
        call.resolve(ret);
    }

    private boolean canPinWidget() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return false;
        try {
            return AppWidgetManager.getInstance(getContext()).isRequestPinAppWidgetSupported();
        } catch (Exception e) {
            return false;
        }
    }

    @PluginMethod
    public void pinWidget(PluginCall call) {
        if (!canPinWidget()) {
            call.reject("unsupported");
            return;
        }
        try {
            AppWidgetManager.getInstance(getContext())
                .requestPinAppWidget(
                    new ComponentName(getContext(), "dial".equals(call.getString("kind")) ? FocusDialWidget.class : FocusWidget.class), null, null);
            call.resolve();
        } catch (Exception e) {
            call.reject("unsupported");
        }
    }

    @PluginMethod
    public void addTile(PluginCall call) {
        if (Build.VERSION.SDK_INT < 33) {
            call.reject("unsupported");
            return;
        }
        Context ctx = getContext();
        try {
            StatusBarManager sbm = ctx.getSystemService(StatusBarManager.class);
            sbm.requestAddTileService(
                new ComponentName(ctx, FocusTileService.class),
                ctx.getString(R.string.tile_label),
                Icon.createWithResource(ctx, R.drawable.ic_stat_focusdial),
                ctx.getMainExecutor(),
                result -> {
                    // 1 = already there, 2 = just added.
                    if (result != null && (result == 1 || result == 2)) FocusTileService.setAdded(ctx, true);
                    JSObject ret = new JSObject();
                    ret.put("result", result);
                    call.resolve(ret);
                }
            );
        } catch (Exception e) {
            call.reject("unsupported");
        }
    }

    private static String emptyToNull(String v) {
        return v == null || v.isEmpty() ? null : v;
    }
}
