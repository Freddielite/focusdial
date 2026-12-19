import {
  getPushPublicKey,
  subscribeToPush,
  unsubscribeFromPush,
  registerNativePushToken,
  unregisterNativePushToken,
  sendNotify,
  API_BASE_URL,
} from "./api.js";
import {
  isNativeApp,
  isNativePushAvailable,
  getNativePushStatus,
  registerNativePush,
  unregisterNativePush,
  refreshNativePushToken,
  listenForNativePushTaps,
  currentNativePushToken,
  showNativeSessionNotification,
  clearNativeSessionNotification,
  onNativeSessionStopped,
} from "./native.js";

// App-driven events (session/deadline/budget) always show an in-app
// toast. They should ALSO push - but only when the app is backgrounded,
// so someone actively watching the toast doesn't get a redundant system
// notification for the same thing. document.hidden is true when the tab
// is in the background or the screen is off; that's exactly the "they
// won't see the toast" case. The server still gates each event by its
// own Settings toggle, so this is best-effort and safe to call freely.
export function maybePushEvent(type, title, body) {
  if (typeof document !== "undefined" && document.visibilityState === "visible") return;
  sendNotify(type, title, body).catch(() => {});
}

// Push subscription keys arrive from the server as URL-safe base64;
// PushManager.subscribe() needs them as a raw Uint8Array instead - this
// is the standard conversion function used in essentially every Web
// Push tutorial, not something specific to this app.
function urlBase64ToUint8Array(base64String) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = atob(base64);
  return Uint8Array.from([...rawData].map((c) => c.charCodeAt(0)));
}

// Browser Web Push (service worker + PushManager). False inside the
// Android app, whose WebView doesn't implement it.
function isWebPushSupported() {
  return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

// True when this device can get push at all: a browser with Web Push, or
// the Android app with its native push plugin (FCM, see native.js). Every
// function below routes to the right one, so the Settings UI and sign-out
// don't need to know which they're on.
export function isPushSupported() {
  return isNativeApp() ? isNativePushAvailable() : isWebPushSupported();
}

// App start-up hook for the Android app: picks up notification taps and
// keeps the FCM token current. No-op in a browser.
export function initNativePush() {
  if (!isNativePushAvailable()) return;
  listenForNativePushTaps();
  refreshNativePushToken(registerNativePushToken);
}

export async function getPushStatus() {
  if (isNativeApp()) return getNativePushStatus();
  if (!isPushSupported()) return "unsupported";
  if (Notification.permission === "denied") return "denied";
  const reg = await navigator.serviceWorker.ready;
  const existing = await reg.pushManager.getSubscription();
  return existing ? "subscribed" : "not-subscribed";
}

// Must be called from a direct user gesture (a click handler) - browsers
// silently ignore or reject permission requests made outside one.
export async function enablePush() {
  if (isNativeApp()) {
    if (!isNativePushAvailable()) throw new Error("Update the FocusDial app to get notifications on this phone.");
    const { nativeConfigured } = await getPushPublicKey();
    if (!nativeConfigured) {
      throw new Error("Phone notifications aren't configured on the server yet (missing FIREBASE_SERVICE_ACCOUNT).");
    }
    return registerNativePush(registerNativePushToken);
  }
  if (!isPushSupported()) throw new Error("Push notifications aren't supported in this browser.");

  const permission = await Notification.requestPermission();
  if (permission !== "granted") {
    throw new Error("Notification permission was not granted.");
  }

  const { publicKey, configured } = await getPushPublicKey();
  if (!configured) {
    throw new Error("Push notifications aren't configured on the server yet (missing VAPID keys).");
  }

  const reg = await navigator.serviceWorker.ready;
  const subscription = await reg.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlBase64ToUint8Array(publicKey),
  });

  await subscribeToPush(subscription.toJSON());
  return subscription;
}

export async function disablePush() {
  if (isNativeApp()) {
    if (isNativePushAvailable()) await unregisterNativePush(unregisterNativePushToken);
    return;
  }
  if (!isWebPushSupported()) return;
  const reg = await navigator.serviceWorker.ready;
  const existing = await reg.pushManager.getSubscription();
  if (existing) {
    // Browser-side unsubscribe happens even if the server call fails
    // (e.g. the session already ended), so this device stops receiving
    // pushes either way.
    try {
      await unsubscribeFromPush(existing.endpoint);
    } finally {
      await existing.unsubscribe();
    }
  }
}

// Persistent "session running" notification with a Stop action, tapped
// from the lock screen or notification shade without reopening the app.
// Best-effort and silent: this only shows if push permission was already
// granted through the normal Settings flow - it never prompts on its
// own, since a session starting isn't a moment to interrupt someone with
// a permission dialog.
//
// The Stop action itself is Android/Chrome-only - WebKit (Safari, and
// therefore every iOS browser, since they're all WebKit under the hood)
// has never implemented the Notification actions API. iOS still gets
// the notification, just without a working button; tapping the body
// opens the app instead, same as any other notification. Not a bug to
// chase - there's no iOS API path to reach for here.
export async function showRunningSessionNotification(session) {
  // Android app: a native notification with a live timer and Stop/rating
  // buttons (native.js). The service-worker version below is browser-only.
  if (isNativeApp()) {
    return showNativeSessionNotification(session, new URL(API_BASE_URL, window.location.origin).href.replace(/\/$/, ""));
  }
  // A session started offline (offline.js) has no server id yet, so the
  // browser notification's Stop button would have nothing to call.
  if (typeof session?.id === "string" && session.id.startsWith("local-")) return;
  if (!isWebPushSupported() || Notification.permission !== "granted") return;
  try {
    const reg = await navigator.serviceWorker.ready;
    await reg.showNotification("Session running", {
      body: session.tag_name ? `Tracking: ${session.tag_name}` : "Untitled session",
      icon: "/icons/icon-192.png",
      badge: "/icons/icon-monochrome-192.png",
      tag: "running-session", // replaces itself rather than stacking on repeated calls
      renotify: false,
      silent: true, // this is a status indicator, not an alert - no sound/vibration on (re)show
      // Anchors the OS's own "posted X ago" display to when the session
      // actually started, not to whenever this call happened to run - // without this, that indicator effectively restarts every time
      // this is re-called (page reload, tab refocus, etc.) instead of
      // ticking up correctly for the session's true duration, no polling
      // required to keep it accurate.
      timestamp: new Date(session.started_at).getTime(),
      actions: [{ action: "stop", title: "Stop" }], // ignored harmlessly on iOS/WebKit, see comment above
      data: {
        type: "running-session",
        url: "/",
        // Absolute so the service worker (which has no access to this
        // module's BASE_URL logic) can call it directly.
        stopUrl: `${API_BASE_URL}/sessions/${session.id}/stop`,
      },
    });
  } catch {
    // Notification API can still throw in some embedded/PWA contexts
    // even after the support+permission checks above - never worth
    // failing the actual session start over.
  }
}

export async function clearRunningSessionNotification() {
  if (isNativeApp()) return clearNativeSessionNotification();
  if (!isWebPushSupported()) return;
  try {
    const reg = await navigator.serviceWorker.ready;
    const existing = await reg.getNotifications({ tag: "running-session" });
    existing.forEach((n) => n.close());
  } catch {
    // Same reasoning as above - never worth surfacing to the user.
  }
}

export async function currentPushEndpoint() {
  if (!isWebPushSupported()) return null;
  try {
    const reg = await navigator.serviceWorker.ready;
    return (await reg.pushManager.getSubscription())?.endpoint || null;
  } catch {
    return null;
  }
}

// This phone's FCM token in the app (null in a browser), so "sign out
// other devices" can keep this phone's notifications.
export { currentNativePushToken };

// Stop or a rating tapped on the Android app's session notification, so an
// open app can refresh. Returns an unsubscribe function (no-op in a browser,
// where the service worker posts "session-stopped-remotely" instead).
export function onSessionStoppedFromNotification(fn) {
  return onNativeSessionStopped(fn);
}
