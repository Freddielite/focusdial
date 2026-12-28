// Firebase Cloud Messaging: push for the Android app, which can't use Web
// Push (Android System WebView doesn't implement it). Web Push in
// lib/push.js still covers browsers and the installed PWA; sendPushToUser
// there calls into this file for the same payload.
//
// Configured by FIREBASE_SERVICE_ACCOUNT: the service-account JSON from
// Firebase console → Project settings → Service accounts → Generate new
// private key, pasted into Render as one line. Without it, FCM is off and
// every send is a no-op, the same way missing VAPID keys disable Web Push.
import { log } from "./log.js";

// Notification channel the app creates on first registration (see
// frontend/src/native.js). Keep the two in sync.
export const ANDROID_CHANNEL_ID = "focusdial";

// Tokens FCM reports as permanently gone: the app was uninstalled, its
// data cleared, or the token rotated. Anything else is treated as a
// one-off failure and the token is kept.
const DEAD_TOKEN_CODES = new Set([
  "messaging/registration-token-not-registered",
  "messaging/invalid-registration-token",
]);

function readServiceAccount() {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!raw || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed.project_id || !parsed.private_key || !parsed.client_email) throw new Error("missing fields");
    return parsed;
  } catch (err) {
    log.warn("FIREBASE_SERVICE_ACCOUNT is set but isn't a valid service-account JSON - Android push is disabled", {
      reason: err.message,
    });
    return null;
  }
}

const serviceAccount = readServiceAccount();
export const fcmConfigured = Boolean(serviceAccount);

if (!fcmConfigured && !process.env.FIREBASE_SERVICE_ACCOUNT) {
  log.warn("FIREBASE_SERVICE_ACCOUNT not set - push to the Android app is disabled (see HANDOVER.md)");
}

// firebase-admin is loaded on first use, so a server without FCM
// configured never pays its start-up cost.
let messagingPromise = null;
function messaging() {
  messagingPromise ||= (async () => {
    const { initializeApp, cert, getApps } = await import("firebase-admin/app");
    const { getMessaging } = await import("firebase-admin/messaging");
    const app = getApps().find((a) => a.name === "focusdial-fcm") || initializeApp({ credential: cert(serviceAccount) }, "focusdial-fcm");
    return getMessaging(app);
  })();
  return messagingPromise;
}

// Test seam: replaces the network call with a fake that receives the same
// multicast message and returns a firebase-admin-shaped BatchResponse.
let testSender = null;
export function _setFcmSenderForTests(fn) {
  testSender = fn;
}

// True when sends will actually go somewhere (real credentials, or a test
// fake installed).
export const fcmActive = () => fcmConfigured || Boolean(testSender);

// Builds the FCM message for our standard payload ({ title, body, tag,
// url }). The notification block makes Android show it in the shade even
// when the app is closed; data.url is what the app opens on tap. FCM data
// values must all be strings.
export function buildMessage(tokens, payload) {
  const data = { url: String(payload.url || "/") };
  if (payload.tag) data.tag = String(payload.tag);
  return {
    tokens,
    notification: { title: String(payload.title || "FocusDial"), body: String(payload.body || "") },
    data,
    android: {
      priority: "high",
      ttl: 24 * 60 * 60 * 1000, // same 24h as Web Push: a day-old reminder isn't worth showing
      notification: {
        channelId: ANDROID_CHANNEL_ID,
        icon: "ic_stat_focusdial",
        // No colour here on purpose: the app's default
        // (AndroidManifest default_notification_color) is the phone's
        // Material You accent on Android 12+, which a fixed colour would
        // override.
        // A newer notification with the same tag replaces the older one,
        // matching what the service worker does for Web Push.
        ...(payload.tag ? { tag: String(payload.tag) } : {}),
      },
    },
  };
}

// For apps that build the notification themselves (PlanNotifier.java), with
// buttons. No notification block: with one, Android would show it by itself,
// without buttons, and never wake the app. `fd` tells the app it's for that code.
export function buildActionMessage(tokens, payload) {
  return {
    tokens,
    data: { fd: "note", title: String(payload.title || ""), body: String(payload.body || ""), url: String(payload.url || "/"), act: JSON.stringify(payload.act) },
    android: { priority: "high", ttl: 2 * 60 * 60 * 1000 }, // a reminder is no use hours later
  };
}

// The reminders the phone should set by itself, replacing the ones it has.
// Nothing to see, so it may wait until the phone is awake.
export function buildPlanMessage(tokens, reminders) {
  return { tokens, data: { fd: "plan", reminders: JSON.stringify(reminders) }, android: { priority: "normal", ttl: 12 * 60 * 60 * 1000, collapseKey: "plan" } };
}

// Sends one payload to a list of tokens. Never throws: returns how many
// were delivered and which tokens should be deleted.
export async function sendToTokens(tokens, payload, build = buildMessage) {
  if (!tokens.length) return { sent: 0, deadTokens: [] };
  if (!fcmActive()) return { sent: 0, deadTokens: [], skipped: "not_configured" };

  const message = build(tokens, payload);
  let response;
  try {
    response = testSender ? await testSender(message) : await (await messaging()).sendEachForMulticast(message);
  } catch (err) {
    // A failure of the whole request (bad credentials, FCM outage). Tokens
    // are kept; the next notification tries again.
    log.error("fcm send failed", { fcmError: err.code, message: err.message });
    return { sent: 0, deadTokens: [] };
  }

  const deadTokens = [];
  (response.responses || []).forEach((r, i) => {
    if (r.success) return;
    const code = r.error?.code;
    if (DEAD_TOKEN_CODES.has(code)) deadTokens.push(tokens[i]);
    else log.error("fcm send to one device failed", { fcmError: code });
  });
  return { sent: response.successCount || 0, deadTokens };
}
