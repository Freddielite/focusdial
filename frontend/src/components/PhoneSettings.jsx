import { useCallback, useEffect, useState } from "react";
import {
  isNativeApp,
  getAppLockStatus,
  setAppLockEnabled,
  getHomeWidgetStatus,
  pinHomeWidget,
  addQuickSettingsTile,
  LOCK_AFTER_OPTIONS,
  appLockAfterSeconds,
  setAppLockAfterSeconds,
} from "../native.js";
import Dropdown from "./Dropdown.jsx";

// Settings → This phone (Android app only): the fingerprint lock, and
// one-tap buttons for Android's own "add widget" / "add tile" dialogs.
// In a browser it says what the app adds; in an app built before these
// existed it asks for an update.
export default function PhoneSettings({ Row, Toggle }) {
  const [lock, setLock] = useState(null);
  const [widget, setWidget] = useState(null);
  const [note, setNote] = useState("");
  const [lockAfter, setLockAfter] = useState(appLockAfterSeconds);

  const refresh = useCallback(() => {
    getAppLockStatus().then(setLock);
    getHomeWidgetStatus().then(setWidget);
  }, []);
  useEffect(() => {
    refresh();
    // Back from the home screen after adding the widget: update the count.
    const onVisible = () => document.visibilityState === "visible" && refresh();
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [refresh]);

  if (!isNativeApp()) {
    return (
      <Row
        title="Widget, quick tile and fingerprint lock"
        desc="In the FocusDial Android app: a home-screen widget, a Quick Settings tile and launcher shortcuts to start a session in one tap, sharing from any app into a task, and an optional fingerprint lock."
      />
    );
  }
  if (!lock || !widget) return null;
  if (!lock.supported || !widget.supported) {
    return <Row title="Widget, quick tile and fingerprint lock" desc="Update the FocusDial app to use these." />;
  }

  async function changeLock(next) {
    setNote("");
    try {
      setLock(await setAppLockEnabled(next));
    } catch {
      setNote("Fingerprint wasn't confirmed, so the lock stays off.");
    }
  }

  async function addTile() {
    setNote("");
    try {
      const r = await addQuickSettingsTile();
      if (r === 2) setNote("Added. Swipe down twice to find the Focus tile.");
      refresh();
    } catch {
      setNote("Swipe down twice, tap the pencil, and drag the Focus tile in.");
    }
  }

  async function addWidget(kind) {
    setNote("");
    try {
      await pinHomeWidget(kind);
    } catch {
      setNote("Long-press your home screen, tap Widgets, and find FocusDial.");
    }
  }

  return (
    <>
      <Row
        title="Home-screen widget"
        desc={
          widget.widgets > 0
            ? "On your home screen: today's total, what's next, and Start / Stop without opening the app."
            : "Today's total, what's next, and Start / Stop without opening the app."
        }
      >
        {widget.widgets > 0 ? (
          <span className="fd-set-row__status">Added</span>
        ) : (
          <button type="button" className="fd-link-btn" onClick={widget.canPinWidget ? () => addWidget("focus") : () => setNote("Long-press your home screen, tap Widgets, and find FocusDial.")}>
            Add
          </button>
        )}
      </Row>
      {/* null = an app version from before the dial widget */}
      {widget.dialWidgets != null && (
        <Row title="Day dial widget" desc="Your day on a dial: what you've done, what's planned and where you are now.">
          {widget.dialWidgets > 0 ? (
            <span className="fd-set-row__status">Added</span>
          ) : (
            <button type="button" className="fd-link-btn" onClick={widget.canPinWidget ? () => addWidget("dial") : () => setNote("Long-press your home screen, tap Widgets, and find FocusDial.")}>
              Add
            </button>
          )}
        </Row>
      )}
      <Row
        title="Quick Settings tile"
        desc={
          widget.tileAdded
            ? "In your Quick Settings: swipe down and tap Focus to start, tap again to stop."
            : "A Focus tile in the pull-down shade: tap to start, tap again to stop."
        }
      >
        {widget.tileAdded ? (
          <span className="fd-set-row__status">Added</span>
        ) : (
          <button
            type="button"
            className="fd-link-btn"
            onClick={widget.canAddTile ? addTile : () => setNote("Swipe down twice, tap the pencil, and drag the Focus tile in.")}
          >
            Add
          </button>
        )}
      </Row>
      <Row
        title="Lock with fingerprint"
        desc={
          lock.available
            ? "Asks for your fingerprint, face or PIN when FocusDial opens or you come back to it."
            : lock.reason === "none-enrolled"
              ? "Set up a fingerprint, face or screen lock in your phone's settings first."
              : "This phone has no fingerprint, face or screen lock to use."
        }
      >
        <Toggle checked={lock.enabled} onChange={changeLock} label="Lock with fingerprint" disabled={!lock.available && !lock.enabled} />
      </Row>
      {lock.enabled && (
        <Row
          title="Lock after"
          desc={
            lockAfter === 0
              ? "Locks the moment you leave FocusDial."
              : "Locks if you've been out of FocusDial for longer than this."
          }
        >
          <Dropdown
            className="fd-select fd-select--inline"
            value={String(lockAfter)}
            onChange={(e) => {
              const seconds = Number(e.target.value);
              setAppLockAfterSeconds(seconds);
              setLockAfter(seconds);
            }}
          >
            {LOCK_AFTER_OPTIONS.map((o) => (
              <option key={o.seconds} value={String(o.seconds)}>
                {o.label}
              </option>
            ))}
          </Dropdown>
        </Row>
      )}
      {note && <div className="fd-set-card__notice">{note}</div>}
    </>
  );
}
