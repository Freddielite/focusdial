import { useState } from "react";

// A task that keeps being put off (whys.js stuckTask), at the top of the list:
// make a small start, let it go, or keep it, which starts the count again.
export default function StuckTask({ task, onSplit, onDrop, onKeep }) {
  const [splitting, setSplitting] = useState(false);
  const [step, setStep] = useState("");
  const [busy, setBusy] = useState(false);
  const run = async (fn) => {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="fd-stuck">
      <p>
        <strong>“{task.title}”</strong> has been moved {task.moved_count} times. {splitting ? "What's a small first step?" : "Is it too big, or not needed any more?"}
      </p>
      {splitting ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (step.trim()) run(() => onSplit(step.trim()));
          }}
        >
          <input type="text" autoFocus maxLength={100} value={step} onChange={(e) => setStep(e.target.value)} placeholder="Open the file and list what's left" aria-label="First small step" />
          <div className="fd-stuck__actions">
            <button type="submit" className="fd-btn fd-btn--start fd-btn--sm" disabled={busy || !step.trim()}>
              Add for today
            </button>
            <button type="button" className="fd-btn fd-btn--stop fd-btn--sm" onClick={() => setSplitting(false)}>
              Back
            </button>
          </div>
        </form>
      ) : (
        <div className="fd-stuck__actions">
          <button type="button" className="fd-btn fd-btn--start fd-btn--sm" onClick={() => setSplitting(true)}>
            Start smaller
          </button>
          <button type="button" className="fd-btn fd-btn--stop fd-btn--sm" onClick={onDrop}>
            Drop it
          </button>
          <button type="button" className="fd-btn fd-btn--stop fd-btn--sm" onClick={() => run(onKeep)} disabled={busy}>
            Keep it
          </button>
        </div>
      )}
    </div>
  );
}
