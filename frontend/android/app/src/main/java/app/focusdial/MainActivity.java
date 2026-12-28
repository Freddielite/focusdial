package app.focusdial;

import android.app.DownloadManager;
import android.content.Context;
import android.content.Intent;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.Uri;
import android.os.Bundle;
import android.os.Environment;
import android.os.SystemClock;
import android.webkit.CookieManager;
import android.webkit.URLUtil;
import android.webkit.WebView;
import android.widget.Toast;

import androidx.core.splashscreen.SplashScreen;

import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;

public class MainActivity extends BridgeActivity {
    // The launch screen stays up until the first page has drawn, so there's
    // no blank flash while the live site loads, but never longer than this.
    private static final long SPLASH_MAX_MS = 3500;
    private volatile boolean pageReady = false;
    private long createdAt;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Android 12+ launch screen (styles.xml AppTheme.NoActionBarLaunch).
        // Must be installed before super.onCreate.
        SplashScreen splash = SplashScreen.installSplashScreen(this);
        createdAt = SystemClock.uptimeMillis();
        splash.setKeepOnScreenCondition(() -> !pageReady && SystemClock.uptimeMillis() - createdAt < SPLASH_MAX_MS);

        // App-local plugins must be registered before super.onCreate.
        registerPlugin(DynamicColorPlugin.class);
        registerPlugin(SessionNotificationPlugin.class);
        registerPlugin(FocusModePlugin.class);
        registerPlugin(DistractionPlugin.class);
        registerPlugin(HomeWidgetPlugin.class);
        registerPlugin(ShareTargetPlugin.class);
        registerPlugin(AppLockPlugin.class);
        registerPlugin(AppReviewPlugin.class);
        registerPlugin(ShareImagePlugin.class);
        registerPlugin(PlanPlugin.class);
        super.onCreate(savedInstanceState);
        if (getBridge() == null) {
            // No WebView on this phone (Capacitor shows its own message).
            pageReady = true;
            return;
        }

        getBridge().addWebViewListener(new WebViewListener() {
            @Override
            public void onPageCommitVisible(WebView view, String url) {
                pageReady = true;
            }

            @Override
            public void onPageLoaded(WebView webView) {
                pageReady = true;
            }
        });

        // No connection at all: go straight to the copy of the app bundled
        // in the APK (capacitor.config.json server.errorPath, built by
        // scripts/build-offline-shell.mjs) instead of waiting for the live
        // site to time out. It shows the saved data and returns to the live
        // site by itself once the connection is back. With a connection
        // that then fails, Capacitor falls back to the same page on its own.
        if (!hasInternet()) {
            String offline = getBridge().getErrorUrl();
            if (offline != null) getBridge().getWebView().loadUrl(offline);
        }

        // A WebView ignores file downloads by default, so the Settings
        // "Export sessions" / "Download my data" buttons would do nothing.
        // Hand them to Android's DownloadManager, carrying the app's login
        // cookie so the authenticated export endpoints accept the request.
        getBridge().getWebView().setDownloadListener((url, userAgent, contentDisposition, mimeType, contentLength) -> {
            try {
                String fileName = URLUtil.guessFileName(url, contentDisposition, mimeType);
                DownloadManager.Request req = new DownloadManager.Request(Uri.parse(url));
                String cookies = CookieManager.getInstance().getCookie(url);
                if (cookies != null) req.addRequestHeader("Cookie", cookies);
                req.addRequestHeader("User-Agent", userAgent);
                req.setMimeType(mimeType);
                req.setTitle(fileName);
                req.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
                req.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, fileName);
                DownloadManager dm = (DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE);
                dm.enqueue(req);
                Toast.makeText(this, "Downloading " + fileName, Toast.LENGTH_SHORT).show();
            } catch (Exception e) {
                Toast.makeText(this, "Couldn't start the download", Toast.LENGTH_SHORT).show();
            }
        });
    }

    // Shared text from another app (Share → FocusDial) becomes a task.
    // Capacitor also calls this for the launch intent (BridgeActivity.load),
    // so a share that cold-starts the app comes through here too.
    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        ShareTargetPlugin.handle(intent);
    }

    // True while the app is on screen. SessionEndReceiver checks it so the
    // native "time's up" alert doesn't double the in-app chime.
    private static volatile boolean inForeground;

    static boolean isInForeground() {
        return inForeground;
    }

    @Override
    public void onPause() {
        super.onPause();
        inForeground = false;
    }

    @Override
    public void onResume() {
        super.onResume();
        inForeground = true;
        // Keeps the widget's "Today" line on the right day after midnight.
        FocusWidget.refresh(this);
    }

    private boolean hasInternet() {
        try {
            ConnectivityManager cm = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm == null) return true;
            Network network = cm.getActiveNetwork();
            if (network == null) return false;
            NetworkCapabilities caps = cm.getNetworkCapabilities(network);
            if (caps == null) return false;
            return caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET);
        } catch (Exception e) {
            // Unknown: try the live site as usual.
            return true;
        }
    }
}
