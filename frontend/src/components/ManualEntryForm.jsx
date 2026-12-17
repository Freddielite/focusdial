import { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { spring } from "../motion.js";
import { createManualSession, updateTask } from "../api.js";
import { toLocalInputValue } from "../format.js";
import Dropdown from "./Dropdown.jsx";
import { DateTimePicker } from "./DateTimeField.jsx";

// Same hand-drawn icon convention as TodayView's Plan my day/Reflect on
// today cards - a plain plus, since this isn't a "kind of day" concept
// like sun/moon, just an add action.
function PlusIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

// A "Forgot to log?" notification links here with ?log=1&logStart=<ISO>:
// start from the person's usual start time instead of 30 minutes ago.
// Ignored when it's missing, malformed, in the future, or over a day old.
function initialStartValue() {
  try {
    const raw = new URLSearchParams(window.location.search).get("logStart");
    const d = raw ? new Date(raw) : null;
    if (d && !Number.isNaN(d.getTime()) && d.getTime() < Date.now() && Date.now() - d.getTime() < 24 * 60 * 60 * 1000) {
      return toLocalInputValue(d);
    }
  } catch {
    // Fall through to the default.
  }
  return toLocalInputValue(new Date(Date.now() - 30 * 60 * 1000));
}

const QUALITY_OPTIONS = [
  { value: "focused", label: "Focused" },
  { value: "neutral", label: "Neutral" },
  { value: "distracted", label: "Distracted" },
];

// `open`/`onOpenChange` make the form controllable from outside - the
// Today screen's session card has its own "Backfill a past session"
// link, so there the built-in collapsed button is hidden (hideTrigger).
export default function ManualEntryForm({ tags, tasks, onSessionCreated, onDataChanged, open: openProp, onOpenChange, hideTrigger = false }) {
  const [openState, setOpenState] = useState(false);
  const open = openProp ?? openState;
  const setOpen = (value) => (onOpenChange ? onOpenChange(value) : setOpenState(value));
  const [tagId, setTagId] = useState("");
  const [taskId, setTaskId] = useState("");
  const [markTaskDone, setMarkTaskDone] = useState(true);
  const [start, setStart] = useState(initialStartValue);
  const [end, setEnd] = useState(toLocalInputValue(new Date()));
  const [note, setNote] = useState("");
  const [quality, setQuality] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const openTasks = (tasks || []).filter((t) => t.status === "open");

  async function handleSubmit(e) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const created = await createManualSession({
        tag_id: tagId || null,
        task_id: taskId || null,
        started_at: new Date(start).toISOString(),
        ended_at: new Date(end).toISOString(),
        note: note || null,
        quality: quality || null,
      });
      if (taskId && markTaskDone) {
        await updateTask(taskId, { status: "done" }).catch(() => {});
        onDataChanged?.();
      }
      onSessionCreated(created);
      setNote("");
      setQuality(null);
      setTaskId("");
      setMarkTaskDone(true);
      setOpen(false);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    // Same AnimatePresence + motion.form treatment DeadlinesView's own
    // add-form uses (same .fd-manual-form class, in fact) - this one
    // was missed when it was rebuilt as a card a few messages back, so
    // it popped open/closed abruptly instead of animating like every
    // other toggle-form in the app.
    <AnimatePresence mode="wait" initial={false}>
      {!open ? (
        hideTrigger ? null : (
        <motion.button
          key="collapsed"
          type="button"
          className="fd-daily-ritual-card fd-backfill-card"
          onClick={() => setOpen(true)}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18, ease: "easeOut" }}
        >
          <span className="fd-daily-ritual-card__icon">
            <PlusIcon />
          </span>
          <span className="fd-daily-ritual-card__label">Backfill a past session</span>
        </motion.button>
        )
      ) : (
        <motion.form
          key="expanded"
          className="fd-manual-form"
          onSubmit={handleSubmit}
          initial={{ opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: "auto" }}
          exit={{ opacity: 0, height: 0 }}
          transition={spring.smooth}
        >
        <div className="fd-manual-form__row">
          <label>
            Tag
            <Dropdown className="fd-select" value={tagId} onChange={(e) => setTagId(e.target.value)}>
              <option value="">No tag</option>
              {tags.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </Dropdown>
          </label>
          {openTasks.length > 0 && (
            <label>
              Linked task (optional)
              <Dropdown className="fd-select" value={taskId} onChange={(e) => setTaskId(e.target.value)}>
                <option value="">No linked task</option>
                {openTasks.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title}
                  </option>
                ))}
              </Dropdown>
            </label>
          )}
        </div>
        <div className="fd-manual-form__row fd-manual-form__row--dates">
          <label>
            Start
            <DateTimePicker className="fd-select" value={start} onChange={(e) => setStart(e.target.value)} required restrictFuture />
          </label>
          <label>
            End
            <DateTimePicker className="fd-select" value={end} onChange={(e) => setEnd(e.target.value)} required restrictFuture />
          </label>
        </div>
        <div className="fd-manual-form__row">
          <label>
            Note (optional)
            <input type="text" value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} />
          </label>
        </div>
        <div className="fd-manual-form__row">
          <label>
            Quality (optional)
            <div className="fd-timer-quality">
              {QUALITY_OPTIONS.map((o) => (
                <button
                  key={o.value}
                  type="button"
                  className={`fd-timer-quality__btn fd-timer-quality__btn--${o.value} ${
                    quality === o.value ? "fd-timer-quality__btn--active" : ""
                  }`}
                  onClick={() => setQuality((q) => (q === o.value ? null : o.value))}
                >
                  {o.label}
                </button>
              ))}
            </div>
          </label>
        </div>
        {taskId && (
          <div className="fd-manual-form__row">
            <label className="fd-checkbox-row">
              <input type="checkbox" checked={markTaskDone} onChange={(e) => setMarkTaskDone(e.target.checked)} />
              Mark the linked task done too
            </label>
          </div>
        )}
        {error && <div className="fd-inline-error">{error}</div>}
        <div className="fd-manual-form__actions">
          <button type="button" className="fd-link-btn" onClick={() => setOpen(false)}>
            Cancel
          </button>
          <button type="submit" className="fd-btn fd-btn--start" disabled={busy}>
            Add Session
          </button>
        </div>
        </motion.form>
      )}
    </AnimatePresence>
  );
}
