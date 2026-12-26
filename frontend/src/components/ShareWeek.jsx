import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence } from "framer-motion";
import Sheet from "./Sheet.jsx";
import { drawWeekCard, weekCardData, CARD_H, CARD_W } from "../weekCard.js";
import { isNativeApp, shareImageNative, shareImageSupported } from "../native.js";
import { formatDuration } from "../format.js";

// "Share this week": the weekly card as a picture, shown before it goes
// anywhere. Made on the device; the person's own share sheet sends it.

function fileName(d) {
  return `focusdial-week-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}.png`;
}

function ShareSheet({ history, streakDays, onClose }) {
  const canvasRef = useRef(null);
  const [showTags, setShowTags] = useState(true);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const data = useMemo(() => weekCardData(history), [history]);
  useEffect(() => {
    const accent = getComputedStyle(document.documentElement).getPropertyValue("--orange").trim() || undefined;
    if (canvasRef.current) drawWeekCard(canvasRef.current, data, { showTags, streakDays, accent }).catch(() => setNote("Couldn't draw the card."));
  }, [data, showTags, streakDays]);

  async function share(save) {
    setBusy(true);
    setNote("");
    try {
      const name = fileName(data.monday);
      if (shareImageSupported()) {
        await shareImageNative(canvasRef.current.toDataURL("image/png").split(",")[1], name);
        return;
      }
      const blob = await new Promise((resolve, reject) => canvasRef.current.toBlob((b) => (b ? resolve(b) : reject(new Error("no image"))), "image/png"));
      const file = new File([blob], name, { type: "image/png" });
      if (!save && navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file] });
        return;
      }
      if (isNativeApp()) {
        // An APK from before sharing was added can't save files made here.
        setNote("Update the Android app to share pictures.");
        return;
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      setNote("Saved to your downloads.");
    } catch (err) {
      if (err?.name !== "AbortError") setNote("Couldn't share it. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet onClose={onClose} className="fd-confirm-panel fd-share-week" labelledBy="fd-share-week-title">
      <div className="fd-panel__label" id="fd-share-week-title">
        Share this week
      </div>
      <canvas
        ref={canvasRef}
        width={CARD_W}
        height={CARD_H}
        className="fd-share-week__card"
        role="img"
        aria-label={`Weekly card: ${formatDuration(data.total)} in ${data.sessions} sessions over ${data.activeDays} days`}
      />
      <label className="fd-checkbox-row">
        <input type="checkbox" checked={showTags} onChange={(e) => setShowTags(e.target.checked)} />
        Show tag names
      </label>
      <div className="fd-confirm-actions">
        <button type="button" className="fd-btn fd-btn--start" onClick={() => share(false)} disabled={busy}>
          {busy ? "One moment…" : "Share"}
        </button>
      </div>
      {!isNativeApp() && (
        <button type="button" className="fd-link-btn" onClick={() => share(true)} disabled={busy}>
          Save the picture
        </button>
      )}
      {note && <p className="fd-share-week__note" role="status">{note}</p>}
    </Sheet>
  );
}

export default function ShareWeek({ history, streakDays }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="fd-pill fd-share-week__btn" onClick={() => setOpen(true)}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M12 15V3M8 7l4-4 4 4M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6" />
        </svg>
        Share this week
      </button>
      <AnimatePresence>{open && <ShareSheet history={history} streakDays={streakDays} onClose={() => setOpen(false)} />}</AnimatePresence>
    </>
  );
}
