package app.focusdial;

import android.content.ComponentName;
import android.content.Context;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.service.quicksettings.Tile;
import android.service.quicksettings.TileService;

/**
 * A "Focus" tile in the Quick Settings shade: tap to start a session with
 * the last-used tag and length, tap again to stop. On while a session
 * runs. Goes through SessionApi, like the widget, so the app needn't be
 * open. Added by the person from the shade's edit (pencil) screen.
 */
public class FocusTileService extends TileService {
    private final Handler main = new Handler(Looper.getMainLooper());
    private boolean busy;

    @Override
    public void onStartListening() {
        super.onStartListening();
        render(null);
    }

    @Override
    public void onClick() {
        super.onClick();
        if (busy) return;
        busy = true;
        final boolean running = SessionNotifier.load(this) != null;
        render(running ? "Stopping…" : "Starting…");
        final Context ctx = getApplicationContext();
        new Thread(() -> {
            SessionApi.Result r = running ? SessionApi.stop(ctx) : SessionApi.start(ctx);
            if (!r.ok && r.message != null) SessionNotifier.showRatingResult(ctx, "FocusDial", r.message, true);
            FocusWidget.refresh(ctx);
            main.post(() -> {
                busy = false;
                render(null);
            });
        }).start();
    }

    private void render(String status) {
        Tile tile = getQsTile();
        if (tile == null) return;
        SessionNotifier.Session s = SessionNotifier.load(this);
        boolean signedIn = QuickStart.load(this).signedIn;
        tile.setLabel("Focus");
        tile.setState(!signedIn ? Tile.STATE_UNAVAILABLE : s != null ? Tile.STATE_ACTIVE : Tile.STATE_INACTIVE);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            String sub;
            if (status != null) sub = status;
            else if (!signedIn) sub = "Open the app to sign in";
            else if (s != null) sub = s.tagName != null ? s.tagName : "Running";
            else sub = null;
            tile.setSubtitle(sub);
        }
        tile.updateTile();
    }

    /** Asks the shade to redraw the tile after a start or stop elsewhere. */
    static void refresh(Context ctx) {
        try {
            TileService.requestListeningState(ctx, new ComponentName(ctx, FocusTileService.class));
        } catch (Exception ignored) {
            // Tile not added, or the shade refused: nothing to redraw.
        }
    }
}
