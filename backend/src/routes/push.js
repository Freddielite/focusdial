import { asyncRouter } from "../lib/asyncRouter.js";
import { pool } from "../db.js";
import { pushConfigured } from "../lib/push.js";
import { fcmConfigured } from "../lib/fcm.js";

export const pushRouter = asyncRouter();

pushRouter.get("/push/public-key", (req, res) => {
  // nativeConfigured: whether the server can push to the Android app
  // (FCM). The app checks it before asking for notification permission.
  res.json({
    publicKey: pushConfigured ? process.env.VAPID_PUBLIC_KEY : null,
    configured: pushConfigured,
    nativeConfigured: fcmConfigured,
  });
});

pushRouter.post("/push/subscribe", async (req, res) => {
  const { endpoint, keys } = req.body || {};
  if (typeof endpoint !== "string" || !/^https:\/\//.test(endpoint) || typeof keys?.p256dh !== "string" || typeof keys?.auth !== "string" || keys.p256dh.length > 200 || keys.auth.length > 100) {
    return res.status(400).json({ error: "a valid PushSubscription object is required" });
  }
  try {
    await pool.query(
      `INSERT INTO push_subscriptions (endpoint, p256dh, auth, user_id)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (endpoint) DO UPDATE SET p256dh = $2, auth = $3, user_id = $4`,
      [endpoint, keys.p256dh, keys.auth, req.userId]
    );
    res.status(201).json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "failed to save subscription" });
  }
});

pushRouter.post("/push/unsubscribe", async (req, res) => {
  const { endpoint } = req.body || {};
  if (!endpoint) return res.status(400).json({ error: "endpoint is required" });
  try {
    await pool.query(`DELETE FROM push_subscriptions WHERE endpoint = $1 AND user_id = $2`, [endpoint, req.userId]);
    res.status(204).end();
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "failed to remove subscription" });
  }
});

// --- Android app (FCM) ----------------------------------------------
// The app registers its FCM token here after the user allows
// notifications (frontend/src/native.js). A token identifies one phone
// install, so registering it again under a different account moves it
// to that account rather than leaving the previous person's alerts on
// this phone.
const FCM_TOKEN = /^[A-Za-z0-9_:.-]{20,4096}$/;

pushRouter.post("/push/native/register", async (req, res) => {
  // actions: this app can show buttons and set reminders itself (029).
  const { token, actions } = req.body || {};
  if (typeof token !== "string" || !FCM_TOKEN.test(token)) {
    return res.status(400).json({ error: "a valid FCM token is required" });
  }
  await pool.query(
    `INSERT INTO native_push_tokens (token, user_id, platform, actions)
     VALUES ($1, $2, 'android', $3)
     ON CONFLICT (token) DO UPDATE SET user_id = $2, actions = $3, last_seen_at = now()`,
    [token, req.userId, actions === true]
  );
  res.status(201).json({ ok: true });
});

pushRouter.post("/push/native/unregister", async (req, res) => {
  const { token } = req.body || {};
  if (typeof token !== "string" || !token) return res.status(400).json({ error: "token is required" });
  await pool.query(`DELETE FROM native_push_tokens WHERE token = $1 AND user_id = $2`, [token, req.userId]);
  res.status(204).end();
});
