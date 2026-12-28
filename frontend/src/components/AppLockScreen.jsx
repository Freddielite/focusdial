import { useCallback, useEffect, useState } from "react";
import FocusMark from "./FocusMark.jsx";
import { unlockApp } from "../native.js";
import { freezeScroll } from "../scrollLock.js";

// Fingerprint lock (Settings → This phone): covers the app until the
// phone's own fingerprint / face / PIN prompt succeeds. Asks once on its
// own; the button asks again.
// Asks on mount, each time the app comes back to the front (askSignal),
// and on every Unlock tap. Never blocks on an earlier request: the native
// side (AppLockPlugin) keeps only the newest, shows it once the app is in
// front, and answers "superseded" / "busy" for the ones it set aside,
// which aren't failures. (An earlier version waited for the first request
// to finish; Android had silently dropped it, so Unlock did nothing.)
export default function AppLockScreen({ onUnlocked, askSignal }) {
  const [failed, setFailed] = useState(false);
  const ask = useCallback(() => {
    setFailed(false);
    unlockApp()
      .then(onUnlocked)
      .catch((err) => {
        if (err?.code === "superseded" || err?.code === "busy") return;
        setFailed(true);
      });
  }, [onUnlocked]);
  useEffect(() => {
    ask();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [askSignal]);
  // Nothing behind the lock screen scrolls while it's up (shared counter,
  // scrollLock.js, so it can't leave scrolling off when the focus room is
  // also open).
  useEffect(() => freezeScroll(), []);
  return (
    <div className="fd-lock" role="dialog" aria-modal="true" aria-label="FocusDial is locked">
      <FocusMark />
      <p className="fd-lock__title">FocusDial is locked</p>
      {failed && <p className="fd-lock__hint">Not unlocked. Try again when you&apos;re ready.</p>}
      <button type="button" className="fd-btn fd-btn--start" onClick={ask}>
        Unlock
      </button>
    </div>
  );
}
