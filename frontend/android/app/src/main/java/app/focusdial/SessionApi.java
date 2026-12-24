package app.focusdial;

import android.content.Context;
import android.os.Build;
import android.webkit.CookieManager;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;

/**
 * Starting and stopping a session from outside the app: the home-screen
 * widget (FocusWidget), the Quick Settings tile (FocusTileService) and the
 * session notification (SessionActionReceiver) all come through here.
 *
 * Requests carry the WebView's login cookie, like MainActivity's download
 * handler, so they're made as the signed-in user. They send no Origin
 * header, which the backend's CSRF check allows. Blocking: call from a
 * background thread.
 */
final class SessionApi {
    private SessionApi() {}

    static final class Response {
        int code;
        String body;

        JSONObject json() {
            try {
                return new JSONObject(body == null || body.isEmpty() ? "{}" : body);
            } catch (Exception e) {
                return new JSONObject();
            }
        }
    }

    /** What happened, for the caller to show. */
    static final class Result {
        boolean ok;
        String message; // null when ok
        SessionNotifier.Session session; // the running session after a start
    }

    static String cookieFor(String url) {
        try {
            return CookieManager.getInstance().getCookie(url);
        } catch (Exception e) {
            return null;
        }
    }

    /** A plain GET with the app's login cookie (used to ask the server what is running). */
    static Response get(String url, String cookie) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        try {
            c.setRequestMethod("GET");
            c.setConnectTimeout(15000);
            c.setReadTimeout(30000);
            c.setRequestProperty("Accept", "application/json");
            if (cookie != null) c.setRequestProperty("Cookie", cookie);
            Response r = new Response();
            r.code = c.getResponseCode();
            InputStream in = r.code < 400 ? c.getInputStream() : c.getErrorStream();
            r.body = in == null ? "" : readAll(in);
            return r;
        } finally {
            c.disconnect();
        }
    }

    static Response post(String url, String json, String cookie) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        try {
            c.setRequestMethod("POST");
            // Generous read timeout: the free Render backend can take 30-60s
            // to wake up.
            c.setConnectTimeout(15000);
            c.setReadTimeout(40000);
            c.setDoOutput(true);
            c.setRequestProperty("Content-Type", "application/json");
            c.setRequestProperty("Accept", "application/json");
            if (cookie != null) c.setRequestProperty("Cookie", cookie);
            byte[] bytes = json.getBytes(StandardCharsets.UTF_8);
            c.setFixedLengthStreamingMode(bytes.length);
            try (OutputStream out = c.getOutputStream()) {
                out.write(bytes);
            }
            Response r = new Response();
            r.code = c.getResponseCode();
            InputStream in = r.code < 400 ? c.getInputStream() : c.getErrorStream();
            r.body = in == null ? "" : readAll(in);
            return r;
        } finally {
            c.disconnect();
        }
    }

    private static String readAll(InputStream in) throws Exception {
        try (InputStream is = in; ByteArrayOutputStream buf = new ByteArrayOutputStream()) {
            byte[] chunk = new byte[4096];
            int n;
            while ((n = is.read(chunk)) != -1) buf.write(chunk, 0, n);
            return buf.toString("UTF-8");
        }
    }

    /** "2026-12-19T09:00:00.000Z" -> ms, or now if it can't be read. */
    static long parseIso(String iso) {
        if (iso == null) return System.currentTimeMillis();
        String[] patterns = {"yyyy-MM-dd'T'HH:mm:ss.SSSX", "yyyy-MM-dd'T'HH:mm:ssX"};
        for (String p : patterns) {
            try {
                SimpleDateFormat f = new SimpleDateFormat(p, Locale.US);
                f.setTimeZone(TimeZone.getTimeZone("UTC"));
                Date d = f.parse(iso);
                if (d != null) return d.getTime();
            } catch (Exception ignored) {
                // try the next pattern
            }
        }
        return System.currentTimeMillis();
    }

    private static SessionNotifier.Session fromJson(JSONObject j, String apiBase) {
        SessionNotifier.Session s = new SessionNotifier.Session();
        s.id = j.optString("id", null);
        s.startedAt = parseIso(j.optString("started_at", null));
        s.tagName = j.isNull("tag_name") ? null : j.optString("tag_name", null);
        s.taskTitle = j.isNull("task_title") ? null : j.optString("task_title", null);
        s.quality = j.isNull("quality") ? null : j.optString("quality", null);
        s.apiBase = apiBase;
        return s;
    }

    /**
     * Starts a session with the last-used tag and length (QuickStart, kept
     * up to date by the app through HomeWidgetPlugin), then shows the timer
     * notification. If one is already running (another device), shows that
     * one instead.
     */
    static Result start(Context ctx) {
        Result res = new Result();
        QuickStart q = QuickStart.load(ctx);
        if (q.apiBase == null || !q.signedIn) {
            res.message = "Open FocusDial and sign in first.";
            return res;
        }
        try {
            JSONObject body = new JSONObject();
            body.put("tag_id", q.tagId == null ? JSONObject.NULL : q.tagId);
            body.put("planned_minutes", q.plannedMinutes > 0 ? q.plannedMinutes : JSONObject.NULL);
            body.put("device_name", Build.MODEL == null ? "Android" : Build.MODEL);
            Response r = post(q.apiBase + "/sessions/start", body.toString(), cookieFor(q.apiBase));
            JSONObject j = r.json();
            JSONObject row = null;
            if (r.code == 201) row = j;
            else if (r.code == 409) row = j.optJSONObject("running");
            if (row != null && row.optString("id", null) != null) {
                SessionNotifier.Session s = fromJson(row, q.apiBase);
                SessionNotifier.save(ctx, s);
                FocusDnd.onSessionRunning(ctx, s.id);
                SessionNotifier.startTimer(ctx, s);
                res.ok = true;
                res.session = s;
                return res;
            }
            if (r.code == 401) {
                QuickStart.setSignedIn(ctx, false);
                res.message = "You're signed out. Open FocusDial to sign in.";
            } else {
                res.message = "Couldn't start a session. Try again in a moment.";
            }
        } catch (Exception e) {
            res.message = "No connection. Open FocusDial to start one offline.";
        }
        return res;
    }

    /** Stops the running session (from the stored state). */
    static Result stop(Context ctx) {
        Result res = new Result();
        SessionNotifier.Session s = SessionNotifier.load(ctx);
        if (s == null) {
            res.ok = true;
            SessionNotifier.cancelRunning(ctx);
            return res;
        }
        if (s.id != null && s.id.startsWith("local-")) {
            // Started offline in the app and not synced yet: only the app
            // knows about it (offline.js).
            res.message = "Open FocusDial to stop this session.";
            return res;
        }
        String apiBase = s.apiBase != null ? s.apiBase : QuickStart.load(ctx).apiBase;
        if (apiBase == null) {
            res.message = "Open FocusDial to stop this session.";
            return res;
        }
        try {
            Response r = post(apiBase + "/sessions/" + s.id + "/stop", "{}", cookieFor(apiBase));
            if (r.code == 200 || r.code == 404) {
                SessionNotifier.forget(ctx);
                SessionNotifier.cancelRunning(ctx);
                res.ok = true;
                return res;
            }
            res.message = r.code == 401 ? "You're signed out. Open FocusDial to stop." : "Couldn't stop. Try again or open FocusDial.";
        } catch (Exception e) {
            res.message = "No connection. Try again or open FocusDial.";
        }
        return res;
    }
}
