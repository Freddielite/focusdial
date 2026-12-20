package app.focusdial;

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.net.Uri;
import android.provider.Settings;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONException;

import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/**
 * The Settings side of gentle distraction blocking (see DistractionGuard).
 * JS: frontend/src/native.js (Distraction).
 */
@CapacitorPlugin(name = "Distraction")
public class DistractionPlugin extends Plugin {

    /** { enabled, usageAccess, overlayAccess, packages: string[] } */
    @PluginMethod
    public void status(PluginCall call) {
        Context ctx = getContext();
        JSObject ret = new JSObject();
        ret.put("enabled", DistractionGuard.isEnabled(ctx));
        ret.put("usageAccess", DistractionGuard.hasUsageAccess(ctx));
        ret.put("overlayAccess", DistractionGuard.hasOverlayAccess(ctx));
        JSArray pkgs = new JSArray();
        for (String p : DistractionGuard.packages(ctx)) pkgs.put(p);
        ret.put("packages", pkgs);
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
        DistractionGuard.setEnabled(getContext(), enabled);
        status(call);
    }

    /** { packages: string[] } - replaces the list of apps that trigger the card. */
    @PluginMethod
    public void setPackages(PluginCall call) {
        JSArray arr = call.getArray("packages");
        if (arr == null) {
            call.reject("packages is required");
            return;
        }
        Set<String> pkgs = new HashSet<>();
        try {
            for (int i = 0; i < arr.length(); i++) {
                String p = arr.getString(i);
                if (p != null && !p.isEmpty()) pkgs.add(p);
            }
        } catch (JSONException e) {
            call.reject("packages must be a list of package names");
            return;
        }
        DistractionGuard.setPackages(getContext(), pkgs);
        status(call);
    }

    /** { apps: [{ package, label }] } - every app with a launcher icon, A to Z. */
    @PluginMethod
    public void listApps(PluginCall call) {
        Context ctx = getContext();
        PackageManager pm = ctx.getPackageManager();
        Intent main = new Intent(Intent.ACTION_MAIN);
        main.addCategory(Intent.CATEGORY_LAUNCHER);
        List<ResolveInfo> infos = pm.queryIntentActivities(main, 0);

        final List<String[]> rows = new ArrayList<>();
        Set<String> seen = new HashSet<>();
        for (ResolveInfo ri : infos) {
            String pkg = ri.activityInfo.packageName;
            if (pkg.equals(ctx.getPackageName()) || !seen.add(pkg)) continue;
            rows.add(new String[] {pkg, String.valueOf(ri.loadLabel(pm))});
        }
        Collections.sort(rows, new Comparator<String[]>() {
            @Override
            public int compare(String[] a, String[] b) {
                return a[1].compareToIgnoreCase(b[1]);
            }
        });

        JSArray apps = new JSArray();
        for (String[] r : rows) {
            JSObject o = new JSObject();
            o.put("package", r[0]);
            o.put("label", r[1]);
            apps.put(o);
        }
        JSObject ret = new JSObject();
        ret.put("apps", apps);
        call.resolve(ret);
    }

    /** The system page where the person grants Usage Access. */
    @PluginMethod
    public void openUsageSettings(PluginCall call) {
        launch(call, new Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS));
    }

    /** The system page where the person allows "Display over other apps". */
    @PluginMethod
    public void openOverlaySettings(PluginCall call) {
        Intent i = new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:" + getContext().getPackageName()));
        launch(call, i);
    }

    private void launch(PluginCall call, Intent i) {
        try {
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            call.resolve();
        } catch (Exception e) {
            call.reject("Couldn't open the settings page.");
        }
    }
}
