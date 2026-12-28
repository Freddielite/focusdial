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
import { MENU_OPEN, OVERLAY_OPEN } from "./layers.js";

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
  suppressLockBriefly();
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

// What the server was last told about buttons on this phone.
const NATIVE_ACTIONS_KEY = "focusdial-push-actions";
function actionsKnown() {
  try {
    return localStorage.getItem(NATIVE_ACTIONS_KEY) === String(planRemindersSupported());
  } catch {
    return true;
  }
}
function storeActions() {
  try {
    localStorage.setItem(NATIVE_ACTIONS_KEY, String(planRemindersSupported()));
  } catch {
    // told again next time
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
  await saveToken(token, planRemindersSupported());
  storeToken(token);
  storeActions();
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
    // Also once after an app update that brought buttons (or lost them).
    if (token !== storedToken() || !actionsKnown()) {
      await saveToken(token, planRemindersSupported());
      storeToken(token);
      storeActions();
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
      // Minutes the session was planned for (0 = open-ended). Drives the
      // progress bar of the Android 16 Live Update.
      plannedMinutes: Number(session.planned_minutes) || 0,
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

// The break countdown as its own notification (SessionNotifier.showBreak).
// Shared both ways: a break started from the notification shows in the app.
// APKs from before Dec 26 2026 have no such methods; every call just fails
// quietly there.
export async function showNativeBreak({ endsAt, minutes }) {
  if (!isNativeSessionNotificationAvailable()) return;
  try {
    await SessionNotification.showBreak({ endsAt: endsAt + 0.5, minutes });
  } catch {
    // older app: the in-app countdown still runs
  }
}
export async function clearNativeBreak() {
  if (!isNativeSessionNotificationAvailable()) return;
  try {
    await SessionNotification.clearBreak();
  } catch {
    // ignore
  }
}
/** { endsAt, minutes } while a break is running natively, else null. */
export async function getNativeBreak() {
  if (!isNativeSessionNotificationAvailable()) return null;
  try {
    const b = await SessionNotification.getBreak();
    return b?.endsAt > Date.now() ? { endsAt: Math.floor(b.endsAt), minutes: b.minutes || 5 } : null;
  } catch {
    return null;
  }
}

// Sharing a picture (the weekly card): a WebView has no share sheet of its
// own, so ShareImagePlugin opens Android's.
const ShareImage = registerPlugin("ShareImage");
export const shareImageSupported = () => pluginAvailable("ShareImage");
export async function shareImageNative(base64, fileName) {
  suppressLockBriefly();
  await ShareImage.share({ data: base64, fileName });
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

// ---- Gentle distraction blocking (Settings -> Focus sessions) ----
// android/.../DistractionPlugin.java + DistractionGuard.java. While a
// session runs, picked apps trigger a "You're 18 minutes into..." card with
// Back to work / Take 5 minutes. Needs Usage Access (to see the app in front)
// and "Display over other apps" (to draw the card); both are granted on
// Android system pages. Not available in a browser or in older APK builds.
const Distraction = registerPlugin("Distraction");

export function distractionSupport() {
  if (!isNativeApp()) return "web";
  try {
    return Capacitor.isPluginAvailable("Distraction") ? "native" : "update";
  } catch {
    return "update";
  }
}

const NO_DISTRACTION = { enabled: false, usageAccess: false, overlayAccess: false, packages: [] };

// { support, enabled, usageAccess, overlayAccess, packages }
export async function getDistractionStatus() {
  const support = distractionSupport();
  if (support !== "native") return { support, ...NO_DISTRACTION };
  try {
    const s = await Distraction.status();
    return {
      support,
      enabled: !!s.enabled,
      usageAccess: !!s.usageAccess,
      overlayAccess: !!s.overlayAccess,
      packages: Array.isArray(s.packages) ? s.packages : [],
    };
  } catch {
    return { support: "update", ...NO_DISTRACTION };
  }
}

export async function setDistractionEnabled(enabled) {
  if (distractionSupport() === "native") {
    try {
      await Distraction.setEnabled({ enabled });
    } catch {
      // fall through to a fresh status read
    }
  }
  return getDistractionStatus();
}

export async function setDistractionApps(packages) {
  if (distractionSupport() === "native") {
    try {
      await Distraction.setPackages({ packages });
    } catch {
      // fall through to a fresh status read
    }
  }
  return getDistractionStatus();
}

// [{ package, label }], A to Z.
export async function listLaunchableApps() {
  if (distractionSupport() !== "native") return [];
  try {
    const r = await Distraction.listApps();
    return Array.isArray(r.apps) ? r.apps : [];
  } catch {
    return [];
  }
}

export async function openUsageAccessSettings() {
  try {
    await Distraction.openUsageSettings();
  } catch {
    // nothing sensible to do
  }
}

export async function openOverlaySettings() {
  try {
    await Distraction.openOverlaySettings();
  } catch {
    // nothing sensible to do
  }
}

// Do Not Disturb access is asked for right before the first session (the
// moment it makes sense), not on install: offered once, and never when the
// access is already granted.
const FOCUS_OFFERED_KEY = "focusdial-focusmode-offered";

export async function shouldOfferFocusMode() {
  if (focusModeSupport() !== "native") return false;
  try {
    if (localStorage.getItem(FOCUS_OFFERED_KEY)) return false;
  } catch {
    return false;
  }
  const s = await getFocusModeStatus();
  return !s.granted;
}

export function markFocusModeOffered() {
  try {
    localStorage.setItem(FOCUS_OFFERED_KEY, "1");
  } catch {
    // ignore
  }
}

export async function openFocusModeSettings() {
  if (focusModeSupport() !== "native") return;
  try {
    suppressLockBriefly();
    await FocusMode.openSettings();
  } catch {
    // ignore: the row explains where to find it
  }
}

// ======================================================================
// App round (see HANDOVER "App round"): back gesture, home-screen widget,
// Quick Settings tile, shortcuts, sharing, app lock, review prompt.
// Each is a no-op in a browser and in an APK built before it existed.
// ======================================================================
const HomeWidget = registerPlugin("HomeWidget");
const ShareTarget = registerPlugin("ShareTarget");
const AppLock = registerPlugin("AppLock");
const AppReview = registerPlugin("AppReview");

function pluginAvailable(name) {
  try {
    return isNativeApp() && Capacitor.isPluginAvailable(name);
  } catch {
    return false;
  }
}

function apiBaseUrl(apiBase) {
  return new URL(apiBase, window.location.origin).href.replace(/\/$/, "");
}

// ---------- Back gesture ----------
// Android's back gesture closes whatever is on top, like a native app:
// an open menu, then a sheet or popup, then the focus room; on another
// tab it goes to Today; on Today it sends the app to the background
// (instead of closing it or stepping back through page history).
// Everything it closes already closes on Escape or a tap outside, so
// this just does the same thing.
let backInstalled = false;
export function initBackGesture({ isLocked, notOnHome, goHome }) {
  if (backInstalled || !isNativeApp()) return;
  backInstalled = true;
  App.addListener("backButton", () => {
    if (isLocked?.()) {
      App.minimizeApp().catch(() => {});
      return;
    }
    const escape = (target) => target.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    if (document.querySelector(MENU_OPEN)) {
      escape(document);
      return;
    }
    const overlays = document.querySelectorAll(OVERLAY_OPEN);
    const top = overlays[overlays.length - 1];
    if (top) {
      if (top.classList.contains("fd-sheet-overlay")) escape(top);
      else top.click();
      return;
    }
    if (document.querySelector(".fd-room")) {
      escape(window);
      return;
    }
    if (notOnHome?.()) {
      goHome?.();
      return;
    }
    App.minimizeApp().catch(() => {});
  }).catch(() => {});
}

// ---------- Home-screen widget and Quick Settings tile ----------
// The widget and tile start sessions natively with the last-used tag and
// length, and show today's total and what's next, so the app keeps them
// up to date. Sent only when something changed.
let lastWidgetJson = null;
export function syncHomeWidget(state, apiBase) {
  if (!pluginAvailable("HomeWidget")) return;
  const payload = { ...state, apiBase: apiBaseUrl(apiBase) };
  const json = JSON.stringify(payload);
  if (json === lastWidgetJson) return;
  lastWidgetJson = json;
  HomeWidget.update(payload).catch(() => {
    lastWidgetJson = null;
  });
}

// The day's reminders, set on the phone itself so they come on time without the
// server or a connection, with buttons (PlanReminders.java). An older app
// doesn't have it and keeps getting ordinary messages.
const PlanReminders = registerPlugin("PlanReminders");
let lastPlanJson = null;
export const planRemindersSupported = () => pluginAvailable("PlanReminders");
export function syncPlanReminders(list) {
  if (!Array.isArray(list) || !planRemindersSupported()) return;
  const json = JSON.stringify(list);
  if (json === lastPlanJson) return;
  lastPlanJson = json;
  PlanReminders.set({ reminders: json }).catch(() => {
    lastPlanJson = null;
  });
}

export function clearHomeWidget() {
  lastPlanJson = null;
  if (planRemindersSupported()) PlanReminders.clear().catch(() => {});
  lastWidgetJson = null;
  if (!pluginAvailable("HomeWidget")) return;
  HomeWidget.clear().catch(() => {});
}

export function homeWidgetSupported() {
  return pluginAvailable("HomeWidget");
}

// ---------- Shortcuts, widget taps and sharing ----------
// focusdial://start?minutes=25 | focusdial://log | focusdial://task
// (long-press shortcuts, res/xml/shortcuts.xml), and text shared from
// another app. Turned into an app action for App.jsx to carry out.
export function parseAppLink(url) {
  let u;
  try {
    u = url instanceof URL ? url : new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== "focusdial:") return null;
  // focusdial://start parses with "start" as the host.
  const kind = u.host || u.pathname.replace(/^\/+/, "");
  if (kind === "start") {
    const minutes = Number(u.searchParams.get("minutes"));
    return { type: "start", minutes: Number.isInteger(minutes) && minutes > 0 && minutes <= 600 ? minutes : null };
  }
  if (kind === "log") return { type: "log" };
  if (kind === "task") return { type: "task", title: (u.searchParams.get("title") || "").slice(0, 200) };
  return null;
}

// Shared text -> a task title: the subject if there is one, plus a link
// if the text has one; otherwise the text itself. Capped at 200 (the
// tasks title limit).
export function sharedToTaskTitle({ subject = "", text = "", title = "", url = "" } = {}) {
  const clean = (s) => String(s || "").replace(/\s+/g, " ").trim();
  const head = clean(subject) || clean(title);
  const body = clean(text);
  const link = clean(url) || (body.match(/https?:\/\/\S+/) || [])[0] || "";
  let out;
  if (head && link && !head.includes(link)) out = `${head} ${link}`;
  else if (head) out = head;
  else out = body || link;
  return out.slice(0, 200);
}

export function onAppAction(fn) {
  const offLink = onDeepLink((url) => {
    const action = parseAppLink(url);
    if (action) fn(action);
  });
  let shareHandle = null;
  if (pluginAvailable("ShareTarget")) {
    ShareTarget.takePending()
      .then((d) => {
        const title = sharedToTaskTitle(d || {});
        if (title) fn({ type: "task", title });
      })
      .catch(() => {});
    shareHandle = ShareTarget.addListener("shared", (d) => {
      const title = sharedToTaskTitle(d || {});
      if (title) fn({ type: "task", title });
    });
  }
  return () => {
    offLink();
    shareHandle?.then((h) => h.remove()).catch(() => {});
  };
}

// ---------- App lock ----------
const LOCK_KEY = "fd-app-lock";
// How long the app can be away before it locks, in seconds. 0 locks the
// moment you leave (the default: an app lock is for when you put the
// phone down).
const LOCK_AFTER_KEY = "fd-app-lock-after";
export const LOCK_AFTER_OPTIONS = [
  { seconds: 0, label: "Immediately" },
  { seconds: 60, label: "After 1 minute" },
  { seconds: 300, label: "After 5 minutes" },
  { seconds: 900, label: "After 15 minutes" },
];
export function appLockAfterSeconds() {
  try {
    const v = Number(localStorage.getItem(LOCK_AFTER_KEY));
    return LOCK_AFTER_OPTIONS.some((o) => o.seconds === v) ? v : 0;
  } catch {
    return 0;
  }
}
export function setAppLockAfterSeconds(seconds) {
  try {
    localStorage.setItem(LOCK_AFTER_KEY, String(seconds));
  } catch {
    // storage unavailable
  }
}

// Leaving the app for one of its own system screens (the fingerprint
// prompt itself, Android's "add widget" / "add tile" dialogs, the Do Not
// Disturb access page, Google sign-in in the browser) isn't leaving, so
// it mustn't lock: with "Immediately" the fingerprint prompt would
// otherwise lock the app again the moment it unlocked it.
let authUntil = 0;
let suppressUntil = 0;
export function suppressLockBriefly(ms = 120000) {
  suppressUntil = Date.now() + ms;
}
export function endLockSuppression() {
  suppressUntil = 0;
}
export function lockSuppressed() {
  return Date.now() < Math.max(authUntil, suppressUntil);
}
// The lock rules, kept pure so they can be tested:
// - leaving: lock at once if the delay is "Immediately" (so the app
//   switcher shows the lock screen), unless it's a quick trip to one of
//   the app's own system screens.
// - coming back: lock if away at least the delay, unless it was a quick
//   trip (under 2 minutes) or the fingerprint prompt is still settling.
export function lockOnLeave({ afterSeconds, quickTrip }) {
  return !quickTrip && afterSeconds === 0;
}
export function lockOnReturn({ awayMs, afterSeconds, quickTrip, authSettling }) {
  if (authSettling) return false;
  if (quickTrip && awayMs < 120000) return false;
  return awayMs >= afterSeconds * 1000;
}

// Requests still waiting or on screen; while any is, leaving and coming
// back is the prompt's doing, not the person's.
let authInFlight = 0;
async function authenticate() {
  authInFlight += 1;
  authUntil = Infinity;
  try {
    await AppLock.authenticate();
  } finally {
    authInFlight -= 1;
    if (authInFlight === 0) authUntil = Date.now() + 2000;
  }
}
export function appLockSupported() {
  return pluginAvailable("AppLock");
}
export function isAppLockEnabled() {
  try {
    return appLockSupported() && localStorage.getItem(LOCK_KEY) === "1";
  } catch {
    return false;
  }
}
export async function getAppLockStatus() {
  if (!appLockSupported()) return { supported: false, available: false, enabled: false };
  try {
    const s = await AppLock.status();
    return { supported: true, available: !!s.available, reason: s.reason || null, enabled: isAppLockEnabled() };
  } catch {
    return { supported: true, available: false, enabled: false };
  }
}
// Turning it on asks for the fingerprint once, so nobody locks themselves
// out with a sensor that doesn't work for them.
export async function setAppLockEnabled(enabled) {
  if (enabled) await authenticate();
  try {
    if (enabled) localStorage.setItem(LOCK_KEY, "1");
    else localStorage.removeItem(LOCK_KEY);
  } catch {
    // storage unavailable: the lock just won't stick
  }
  return getAppLockStatus();
}
export async function unlockApp() {
  await authenticate();
}
// Calls fn(true) when the app goes to the background and fn(false) when
// it comes back. Returns an unsubscribe function.
export function onAppActiveChange(fn) {
  if (!isNativeApp()) return () => {};
  const handle = App.addListener("appStateChange", ({ isActive }) => fn(!isActive));
  return () => handle.then((h) => h.remove()).catch(() => {});
}

// ---------- Play Store review ----------
// After a strong week, and at most every 120 days. Google Play decides
// whether the card actually shows.
const REVIEW_KEY = "fd-review-asked-at";
export function maybeAskForReview({ goodWeek }) {
  if (!goodWeek || !pluginAvailable("AppReview")) return;
  try {
    const last = Number(localStorage.getItem(REVIEW_KEY) || 0);
    if (Date.now() - last < 120 * 24 * 60 * 60 * 1000) return;
    localStorage.setItem(REVIEW_KEY, String(Date.now()));
  } catch {
    return;
  }
  AppReview.request().catch(() => {});
}

// Settings → This phone: Android's own dialogs to add the widget / tile.
export async function getHomeWidgetStatus() {
  if (!pluginAvailable("HomeWidget")) return { supported: false };
  try {
    const s = await HomeWidget.status();
    return { supported: true, widgets: s.widgets || 0, dialWidgets: s.dialWidgets ?? null, canPinWidget: !!s.canPinWidget, canAddTile: !!s.canAddTile, tileAdded: !!s.tileAdded };
  } catch {
    return { supported: false };
  }
}
export async function pinHomeWidget(kind = "focus") {
  suppressLockBriefly();
  await HomeWidget.pinWidget({ kind });
}
export async function addQuickSettingsTile() {
  suppressLockBriefly();
  const r = await HomeWidget.addTile();
  // StatusBarManager: 0 not added, 1 already added, 2 added.
  return r?.result;
}
