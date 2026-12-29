package app.focusdial;

import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

import androidx.core.app.NotificationChannelCompat;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.app.RemoteInput;
import androidx.core.content.ContextCompat;

import org.json.JSONObject;

/**
 * The brain's messages with buttons, so they can be answered without opening
 * the app: a planned session (Start / In 15 min / Can't now), "Did you do it?"
 * (Yes / No), "One more?" (Start), "Still 3h today?" (smaller / keep) and the
 * morning plan (how did you sleep?). Where there's room, "Tell me…" opens a text
 * box: "only 1 hour left". Android shows three buttons at most, so a planned
 * session's reminder has none; there it comes after "Can't now".
 * PlanActionReceiver does what the buttons say. Each kind has one notification:
 * a newer one, or the answer to it, takes its place.
 */
final class PlanNotifier {
    // The same channel as ordinary messages (src/native.js CHANNEL_ID).
    private static final String CHANNEL_ID = "focusdial";
    static final int BLOCK_ID = 4210;
    static final int ASK_ID = 4211;
    static final int MORNING_ID = 4212;
    static final int SHRINK_ID = 4213;
    static final int[] ALL_IDS = {BLOCK_ID, ASK_ID, MORNING_ID, SHRINK_ID};
    private static final String[] SLEEP = {"Badly", "OK", "Well"};
    private static final String[] ENERGY = {"Low", "OK", "High"};

    private PlanNotifier() {}

    /** The notification a message lives in, from its id ("ask:2026-..."). */
    static int noteFor(String id) {
        if (id.startsWith("ask:")) return ASK_ID;
        if (id.startsWith("morning:") || id.startsWith("plan:")) return MORNING_ID;
        if (id.startsWith("shrink:")) return SHRINK_ID;
        return BLOCK_ID;
    }

    /** From the server's push: title and body are ready, `act` says which buttons. */
    static void show(Context ctx, String title, String body, JSONObject act) {
        String kind = act.optString("kind");
        String id = act.optString("id");
        if (id.isEmpty()) return;
        if ("block".equals(kind)) {
            block(ctx, act, title, body);
            return;
        }
        if (!PlanReminders.claim(ctx, id)) return;
        NotificationCompat.Builder b = base(ctx, title, body);
        if ("more".equals(kind)) {
            if (SessionNotifier.load(ctx) != null) return;
            b.setTimeoutAfter(PlanLogic.TOO_LATE);
            b.addAction(0, "Start " + PlanLogic.duration(act.optInt("minutes", 25)), button(ctx, PlanActionReceiver.ACTION_START, act, null));
            b.addAction(tellMe(ctx, act));
            notify(ctx, BLOCK_ID, b);
        } else if ("ask".equals(kind)) {
            b.addAction(0, "Yes, add it", button(ctx, PlanActionReceiver.ACTION_YES, act, null));
            b.addAction(0, "No", button(ctx, PlanActionReceiver.ACTION_NO, act, null));
            b.addAction(tellMe(ctx, act));
            notify(ctx, ASK_ID, b);
        } else if ("shrink".equals(kind)) {
            b.addAction(0, "Make it " + act.optString("to"), button(ctx, PlanActionReceiver.ACTION_SMALLER, act, null));
            b.addAction(0, "Keep " + act.optString("from"), button(ctx, PlanActionReceiver.ACTION_KEEP, act, null));
            b.addAction(tellMe(ctx, act));
            notify(ctx, SHRINK_ID, b);
        } else if ("plan".equals(kind)) {
            // The morning plan, when sleep has been filled in or isn't asked.
            b.addAction(tellMe(ctx, act));
            notify(ctx, MORNING_ID, b);
        } else if ("morning".equals(kind)) {
            String text = body + "\nHow did you sleep?";
            b.setContentText(text).setStyle(new NotificationCompat.BigTextStyle().bigText(text));
            for (int i = 0; i < SLEEP.length; i++) b.addAction(0, SLEEP[i], button(ctx, PlanActionReceiver.ACTION_SLEEP, act, String.valueOf(i + 1)));
            notify(ctx, MORNING_ID, b);
        } else {
            notify(ctx, BLOCK_ID, b);
        }
    }

    /** A planned session's reminder, from the phone's own alarm or the server. */
    static void block(Context ctx, JSONObject r, String title, String body) {
        String id = r.optString("id");
        long now = System.currentTimeMillis();
        long start = SessionApi.parseIso(r.optString("start", null));
        if (!PlanLogic.worthShowing(now, start, SessionNotifier.load(ctx) != null, PlanReminders.wasShown(ctx, id))) return;
        if (!PlanReminders.claim(ctx, id)) return;
        NotificationCompat.Builder b = base(
            ctx,
            title != null && !title.isEmpty() ? title : PlanLogic.blockTitle(now, start, r.optString("title", "Focus time"), r.optInt("minutes", 25)),
            body != null && !body.isEmpty() ? body : "Start it here, or move it.");
        b.setTimeoutAfter(PlanLogic.TOO_LATE);
        b.addAction(0, "Start", button(ctx, PlanActionReceiver.ACTION_START, r, null));
        b.addAction(0, "In 15 min", button(ctx, PlanActionReceiver.ACTION_LATER, r, null));
        b.addAction(0, "Can't now", button(ctx, PlanActionReceiver.ACTION_CANT, r, null));
        notify(ctx, BLOCK_ID, b);
    }

    /** After "No" or "Can't now". Android shows three buttons at most. After
     *  "Can't now" the third is the text box: that's when "only 1 hour left" comes
     *  up, and "don't feel like it" typed there counts as that reason. */
    static void reasons(Context ctx, int noteId, JSONObject r) {
        NotificationCompat.Builder b = base(ctx, "What got in the way?", r.optString("title", "Your session")).setSilent(true).setTimeoutAfter(30 * PlanLogic.MIN);
        b.addAction(0, "Something came up", button(ctx, PlanActionReceiver.ACTION_REASON, r, "busy"));
        b.addAction(0, "Too tired", button(ctx, PlanActionReceiver.ACTION_REASON, r, "tired"));
        if (noteId == ASK_ID) b.addAction(0, "Forgot", button(ctx, PlanActionReceiver.ACTION_REASON, r, "forgot"));
        else b.addAction(tellMe(ctx, r));
        notify(ctx, noteId, b);
    }

    static void energy(Context ctx, JSONObject act) {
        NotificationCompat.Builder b = base(ctx, "And your energy?", "Then you're done.").setSilent(true);
        for (int i = 0; i < ENERGY.length; i++) b.addAction(0, ENERGY[i], button(ctx, PlanActionReceiver.ACTION_ENERGY, act, String.valueOf(i + 1)));
        notify(ctx, MORNING_ID, b);
    }

    /** What a tap led to. `done`: goes away by itself. */
    static void result(Context ctx, int noteId, String title, String text, boolean done) {
        NotificationCompat.Builder b = base(ctx, title, text).setSilent(true);
        if (done) b.setTimeoutAfter(5000);
        notify(ctx, noteId, b);
    }

    /** What came of something typed. undo: the change that can be put back, or null. */
    static void answer(Context ctx, int noteId, JSONObject act, String title, String text, String undo) {
        NotificationCompat.Builder b = base(ctx, title, text).setSilent(true).setTimeoutAfter(30 * PlanLogic.MIN);
        if (undo != null) b.addAction(0, "Undo", button(ctx, PlanActionReceiver.ACTION_UNDO, act, undo));
        b.addAction(tellMe(ctx, act));
        notify(ctx, noteId, b);
    }

    static void cancel(Context ctx, int noteId) {
        NotificationManagerCompat.from(ctx).cancel(noteId);
    }

    // ---------- helpers ----------

    private static NotificationCompat.Builder base(Context ctx, String title, String text) {
        return new NotificationCompat.Builder(ctx, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_focusdial)
            .setColor(ContextCompat.getColor(ctx, R.color.notification_accent))
            .setContentTitle(title)
            .setContentText(text)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(text))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setContentIntent(SessionNotifier.openApp(ctx));
    }

    /** A button that opens a text box in the notification. Android writes what was
     *  typed into the intent, so it can't be immutable like the others; it names
     *  our own receiver, so no other app can catch or redirect it. */
    private static NotificationCompat.Action tellMe(Context ctx, JSONObject act) {
        Intent i = new Intent(ctx, PlanActionReceiver.class).setAction(PlanActionReceiver.ACTION_SAY);
        i.putExtra(PlanActionReceiver.EXTRA_ACT, act.toString());
        int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0);
        PendingIntent pi = PendingIntent.getBroadcast(ctx, PlanLogic.code(PlanActionReceiver.ACTION_SAY, act.optString("id"), ""), i, flags);
        return new NotificationCompat.Action.Builder(0, "Tell me…", pi)
            .addRemoteInput(new RemoteInput.Builder(PlanActionReceiver.KEY_TEXT).setLabel("Only 1 hour left").build())
            .setAllowGeneratedReplies(false)
            .build();
    }

    private static PendingIntent button(Context ctx, String action, JSONObject act, String value) {
        Intent i = new Intent(ctx, PlanActionReceiver.class).setAction(action);
        i.putExtra(PlanActionReceiver.EXTRA_ACT, act.toString());
        if (value != null) i.putExtra(PlanActionReceiver.EXTRA_VALUE, value);
        return PendingIntent.getBroadcast(ctx, PlanLogic.code(action, act.optString("id"), value), i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static void notify(Context ctx, int id, NotificationCompat.Builder b) {
        if (!SessionNotifier.canNotify(ctx)) return;
        try {
            NotificationManagerCompat nm = NotificationManagerCompat.from(ctx);
            // Normally made by the app already; does nothing then.
            nm.createNotificationChannel(new NotificationChannelCompat.Builder(CHANNEL_ID, NotificationManagerCompat.IMPORTANCE_HIGH).setName("Reminders and alerts").build());
            nm.notify(id, b.build());
        } catch (SecurityException ignored) {
            // POST_NOTIFICATIONS revoked between the check and the call
        }
    }
}
