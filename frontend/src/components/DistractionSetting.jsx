import { useCallback, useEffect, useMemo, useState } from "react";
import { AnimatePresence } from "framer-motion";
import Sheet from "./Sheet.jsx";
import {
  getDistractionStatus,
  setDistractionEnabled,
  setDistractionApps,
  listLaunchableApps,
  openUsageAccessSettings,
  openOverlaySettings,
} from "../native.js";

// Settings -> Focus sessions -> "Gentle distraction blocking".
// During a session, opening one of the apps you pick shows a "back to work"
// card (DistractionGuard.java). It needs two permissions the person grants on
// Android system pages, so this row walks through them in order, and
// re-checks when you come back to the app.
export default function DistractionSetting({ Row, Toggle }) {
  const [status, setStatus] = useState(null);
  const [picking, setPicking] = useState(false);

  const refresh = useCallback(() => {
    getDistractionStatus().then(setStatus);
  }, []);

  useEffect(() => {
    refresh();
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
        title="Gentle distraction blocking"
        desc="Available in the FocusDial Android app: a gentle nudge back to work when you open a distracting app during a session."
      >
        <Toggle checked={false} onChange={() => {}} label="Gentle distraction blocking" disabled />
      </Row>
    );
  }
  if (status.support === "update") {
    return (
      <Row title="Gentle distraction blocking" desc="Update the FocusDial app to use this.">
        <Toggle checked={false} onChange={() => {}} label="Gentle distraction blocking" disabled />
      </Row>
    );
  }

  const on = status.enabled;
  const count = status.packages.length;
  const needUsage = on && !status.usageAccess;
  const needOverlay = on && status.usageAccess && !status.overlayAccess;

  async function change(next) {
    const s = await setDistractionEnabled(next);
    setStatus(s);
    if (next && !s.usageAccess) openUsageAccessSettings();
    else if (next && !s.overlayAccess) openOverlaySettings();
  }

  return (
    <>
      <Row
        title="Gentle distraction blocking"
        desc="During a session, opening an app you pick shows how long you've been focusing, with two buttons: Back to work, or Take 5 minutes. It only runs while a session is running, and notes which of those apps it was, so You can tell you."
      >
        <Toggle checked={on} onChange={change} label="Gentle distraction blocking" />
      </Row>

      {needUsage && (
        <div className="fd-set-card__notice fd-focusmode-notice">
          <span>
            Step 1 of 2: allow FocusDial under <strong>Usage access</strong>. That is how it sees which app is in front, and only while a
            session runs.
          </span>
          <button type="button" className="fd-link-btn" onClick={() => openUsageAccessSettings()}>
            Open settings
          </button>
        </div>
      )}
      {needOverlay && (
        <div className="fd-set-card__notice fd-focusmode-notice">
          <span>
            Step 2 of 2: allow <strong>Display over other apps</strong> so FocusDial can show the card on top of the distracting app.
          </span>
          <button type="button" className="fd-link-btn" onClick={() => openOverlaySettings()}>
            Open settings
          </button>
        </div>
      )}

      {on && (
        <Row
          title="Apps that pull you away"
          desc={count === 0 ? "None picked yet. Choose the apps that should bring up the card." : `${count} ${count === 1 ? "app" : "apps"} picked.`}
        >
          <button type="button" className="fd-link-btn" onClick={() => setPicking(true)}>
            {count === 0 ? "Choose apps" : "Change"}
          </button>
        </Row>
      )}

      <AnimatePresence>
        {picking && (
          <AppPicker
            picked={status.packages}
            onChange={async (pkgs) => setStatus(await setDistractionApps(pkgs))}
            onClose={() => setPicking(false)}
          />
        )}
      </AnimatePresence>
    </>
  );
}

function AppPicker({ picked, onChange, onClose }) {
  const [apps, setApps] = useState(null);
  const [query, setQuery] = useState("");
  const [sel, setSel] = useState(() => new Set(picked));

  useEffect(() => {
    let alive = true;
    listLaunchableApps().then((a) => alive && setApps(a));
    return () => {
      alive = false;
    };
  }, []);

  const shown = useMemo(() => {
    if (!apps) return [];
    const q = query.trim().toLowerCase();
    return q ? apps.filter((a) => a.label.toLowerCase().includes(q)) : apps;
  }, [apps, query]);

  function toggle(pkg) {
    const next = new Set(sel);
    if (next.has(pkg)) next.delete(pkg);
    else next.add(pkg);
    setSel(next);
    onChange([...next]);
  }

  return (
    <Sheet onClose={onClose} className="fd-apppick" labelledBy="fd-apppick-title">
      <h2 id="fd-apppick-title" className="fd-welcome__title">Apps that pull you away</h2>
      <input
        type="search"
        className="fd-apppick__search"
        placeholder="Search apps"
        aria-label="Search apps"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <div className="fd-apppick__list" data-no-drag>
        {apps === null && <p className="fd-welcome__note">Loading your apps...</p>}
        {apps !== null && shown.length === 0 && <p className="fd-welcome__note">No apps found.</p>}
        {shown.map((a) => (
          <label key={a.package} className="fd-apppick__item">
            <input type="checkbox" checked={sel.has(a.package)} onChange={() => toggle(a.package)} />
            <span>{a.label}</span>
          </label>
        ))}
      </div>
      <div className="fd-welcome__actions">
        <button type="button" className="fd-btn fd-btn--start" onClick={onClose}>
          Done
        </button>
      </div>
    </Sheet>
  );
}
