package app.focusdial;

import android.content.Context;
import android.os.Build;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Exposes the phone's Material You (dynamic colour) palette to the web app.
 *
 * On Android 12+ the system builds tonal palettes from the wallpaper and
 * publishes them as android.R.color.system_accent1_* etc. A native app is
 * allowed to read them directly - unlike a web page in Chrome, which is
 * deliberately denied them for privacy. The web side (src/dynamicColor.js)
 * takes "seed" and generates FocusDial's full light/dark palette from it.
 */
@CapacitorPlugin(name = "DynamicColor")
public class DynamicColorPlugin extends Plugin {

    private static String hex(Context ctx, int resId) {
        int c = ctx.getResources().getColor(resId, ctx.getTheme());
        return String.format("#%06x", 0xFFFFFF & c);
    }

    @PluginMethod
    public void getColors(PluginCall call) {
        JSObject ret = new JSObject();
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
            ret.put("available", false);
            call.resolve(ret);
            return;
        }
        Context ctx = getContext();
        ret.put("available", true);
        // Tone ~50 of the primary accent palette: the colour Android's own
        // apps build their scheme from. Used as FocusDial's seed.
        ret.put("seed", hex(ctx, android.R.color.system_accent1_500));
        ret.put("accent1_200", hex(ctx, android.R.color.system_accent1_200));
        ret.put("accent1_600", hex(ctx, android.R.color.system_accent1_600));
        ret.put("accent2_500", hex(ctx, android.R.color.system_accent2_500));
        ret.put("accent3_500", hex(ctx, android.R.color.system_accent3_500));
        ret.put("neutral1_500", hex(ctx, android.R.color.system_neutral1_500));
        call.resolve(ret);
    }
}
