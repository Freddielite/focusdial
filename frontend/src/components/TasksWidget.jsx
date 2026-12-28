import { useMemo, useEffect, useState } from "react";
import { takeAppAction, onAppActionPosted } from "../appActions.js";
import StuckTask from "./StuckTask.jsx";
import { stuckTask } from "../whys.js";
import { localDayKey } from "../learning.js";
import { motion, AnimatePresence } from "framer-motion";
import { haptic } from "../motion.js";
import { deleteTask, bumpTask } from "../api.js";
import { parseTask } from "../taskParse.js";
import { guessMinutes } from "../taskGuess.js";
import { matchTagForText } from "../analytics.js";
import { shrinkIntoDial } from "../flyTo.js";
// Offline-aware: adding and finishing tasks works with no connection.
import { createTask, updateTask } from "../offline.js";
import { useConfirm } from "./ConfirmDialog.jsx";
import { useToast } from "./Toast.jsx";
import { useUndoableDelete } from "../hooks/useUndoableDelete.js";
import SwipeableRow from "./SwipeableRow.jsx";
import { DatePicker, CalendarGlyph } from "./DateTimeField.jsx";
import Dropdown from "./Dropdown.jsx";
import TaskEditForm from "./TaskEditForm.jsx";
import { estimateHintMinutes } from "../priorityEngine.js";
import { STALENESS_THRESHOLD_DAYS } from "../priorityWeights.js";
import { parseLocalDate } from "../format.js";
import Collapse from "./Collapse.jsx";

// Same flag glyph used in DeadlinesView, so a task created from a
// deadline (see "Also add to my task list") is instantly recognizable
// as the same kind of item rather than a plain task.
function FlagIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M6 3v18" />
      <path d="M6 4h11l-2 3 2 3H6" />
    </svg>
  );
}

// Revealed behind a task row while swiping right (see SwipeableRow) -
// matches the app's existing hand-drawn stroke-icon style (FlagIcon,
// TagGlyph below) rather than pulling in an icon library for two glyphs.
function SwipeCheckIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 12l5 5L20 6" />
    </svg>
  );
}

// Revealed behind a task row while swiping left (see SwipeableRow).
function SwipeTrashIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 7h16" />
      <path d="M9 7V4h6v3" />
      <path d="M6 7l1 13h10l1-13" />
    </svg>
  );
}

// Priced-tag glyph for the optional tag-picker toggle - kept visually
// distinct from FlagIcon (which marks a task's *origin*, not its
// category) and from CalendarGlyph, so the row of three optional icons
// next to the quick-add input each read as a different kind of extra.
function TagGlyph() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M20.59 13.41 11 3.83A2 2 0 0 0 9.59 3.24L4 3a1 1 0 0 0-1 1l.24 5.59a2 2 0 0 0 .59 1.41l9.58 9.59a2 2 0 0 0 2.83 0l4.35-4.35a2 2 0 0 0 0-2.83Z" />
      <circle cx="7.5" cy="7.5" r="1.2" fill="currentColor" stroke="none" />
    </svg>
  );
}

// Hourglass glyph for the optional effort-estimate toggle.
function EstimateGlyph() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M6 2h12M6 22h12" />
      <path d="M6 2c0 5 5 6.5 6 8 1-1.5 6-3 6-8M6 22c0-5 5-6.5 6-8 1 1.5 6 3 6 8" />
    </svg>
  );
}

// A plain calendar-day comparison, not a precise moment -- tasks only
// ever carry a due_date (no time-of-day, unlike deadlines), so "overdue"
// here means "that calendar day has already fully passed," using the
// same local-midnight convention the rest of the app's day-boundary
// logic already uses (localDayKey/startOfLocalDay in analytics.js).
function isTaskOverdue(task) {
  if (!task.due_date || task.status === "done") return false;
  const dueDay = parseLocalDate(task.due_date);
  const today = new Date();
  const todayDay = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  return dueDay.getTime() < todayDay.getTime();
}

// Feature 3's lightweight visual indicator - a task counts as stale in
// the list at the same threshold the priority engine's staleness score
// starts boosting at (STALENESS_THRESHOLD_DAYS), so the dot on a task
// row and the score behind "Do This Next" always agree on what "stale"
// means, rather than two different numbers that could quietly drift
// apart.
// "Today" / "Tomorrow" / "Yesterday" for nearby dates, otherwise a short
// weekday + day ("Mon 14") - the way the redesign's task rows read.
function relativeDay(dateStr) {
  const day = parseLocalDate(dateStr);
  const t = new Date();
  const today = new Date(t.getFullYear(), t.getMonth(), t.getDate());
  const diff = Math.round((day - today) / 86400000);
  if (diff === 0) return "Today";
  if (diff === 1) return "Tomorrow";
  if (diff === -1) return "Yesterday";
  return day.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: diff > 27 || diff < -27 ? "short" : undefined });
}

function estimateLabel(minutes) {
  if (!minutes) return null;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h && m) return `${h}h ${m}m`;
  return h ? `${h}h` : `${m}m`;
}

function daysStale(task, now) {
  return (now.getTime() - new Date(task.last_touched_at).getTime()) / (24 * 60 * 60 * 1000);
}

export default function TasksWidget({ tasks, tags, tagEstimateStats, tagVocabulary, workLog, onDataChanged }) {
  const [title, setTitle] = useState("");
  // "Add task" from the launcher shortcut, or text shared from another app
  // (appActions.js): open the form, filled in with what was shared.
  useEffect(() => {
    function run() {
      const action = takeAppAction("task");
      if (!action) return;
      setAdding(true);
      if (action.title) setTitle(action.title);
    }
    run();
    return onAppActionPosted((type) => type === "task" && run());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Collapsed by default -- this form is meant to stay a fast one-line
  // "quick task" add, so a due date is an opt-in extra step (the small
  // 📅 toggle) rather than a field always sitting there for the common
  // case of a task with no due date at all. Tag and estimate follow the
  // exact same collapsed-by-default pattern, for the same reason (see
  // the scoping conversation before this feature was built) - most
  // tasks typed here are still meant to be a one-line brain dump, not a
  // form.
  const [dueDate, setDueDate] = useState("");
  const [showDueDate, setShowDueDate] = useState(false);
  const [tagId, setTagId] = useState("");
  const [showTag, setShowTag] = useState(false);
  const [estimateMinutes, setEstimateMinutes] = useState("");
  const [showEstimate, setShowEstimate] = useState(false);
  // Repeat only means anything once there's a due date to advance from
  // (see routes/tasks.js's own validation) - reset alongside dueDate
  // being cleared so a hidden, stale "weekly" choice can't silently
  // ride along on a later task that never re-opened the due-date area.
  const [recurrence, setRecurrence] = useState("none");
  const [busy, setBusy] = useState(false);
  const [pendingIds, setPendingIds] = useState(() => new Set());
  // Task ids marked done optimistically, ahead of the server confirming
  // it - so the checkbox tap feels instant instead of waiting on a
  // network round-trip (updateTask) plus the full onDataChanged refetch
  // (10 parallel requests - see App.jsx's loadAll) before anything on
  // screen changes. Rolled back on failure; cleared on the next
  // successful onDataChanged either way, since the real task list will
  // already reflect "done" by then.
  const [checkingIds, setCheckingIds] = useState(() => new Set());
  const [optimisticDoneIds, setOptimisticDoneIds] = useState(() => new Set());
  // Which task row (by id) has its edit form expanded, or null - same
  // single-row-at-a-time toggle shape as SessionLog's editingId, so
  // only one task can be mid-edit at once.
  const [editingId, setEditingId] = useState(null);
  const [adding, setAdding] = useState(false);
  const confirm = useConfirm();
  const toast = useToast();
  const requestDelete = useUndoableDelete();
  const now = new Date();

  const visibleTasks = tasks.filter((t) => !pendingIds.has(t.id) && !optimisticDoneIds.has(t.id));

  // Feature 2's "based on your history, this usually takes ~X" hint -
  // purely informational, never overwrites what was typed (see
  // estimateHintMinutes's own comment in priorityEngine.js).
  //
  // What the typed line says (taskParse.js): "Fix login bug tomorrow 45m
  // research". Anything set with the buttons wins; tapping a chip away puts
  // its words back in the title. With no tag named, the one you've used for
  // tasks like this (same matching as the timer's quick start).
  const [ignored, setIgnored] = useState(() => new Set());
  const parsed = useMemo(() => parseTask(title, { tags, now: new Date(), ignore: ignored }), [title, tags, ignored]);
  const usualTag = !tagId && !parsed.tagId && !ignored.has("usualTag") && tagVocabulary ? matchTagForText(parsed.title, tagVocabulary) : null;
  const usedTagId = tagId || parsed.tagId || (tags.some((t) => t.id === usualTag) ? usualTag : null);
  const usedDue = dueDate || parsed.dueDate;
  const usedRepeat = dueDate ? recurrence : parsed.recurrence;
  const enteredMinutes = Number(estimateMinutes) || parsed.minutes || null;
  const guess = useMemo(() => (parsed.title.length > 2 ? guessMinutes(parsed.title, usedTagId, workLog) : null), [parsed.title, usedTagId, workLog]);
  const showGuess = guess && (!enteredMinutes || Math.abs(Math.log(enteredMinutes / guess.minutes)) > 0.35);
  const without = (key) => () => setIgnored((prev) => new Set(prev).add(key));
  const chips = title.trim()
    ? [
        !dueDate && parsed.dueDate && {
          key: parsed.found.repeat ? "repeat" : "date",
          text: parsed.found.repeat ? `${parsed.recurrence[0].toUpperCase()}${parsed.recurrence.slice(1)}, from ${relativeDay(parsed.dueDate).replace(/^To/, "to")}` : relativeDay(parsed.dueDate),
        },
        !Number(estimateMinutes) && parsed.minutes && { key: "length", text: estimateLabel(parsed.minutes) },
        !tagId && parsed.tagId && { key: "tag", text: tags.find((t) => t.id === parsed.tagId)?.name, color: tags.find((t) => t.id === parsed.tagId)?.color },
        !tagId && !parsed.tagId && usedTagId && { key: "usualTag", text: `${tags.find((t) => t.id === usedTagId)?.name}, as usual`, color: tags.find((t) => t.id === usedTagId)?.color },
      ].filter(Boolean)
    : [];
  const hint = !guess && usedTagId && enteredMinutes ? estimateHintMinutes(usedTagId, enteredMinutes, tagEstimateStats) : null;

  async function handleAdd(e) {
    e.preventDefault();
    if (!title.trim() || busy) return;
    setBusy(true);
    try {
      await createTask(parsed.title.slice(0, 100), usedDue || null, usedDue ? usedRepeat : "none", usedTagId || null, enteredMinutes);
      setTitle("");
      setIgnored(new Set());
      setDueDate("");
      setShowDueDate(false);
      setRecurrence("none");
      setTagId("");
      setShowTag(false);
      setEstimateMinutes("");
      setShowEstimate(false);
      setAdding(false);
      onDataChanged();
    } finally {
      setBusy(false);
    }
  }

  async function handleToggle(task) {
    // Optimistic: hide the row immediately, before the request even
    // goes out, so completing a task feels instant rather than waiting
    // on the network. Only rolled back if the request actually fails -
    // on success we leave it hidden and let onDataChanged's refetch
    // bring in the real, server-confirmed state.
    // Let the checkbox fill and pop first (~300ms) so completing a task
    // registers as a small moment, then the row leaves and its
    // neighbours glide up. The request goes out immediately either way.
    haptic("success");
    setCheckingIds((prev) => new Set(prev).add(task.id));
    const request = updateTask(task.id, { status: "done" });
    request.catch(() => {}); // handled below; silences the early-rejection warning
    await new Promise((r) => setTimeout(r, 320));
    setCheckingIds((prev) => {
      const next = new Set(prev);
      next.delete(task.id);
      return next;
    });
    // It shrinks into the dial as its place in the list closes up.
    shrinkIntoDial(document.querySelector(`[data-task-row="${task.id}"]`));
    setOptimisticDoneIds((prev) => new Set(prev).add(task.id));
    try {
      await request;
      onDataChanged();
    } catch (err) {
      setOptimisticDoneIds((prev) => {
        const next = new Set(prev);
        next.delete(task.id);
        return next;
      });
      toast({ title: "Couldn't mark task done", body: err.message, tone: "danger" });
    }
  }

  const [settled, setSettled] = useState(null);
  const stuck = stuckTask(visibleTasks.filter((t) => t.id !== settled));
  async function settle(task, run) {
    try {
      await run();
      setSettled(task.id);
      onDataChanged();
    } catch (err) {
      toast({ title: "Couldn't save that", body: err.message, tone: "danger" });
    }
  }

  async function handleBump(task) {
    await bumpTask(task.id);
    onDataChanged();
  }

  async function handleDelete(task) {
    const ok = await confirm({ title: `Delete "${task.title}"?` });
    if (!ok) return;

    setEditingId((id) => (id === task.id ? null : id));
    setPendingIds((prev) => new Set(prev).add(task.id));
    requestDelete({
      id: task.id,
      label: "Task",
      onHide: () => {},
      onRestore: () =>
        setPendingIds((prev) => {
          const next = new Set(prev);
          next.delete(task.id);
          return next;
        }),
      deleteFn: () => deleteTask(task.id),
      afterCommit: onDataChanged,
    });
  }

  return (
    <section className="fd-tasks-panel">
      <div className="fd-section-head">
        <h2 className="fd-section-title">
          <em>Quick</em> tasks
        </h2>
        <button type="button" className="fd-text-link" onClick={() => setAdding((v) => !v)} aria-expanded={adding}>
          {adding ? "Cancel" : "Add task"}
        </button>
      </div>
      <AnimatePresence initial={false}>
      {adding && (
      <Collapse
        className="fd-quick-task-add"
      >
      <form className="fd-quick-task-form" onSubmit={handleAdd}>
        <input
          type="text"
          placeholder="Call the bank Friday 20m"
          aria-label="New task"
          autoFocus
          value={title}
          onChange={(e) => {
            setTitle(e.target.value);
            if (!e.target.value.trim()) setIgnored(new Set());
          }}
          maxLength={160}
          disabled={busy}
        />
        <div className="fd-quick-task-form__actions">
          <button
            type="button"
            className={`fd-icon-btn ${tagId ? "fd-icon-btn--active" : ""}`}
            onClick={() => setShowTag((v) => !v)}
            aria-label="Set category"
            title="Set category"
            disabled={busy}
          >
            <TagGlyph />
          </button>
          <button
            type="button"
            className={`fd-icon-btn ${estimateMinutes ? "fd-icon-btn--active" : ""}`}
            onClick={() => setShowEstimate((v) => !v)}
            aria-label="Set time estimate"
            title="Set time estimate"
            disabled={busy}
          >
            <EstimateGlyph />
          </button>
          <button
            type="button"
            className={`fd-icon-btn ${dueDate ? "fd-icon-btn--active" : ""}`}
            onClick={() => setShowDueDate((v) => !v)}
            aria-label="Set due date"
            title="Set due date"
            disabled={busy}
          >
            <CalendarGlyph />
          </button>
          <button type="submit" className="fd-link-btn" disabled={busy}>
            {busy ? "Adding…" : "Add"}
          </button>
        </div>
      </form>
      {(chips.length > 0 || showGuess || hint) && (
        <div className="fd-task-read" aria-live="polite">
          {chips.length > 0 && (
            <div className="fd-task-read__chips">
              {chips.map((c) => (
                <button key={c.key} type="button" className="fd-task-read__chip" onClick={without(c.key)} aria-label={`${c.text}. Tap to remove`}>
                  {c.color && <span className="fd-tag-dot" style={{ background: c.color }} />}
                  {c.text}
                  <span aria-hidden="true">×</span>
                </button>
              ))}
            </div>
          )}
          {parsed.title !== title.trim() && <span className="fd-task-read__title">Saves as “{parsed.title}”</span>}
          {showGuess && (
            <span className="fd-task-read__guess">
              Similar tasks took you about {estimateLabel(guess.minutes)}.
              <button type="button" className="fd-task-read__use" onClick={() => setEstimateMinutes(String(guess.minutes))}>
                Use {estimateLabel(guess.minutes)}
              </button>
            </span>
          )}
          {hint && <span className="fd-task-read__guess">Tasks like this usually take you about {estimateLabel(hint)}.</span>}
        </div>
      )}
      {showTag && (
        <div className="fd-quick-task-due">
          <Dropdown className="fd-select fd-select--sm" value={tagId} onChange={(e) => setTagId(e.target.value)}>
            <option value="">No category</option>
            {tags.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </Dropdown>
          {tagId && (
            <button type="button" className="fd-link-btn" onClick={() => setTagId("")}>
              Clear
            </button>
          )}
        </div>
      )}
      {showEstimate && (
        <div className="fd-quick-task-due">
          <input
            type="number"
            min="1"
            className="fd-quick-task-estimate-input"
            placeholder="Minutes"
            value={estimateMinutes}
            onChange={(e) => setEstimateMinutes(e.target.value)}
          />
          {estimateMinutes && (
            <button type="button" className="fd-link-btn" onClick={() => setEstimateMinutes("")}>
              Clear
            </button>
          )}
        </div>
      )}
      {showDueDate && (
        <div className="fd-quick-task-due">
          <DatePicker className="fd-select fd-select--sm" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
          {dueDate && (
            <>
              <Dropdown className="fd-select fd-select--sm" value={recurrence} onChange={(e) => setRecurrence(e.target.value)}>
                <option value="none">Doesn't repeat</option>
                <option value="daily">Daily</option>
                <option value="weekly">Weekly</option>
                <option value="monthly">Monthly</option>
              </Dropdown>
              <button
                type="button"
                className="fd-link-btn"
                onClick={() => {
                  setDueDate("");
                  setRecurrence("none");
                }}
              >
                Clear
              </button>
            </>
          )}
        </div>
      )}
      </Collapse>
      )}
      </AnimatePresence>
      {stuck && (
        <StuckTask
          key={stuck.id}
          task={stuck}
          onDrop={() => handleDelete(stuck)}
          onKeep={() => settle(stuck, () => updateTask(stuck.id, { moved_count: 0 }))}
          onSplit={(step) =>
            settle(stuck, async () => {
              await createTask(step, localDayKey(new Date()), "none", stuck.tag_id || null, 15);
              await updateTask(stuck.id, { moved_count: 0 });
            })
          }
        />
      )}
      {visibleTasks.length === 0 && <div className="fd-empty">Nothing on your list right now.</div>}
      <div className="fd-task-list">
        <AnimatePresence initial={false}>
          {visibleTasks.map((t) => {
            const overdue = isTaskOverdue(t);
            const stale = daysStale(t, now) >= STALENESS_THRESHOLD_DAYS;
            return (
              <motion.div
                key={t.id}
                layout
                initial={{ opacity: 0, scale: 0.92 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.9, transition: { duration: 0.18 } }}
                className="fd-task-row-wrap"
              >
                <SwipeableRow
                  disabled={editingId === t.id}
                  onSwipeRight={() => handleToggle(t)}
                  rightAction={{ icon: <SwipeCheckIcon />, color: "var(--focus-green, #2e7d4f)" }}
                  onSwipeLeft={() => handleDelete(t)}
                  leftAction={{ icon: <SwipeTrashIcon />, color: "var(--rust, #a33f2e)" }}
                >
                  <div
                    data-task-row={t.id}
                    className={`fd-task-row fd-check-card${t.deadline_id ? " fd-task-row--deadline" : ""}${
                      overdue ? " fd-task-row--overdue" : ""
                    }`}
                    style={{ "--check-accent": t.tag_color || "var(--accent-session)" }}
                  >
                  <button
                    className={`fd-task-checkbox ${checkingIds.has(t.id) ? "fd-task-checkbox--checked" : ""}`}
                    onClick={() => handleToggle(t)}
                    aria-label="Mark done"
                  >
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M5 12.5l4.5 4.5L19 7.5" />
                    </svg>
                  </button>
                  <button
                    type="button"
                    className="fd-check-card__body fd-task-row__body"
                    onClick={() => setEditingId((id) => (id === t.id ? null : t.id))}
                    aria-label={`Edit ${t.title}`}
                    aria-expanded={editingId === t.id}
                  >
                    <span className="fd-check-card__title fd-task-row__title-line">
                      {t.deadline_id && (
                        <span className="fd-task-row__badge" title="From a deadline">
                          <FlagIcon />
                        </span>
                      )}
                      {stale && (
                        <span
                          className="fd-task-row__stale-dot"
                          title={`Untouched for ${Math.floor(daysStale(t, now))} days`}
                        />
                      )}
                      <span className="fd-task-row__title-text">{t.title}</span>
                    </span>
                    {(t.tag_name || t.due_date || t.estimate_minutes) && (
                      <span className="fd-check-card__meta fd-task-row__meta">
                        {[
                          t.tag_name && (
                            <span key="tag" className="fd-task-row__tag" style={{ color: t.tag_color }}>
                              {t.tag_name}
                            </span>
                          ),
                          t.due_date && (
                            <span key="due" className={`fd-task-row__due ${overdue ? "fd-task-row__due--overdue" : ""}`}>
                              {overdue ? "Overdue · " : ""}
                              {relativeDay(t.due_date)}
                              {t.recurrence && t.recurrence !== "none" && (
                                <span title="A new task is created for the next occurrence once this one's marked done">
                                  {" "}
                                  (repeats {t.recurrence})
                                </span>
                              )}
                            </span>
                          ),
                          t.estimate_minutes && <span key="est">{estimateLabel(t.estimate_minutes)}</span>,
                        ]
                          .filter(Boolean)
                          .flatMap((el, i) => (i === 0 ? [el] : [<span key={`sep${i}`} className="fd-task-row__sep">·</span>, el]))}
                      </span>
                    )}
                  </button>
                  {stale && (
                    <button
                      className="fd-icon-btn"
                      onClick={() => handleBump(t)}
                      aria-label="Not time-sensitive yet, reset staleness"
                      title="Not time-sensitive yet - reset staleness"
                    >
                      ↻
                    </button>
                  )}
                  <button className="fd-icon-btn fd-task-row__delete" onClick={() => handleDelete(t)} aria-label="Delete task" title="Delete task">
                    ✕
                  </button>
                  </div>
                </SwipeableRow>
                <AnimatePresence initial={false}>
                  {editingId === t.id && (
                    <TaskEditForm
                      task={t}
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
    </section>
  );
}
