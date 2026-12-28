import { useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { postLearningEvent } from "../api.js";
import { startSession } from "../offline.js";
import { useDeviceName } from "../hooks/useDeviceName.js";
import { spring, haptic } from "../motion.js";
import { PRIORITY_WEIGHTS } from "../priorityWeights.js";
import { formatHourRange, formatTimeOfDay, windowName } from "../format.js";
import Collapse from "./Collapse.jsx";

// One answer to "what should I do now?". Replaces four cards that used
// to stack up on Today and compete for attention: Do this next
// (PriorityCard), the unscheduled Suggestion, Open slots, and the
// Insight of the day. The same engines feed it (priorityEngine.js,
// analytics.js); only the presentation is merged:
//
//   - the top-ranked task, with its reason and one Start button
//     (or, with no tasks, the tag suggestion)
//   - above it, the brain's target and questions (BrainCard.jsx BrainStatus)
//   - the rest of today's plan behind one tap (dayPlan.js); the dial shows it too
//   - a line for the day's insight, only when it's a warning
//   - Plan my day / Reflect links for the daily ritual
//
// First on Today since Dec 28, 2026; everything else there explains or adds.
// "Not this one" cycles through the ranking like PriorityCard did.

// Plain-language names for the ranking's factors (priorityEngine.js),
// for "Why this?". Only factors that pushed this task up are shown.
const FACTOR_TEXT = {
  urgency: () => "Due soon",
  staleness: () => "Untouched for a while",
  categoryBalance: (t) => `${t.tag_name || "This tag"} has been neglected lately`,
  effortFit: () => "Fits the time this kind of task usually takes",
  energyFit: () => "You usually do this kind of work at this hour",
  predictedQuality: () => "Sessions like this tend to go well for you now",
  peakFit: (_t, peak) => (peak ? `It's in your ${windowName(peak)} (${formatHourRange(peak.startHour, peak.endHour)})` : "Good time for this kind of work"),
};

function whyList(entry, peak, weights = PRIORITY_WEIGHTS) {
  return Object.entries(entry.scores || {})
    .map(([k, v]) => ({ k, v, w: (weights[k] || 0) * v, strong: v >= 0.6 }))
    .filter((f) => f.strong && FACTOR_TEXT[f.k])
    .sort((a, b) => b.w - a.w)
    .slice(0, 4)
    .map((f) => ({ key: f.k, text: FACTOR_TEXT[f.k](entry.task, peak), strength: Math.min(1, f.v) }));
}

function BulbIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9 18h6M10 22h4" />
      <path d="M12 2a6 6 0 0 0-4 10.5c.7.6 1 1.3 1 2.5h6c0-1.2.3-1.9 1-2.5A6 6 0 0 0 12 2z" />
    </svg>
  );
}

function PlayGlyph() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M7 4.5v15a1 1 0 0 0 1.5.86l12.4-7.5a1 1 0 0 0 0-1.72L8.5 3.64A1 1 0 0 0 7 4.5Z" />
    </svg>
  );
}

const NEXT = {
  from: (up) => (up ? { opacity: 0, y: 36 } : { opacity: 0, x: 16 }),
  here: { opacity: 1, x: 0, y: 0 },
  gone: (up) => (up ? { opacity: 0, scale: 0.9, y: -18, transition: { duration: 0.18 } } : { opacity: 0, x: -16 }),
};

export default function NextUpCard({
  // The ranking in the order it's shown: skipping rotates it. Owned by
  // TodayView, because the day plan and the Start card follow it too.
  order: ranked = [],
  onSkip,
  plan = null,
  suggestion: idea = null,
  insight = null,
  hasRunningSession,
  runningTaskId = null,
  onSessionStarted,
  onDismissSuggestion,
  onOpenDailyPlan,
  peakWindow = null,
  // This person's learned factor weights (learning.js), and a callback
  // with the updated learning state after a reaction is recorded.
  weights = PRIORITY_WEIGHTS,
  onReaction,
  // Drawn above the task: the brain's target and questions (BrainStatus).
  status = null,
}) {
  const [thenOpen, setThenOpen] = useState(false);
  const [whyOpen, setWhyOpen] = useState(false);
  const [deviceName] = useDeviceName();
  const [startingKey, setStartingKey] = useState(null);
  const [error, setError] = useState("");

  // During a session this is what comes after it: nothing to start here, and no
  // hint to begin what's already going.
  const order = hasRunningSession && runningTaskId ? ranked.filter((e) => e.task.id !== runningTaskId) : ranked;
  const suggestion = hasRunningSession ? null : idea;
  const current = order[0] || null;
  const leadMinutes = current ? plan?.sizes.get(current.task.id) : undefined;
  // With no open tasks, a deadline that needs time today leads the plan, or the
  // focus time the brain set aside.
  const planLead = !current && (plan?.byBrain || plan?.blocks[0]?.kind === "deadline") ? plan.blocks[0] || null : null;
  const then = (plan?.blocks || []).filter((b) => b !== planLead && !(hasRunningSession && runningTaskId && b.taskId === runningTaskId) && (!current || b.taskId !== current.task.id));

  // Skipping moves sideways. When the task that was here is finished, the
  // next one comes up from below instead.
  const lastId = useRef(current?.task.id ?? null);
  const rises = useRef(false);
  if (lastId.current !== (current?.task.id ?? null)) {
    rises.current = lastId.current != null && !order.some((e) => e.task.id === lastId.current);
    lastId.current = current?.task.id ?? null;
  }
  const up = rises.current;

  if (!current && !planLead && !suggestion && !status) return null;
  // Mid-session with nothing after it: no card just for that.
  if (hasRunningSession && !current && !planLead && then.length === 0) return null;

  // Reactions teach the ranking what this person actually goes for
  // (backend lib/nextupLearning.js). Fire-and-forget: a failed report
  // must never get in the way of starting a session.
  function report(event) {
    postLearningEvent(event)
      .then((state) => state && onReaction?.(state))
      .catch(() => {});
  }
  function reportPick(entry) {
    const others = order.filter((e) => e !== entry).slice(0, 4).map((e) => e.scores);
    if (others.length > 0) report({ kind: "nextup_pick", chosen: entry.scores, others });
  }
  function skipCurrent() {
    if (order[1]) report({ kind: "nextup_skip", skipped: current.scores, next: order[1].scores });
    onSkip?.();
  }

  // minutes: the block's length on the plan; undefined = your usual default.
  async function start(key, tagId, taskId, minutes) {
    setError("");
    setStartingKey(key);
    haptic("medium");
    try {
      await startSession(tagId || null, null, taskId || null, deviceName, minutes);
      window.dispatchEvent(new Event("fd-session-started-elsewhere"));
      onSessionStarted?.();
    } catch (err) {
      setError(err.message || "Couldn't start a session.");
    } finally {
      setStartingKey(null);
    }
  }

  const warn = insight?.tone === "warning";
  // Not yet: say when, so it doesn't read as "you should be doing this".
  const lead = current ? plan?.blocks.find((b) => b.taskId === current.task.id) : planLead;
  const later = lead && lead.start - Date.now() > 10 * 60000 ? formatTimeOfDay(lead.start) : null;
  const startLabel = (minutes) => (minutes ? `Start ${minutes}m` : "Start");

  return (
    <section className="fd-card fd-nextup" aria-label="What to do now">
      {!hasRunningSession && status}
      <div className="fd-nextup__head">
        <span className="fd-eyebrow">{hasRunningSession ? "After this" : later ? `Next, ${later}` : "Do this now"}</span>
      </div>

      <AnimatePresence mode="popLayout" initial={false} custom={up}>
        {current ? (
          <motion.div
            key={`task-${current.task.id}`}
            className="fd-nextup__main"
            custom={up}
            variants={NEXT}
            initial="from"
            animate="here"
            exit="gone"
            transition={spring.smooth}
          >
            <h2 className="fd-nextup__title">{current.task.title}</h2>
            <p className="fd-nextup__reason">{current.reason}</p>
            <div className="fd-nextup__actions">
              {!hasRunningSession && (
              <button
                type="button"
                className="fd-nextup__start"
                onClick={() => {
                  reportPick(current);
                  start(`task-${current.task.id}`, current.task.tag_id, current.task.id, leadMinutes);
                }}
                disabled={startingKey != null}
              >
                <PlayGlyph />
                {startingKey === `task-${current.task.id}` ? "Starting…" : startLabel(leadMinutes)}
              </button>
              )}
              {order.length > 1 && (
                <button type="button" className="fd-nextup__skip" onClick={skipCurrent}>
                  Not this one
                </button>
              )}
              {whyList(current, peakWindow, weights).length > 0 && (
                <button type="button" className="fd-nextup__skip fd-nextup__why-toggle" onClick={() => setWhyOpen((v) => !v)} aria-expanded={whyOpen}>
                  {whyOpen ? "Hide why" : "Why this?"}
                </button>
              )}
            </div>
            <AnimatePresence initial={false}>
              {whyOpen && (
                <Collapse className="fd-nextup__why">
                  {whyList(current, peakWindow, weights).map((f) => (
                    <div key={f.key} className="fd-nextup__why-row">
                      <span className="fd-nextup__why-bar" aria-hidden="true">
                        <span style={{ width: `${Math.round(f.strength * 100)}%` }} />
                      </span>
                      <span>{f.text}</span>
                    </div>
                  ))}
                </Collapse>
              )}
            </AnimatePresence>
          </motion.div>
        ) : planLead ? (
          <motion.div key={planLead.id} className="fd-nextup__main" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <h2 className="fd-nextup__title">{planLead.title}</h2>
            <p className="fd-nextup__reason">{planLead.reason}</p>
            <div className="fd-nextup__actions">
              {!hasRunningSession && (
              <button
                type="button"
                className="fd-nextup__start"
                onClick={() => start(planLead.id, planLead.tagId, null, planLead.startMinutes)}
                disabled={startingKey != null}
              >
                <PlayGlyph />
                {startingKey === planLead.id ? "Starting…" : startLabel(planLead.startMinutes)}
              </button>
              )}
            </div>
          </motion.div>
        ) : suggestion ? (
          <motion.div key="suggestion" className="fd-nextup__main" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <p className="fd-nextup__title fd-nextup__title--sm">{suggestion.reason}</p>
            <div className="fd-nextup__actions">
              {!hasRunningSession && (
              <button
                type="button"
                className="fd-nextup__start"
                onClick={() => start("suggestion", suggestion.tagId, null)}
                disabled={startingKey != null}
              >
                <PlayGlyph />
                {startingKey === "suggestion" ? "Starting…" : "Start a session"}
              </button>
              )}
              <button type="button" className="fd-nextup__skip" onClick={() => onDismissSuggestion?.(suggestion.key)}>
                Dismiss
              </button>
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>

      {error && <div className="fd-inline-error">{error}</div>}

      {then.length > 0 && (
        <div className="fd-nextup__then">
          <button type="button" className="fd-nextup__then-toggle" onClick={() => setThenOpen((v) => !v)} aria-expanded={thenOpen}>
            {thenOpen ? "Hide the rest" : `${then.length} more after this, until ${formatTimeOfDay(plan.finishAt)}`}
          </button>
          {thenOpen && then.map((b) => (
            <div key={b.id} className="fd-nextup__then-row">
              <span className="fd-nextup__then-time">{formatTimeOfDay(b.start)}</span>
              <span className="fd-nextup__then-title">
                {b.title}
                <span className="fd-nextup__then-meta">
                  {b.minutes}m{b.partial ? " of it" : ""}
                  {b.inPeak ? `, in your ${windowName(peakWindow)}` : ""}
                </span>
              </span>
              {!hasRunningSession && (
              <button
                type="button"
                className="fd-nextup__then-start"
                aria-label={`Start ${b.title}`}
                onClick={() => {
                  if (b.entry) reportPick(b.entry);
                  start(b.id, b.tagId, b.taskId, b.startMinutes);
                }}
                disabled={startingKey != null}
              >
                <PlayGlyph />
              </button>
              )}
            </div>
          ))}
        </div>
      )}

      {warn && (
        <p className="fd-nextup__insight fd-nextup__insight--warn">
          <BulbIcon />
          <span>{insight.message}</span>
        </p>
      )}

      {onOpenDailyPlan && (
        <div className="fd-nextup__ritual">
          <button type="button" onClick={() => onOpenDailyPlan("morning")}>
            Plan my day
          </button>
          <span aria-hidden="true">·</span>
          <button type="button" onClick={() => onOpenDailyPlan("evening")}>
            Reflect on today
          </button>
        </div>
      )}
    </section>
  );
}
