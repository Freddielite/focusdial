package app.focusdial;

import android.content.ClipData;
import android.content.Intent;
import android.net.Uri;
import android.util.Base64;

import androidx.core.content.FileProvider;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;

/**
 * Android's share sheet for a picture made in the app (the weekly card,
 * src/components/ShareWeek.jsx): share({ data: base64 PNG, fileName }).
 * The file sits in the app's cache and only the app picked can read it.
 */
@CapacitorPlugin(name = "ShareImage")
public class ShareImagePlugin extends Plugin {
    private static final int MAX_BASE64 = 12 * 1024 * 1024;

    @PluginMethod
    public void share(PluginCall call) {
        String data = call.getString("data");
        String name = call.getString("fileName", "focusdial.png");
        if (data == null || data.isEmpty() || data.length() > MAX_BASE64) {
            call.reject("data is required");
            return;
        }
        // Never a path: letters, digits, dot, dash and underscore only.
        String safe = name.replaceAll("[^A-Za-z0-9._-]", "_");
        try {
            File dir = new File(getContext().getCacheDir(), "shared");
            if (!dir.exists() && !dir.mkdirs()) throw new Exception("no cache folder");
            File[] old = dir.listFiles();
            if (old != null) for (File f : old) f.delete();
            File file = new File(dir, safe);
            try (FileOutputStream out = new FileOutputStream(file)) {
                out.write(Base64.decode(data, Base64.DEFAULT));
            }
            Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", file);
            Intent send = new Intent(Intent.ACTION_SEND);
            send.setType("image/png");
            send.putExtra(Intent.EXTRA_STREAM, uri);
            send.setClipData(ClipData.newRawUri("", uri));
            send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            getActivity().startActivity(Intent.createChooser(send, null));
            call.resolve();
        } catch (Exception e) {
            call.reject("Couldn't share the picture");
        }
    }
}
