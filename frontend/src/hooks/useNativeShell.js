import { useEffect, useRef, useState } from "react";
import { postAppAction } from "../appActions.js";
import {
  appLockAfterSeconds,
  endLockSuppression,
  initBackGesture,
  isAppLockEnabled,
  lockOnLeave,
  lockOnReturn,
  lockSuppressed,
  onAppAction,
  onAppActiveChange,
  sharedToTaskTitle,
} from "../native.js";

// What the app does as an app on the phone: the lock, the back gesture, and
// shortcuts, shares and links that open it.
export function useNativeShell({ activeTab, setActiveTab }) {
  // ---- App round: native behaviour (native.js) ----
  // The app lock: on at start-up and after a minute in the background.
  const [locked, setLocked] = useState(() => isAppLockEnabled());
  const [lockAsk, setLockAsk] = useState(0);
  const lockedRef = useRef(locked);
  lockedRef.current = locked;
  const activeTabRef = useRef(activeTab);
  activeTabRef.current = activeTab;
  useEffect(() => {
    initBackGesture({
      isLocked: () => lockedRef.current,
      notOnHome: () => activeTabRef.current !== "today",
      goHome: () => setActiveTab("today"),
    });
    // Lock after the chosen time away (Settings → This phone → Lock
    // after; default immediately). With "Immediately" the lock screen goes
    // up as the app leaves, so the app switcher's preview shows it too.
    // A quick trip to one of the app's own system screens (fingerprint
    // prompt, add widget/tile, Do Not Disturb access, Google sign-in)
    // doesn't count as leaving (native.js lockSuppressed).
    let wentAwayAt = null;
    let quickTrip = false;
    const offActive = onAppActiveChange((background) => {
      if (!isAppLockEnabled()) return;
      if (background) {
        wentAwayAt = Date.now();
        quickTrip = lockSuppressed();
        if (lockOnLeave({ afterSeconds: appLockAfterSeconds(), quickTrip })) setLocked(true);
        return;
      }
      const awayMs = wentAwayAt == null ? 0 : Date.now() - wentAwayAt;
      const lock = lockOnReturn({ awayMs, afterSeconds: appLockAfterSeconds(), quickTrip, authSettling: lockSuppressed() && !quickTrip });
      wentAwayAt = null;
      quickTrip = false;
      endLockSuppression();
      if (lock) setLocked(true);
      // Back in the app: the lock screen (if up) asks for the fingerprint now.
      setLockAsk((n) => n + 1);
    });
    // Shortcuts, shares and links from outside: switch to Today and let
    // the right component carry it out (appActions.js).
    const offActions = onAppAction((action) => {
      setActiveTab("today");
      postAppAction(action);
    });
    // Installed web app: the system share sheet opens /?title=…&text=…&url=…
    // (manifest.webmanifest share_target; the browser replaces the query
    // with the shared fields, so their presence is the signal).
    const params = new URLSearchParams(window.location.search);
    // Installed web app shortcuts (manifest.webmanifest "shortcuts").
    if (params.get("start")) postAppAction({ type: "start", minutes: Number(params.get("start")) || null });
    if (params.get("addtask") === "1") postAppAction({ type: "task", title: "" });
    const isShare = params.has("title") || params.has("text") || params.has("url");
    if (isShare) {
      const title = sharedToTaskTitle({ title: params.get("title"), text: params.get("text"), url: params.get("url") });
      if (title) postAppAction({ type: "task", title });
    }
    if (isShare || params.has("start") || params.has("addtask")) {
      window.history.replaceState(null, "", window.location.pathname);
    }
    return () => {
      offActive();
      offActions();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return { locked, setLocked, lockAsk };
}
