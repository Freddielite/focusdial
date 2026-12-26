import { oddsLine } from "../oddsText.js";
import { useEffect, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { spring } from "../motion.js";
import {
  createDeadline,
  deleteDeadline,
  updateDeadline,
  logDeadlineProgress,
  getRunningSession,
  updateSession,
} from "../api.js";
import { startSession } from "../offline.js";
import { formatDuration, formatCountdown } from "../format.js";
import { computeCapacityPace } from "../capacity.js";
import { daysToFit } from "../whatIf.js";
import WhatIfCard from "./WhatIfCard.jsx";
import { estimateMultiplier, WEEKDAYS } from "../profile.js";
import { useConfirm } from "./ConfirmDialog.jsx";
import { useUndoableDelete } from "../hooks/useUndoableDelete.js";
import Dropdown from "./Dropdown.jsx";
import OverflowMenu from "./OverflowMenu.jsx";
import { DatePicker, TimePicker } from "./DateTimeField.jsx";
import Collapse from "./Collapse.jsx";
import { usePageActive } from "../hooks/usePageActive.js";

// How often to re-check whether a timer is running, while this tab is
// open. Independent of TimerPanel's own state (which lives on the Today
// tab and may not even be mounted right now) -- this is what lets a
// deadline's hours tick up live from here without needing that panel on
// screen at the same time.
const RUNNING_POLL_MS = 15000;

// Live countdown + "is a matching session running right now" ticker,
// shared by every card in the list rather than one interval per card.
function useLiveNow() {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const onScreen = usePageActive();
  useEffect(() => {
    if (!onScreen) return undefined;
    setNowMs(Date.now());
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [onScreen]);
  return nowMs;
}

function useRunningSession() {
  const [running, setRunning] = useState(null);
  const pollRef = useRef(null);
  const refresh = useRef(() => {});
  const onScreen = usePageActive();
  useEffect(() => {
    if (!onScreen) return undefined;
    refresh.current = () => {
      getRunningSession()
        .then((s) => setRunning(s || null))
        .catch(() => {});
    };
    refresh.current();
    pollRef.current = setInterval(refresh.current, RUNNING_POLL_MS);
    document.addEventListener("visibilitychange", refresh.current);
    return () => {
      clearInterval(pollRef.current);
      document.removeEventListener("visibilitychange", refresh.current);
    };
  }, [onScreen]);
  // Exposing this lets a card that just started a session (see
  // handleStartOnTag below) update the running-session indicator/live
  // hours right away, instead of waiting up to RUNNING_POLL_MS for the
  // next scheduled poll to notice.
  return [running, () => refresh.current()];
}

// Displays a decimal-hours number the same "Xh Ym" way session durations
// already are elsewhere in the app (formatDuration works in seconds),
// instead of a raw decimal like "0.3h" -- matters a lot more now that a
// deadline's estimate/pace can be a small fraction of an hour.
function formatHours(hours) {
  return formatDuration(Math.max(0, hours) * 3600);
}

// Live feasibility read shown while *creating* a deadline, before it's
// even saved -- otherwise you only find out a deadline is unrealistic
// after committing to it. Mirrors the same math/thresholds as
// analytics.js's computeDeadlineProgress (kept as its own small copy
// here rather than imported, since this runs against in-progress form
// state -- strings that might not be valid dates yet -- not a saved
// deadline row).
function previewDeadlineStatus({ dueDate, dueTime, estHours, avgHours, existing = [], restDayOfWeek = null, weekdayHours = null, estimateHint = null }) {
  if (!dueDate || !estHours || Number(estHours) <= 0) return null;
  const dueDatePart = dueDate.slice(0, 10);
  const startOfDue = new Date(`${dueDatePart}T00:00:00`);
  if (isNaN(startOfDue.getTime())) return null;
  const dueAt = dueTime
    ? new Date(`${dueDatePart}T${dueTime}`)
    : new Date(startOfDue.getTime() + 24 * 60 * 60 * 1000 - 1);

  const hoursLeft = (dueAt.getTime() - Date.now()) / 3_600_000;
  const remainingHours = Number(estHours);

  if (hoursLeft <= 0) {
    return { tone: "rust", label: "Already overdue", text: "That due date/time has already passed." };
  }
  if (hoursLeft < 24) {
    const fits = remainingHours <= hoursLeft;
    return {
      tone: fits ? "brass" : "rust",
      label: fits ? "Cutting it close" : "Not enough time",
      text: `Needs ${formatHours(remainingHours)}, with only ${formatHours(hoursLeft)} available.`,
    };
  }
  if (avgHours <= 0) {
    return { tone: "dim", label: "Not enough history yet", text: "Log a few more sessions to get a pace read." };
  }
  // Judged together with what's already on your plate (see capacity.js),
  // so the preview can't promise "On track" for time that's already
  // spoken for.
  const nowMs = Date.now();
  const items = [
    ...existing.map((e) => ({ id: e.id, remainingHours: e.remainingHours, dueMs: e.dueAt.getTime() })),
    { id: "__new", remainingHours, dueMs: dueAt.getTime() },
  ];
  const p = computeCapacityPace(items, avgHours, { nowMs, restDayOfWeek, weekdayOf: (ms) => new Date(ms).getDay(), weekdayHours }).get("__new");
  const pacePerDay = p.sharedHoursPerDay;
  const usualPerDay = p.workingDays > 0 ? p.capacityHours / p.workingDays : avgHours;
  const ratio = p.capacityHours > 0 ? p.loadHours / p.capacityHours : Infinity;
  let tone, label;
  if (ratio <= 0.7) {
    tone = "focus-green";
    label = "Ahead of pace";
  } else if (ratio <= 1.05) {
    tone = "brass";
    label = "On track";
  } else if (ratio <= 1.5) {
    tone = "brass";
    label = "Tight";
  } else {
    tone = "rust";
    label = "Behind pace";
  }
  const text =
    p.sharedWith > 0
      ? `With ${p.sharedWith === 1 ? "the deadline" : `the ${p.sharedWith} deadlines`} due before it, you'd need ${formatHours(pacePerDay)}/day (you usually do ${formatHours(usualPerDay)}/day). This one alone: ${formatHours(p.ownHoursPerDay)}/day.`
      : `Would need ${formatHours(pacePerDay)}/day (you usually do ${formatHours(usualPerDay)}/day).`;
  return { tone, label, text: estimateHint ? `${text} ${estimateHint}` : text };
}

// Lets estimated/logged time be entered as separate Hours + Minutes
// fields instead of one decimal number -- typing "0.25" for a
// 15-minute task, or being blocked by a 30-minute step/minimum, isn't a
// natural way to set a short deadline. Still reads/writes a single
// decimal-hours number underneath, so nothing downstream (the DB
// column, the pace math) needs to change.
function HoursMinutesInput({ value, onChange }) {
  const totalMinutes = Math.round((Number(value) || 0) * 60);
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;

  function commit(newH, newM) {
    const clampedH = Math.max(0, newH);
    const clampedM = Math.max(0, Math.min(59, newM));
    onChange(clampedH + clampedM / 60);
  }

  return (
    <div className="fd-hm-input">
      <input
        type="number"
        min="0"
        step="1"
        value={h}
        onChange={(e) => commit(Number(e.target.value) || 0, m)}
        aria-label="Hours"
      />
      <span className="fd-hm-input__unit">h</span>
      <input
        type="number"
        min="0"
        max="59"
        step="5"
        value={m}
        onChange={(e) => commit(h, Number(e.target.value) || 0)}
        aria-label="Minutes"
      />
      <span className="fd-hm-input__unit">m</span>
    </div>
  );
}

// Same flag glyph as the Deadlines tab icon, tinted with the deadline
// category accent so every deadline card reads as one visual family.
const NUMBER_WORDS = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"];
function numberWord(n, lower = false) {
  const w = NUMBER_WORDS[n] || String(n);
  return lower ? w.toLowerCase() : w;
}

// "Two deadlines, / one is tight." - the screen's headline reads the
// whole list at once. The second line is set in italics by the caller.
function headlineFor(active, statusKeys, overload) {
  const n = active.length;
  if (n === 0) return ["No deadlines,", "a clear runway."];
  const first = `${numberWord(n)} deadline${n === 1 ? "" : "s"},`;
  if (overload && n > 1) return [first, "more than your days hold."];
  const overdue = statusKeys.filter((k) => k === "overdue").length;
  const behind = statusKeys.filter((k) => k === "behind").length;
  const tight = statusKeys.filter((k) => k === "tight").length;
  const risky = overdue + behind + tight;
  if (risky === 0) {
    if (statusKeys.every((k) => k === "unknown")) return [first, "pace still to learn."];
    return [first, n === 1 ? "and it's on track." : "all on track."];
  }
  const word = overdue ? "overdue" : behind ? "behind" : "tight";
  if (n === 1) return [first, `and it's ${word}.`];
  if (risky === n) return [first, "all need a push."];
  return [first, `${numberWord(risky, true)} ${risky === 1 ? "is" : "are"} ${word}.`];
}

function dueLabel(d) {
  const date = d.dueAt.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
  if (!d.due_time) return `${date}, end of day`;
  return `${date}, ${d.dueAt.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`;
}

// "40 minutes" / "1h 15m" - reads better in a sentence than "40m".
function amountPhrase(hours) {
  const mins = Math.round(Math.max(0, hours) * 60);
  if (mins < 60) return `${mins} minute${mins === 1 ? "" : "s"}`;
  return formatDuration(mins * 60);
}

function BigCountdown({ dueAt, nowMs }) {
  const { overdue, days, hours, minutes, seconds } = formatCountdown(dueAt, nowMs);
  const pad = (n) => String(n).padStart(2, "0");
  return (
    <div className={`fd-deadline-card__countdown ${overdue ? "fd-deadline-card__countdown--overdue" : ""}`}>
      {overdue && <span className="fd-deadline-card__countdown-word">over by</span>}
      {days > 0 && <span className="fd-deadline-card__countdown-days">{days}d</span>}
      <span>
        {pad(hours)}:{pad(minutes)}:{pad(seconds)}
      </span>
      {!overdue && <span className="fd-deadline-card__countdown-word">left</span>}
    </div>
  );
}

// When the shared load is more than your usual pace can carry, name the
// busiest deadline and the two honest ways out: move it, or shrink it.
// Numbers come straight from the capacity pass, so they agree with the
// cards. Returns null when everything fits.
//
// "What you usually do" is what your usual hours add up to over the days
// left (a light Sunday counts as a light Sunday), spread per day: the same
// figure the status is judged on. It used to be the flat average, so the
// card could say 1h 50m doesn't fit into 1h 52m.
function overloadAdvice(active, live, avgHours, fitOptions) {
  if (!(avgHours > 0)) return null;
  let peak = null;
  for (const d of active) {
    const l = live.get(d.id);
    if (!l || l.remainingHours <= 0 || l.hoursLeftLive <= 0) continue;
    if (!peak || l.loadRatio > peak.l.loadRatio) peak = { d, l };
  }
  if (!peak) return null;
  const { d, l } = peak;
  // Load through this deadline, and what your pace covers by then (your
  // usual hours for each of those weekdays, when known).
  const load = l.loadHours ?? l.pacePerDay * l.workingDays;
  const fits = l.capacityHours ?? avgHours * l.workingDays;
  if (load <= fits * 1.05) return null;
  const overBy = Math.max(0, load - fits);
  // Whole days later it has to be for the work to fit your usual hours.
  const extraDays = daysToFit(load, d.dueAt.getTime(), { ...fitOptions, avgDailyHours: avgHours });
  const movedTo = new Date(d.dueAt);
  movedTo.setDate(movedTo.getDate() + extraDays);
  return {
    deadline: d,
    pacePerDay: l.pacePerDay,
    fitsPerDay: l.fitsPerDay,
    sharedWith: l.sharedWith,
    overBy,
    extraDays,
    movedTo,
    canShrink: overBy < l.remainingHours,
  };
}

function OverloadCard({ overload }) {
  const { deadline, pacePerDay, fitsPerDay, sharedWith, overBy, extraDays, movedTo, canShrink } = overload;
  const dateText = movedTo.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
  return (
    <div className="fd-card fd-overload" role="status">
      <span className="fd-eyebrow fd-overload__eyebrow">Your hours don&apos;t stretch that far</span>
      <div className="fd-overload__compare">
        <div>
          <span className="fd-num fd-overload__big">{formatHours(pacePerDay)}</span>
          <span className="fd-overload__label">needed a day</span>
        </div>
        <span className="fd-overload__vs" aria-hidden="true">vs</span>
        <div>
          <span className="fd-num fd-overload__big fd-overload__big--dim">{formatHours(fitsPerDay)}</span>
          <span className="fd-overload__label">your days hold</span>
        </div>
      </div>
      <p className="fd-overload__body">
        {sharedWith > 0 ? (
          <>
            “{deadline.title}” and the {sharedWith === 1 ? "deadline" : `${sharedWith} deadlines`} due before it add up to
            more than your usual days hold, about <strong>{formatHours(overBy)}</strong> too much.
          </>
        ) : (
          <>
            “{deadline.title}” needs about <strong>{formatHours(overBy)}</strong> more than your usual pace fits in before it&apos;s due.
          </>
        )}
      </p>
      <ul className="fd-overload__options">
        <li>
          Move it to <strong>{dateText}</strong> ({extraDays} more day{extraDays === 1 ? "" : "s"})
        </li>
        {canShrink && (
          <li>
            Or cut its estimate by <strong>{formatHours(overBy)}</strong>
          </li>
        )}
        <li>Or plan for longer days until then</li>
      </ul>
    </div>
  );
}

const WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const STATUS_PILL = {
  done: { label: "Done", tone: "good" },
  overdue: { label: "Overdue", tone: "risk" },
  ahead: { label: "Ahead", tone: "good" },
  onTrack: { label: "On track", tone: "good" },
  tight: { label: "Tight", tone: "risk" },
  behind: { label: "Behind", tone: "risk" },
  unknown: { label: "New", tone: "plain" },
};

function LogProgressInline({ deadline, onLogged }) {
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  async function submit(e) {
    e.preventDefault();
    const hours = Number(value);
    if (!hours || hours <= 0 || busy) return;
    setBusy(true);
    setError(null);
    try {
      await logDeadlineProgress(deadline.id, hours);
      setValue("");
      onLogged();
    } catch (err) {
      // Previously try/finally with no catch: a failed request left the
      // typed hours in place with no message at all (just an unhandled
      // rejection in the console), so it looked like Log did nothing.
      setError(err.message || "Couldn't log that. Please try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="fd-log-progress" onSubmit={submit}>
      <input
        type="number"
        step="0.25"
        min="0.25"
        placeholder="Hours"
        aria-label="Hours worked"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        disabled={busy}
      />
      <button type="submit" className="fd-link-btn" disabled={busy}>
        {busy ? "Logging…" : "Log"}
      </button>
      {error && (
        <span className="fd-inline-error" role="alert" style={{ marginTop: 0 }}>
          {error}
        </span>
      )}
    </form>
  );
}

// Inline edit form for a deadline card -- same fields as creation
// (title/tag/due date/time/estimated hours), pre-filled from the
// deadline being edited. Lives inside the card itself (expand/collapse)
// rather than a modal, matching how the create form already expands
// inline above the list.
function DeadlineEditForm({ deadline, tags, onCancel, onSaved }) {
  const [title, setTitle] = useState(deadline.title);
  const [tagId, setTagId] = useState(deadline.tag_id || "");
  const [dueDate, setDueDate] = useState(deadline.due_date?.slice(0, 10) || "");
  const [dueTime, setDueTime] = useState(deadline.due_time || "");
  const [estHours, setEstHours] = useState(Number(deadline.estimated_hours));
  const [recurrence, setRecurrence] = useState(deadline.recurrence || "none");
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    if (!title.trim()) {
      setError("Title is required.");
      return;
    }
    if (!dueDate) {
      setError("Due date is required.");
      return;
    }
    if (!estHours || Number(estHours) <= 0) {
      setError("Estimated time must be more than 0 minutes.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const updated = await updateDeadline(deadline.id, {
        title: title.trim(),
        tag_id: tagId || null,
        due_date: dueDate,
        due_time: dueTime || null,
        estimated_hours: Number(estHours),
        recurrence,
      });
      onSaved(updated);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Collapse as="form"
      className="fd-manual-form fd-inline-edit-form"
      onSubmit={handleSubmit}
    >
      <div className="fd-manual-form__row">
        <label>
          Title
          <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} required />
        </label>
      </div>
      <div className="fd-manual-form__row fd-manual-form__row--dates">
        <label>
          Due date
          <DatePicker className="fd-select" value={dueDate} onChange={(e) => setDueDate(e.target.value)} required />
        </label>
        <label>
          Due time (optional)
          <TimePicker className="fd-select" value={dueTime} onChange={(e) => setDueTime(e.target.value)} />
        </label>
        <label>
          Estimated time needed
          <HoursMinutesInput value={estHours} onChange={setEstHours} />
        </label>
      </div>
      <div className="fd-manual-form__row">
        <label>
          Track via tag (optional)
          <Dropdown className="fd-select" value={tagId} onChange={(e) => setTagId(e.target.value)}>
            <option value="">No tag, I'll log progress manually</option>
            {tags.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </Dropdown>
        </label>
      </div>
      <div className="fd-manual-form__row">
        <label>
          Repeat
          <Dropdown className="fd-select" value={recurrence} onChange={(e) => setRecurrence(e.target.value)}>
            <option value="none">Doesn't repeat</option>
            <option value="daily">Daily</option>
            <option value="weekly">Weekly</option>
            <option value="monthly">Monthly</option>
          </Dropdown>
          {recurrence !== "none" && (
            <span className="fd-form-hint">
              A new deadline is created for the next occurrence once this one's marked done - not before.
            </span>
          )}
        </label>
      </div>
      {error && <div className="fd-inline-error">{error}</div>}
      <div className="fd-manual-form__actions">
        <button type="button" className="fd-link-btn" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
        <button type="submit" className="fd-btn fd-btn--start" disabled={busy}>
          {busy ? "Saving…" : "Save changes"}
        </button>
      </div>
    </Collapse>
  );
}

export default function DeadlinesView({ odds = null, deadlines, tags, avgDailyFocusSeconds, avgDailyFocusWindowDays, restDayOfWeek = null, weekdayProfile = null, profile = null, onDataChanged, onSessionStarted }) {
  const weekdayHours = weekdayProfile?.hours || null;
  const [formOpen, setFormOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [tagId, setTagId] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [dueTime, setDueTime] = useState("");
  const [estHours, setEstHours] = useState(10);
  const [addAsTask, setAddAsTask] = useState(false);
  const [recurrence, setRecurrence] = useState("none");
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [pendingIds, setPendingIds] = useState(() => new Set());
  const [editingId, setEditingId] = useState(null);
  const confirm = useConfirm();
  const requestDelete = useUndoableDelete();
  const nowMs = useLiveNow();
  const [runningSession, refreshRunningSession] = useRunningSession();
  const [startingId, setStartingId] = useState(null);
  const [startError, setStartError] = useState(null);
  const [showCompleted, setShowCompleted] = useState(false);
  const COMPLETED_PER_PAGE = 5;
  const [completedPage, setCompletedPage] = useState(1);

  const avgHours = avgDailyFocusSeconds / 3600;
  // Earliest due first: the order the capacity pass reads them in, so
  // "includes the deadline due before this one" points up the list.
  const active = deadlines
    .filter((d) => d.status !== "done" && d.status !== "archived" && !pendingIds.has(d.id))
    .sort((a, b) => a.dueAt - b.dueAt);
  // Live per-card numbers. A timer running on a deadline's linked tag
  // counts as progress in real time (display only - nothing is saved
  // until the session stops), and the pace/status are recomputed against
  // the ticking clock rather than analytics.js's last refetch, so the
  // countdown, pace and pill can never disagree. Computed once here so
  // the headline and the cards read the same numbers.
  // Live progress first (a timer on the linked tag counts in real time),
  // then one shared-capacity pass over every open deadline - see
  // capacity.js for why each one is judged by everything due before it,
  // not on its own.
  const liveBase = active.map((d) => {
    const liveHours =
      d.tag_id && runningSession?.tag_id === d.tag_id
        ? (nowMs - new Date(runningSession.started_at).getTime()) / 3_600_000
        : 0;
    const completedHours = d.completedHours + liveHours;
    const remainingHours = Math.max(0, Number(d.estimated_hours) - completedHours);
    return { d, liveHours, completedHours, remainingHours };
  });
  const capacity = computeCapacityPace(
    liveBase.map(({ d, remainingHours }) => ({ id: d.id, remainingHours, dueMs: d.dueAt.getTime() })),
    avgHours,
    { nowMs, restDayOfWeek, weekdayOf: (ms) => new Date(ms).getDay(), weekdayHours }
  );
  const live = new Map(
    liveBase.map(({ d, liveHours, completedHours, remainingHours }) => {
      const p = capacity.get(d.id);
      const hoursLeftLive = (d.dueAt.getTime() - nowMs) / 3_600_000;
      return [
        d.id,
        {
          liveHours,
          completedHours,
          remainingHours,
          hoursLeftLive,
          pacePerDay: p.sharedHoursPerDay,
          ownPacePerDay: p.ownHoursPerDay,
          sharedWith: p.sharedWith,
          workingDays: p.workingDays,
          capacityHours: p.capacityHours,
          loadHours: p.loadHours,
          fitsPerDay: p.workingDays > 0 ? p.capacityHours / Math.max(p.workingDays, 1 / 24) : p.capacityHours,
          loadRatio: p.capacityHours > 0 ? p.loadHours / p.capacityHours : p.loadHours > 0 ? Infinity : 0,
          statusKey: p.status,
        },
      ];
    })
  );
  const weekdayOf = (ms) => new Date(ms).getDay();
  const overload = overloadAdvice(active, live, avgHours, { weekdayHours, restDayOfWeek, weekdayOf, nowMs });

  // From the profile: how your past estimates for this tag compared with
  // the time it really took. A warning only - what you type is kept.
  function estimateHintFor(tag, hours) {
    const m = estimateMultiplier(profile?.estimates, tag || null);
    if (!m || !(Number(hours) > 0)) return null;
    const expect = Number(hours) * m.ratio;
    const who = m.scope === "tag" ? `${m.name} work` : "your work";
    return m.ratio > 1
      ? `Heads up: ${who} usually takes ${Math.round((m.ratio - 1) * 100)}% longer than estimated, so expect about ${formatHours(expect)} (from ${m.n} past estimates).`
      : `${who[0].toUpperCase() + who.slice(1)} usually takes less than estimated: about ${formatHours(expect)} (from ${m.n} past estimates).`;
  }
  const headline = headlineFor(active, active.map((d) => live.get(d.id).statusKey), overload);
  const completed = deadlines
    .filter((d) => d.status === "done")
    .sort((a, b) => new Date(b.updated_at) - new Date(a.updated_at));
  const completedTotalPages = Math.max(1, Math.ceil(completed.length / COMPLETED_PER_PAGE));
  // Clamped rather than reset outright -- if the list shrinks (e.g. one
  // of these gets deleted elsewhere) while sitting on a now-out-of-range
  // page, this lands on the new last page instead of an empty one.
  const completedPageClamped = Math.min(completedPage, completedTotalPages);
  const completedPageItems = completed.slice(
    (completedPageClamped - 1) * COMPLETED_PER_PAGE,
    completedPageClamped * COMPLETED_PER_PAGE
  );

  // The whole point of linking a deadline to a tag is that time logged
  // under that tag counts toward it -- so if you're about to work on
  // this deadline specifically, you shouldn't have to go to the Today
  // tab and manually pick the matching tag from a dropdown yourself.
  // This starts a real session with that tag already applied.
  async function handleStartOnTag(d) {
    setStartError(null);
    setStartingId(d.id);
    try {
      await startSession(d.tag_id);
      refreshRunningSession();
      if (onSessionStarted) onSessionStarted();
      else onDataChanged();
    } catch (err) {
      setStartError({ id: d.id, message: err.message || "Could not start a session." });
    } finally {
      setStartingId(null);
    }
  }

  // Covers the case that used to be a dead end: a session is already
  // running on some other tag, so starting a fresh one on this
  // deadline's tag would just 409. Retagging the *existing* session in
  // place (a plain PATCH, same one the session-edit form already uses)
  // is strictly better than stopping and restarting -- it keeps
  // whatever elapsed time has already accumulated, rather than
  // throwing it away.
  async function handleRetagRunningSession(d) {
    if (!runningSession) return;
    setStartError(null);
    setStartingId(d.id);
    try {
      await updateSession(runningSession.id, { tag_id: d.tag_id });
      refreshRunningSession();
      onDataChanged();
    } catch (err) {
      setStartError({ id: d.id, message: err.message || "Could not switch the running timer's tag." });
    } finally {
      setStartingId(null);
    }
  }

  async function handleCreate(e) {
    e.preventDefault();
    if (busy) return;
    if (!title.trim()) {
      setError("Title is required.");
      return;
    }
    if (!dueDate) {
      setError("Due date is required.");
      return;
    }
    if (!estHours || Number(estHours) <= 0) {
      setError("Estimated time must be more than 0 minutes.");
      return;
    }
    setError(null);
    setBusy(true);
    try {
      await createDeadline({
        title: title.trim(),
        tag_id: tagId || null,
        due_date: dueDate,
        due_time: dueTime || null,
        estimated_hours: Number(estHours),
        add_as_task: addAsTask,
        recurrence,
      });
      setTitle("");
      setDueDate("");
      setDueTime("");
      setAddAsTask(false);
      setRecurrence("none");
      setFormOpen(false);
      onDataChanged();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleMarkDone(id) {
    await updateDeadline(id, { status: "done" });
    onDataChanged();
  }

  async function handleDelete(deadline) {
    const ok = await confirm({ title: `Delete "${deadline.title}"?` });
    if (!ok) return;

    setPendingIds((prev) => new Set(prev).add(deadline.id));
    requestDelete({
      id: deadline.id,
      label: "Deadline",
      onHide: () => {},
      onRestore: () =>
        setPendingIds((prev) => {
          const next = new Set(prev);
          next.delete(deadline.id);
          return next;
        }),
      deleteFn: () => deleteDeadline(deadline.id),
      afterCommit: onDataChanged,
    });
  }

  return (
    <div className="fd-view">
      <div className="fd-screen-head">
        <span className="fd-eyebrow">Deadline planner</span>
        <button type="button" className="fd-ink-btn" onClick={() => setFormOpen((v) => !v)} aria-expanded={formOpen}>
          {formOpen ? (
            "Cancel"
          ) : (
            <>
              <span aria-hidden="true">+</span> New
            </>
          )}
        </button>
      </div>

      <h1 className="fd-display">
        {headline[0]}
        <br />
        <em>{headline[1]}</em>
      </h1>

      <p className="fd-lede">
        {/* The average only counts completed days (through yesterday), so
            a brand-new account - or one whose only sessions are from
            today - has a 0-day window. */}
        {avgDailyFocusWindowDays > 0 ? (
          <>
            Judged together against your real pace: <strong>{formatDuration(avgDailyFocusSeconds)} a day</strong> over the last{" "}
            {avgDailyFocusWindowDays} day{avgDailyFocusWindowDays === 1 ? "" : "s"}
            {weekdayProfile?.varied && (
              <>
                , counting each day as you usually work it (
                {WEEKDAYS[weekdayProfile.busiest.weekday].slice(0, 3)} {formatDuration(weekdayProfile.busiest.hours * 3600)},{" "}
                {WEEKDAYS[weekdayProfile.quietest.weekday].slice(0, 3)} {formatDuration(weekdayProfile.quietest.hours * 3600)})
              </>
            )}
            {restDayOfWeek != null && <>, with {WEEKDAY_NAMES[restDayOfWeek]}s off</>}.
          </>
        ) : (
          <>Once you have a full day of sessions logged, each deadline is judged against your real daily pace.</>
        )}
      </p>

      {overload && <OverloadCard overload={overload} />}

      <WhatIfCard
        items={liveBase.map(({ d, remainingHours }) => ({ id: d.id, title: d.title, remainingHours, dueMs: d.dueAt.getTime() }))}
        options={{ avgDailyHours: avgHours, weekdayHours, restDayOfWeek, weekdayOf, nowMs }}
        onChanged={onDataChanged}
      />

      <AnimatePresence>
        {formOpen && (
          <Collapse as="form"
            className="fd-manual-form"
            onSubmit={handleCreate}
          >
            <div className="fd-manual-form__row">
              <label>
                Title
                <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} required />
              </label>
            </div>
            <div className="fd-manual-form__row fd-manual-form__row--dates">
              <label>
                Due date
                <DatePicker className="fd-select" value={dueDate} onChange={(e) => setDueDate(e.target.value)} required />
              </label>
              <label>
                Due time (optional)
                <TimePicker className="fd-select" value={dueTime} onChange={(e) => setDueTime(e.target.value)} />
              </label>
              <label>
                Estimated time needed
                <HoursMinutesInput value={estHours} onChange={setEstHours} />
              </label>
            </div>
            <div className="fd-manual-form__row">
              <label>
                Track via tag (optional, progress auto-calculated from sessions)
                <Dropdown className="fd-select" value={tagId} onChange={(e) => setTagId(e.target.value)}>
                  <option value="">No tag, I'll log progress manually</option>
                  {tags.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </Dropdown>
              </label>
            </div>
            <div className="fd-manual-form__row">
              <label className="fd-checkbox-row">
                <input type="checkbox" checked={addAsTask} onChange={(e) => setAddAsTask(e.target.checked)} />
                Also add to my task list
              </label>
            </div>
            <div className="fd-manual-form__row">
              <label>
                Repeat
                <Dropdown className="fd-select" value={recurrence} onChange={(e) => setRecurrence(e.target.value)}>
                  <option value="none">Doesn't repeat</option>
                  <option value="daily">Daily</option>
                  <option value="weekly">Weekly</option>
                  <option value="monthly">Monthly</option>
                </Dropdown>
                {recurrence !== "none" && (
                  <span className="fd-form-hint">
                    A new deadline is created for the next occurrence once this one's marked done - not before.
                  </span>
                )}
              </label>
            </div>
            {(() => {
              const preview = previewDeadlineStatus({
                dueDate,
                dueTime,
                estHours,
                avgHours,
                restDayOfWeek,
                weekdayHours,
                estimateHint: estimateHintFor(tagId, estHours),
                existing: liveBase.map(({ d, remainingHours }) => ({ id: d.id, remainingHours, dueAt: d.dueAt })),
              });
              return preview ? (
                <div className="fd-deadline-create-preview">
                  <span className={`fd-deadline-card__status fd-deadline-card__status--${preview.tone}`}>
                    {preview.label}
                  </span>
                  <span className="fd-deadline-create-preview__text">{preview.text}</span>
                </div>
              ) : null;
            })()}
            {error && <div className="fd-inline-error">{error}</div>}
            <div className="fd-manual-form__actions">
              <button type="submit" className="fd-btn fd-btn--start" disabled={busy}>
                {busy ? "Adding…" : "Add Deadline"}
              </button>
            </div>
          </Collapse>
        )}
      </AnimatePresence>

      {active.length === 0 && (
        <div className="fd-empty">No active deadlines. Add one above to get a daily pace plan.</div>
      )}

      <div className="fd-deadline-list">
        <AnimatePresence initial={false}>
          {active.map((d) => {
            const { liveHours, completedHours, remainingHours, hoursLeftLive, pacePerDay, fitsPerDay, loadRatio, ownPacePerDay, sharedWith, statusKey } =
              live.get(d.id);
            const pill = STATUS_PILL[statusKey] || STATUS_PILL.unknown;
            const risky = pill.tone === "risk";
            // Your usual hours over the days this one has left, per day.
            const usualPerDay = avgHours > 0 ? fitsPerDay : 0;
            const scale = Math.max(pacePerDay, usualPerDay, 0.0001);
            let advice;
            if (remainingHours <= 0) advice = "all the estimated time is in.";
            else if (hoursLeftLive <= 0) advice = `past due with ${formatHours(remainingHours)} still to go.`;
            else if (hoursLeftLive < 24)
              advice = `needs ${formatHours(remainingHours)} with only ${formatHours(hoursLeftLive)} left.`;
            else if (avgHours <= 0) advice = "log a few days of sessions to judge the pace.";
            else if (loadRatio > 1.05)
              advice = `pick up the pace by about ${amountPhrase(pacePerDay - usualPerDay)} a day.`;
            else advice = sharedWith > 0 ? "your usual pace covers this and what's due before it." : "your usual pace gets you there.";
            // "This one alone" only matters when it differs from the shared
            // number, i.e. something due earlier is taking a share.
            const shareNote =
              sharedWith > 0 && remainingHours > 0 && hoursLeftLive >= 24
                ? `Includes ${sharedWith === 1 ? "1 deadline" : `${sharedWith} deadlines`} due before this one. This one alone: ${formatHours(ownPacePerDay)} a day.`
                : null;
            // Per-tag honesty: is this realistic for *this* kind of work?
            const tagNote =
              d.tag_name && d.tagAvgDailyHours != null && ownPacePerDay > 0 && hoursLeftLive >= 24
                ? d.tagAvgDailyHours < 1 / 60
                  ? `You haven't logged ${d.tag_name} in the last 30 days.`
                  : ownPacePerDay > d.tagAvgDailyHours * 1.5
                    ? `That's ${Math.round(ownPacePerDay / d.tagAvgDailyHours)}× what you usually give ${d.tag_name} (${formatHours(d.tagAvgDailyHours)} a day).`
                    : null
                : null;
            const timerHere = d.tag_id && runningSession?.tag_id === d.tag_id;
            return (
              <motion.div
                key={d.id}
                layout
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, x: 12 }}
                transition={spring.smooth}
                className={`fd-card fd-deadline-card fd-deadline-card--${statusKey}`}
              >
                <div className="fd-deadline-card__top">
                  <div className="fd-deadline-card__heading">
                    <div className="fd-deadline-card__kicker">
                      <span className="fd-tag-dot" style={{ background: d.tag_color || "var(--parchment-dim)" }} />
                      {d.tag_name ? `${d.tag_name} · ` : ""}
                      {dueLabel(d)}
                      {d.recurrence && d.recurrence !== "none" && ` · repeats ${d.recurrence}`}
                    </div>
                    <h3 className="fd-deadline-card__title">{d.title}</h3>
                  </div>
                  <span className={`fd-status-pill fd-status-pill--${pill.tone}`}>{pill.label}</span>
                </div>

                <BigCountdown dueAt={d.dueAt} nowMs={nowMs} />

                {remainingHours > 0 && hoursLeftLive > 0 && (
                  <div className="fd-pace-bars">
                    <span className="fd-pace-bars__label">{sharedWith > 0 ? "You need, in all" : "You need"}</span>
                    <div className="fd-pace-bars__track">
                      <motion.div
                        className={`fd-pace-bars__fill fd-pace-bars__fill--${risky ? "risk" : avgHours > 0 ? "good" : "plain"}`}
                        initial={{ width: 0 }}
                        animate={{ width: `${Math.min(1, pacePerDay / scale) * 100}%` }}
                        transition={spring.fill}
                      />
                    </div>
                    <span className="fd-pace-bars__value">{formatHours(pacePerDay)}</span>
                    {avgHours > 0 && (
                      <>
                        <span className="fd-pace-bars__label">You usually do</span>
                        <div className="fd-pace-bars__track">
                          <motion.div
                            className="fd-pace-bars__fill fd-pace-bars__fill--ink"
                            initial={{ width: 0 }}
                            animate={{ width: `${Math.min(1, usualPerDay / scale) * 100}%` }}
                            transition={spring.fill}
                          />
                        </div>
                        <span className="fd-pace-bars__value">{formatHours(usualPerDay)}</span>
                      </>
                    )}
                  </div>
                )}

                <p className="fd-deadline-card__pace">
                  {formatHours(completedHours)} of {formatHours(Number(d.estimated_hours))} done
                  {liveHours > 0 && <span className="fd-countdown__live-dot" title="Timer running on this tag" />} ·{" "}
                  {advice}
                </p>
                {remainingHours > 0 && hoursLeftLive > 0 && odds?.get(d.id) && (
                  <p className="fd-deadline-card__odds">
                    {oddsLine(odds.get(d.id), "of the hours fitting in before it's due")}
                  </p>
                )}
                {(shareNote || tagNote) && (
                  <p className="fd-deadline-card__note">
                    {shareNote}
                    {shareNote && tagNote ? " " : ""}
                    {tagNote}
                  </p>
                )}

                {!d.tag_id && d.status !== "done" && <LogProgressInline deadline={d} onLogged={onDataChanged} />}

                {d.tag_id && d.status !== "done" && !timerHere && (
                  <>
                    <button
                      type="button"
                      className={`fd-wide-btn ${risky ? "fd-wide-btn--primary" : "fd-wide-btn--outline"}`}
                      onClick={() => (runningSession ? handleRetagRunningSession(d) : handleStartOnTag(d))}
                      disabled={startingId === d.id}
                    >
                      {startingId === d.id ? (
                        runningSession ? "Switching…" : "Starting…"
                      ) : runningSession ? (
                        `Switch running timer to ${d.tag_name || "this tag"}`
                      ) : (
                        <>
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                            <path d="M7 4.5v15a1 1 0 0 0 1.5.86l12.4-7.5a1 1 0 0 0 0-1.72L8.5 3.64A1 1 0 0 0 7 4.5Z" />
                          </svg>
                          Start a session on {d.tag_name || "this tag"}
                        </>
                      )}
                    </button>
                    {startError?.id === d.id && <div className="fd-inline-error">{startError.message}</div>}
                  </>
                )}
                {timerHere && <div className="fd-deadline-card__running">Your timer is running on this right now.</div>}

                <div className="fd-card-actions">
                  <button type="button" className="fd-card-actions__done" onClick={() => handleMarkDone(d.id)}>
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M5 12.5l4.5 4.5L19 7.5" />
                    </svg>
                    Mark done
                  </button>
                  {editingId === d.id ? (
                    <button type="button" onClick={() => setEditingId(null)}>
                      Close
                    </button>
                  ) : (
                    <OverflowMenu
                      label={`More actions for ${d.title}`}
                      items={[
                        { label: "Edit", onSelect: () => setEditingId(d.id) },
                        { label: "Delete", danger: true, onSelect: () => handleDelete(d) },
                      ]}
                    />
                  )}
                </div>

                <AnimatePresence initial={false}>
                  {editingId === d.id && (
                    <DeadlineEditForm
                      deadline={d}
                      tags={tags}
                      onCancel={() => setEditingId(null)}
                      onSaved={() => {
                        setEditingId(null);
                        onDataChanged();
                      }}
                    />
                  )}
                </AnimatePresence>
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>

      {completed.length > 0 && (
        <div className="fd-deadline-completed">
          <button
            type="button"
            className="fd-deadline-completed__toggle"
            onClick={() => setShowCompleted((v) => !v)}
            aria-expanded={showCompleted}
          >
            <span>{showCompleted ? "Hide" : "Show"} completed ({completed.length})</span>
            <span className={`fd-deadline-completed__chevron ${showCompleted ? "fd-deadline-completed__chevron--open" : ""}`}>
              ▾
            </span>
          </button>
          <AnimatePresence initial={false}>
            {showCompleted && (
              <Collapse
                className="fd-deadline-completed__list"
              >
                {completedPageItems.map((d) => {
                  // Same approximation computeDeadlineTrackRecord uses:
                  // updated_at at the moment the checkmark set status to
                  // "done" is the closest thing to a real completed_at
                  // this schema has.
                  const completedAt = new Date(d.updated_at);
                  const onTime = completedAt.getTime() <= d.dueAt.getTime();
                  return (
                    <div key={d.id} className="fd-deadline-completed__item">
                      <div className="fd-deadline-completed__title-row">
                        <span className="fd-deadline-completed__title">{d.title}</span>
                        <span
                          className={`fd-deadline-card__status fd-deadline-card__status--${
                            onTime ? "focus-green" : "rust"
                          }`}
                        >
                          {onTime ? "On time" : "Late"}
                        </span>
                      </div>
                      <div className="fd-deadline-completed__meta">
                        {formatHours(d.completedHours)} of {formatHours(Number(d.estimated_hours))} · completed{" "}
                        {completedAt.toLocaleDateString()}
                      </div>
                    </div>
                  );
                })}
                {completedTotalPages > 1 && (
                  <div className="fd-pagination">
                    <button
                      type="button"
                      className="fd-link-btn"
                      onClick={() => setCompletedPage((p) => Math.max(1, p - 1))}
                      disabled={completedPageClamped <= 1}
                    >
                      ← Prev
                    </button>
                    <span className="fd-pagination__status">
                      Page {completedPageClamped} of {completedTotalPages} · {completed.length} completed
                    </span>
                    <button
                      type="button"
                      className="fd-link-btn"
                      onClick={() => setCompletedPage((p) => Math.min(completedTotalPages, p + 1))}
                      disabled={completedPageClamped >= completedTotalPages}
                    >
                      Next →
                    </button>
                  </div>
                )}
              </Collapse>
            )}
          </AnimatePresence>
        </div>
      )}
    </div>
  );
}
