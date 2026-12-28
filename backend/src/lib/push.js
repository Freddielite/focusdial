import webpush from "web-push";
import { pool } from "../db.js";
import { log } from "./log.js";
import { buildActionMessage, buildMessage, buildPlanMessage, fcmActive, sendToTokens } from "./fcm.js";

const { VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT } = process.env;

export const pushConfigured = Boolean(VAPID_PUBLIC_KEY && VAPID_PRIVATE_KEY);

if (pushConfigured) {
  webpush.setVapidDetails(
    VAPID_SUBJECT || "mailto:example@example.com",
    VAPID_PUBLIC_KEY,
    VAPID_PRIVATE_KEY
  );
} else {
  // Not fatal - the app still works without push configured, it just
  // can't send any. Reminders/automation become in-app-only in that
  // case. See HANDOVER.md for how to generate a VAPID key pair.
  log.warn("VAPID keys not set - push notifications are disabled (npx web-push generate-vapid-keys)");
}

// Sends `payload` (an object with at least title/body, plus optional tag
// and url) to every device belonging to one user: browsers and the PWA
// over Web Push, the Android app over FCM (lib/fcm.js). This is the one
// function every notification goes through - cron automations and the
// app-driven /notify events alike.
//
// Web Push subscriptions the push service reports as gone (410 Gone or
// 404 Not Found) are removed - those mean the browser unsubscribed for
// good, so keeping them would just pile up dead rows. FCM tokens that
// come back "not registered" are removed the same way.
export async function sendPushToUser(userId, payload) {
  if (!pushConfigured && !fcmActive()) return { sent: 0, skipped: "not_configured" };

  // Soft master switch (Settings → Notifications). Checked here so a
  // single toggle silences every push path - cron automations and
  // app-driven events alike - without callers each having to remember
  // to check it. Distinct from unsubscribing: subscriptions and tokens
  // stay put, so flipping it back on needs no re-permission.
  const { rows: settingsRows } = await pool.query(`SELECT push_enabled FROM settings WHERE user_id = $1`, [userId]);
  if (settingsRows[0] && settingsRows[0].push_enabled === false) {
    return { sent: 0, skipped: "push_disabled" };
  }

  const web = pushConfigured ? await sendWebPush(userId, payload) : { sent: 0, total: 0 };
  const native = await sendNativePush(userId, payload);
  return { sent: web.sent + native.sent, total: web.total + native.total, web: web.sent, native: native.sent };
}

async function sendNativePush(userId, payload) {
  const { rows } = await pool.query(`SELECT token, actions FROM native_push_tokens WHERE user_id = $1`, [userId]);
  // With `act`, phones that can show buttons get the message in the form they
  // need for that; the others get the ordinary one.
  const buttons = payload.act ? rows.filter((r) => r.actions) : [];
  const plain = rows.filter((r) => !buttons.includes(r));
  const sent = (await sendTo(plain, payload, buildMessage)) + (await sendTo(buttons, payload, buildActionMessage));
  return { sent, total: rows.length };
}

async function sendTo(rows, payload, build) {
  if (!rows.length) return 0;
  const { sent, deadTokens } = await sendToTokens(rows.map((r) => r.token), payload, build);
  if (deadTokens.length) {
    await pool.query(`DELETE FROM native_push_tokens WHERE token = ANY($1::text[])`, [deadTokens]);
  }
  return sent;
}

/** Replaces the reminders a phone sets by itself (lib/brain.js syncPhone). An
 *  empty list clears them, also when notifications have just been switched off,
 *  so this doesn't look at push_enabled. Never throws. */
export async function sendRemindersToPhone(userId, reminders) {
  try {
    if (!fcmActive()) return 0;
    const { rows } = await pool.query(`SELECT token FROM native_push_tokens WHERE user_id = $1 AND actions`, [userId]);
    return await sendTo(rows, reminders, buildPlanMessage);
  } catch (err) {
    log.warn("reminders not sent to the phone", { userId, message: err.message });
    return 0;
  }
}

async function sendWebPush(userId, payload) {
  const { rows: subs } = await pool.query(`SELECT * FROM push_subscriptions WHERE user_id = $1`, [userId]);
  let sent = 0;
  for (const sub of subs) {
    const subscription = {
      endpoint: sub.endpoint,
      keys: { p256dh: sub.p256dh, auth: sub.auth },
    };
    // Transient failures (429 / 5xx / network) are retried twice with
    // backoff; 404/410 mean the browser unsubscribed for good.
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await webpush.sendNotification(subscription, JSON.stringify(payload), { TTL: 24 * 60 * 60 });
        sent += 1;
        break;
      } catch (err) {
        if (err.statusCode === 410 || err.statusCode === 404) {
          await pool.query(`DELETE FROM push_subscriptions WHERE id = $1`, [sub.id]);
          break;
        }
        const transient = !err.statusCode || err.statusCode === 429 || err.statusCode >= 500;
        if (!transient || attempt === 2) {
          log.error("push send failed", { status: err.statusCode, attempt });
          break;
        }
        await new Promise((r) => setTimeout(r, 500 * 2 ** attempt));
      }
    }
  }
  return { sent, total: subs.length };
}
