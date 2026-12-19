import { useEffect, useState } from "react";
import Sheet from "./Sheet.jsx";
import { WHATS_NEW } from "../whatsNew.js";
import { enablePush } from "../push.js";
import { getHomeWidgetStatus, pinHomeWidget, addQuickSettingsTile } from "../native.js";

// Shown once after an update (see App.jsx): what changed, in a few lines.
export function WhatsNewSheet({ onClose }) {
  return (
    <Sheet onClose={onClose} className="fd-welcome" labelledBy="fd-whatsnew-title">
      <h2 id="fd-whatsnew-title" className="fd-welcome__title">{WHATS_NEW.title}</h2>
      <ul className="fd-welcome__list">
        {WHATS_NEW.items.map((it) => (
          <li key={it.title}>
            <strong>{it.title}</strong>
            <span>{it.body}</span>
          </li>
        ))}
      </ul>
      <div className="fd-welcome__actions">
        <button type="button" className="fd-btn fd-btn--start" onClick={onClose} autoFocus>
          Got it
        </button>
      </div>
    </Sheet>
  );
}

// First run in the Android app: each screen says why before it asks for
// anything. Do Not Disturb is deliberately not asked here - it's offered
// right before the first session (TimerPanel).
export function FirstRunSheet({ onClose }) {
  const [step, setStep] = useState(0);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [phone, setPhone] = useState({ supported: false });

  useEffect(() => {
    getHomeWidgetStatus().then(setPhone).catch(() => {});
  }, []);

  async function run(fn, okText) {
    setBusy(true);
    setNote("");
    try {
      await fn();
      setNote(okText);
    } catch (err) {
      setNote(err?.message || "That didn't work. You can do it later in Settings.");
    } finally {
      setBusy(false);
    }
  }

  const steps = [
    {
      title: "See your timer anywhere",
      body: "While you focus, FocusDial shows a live timer with a Stop button on your lock screen and in the status bar. It needs permission to show notifications.",
      actions: (
        <button type="button" className="fd-btn fd-btn--start" disabled={busy} onClick={() => run(enablePush, "Notifications are on.")}>
          Allow notifications
        </button>
      ),
    },
    {
      title: "Start in one tap",
      body: "Add the home-screen widget or the Quick Settings tile to start and stop focus without opening the app.",
      actions: phone.supported ? (
        <>
          {phone.canPinWidget && (
            <button type="button" className="fd-btn fd-btn--start" disabled={busy} onClick={() => run(pinHomeWidget, "Widget request sent.")}>
              Add the widget
            </button>
          )}
          {phone.canAddTile && !phone.tileAdded && (
            <button type="button" className="fd-btn" disabled={busy} onClick={() => run(addQuickSettingsTile, "Tile request sent.")}>
              Add the tile
            </button>
          )}
        </>
      ) : null,
    },
    {
      title: "Quiet while you focus",
      body: "Right before your first session, FocusDial offers to switch on Do Not Disturb until it ends, and puts everything back after. You can change that any time in Settings → Focus sessions.",
      actions: null,
    },
  ];
  const cur = steps[step];
  const last = step === steps.length - 1;

  return (
    <Sheet onClose={onClose} className="fd-welcome" labelledBy="fd-firstrun-title">
      <div className="fd-welcome__dots" aria-hidden="true">
        {steps.map((_, i) => (
          <span key={i} className={i === step ? "is-on" : ""} />
        ))}
      </div>
      <h2 id="fd-firstrun-title" className="fd-welcome__title">{cur.title}</h2>
      <p className="fd-welcome__body">{cur.body}</p>
      {cur.actions && <div className="fd-welcome__actions">{cur.actions}</div>}
      {note && <p className="fd-welcome__note" role="status">{note}</p>}
      <div className="fd-welcome__nav">
        <button type="button" className="fd-link-btn" onClick={onClose}>
          Skip
        </button>
        <button
          type="button"
          className="fd-btn fd-btn--start"
          onClick={() => {
            if (last) onClose();
            else {
              setNote("");
              setStep(step + 1);
            }
          }}
        >
          {last ? "Start focusing" : "Next"}
        </button>
      </div>
    </Sheet>
  );
}
