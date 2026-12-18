// Bridges to the Android app (Capacitor shell in /frontend/android).
//
// The same web bundle runs in three places: a normal browser tab, the
// installed PWA, and the native Android app, which loads the live site
// inside Android System WebView. Everything here is a no-op unless
// Capacitor reports a native platform, so the web build is unaffected.
import { Capacitor, registerPlugin, SystemBars, SystemBarsStyle } from "@capacitor/core";
import { App } from "@capacitor/app";
import { Browser } from "@capacitor/browser";
import { Haptics, ImpactStyle, NotificationType } from "@capacitor/haptics";
import { PushNotifications } from "@capacitor/push-notifications";

export const isNativeApp = () => {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
};

// App-local plugin, see android/.../DynamicColorPlugin.java.
const DynamicColor = registerPlugin("DynamicColor");

// The phone's Material You seed colour (Android 12+), or null.
export async function getNativeSystemAccent() {
  if (!isNativeApp()) return null;
  try {
    const r = await DynamicColor.getColors();
    return r?.available && r.seed ? r.seed : null;
  } catch {
    return null;
  }
}

// Native haptics: real vibration motor patterns instead of
// navigator.vibrate, which Android WebView doesn't reliably support.
export function nativeHaptic(kind) {
  if (!isNativeApp()) return false;
  try {
    if (kind === "success") Haptics.notification({ type: NotificationType.Success });
    else if (kind === "warning") Haptics.notification({ type: NotificationType.Warning });
    else if (kind === "tick") Haptics.selectionChanged();
    else if (kind === "medium") Haptics.impact({ style: ImpactStyle.Medium });
    else Haptics.impact({ style: ImpactStyle.Light });
  } catch {
    // Ignore - haptics are a nicety.
  }
  return true;
}

// Light or dark status/navigation-bar icons to suit the page colour.
export function setNativeBarsFor(pageColor) {
  if (!isNativeApp() || !pageColor) return;
  try {
    const m = pageColor.match(/^#?([0-9a-f]{6})$/i);
    if (!m) return;
    const n = parseInt(m[1], 16);
    const lum = (0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255;
    // DARK = light icons for a dark background, and vice versa.
    SystemBars.setStyle({ style: lum < 0.5 ? SystemBarsStyle.Dark : SystemBarsStyle.Light });
  } catch {
    // Older shell without SystemBars - harmless.
  }
}

// ---------- Google sign-in / Calendar connect inside the app ----------
// Google refuses to show its sign-in page inside an embedded WebView, so
// in the app these flows open in the phone's browser (a Custom Tab) and
// the backend sends the user back with a deep link:
//   focusdial://auth?code=...        (sign in)
//   focusdial://calendar?result=...  (Calendar connected / failed)
// The backend side of this is described in frontend/android/BACKEND_CHANGES.md.

const listeners = new Set();
let listening = false;

function ensureDeepLinkListener() {
  if (listening || !isNativeApp()) return;
  listening = true;
  App.addListener("appUrlOpen", ({ url }) => {
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      return;
    }
    if (parsed.protocol !== "focusdial:") return;
    Browser.close().catch(() => {});
    for (const fn of listeners) fn(parsed);
  });
}

// Subscribe to focusdial:// links. Returns an unsubscribe function.
export function onDeepLink(fn) {
  ensureDeepLinkListener();
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export async function openInSystemBrowser(pathOrUrl) {
  const url = new URL(pathOrUrl, window.location.origin).toString();
  await Browser.open({ url, presentationStyle: "popover" });
}

// ---------- Push notifications in the app (Firebase Cloud Messaging) ----------
// Android System WebView has no Web Push, so the app gets an FCM token
// from the native PushNotifications plugin and hands it to the backend,
// which sends to it alongside browser subscriptions (backend lib/fcm.js).
// push.js decides when to call these; the Settings UI is shared.

const NATIVE_TOKEN_KEY = "focusdial-native-push-token";
// Must match ANDROID_CHANNEL_ID in backend/src/lib/fcm.js and the
// default channel in AndroidManifest.xml.
const CHANNEL_ID = "focusdial";

function storedToken() {
  try {
    return localStorage.getItem(NATIVE_TOKEN_KEY);
  } catch {
    return null;
  }
}
function storeToken(token) {
  try {
    if (token) localStorage.setItem(NATIVE_TOKEN_KEY, token);
    else localStorage.removeItem(NATIVE_TOKEN_KEY);
  } catch {
    // storage unavailable - status just reads as "not set up" next time
  }
}

// False in a browser, and also in an app installed before the push plugin
// was added (the APK has no native side for it), so an old install falls
// back to the "update the app" message instead of a broken button.
export function isNativePushAvailable() {
  try {
    return isNativeApp() && Capacitor.isPluginAvailable("PushNotifications");
  } catch {
    return false;
  }
}

export function currentNativePushToken() {
  return isNativePushAvailable() ? storedToken() : null;
}

export async function getNativePushStatus() {
  if (!isNativePushAvailable()) return "unsupported";
  const { receive } = await PushNotifications.checkPermissions();
  if (receive === "denied") return "denied";
  return receive === "granted" && storedToken() ? "subscribed" : "not-subscribed";
}

// Resolves with a fresh FCM token. register() answers through events
// rather than its promise, so this waits for the first one.
function fetchToken() {
  return new Promise((resolve, reject) => {
    const handles = [];
    const done = (fn, value) => {
      clearTimeout(timer);
      handles.forEach((h) => h.then((x) => x.remove()).catch(() => {}));
      fn(value);
    };
    const timer = setTimeout(() => done(reject, new Error("The phone didn't hand out a push token. Check your connection and try again.")), 20000);
    handles.push(PushNotifications.addListener("registration", ({ value }) => done(resolve, value)));
    handles.push(
      PushNotifications.addListener("registrationError", (err) =>
        done(reject, new Error(`Couldn't register for notifications: ${err?.error || "unknown error"}`))
      )
    );
    PushNotifications.register().catch((err) => done(reject, err));
  });
}

async function ensureChannel() {
  try {
    await PushNotifications.createChannel({
      id: CHANNEL_ID,
      name: "Reminders and alerts",
      description: "Reminders, deadline warnings, streak nudges and session updates",
      importance: 4, // high: shows a heads-up banner, like a browser push
      visibility: 0, // private: the lock screen hides the text until unlocked
      vibration: true,
    });
  } catch {
    // Android < 8 has no channels; the plugin rejects there. Harmless.
  }
}

// Called from the Settings "Enable" button. `saveToken` posts the token
// to the backend (passed in to keep this file free of API imports).
export async function registerNativePush(saveToken) {
  let { receive } = await PushNotifications.checkPermissions();
  if (receive === "prompt" || receive === "prompt-with-rationale") {
    ({ receive } = await PushNotifications.requestPermissions());
  }
  if (receive !== "granted") throw new Error("Notification permission was not granted.");

  await ensureChannel();
  const token = await fetchToken();
  await saveToken(token);
  storeToken(token);
  return token;
}

// Turns push off for this phone. The server copy is removed first (best
// effort, e.g. the session may already be gone), then the FCM token
// itself is deleted so nothing can reach it any more.
export async function unregisterNativePush(removeToken) {
  const token = storedToken();
  storeToken(null);
  try {
    if (token) await removeToken(token);
  } finally {
    await PushNotifications.unregister().catch(() => {});
  }
}

// On every app start: FCM can rotate a token, so if push is set up, ask
// for the current one and re-save it when it changed. Re-saving also
// moves it to whoever is signed in now.
export async function refreshNativePushToken(saveToken) {
  if (!isNativePushAvailable() || !storedToken()) return;
  try {
    const { receive } = await PushNotifications.checkPermissions();
    if (receive !== "granted") {
      // Notifications were switched off in Android settings; the stale
      // server copy is cleaned up the next time a send fails.
      return;
    }
    const token = await fetchToken();
    if (token !== storedToken()) {
      await saveToken(token);
      storeToken(token);
    }
  } catch {
    // Offline at start-up, etc. - the old token usually still works.
  }
}

// Tapping a notification opens the app; the payload's url (the same field
// Web Push uses, e.g. "/?tab=today") says where to go. Capacitor holds the
// tap event until a listener is added, so a tap that cold-starts the app
// still arrives here once the page has loaded.
let tapListenerAdded = false;
export function listenForNativePushTaps() {
  if (tapListenerAdded || !isNativePushAvailable()) return;
  tapListenerAdded = true;
  PushNotifications.addListener("pushNotificationActionPerformed", ({ notification }) => {
    const raw = notification?.data?.url;
    if (!raw || raw === "/") return;
    let target;
    try {
      target = new URL(raw, window.location.origin);
    } catch {
      return;
    }
    if (target.origin !== window.location.origin) return;
    if (target.pathname + target.search === window.location.pathname + window.location.search) return;
    window.location.assign(target.toString());
  }).catch(() => {});
}

// ---------- Running-session notification in the app ----------
// A native, always-visible notification while a session runs: live timer,
// tag, task, start time and a Stop button, then "How focused were you?"
// after stopping. Lives in android/.../SessionNotifier.java and works with
// the app closed. Old APKs without it fall back to showing nothing.
const SessionNotification = registerPlugin("SessionNotification");

export function isNativeSessionNotificationAvailable() {
  try {
    return isNativeApp() && Capacitor.isPluginAvailable("SessionNotification");
  } catch {
    return false;
  }
}

// apiBase: absolute API URL (e.g. https://focusdial.vercel.app/api); the
// native side calls it for Stop and rating with the WebView's cookie.
export async function showNativeSessionNotification(session, apiBase) {
  if (!isNativeSessionNotificationAvailable() || !session?.id) return;
  try {
    await SessionNotification.show({
      sessionId: String(session.id),
      // Sent with a fraction on purpose: a whole-number millisecond time
      // is too big for an int, so Android reads it as a Long, and
      // Capacitor's getDouble() returns null for Longs (APKs built before
      // Dec 18 2026 read it that way). "+0.5" makes it a Double; the native
      // side drops the fraction.
      startedAt: new Date(session.started_at).getTime() + 0.5,
      tagName: session.tag_name || "",
      taskTitle: session.task_title || "",
      quality: session.quality || "",
      apiBase,
    });
  } catch (err) {
    // Never worth failing a session start over, but leave a trace for
    // `adb logcat` (shows up as Capacitor/Console).
    console.warn("SessionNotification.show failed:", err?.message || err);
  }
}

export async function clearNativeSessionNotification() {
  if (!isNativeSessionNotificationAvailable()) return;
  try {
    await SessionNotification.clear();
  } catch {
    // ignore
  }
}

// Fires when Stop or a rating was tapped on the notification. Returns an
// unsubscribe function.
export function onNativeSessionStopped(fn) {
  if (!isNativeSessionNotificationAvailable()) return () => {};
  const handle = SessionNotification.addListener("stopped", fn);
  return () => {
    handle.then((h) => h.remove()).catch(() => {});
  };
}

// ---------- Do Not Disturb while focusing ----------
// android/.../FocusModePlugin.java + FocusDnd.java. The native side does
// the switching (on when a session starts, back off when it ends, even
// with the app closed); this is only the Settings toggle and status.
// Browsers can't change system Do Not Disturb, and APKs built before this
// existed don't have the plugin: `available` says which case applies.
const FocusMode = registerPlugin("FocusMode");

export function focusModeSupport() {
  if (!isNativeApp()) return "web";
  try {
    return Capacitor.isPluginAvailable("FocusMode") ? "native" : "update";
  } catch {
    return "update";
  }
}

// { support, granted, enabled, active }
export async function getFocusModeStatus() {
  const support = focusModeSupport();
  if (support !== "native") return { support, granted: false, enabled: false, active: false };
  try {
    const s = await FocusMode.status();
    return { support, granted: !!s.granted, enabled: !!s.enabled, active: !!s.active };
  } catch {
    return { support: "update", granted: false, enabled: false, active: false };
  }
}

export async function setFocusModeEnabled(enabled) {
  if (focusModeSupport() !== "native") return getFocusModeStatus();
  try {
    await FocusMode.setEnabled({ enabled });
  } catch {
    // fall through to a fresh status read
  }
  return getFocusModeStatus();
}

export async function openFocusModeSettings() {
  if (focusModeSupport() !== "native") return;
  try {
    await FocusMode.openSettings();
  } catch {
    // ignore: the row explains where to find it
  }
}
