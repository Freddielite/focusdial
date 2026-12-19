import { useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { postLearningEvent } from "../api.js";
import { startSession } from "../offline.js";
import { useDeviceName } from "../hooks/useDeviceName.js";
import { spring, haptic } from "../motion.js";
import { PRIORITY_WEIGHTS } from "../priorityWeights.js";
import { hourLabel } from "../profile.js";
import Collapse from "./Collapse.jsx";

// One answer to "what should I do now?". Replaces four cards that used
// to stack up on Today and compete for attention: Do this next
// (PriorityCard), the unscheduled Suggestion, Open slots, and the
// Insight of the day. The same engines feed it (priorityEngine.js,
// analytics.js); only the presentation is merged:
//
//   - the top-ranked task, with its reason and one Start button
//     (or, with no tasks, the tag suggestion)
//   - "then" - the next couple of tasks, sized to the open slots left
//   - one quiet line for the day's insight
//   - Plan my day / Reflect links for the daily ritual
//
// "Not this one" cycles through the ranking like PriorityCard did.

const MAX_THEN = 2;

// Plain-language names for the ranking's factors (priorityEngine.js),
// for "Why this?". Only factors that pushed this task up are shown.
const FACTOR_TEXT = {
  urgency: () => "Due soon",
  staleness: () => "Untouched for a while",
  categoryBalance: (t) => `${t.tag_name || "This tag"} has been neglected lately`,
  effortFit: () => "Fits the time this kind of task usually takes",
  energyFit: () => "You usually do this kind of work at this hour",
  predictedQuality: () => "Sessions like this tend to go well for you now",
  peakFit: (_t, peak) => (peak ? `It's your peak focus window (${hourLabel(peak.startHour)}–${hourLabel(peak.endHour)})` : "Good time for this kind of work"),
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

export default function NextUpCard({
  ranked = [],
  suggestion = null,
  openSlots = null,
  insight = null,
  hasRunningSession,
  onSessionStarted,
  onDismissSuggestion,
  onOpenDailyPlan,
  peakWindow = null,
  // This person's learned factor weights (learning.js), and a callback
  // with the updated learning state after a reaction is recorded.
  weights = PRIORITY_WEIGHTS,
  onReaction,
}) {
  const [whyOpen, setWhyOpen] = useState(false);
  const [deviceName] = useDeviceName();
  const [skip, setSkip] = useState(0);
  const [startingKey, setStartingKey] = useState(null);
  const [error, setError] = useState("");

  const order = useMemo(() => {
    if (ranked.length === 0) return [];
    const k = skip % ranked.length;
    return [...ranked.slice(k), ...ranked.slice(0, k)];
  }, [ranked, skip]);
  const current = order[0] || null;
  // How many more fit today: open slots minus the one you're about to do.
  const thenCount = openSlots ? Math.max(0, Math.min(MAX_THEN, openSlots.count - 1)) : Math.min(MAX_THEN, order.length - 1);
  const then = order.slice(1, 1 + thenCount);

  if (!current && !suggestion && !insight) return null;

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
    setSkip((n) => n + 1);
  }

  async function start(key, tagId, taskId) {
    setError("");
    setStartingKey(key);
    haptic("medium");
    try {
      await startSession(tagId || null, null, taskId || null, deviceName);
      window.dispatchEvent(new Event("fd-session-started-elsewhere"));
      onSessionStarted?.();
    } catch (err) {
      setError(err.message || "Couldn't start a session.");
    } finally {
      setStartingKey(null);
    }
  }

  const warn = insight?.tone === "warning";
  const slotText =
    openSlots && openSlots.count > 0 ? `${openSlots.count} slot${openSlots.count === 1 ? "" : "s"} left today` : null;

  return (
    <section className="fd-card fd-nextup" aria-label="Next up">
      <div className="fd-nextup__head">
        <span className="fd-eyebrow">Next up</span>
        {slotText && <span className="fd-nextup__slots">{slotText}</span>}
      </div>

      <AnimatePresence mode="popLayout" initial={false}>
        {current ? (
          <motion.div
            key={`task-${current.task.id}`}
            className="fd-nextup__main"
            initial={{ opacity: 0, x: 16 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -16 }}
            transition={spring.smooth}
          >
            <h2 className="fd-nextup__title">{current.task.title}</h2>
            <p className="fd-nextup__reason">{current.reason}</p>
            <div className="fd-nextup__actions">
              <button
                type="button"
                className="fd-nextup__start"
                onClick={() => {
                  reportPick(current);
                  start(`task-${current.task.id}`, current.task.tag_id, current.task.id);
                }}
                disabled={startingKey != null || hasRunningSession}
                title={hasRunningSession ? "A session is already running" : undefined}
              >
                <PlayGlyph />
                {startingKey === `task-${current.task.id}` ? "Starting…" : "Start"}
              </button>
              {ranked.length > 1 && (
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
        ) : suggestion ? (
          <motion.div key="suggestion" className="fd-nextup__main" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <p className="fd-nextup__title fd-nextup__title--sm">{suggestion.reason}</p>
            <div className="fd-nextup__actions">
              <button
                type="button"
                className="fd-nextup__start"
                onClick={() => start("suggestion", suggestion.tagId, null)}
                disabled={startingKey != null || hasRunningSession}
              >
                <PlayGlyph />
                {startingKey === "suggestion" ? "Starting…" : "Start a session"}
              </button>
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
          <span className="fd-nextup__then-label">Then</span>
          {then.map((entry) => (
            <div key={entry.task.id} className="fd-nextup__then-row">
              <span className="fd-nextup__then-title">{entry.task.title}</span>
              <button
                type="button"
                className="fd-nextup__then-start"
                aria-label={`Start ${entry.task.title}`}
                onClick={() => {
                  reportPick(entry);
                  start(`task-${entry.task.id}`, entry.task.tag_id, entry.task.id);
                }}
                disabled={startingKey != null || hasRunningSession}
              >
                <PlayGlyph />
              </button>
            </div>
          ))}
        </div>
      )}

      {insight && (
        <p className={`fd-nextup__insight ${warn ? "fd-nextup__insight--warn" : ""}`}>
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
