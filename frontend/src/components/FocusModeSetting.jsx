import { useCallback, useEffect, useState } from "react";
import { getFocusModeStatus, setFocusModeEnabled, openFocusModeSettings } from "../native.js";

// Settings → Focus sessions → "Do Not Disturb while focusing".
// The switching itself is native (FocusDnd.java). This row shows the
// right thing for each situation:
//  - web: browsers can't change system Do Not Disturb, so say so plainly
//  - an older app build without the feature: ask to update
//  - Android, no access yet: switching on opens the system page to grant
//    it, and the row re-checks when you come back to the app
//  - Android, ready: a plain switch
export default function FocusModeSetting({ Row, Toggle }) {
  const [status, setStatus] = useState(null);
  const refresh = useCallback(() => {
    getFocusModeStatus().then(setStatus);
  }, []);

  useEffect(() => {
    refresh();
    // Coming back from the system settings page: pick up the new access.
    function onVisible() {
      if (document.visibilityState === "visible") refresh();
    }
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [refresh]);

  if (!status) return null;

  if (status.support === "web") {
    return (
      <Row
        title="Do Not Disturb while focusing"
        desc="Available in the FocusDial Android app. In a browser, turn on your device's Focus or Do Not Disturb yourself before a session."
      >
        <Toggle checked={false} onChange={() => {}} label="Do Not Disturb while focusing" disabled />
      </Row>
    );
  }

  if (status.support === "update") {
    return (
      <Row title="Do Not Disturb while focusing" desc="Update the FocusDial app to use this.">
        <Toggle checked={false} onChange={() => {}} label="Do Not Disturb while focusing" disabled />
      </Row>
    );
  }

  const on = status.enabled;
  const needsAccess = on && !status.granted;

  async function change(next) {
    const s = await setFocusModeEnabled(next);
    setStatus(s);
    if (next && !s.granted) openFocusModeSettings();
  }

  return (
    <>
      <Row
        title="Do Not Disturb while focusing"
        desc={
          status.active
            ? "On now for this session. Notifications come back when you stop."
            : "Silences your phone when a session starts and turns it back off when it ends. Alarms and anything you allow in priority mode still come through."
        }
      >
        <Toggle checked={on} onChange={change} label="Do Not Disturb while focusing" />
      </Row>
      {needsAccess && (
        <div className="fd-set-card__notice fd-focusmode-notice">
          <span>
            One more step: allow FocusDial under <strong>Do Not Disturb access</strong> in your phone&apos;s settings, then come back
            here.
          </span>
          <button type="button" className="fd-link-btn" onClick={() => openFocusModeSettings()}>
            Open settings
          </button>
        </div>
      )}
    </>
  );
}
