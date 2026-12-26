import { useState } from "react";
import { AnimatePresence } from "framer-motion";
import { updateDeadline } from "../api.js";
import { formatDuration, formatDateValue } from "../format.js";
import { haptic } from "../motion.js";
import { runScenario, hoursNeeded, shiftDays } from "../whatIf.js";
import Collapse from "./Collapse.jsx";
import Dropdown from "./Dropdown.jsx";

const LABEL = { done: "Done", overdue: "Overdue", ahead: "Ahead", onTrack: "On track", tight: "Tight", behind: "Behind", unknown: "New" };
const TONE = { done: "good", ahead: "good", onTrack: "good", overdue: "risk", tight: "risk", behind: "risk", unknown: "plain" };
const MAX_SHIFT = 21;

const hoursText = (h) => formatDuration(h * 3600);

// "What if": two sliders (hours a day, and a later date for one deadline)
// and every deadline's status answering as you drag. Same maths as the
// cards (whatIf.js on capacity.js). Only "Move it" saves anything.
export default function WhatIfCard({ items, options, onChanged }) {
  const { avgDailyHours } = options;
  const base = Math.round(avgDailyHours * 4) / 4;
  const [open, setOpen] = useState(false);
  const [hours, setHours] = useState(null); // null = your real average
  const [moveId, setMoveId] = useState(null);
  const [shift, setShift] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null); // { text, undo? }

  const movable = items.filter((i) => i.remainingHours > 0);
  if (!(avgDailyHours > 0) || movable.length === 0) return null;
  const target = movable.find((i) => i.id === moveId) || movable[0];
  const perDay = hours ?? avgDailyHours;
  const before = runScenario(items, { ...options, hoursPerDay: avgDailyHours });
  const after = runScenario(items, { ...options, hoursPerDay: perDay, shifts: shift ? { [target.id]: shift } : {} });
  const need = hoursNeeded(
    items.map((i) => (shift && i.id === target.id ? { ...i, dueMs: shiftDays(i.dueMs, shift) } : i)),
    options
  );
  const max = Math.max(8, Math.ceil(base + 3), Math.min(16, Math.ceil(need || 0) + 1));
  const changed = hours != null || shift > 0;
  const newDue = new Date(shiftDays(target.dueMs, shift));
  const dueText = newDue.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });

  async function move() {
    if (busy || !shift) return;
    setBusy(true);
    setMessage(null);
    const oldDue = formatDateValue(new Date(target.dueMs));
    try {
      await updateDeadline(target.id, { due_date: formatDateValue(newDue) });
      haptic("success");
      setMessage({ text: `“${target.title}” is now due ${dueText}.`, undo: { id: target.id, due: oldDue } });
      setShift(0);
      onChanged?.();
    } catch (err) {
      setMessage({ text: err.message || "Couldn't move it. Try again in a moment." });
    } finally {
      setBusy(false);
    }
  }
  async function undo() {
    const u = message?.undo;
    if (!u || busy) return;
    setBusy(true);
    try {
      await updateDeadline(u.id, { due_date: u.due });
      setMessage({ text: "Moved back." });
      onChanged?.();
    } catch (err) {
      setMessage({ text: err.message || "Couldn't move it back.", undo: u });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="fd-card fd-whatif" aria-label="What if">
      <button type="button" className="fd-whatif__toggle" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span>
          <span className="fd-whatif__title"><em>What if</em> you changed the plan?</span>
          {!open && <span className="fd-whatif__sub">Try more hours or a later date and see what fits.</span>}
        </span>
        <span className={`fd-fold__chev ${open ? "is-open" : ""}`} aria-hidden="true" />
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <Collapse key="body" className="fd-whatif__body">
            <div className="fd-whatif__control">
              <label htmlFor="fd-whatif-hours">Focus a day</label>
              <output htmlFor="fd-whatif-hours">{hoursText(perDay)}</output>
              <input
                id="fd-whatif-hours"
                type="range"
                min="0.25"
                max={max}
                step="0.25"
                value={perDay}
                aria-valuetext={hoursText(perDay)}
                style={{ "--fill": `${((perDay - 0.25) / (max - 0.25)) * 100}%` }}
                onChange={(e) => setHours(Number(e.target.value))}
              />
              <span className="fd-whatif__hint">You usually do {hoursText(avgDailyHours)}.</span>
              {need != null && need !== hours && need <= 16 && (
                <button type="button" className="fd-whatif__need" onClick={() => setHours(need)}>
                  Try {hoursText(need)}, what it takes
                </button>
              )}
            </div>
            <div className="fd-whatif__control">
              <label htmlFor="fd-whatif-shift">{shift ? `${target.title} due` : "Move a deadline later"}</label>
              <output htmlFor="fd-whatif-shift">{shift ? dueText : "No change"}</output>
              {movable.length > 1 && (
                <Dropdown
                  className="fd-select fd-whatif__pick"
                  value={target.id}
                  aria-label="Which deadline to move"
                  onChange={(e) => {
                    setMoveId(e.target.value);
                    setShift(0);
                  }}
                >
                  {movable.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.title}
                    </option>
                  ))}
                </Dropdown>
              )}
              <input
                id="fd-whatif-shift"
                type="range"
                min="0"
                max={MAX_SHIFT}
                step="1"
                value={shift}
                aria-valuetext={shift ? `${shift} day${shift === 1 ? "" : "s"} later, ${dueText}` : "No change"}
                style={{ "--fill": `${(shift / MAX_SHIFT) * 100}%` }}
                onChange={(e) => setShift(Number(e.target.value))}
              />
            </div>

            <ul className="fd-whatif__list" aria-live="polite">
              {items.map((i) => {
                const a = before.get(i.id).status;
                const b = after.get(i.id).status;
                return (
                  <li key={i.id}>
                    <span className="fd-whatif__name">{i.title}</span>
                    {changed && a !== b && <span className="fd-whatif__was">{LABEL[a]}</span>}
                    <span className={`fd-status-pill fd-status-pill--${TONE[b]}`}>{LABEL[b]}</span>
                  </li>
                );
              })}
            </ul>

            {(changed || message) && (
              <div className="fd-whatif__actions">
                {shift > 0 && (
                  <button type="button" className="fd-btn fd-btn--start" onClick={move} disabled={busy}>
                    {busy ? "Moving…" : `Move it to ${dueText}`}
                  </button>
                )}
                {changed && (
                  <button
                    type="button"
                    className="fd-nextup__skip"
                    onClick={() => {
                      setHours(null);
                      setShift(0);
                    }}
                  >
                    Reset
                  </button>
                )}
                {message && (
                  <p className="fd-whatif__msg" role="status">
                    {message.text}
                    {message.undo && (
                      <button type="button" className="fd-link-btn" onClick={undo} disabled={busy}>
                        Undo
                      </button>
                    )}
                  </p>
                )}
              </div>
            )}
          </Collapse>
        )}
      </AnimatePresence>
    </section>
  );
}
