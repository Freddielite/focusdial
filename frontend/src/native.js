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
