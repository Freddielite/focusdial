import { useCallback, useEffect, useMemo, useState } from "react";
import { AnimatePresence } from "framer-motion";
import Sheet from "./Sheet.jsx";
import { useFocusForecast } from "./FocusForecast.jsx";
import { getPlan, savePlan, deletePlan, getPlans } from "../api.js";
import { startSession } from "../offline.js";
import { useDeviceName } from "../hooks/useDeviceName.js";
import { getPushStatus, enablePush } from "../push.js";
import { classifyTagType, estimateHintMinutes } from "../priorityEngine.js";
import { computeAvgDailyFocusSeconds } from "../analytics.js";
import { buildGamePlan, collectPlanItems, planSummary, isoDay, followThrough, capFactorFor, hourBonusFor, planInsight, planBlockMinutes, applyCarryOver, INTENSITY, DEFAULT_CAP_MINUTES } from "../gamePlan.js";

// Game Plan: today's focus blocks. gamePlan.js decides what goes where; the
// server (routes/plans.js) stores a locked plan and notifies at each block
// with the app closed. This file is the card on Today, the sheet where a
// plan is built and locked, and the hook that loads and saves it.

const timeText = (iso) => new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

export function useGamePlan(dayKey) {
  const [plan, setPlan] = useState(undefined); // undefined: loading, null: no plan today
  useEffect(() => {
    let alive = true;
    getPlan(dayKey)
      .then((r) => alive && setPlan(r.plan))
      .catch(() => alive && setPlan(null));
    return () => {
      alive = false;
    };
  }, [dayKey]);
  const save = useCallback(
    async (blocks, locked) => {
      const r = await savePlan(dayKey, blocks, locked);
      setPlan(r.plan);
      return r.plan;
    },
    [dayKey]
  );
  const clear = useCallback(async () => {
    await deletePlan(dayKey);
    setPlan(null);
  }, [dayKey]);
  return { plan, save, clear };
}

// The last four weeks of plans, read once a day: how much of them the person
// really did shapes today's plan (gamePlan.js followThrough).
function usePlanHistory(dayKey) {
  const [past, setPast] = useState([]);
  useEffect(() => {
    let alive = true;
    const day = new Date();
    const from = new Date(day.getFullYear(), day.getMonth(), day.getDate() - 28);
    const to = new Date(day.getFullYear(), day.getMonth(), day.getDate() - 1);
    getPlans(isoDay(from), isoDay(to))
      .then((r) => alive && setPast(r.plans || []))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [dayKey]);
  return past;
}

// Everything the planner needs, gathered from what Today already has.
function usePlanBuilder({ model, history, todaySessions, budgetsProgress, deadlinesProgress, busyBlocks, priorityRanking, dailyGoalSeconds, todaySeconds, activeStart, activeEnd, lengthToday, sweetSpot, pastPlans }) {
  const forecast = useFocusForecast({ model, history, sessions: todaySessions, startH: activeStart, endH: Math.max(activeEnd, activeStart + 6) });
  const allSessions = useMemo(() => [...history, ...todaySessions.filter((s) => s.ended_at)], [history, todaySessions]);
  const stats = useMemo(() => followThrough(pastPlans, allSessions, new Date()), [pastPlans, allSessions]);
  const build = useCallback(
    (intensity = "balanced") => {
      const now = new Date();
      const blockMinutes = planBlockMinutes({ sweetSpot, lengthToday, sessions: allSessions });
      const tagTypical = priorityRanking?.tagTypicalSeconds || new Map();
      const tagMinutes = new Map([...tagTypical].map(([id, v]) => [id, Math.round((v.medianSeconds || 0) / 60)]));
      const avgDaily = computeAvgDailyFocusSeconds(allSessions, now);
      const capMinutes = dailyGoalSeconds > 0 ? dailyGoalSeconds / 60 : avgDaily > 0 ? (avgDaily / 60) * 1.15 : DEFAULT_CAP_MINUTES;
      const collected = collectPlanItems({
        ranked: priorityRanking?.ranked || [],
        budgetsProgress,
        deadlinesProgress,
        estimateHint: (tagId, minutes) => (priorityRanking?.tagEstimateStats ? estimateHintMinutes(tagId, minutes, priorityRanking.tagEstimateStats) : null),
        tagMinutes,
        isDeepTag: (tagId) => classifyTagType(tagId, tagTypical) === "deep-work",
        now,
        blockMinutes,
      });
      // Yesterday's missed blocks, where they still make sense.
      const items = applyCarryOver(collected, pastPlans, allSessions, {
        openTaskIds: new Set((priorityRanking?.ranked || []).map((e) => e.task?.id)),
        now,
      });
      return {
        ...buildGamePlan({
          now,
          items,
          forecast: forecast.today,
          busyBlocks,
          activeStart,
          activeEnd,
          doneTodayMinutes: (todaySeconds || 0) / 60,
          capMinutes: Math.max(90, capMinutes),
          capFactor: capFactorFor(stats) * (INTENSITY[intensity] ?? 1),
          hourBonus: hourBonusFor(stats),
          blockMinutes,
        }),
        intensity,
        builtAt: now.getTime(),
      };
    },
    [forecast.today, allSessions, budgetsProgress, deadlinesProgress, busyBlocks, priorityRanking, dailyGoalSeconds, todaySeconds, activeStart, activeEnd, lengthToday, sweetSpot, stats, pastPlans]
  );
  return { build, stats };
}

const EMPTY_TEXT = {
  "goal-met": "You've already done a realistic day. Nothing more to plan.",
  "no-time": "There's no free time left in your active hours today.",
  "nothing-to-plan": "Nothing is behind or waiting in Next up. Add a task, budget or deadline and I can plan around it.",
};

function statusLabel(s) {
  return { done: "Done", now: "Now", next: "Next", missed: "Missed" }[s];
}

// ---- the card ---------------------------------------------------------

export function GamePlanCard({ gamePlan, builderProps, todaySessions, hasRunningSession = false, onSessionStarted, startOpen = false, onStartOpenHandled }) {
  const { plan, save, clear } = gamePlan;
  const pastPlans = usePlanHistory(isoDay(new Date()));
  const { build, stats } = usePlanBuilder({ ...builderProps, pastPlans });
  const insight = planInsight(stats);
  const [deviceName] = useDeviceName();
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");

  const openBuilder = useCallback(
    (intensity = "balanced") => {
      setNotice("");
      setDraft(build(intensity));
    },
    [build]
  );

  // Start the session for a planned block, for the length it was planned.
  async function startBlock(b) {
    setBusy(true);
    setNotice("");
    try {
      await startSession(b.tag_id || null, null, b.task_id || null, deviceName, b.minutes);
      window.dispatchEvent(new Event("fd-session-started-elsewhere"));
      onSessionStarted?.();
    } catch (err) {
      setNotice(err?.message || "Couldn't start the session.");
    } finally {
      setBusy(false);
    }
  }

  // A notification tap (?plan=1) opens the plan.
  useEffect(() => {
    if (!startOpen || plan === undefined) return;
    onStartOpenHandled?.();
    if (!plan) openBuilder();
  }, [startOpen, plan]); // eslint-disable-line react-hooks/exhaustive-deps

  const now = new Date();
  const summary = useMemo(() => (plan ? planSummary(plan.blocks, todaySessions, now) : null), [plan, todaySessions, now.getMinutes()]); // eslint-disable-line react-hooks/exhaustive-deps

  if (plan === undefined) return null;

  async function lock(blocks) {
    setBusy(true);
    setNotice("");
    try {
      // Ask for notification permission here, from the tap, if it isn't set up.
      let status = await getPushStatus().catch(() => "unsupported");
      if (status === "not-subscribed" || status === "default" || status === "prompt") {
        try {
          await enablePush();
          status = await getPushStatus().catch(() => status);
        } catch {
          // handled by the status check below
        }
      }
      await save(blocks, true);
      setDraft(null);
      setNotice(
        status === "denied" || status === "unsupported"
          ? "Plan locked, but notifications are blocked for FocusDial on this phone, so it can't alert you. Allow them in your phone's settings."
          : ""
      );
    } catch {
      setNotice("Couldn't save the plan. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function saveOnly(blocks) {
    setBusy(true);
    try {
      await save(blocks, false);
      setDraft(null);
    } catch {
      setNotice("Couldn't save the plan. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="fd-card fd-gp" aria-label="Game Plan">
      <div className="fd-gp__head">
        <h2 className="fd-gp__title">Game <em>Plan</em></h2>
        {summary && summary.total > 0 && (
          <span className="fd-gp__count">
            {summary.done} of {summary.total} done
          </span>
        )}
      </div>

      {!plan && (
        <>
          <p className="fd-gp__body">
            Fit today's work into your best hours, around your calendar, and get a notification when each block starts, even with the app closed.
          </p>
          {insight && <p className="fd-gp__insight">{insight}</p>}
          <button type="button" className="fd-btn fd-btn--start fd-gp__cta" onClick={() => openBuilder()}>
            Build my plan
          </button>
        </>
      )}

      {plan && (
        <>
          <ul className="fd-gp__list">
            {plan.blocks.map((b, i) => (
              <li key={b.id} className={`fd-gp__row fd-gp__row--${summary.statuses[i]}`}>
                <span className="fd-gp__time">
                  {timeText(b.start)}
                  <small>{b.minutes} min</small>
                </span>
                <span className="fd-gp__what">
                  <strong>{b.title}</strong>
                  <small>
                    {b.kind === "deep" ? "Deep" : "Light"}
                    {b.reason ? ` · ${b.reason}` : ""}
                  </small>
                </span>
                {(summary.statuses[i] === "now" || i === summary.statuses.indexOf("next")) && !hasRunningSession && new Date(b.start) - now < 45 * 60000 ? (
                  <button type="button" className="fd-btn fd-gp__start" disabled={busy} onClick={() => startBlock(b)}>
                    Start
                  </button>
                ) : (
                  <span className="fd-gp__status">{statusLabel(summary.statuses[i])}</span>
                )}
              </li>
            ))}
          </ul>
          {summary.total > 0 && summary.statuses.every((st) => st === "done" || st === "missed") && (
            <p className="fd-gp__fine">
              Day over: {summary.done} of {summary.total} blocks done{summary.missed ? `, ${summary.missed} missed` : ""}.
            </p>
          )}
          {insight && <p className="fd-gp__insight">{insight}</p>}
          <p className="fd-gp__fine">
            {plan.locked_at
              ? "Locked: you'll get a heads-up 10 minutes before each block and a notification when it starts."
              : "Not locked: no notifications yet."}
          </p>
          <div className="fd-gp__actions">
            {!plan.locked_at && (
              <button type="button" className="fd-btn fd-btn--start" disabled={busy} onClick={() => lock(plan.blocks)}>
                Lock and notify me
              </button>
            )}
            <button type="button" className="fd-link-btn" onClick={() => openBuilder()}>
              Rebuild
            </button>
            <button type="button" className="fd-link-btn" disabled={busy} onClick={() => clear().catch(() => setNotice("Couldn't clear the plan."))}>
              Clear
            </button>
          </div>
        </>
      )}
      {notice && (
        <p className="fd-gp__note" role="status">
          {notice}
        </p>
      )}

      <AnimatePresence>
        {draft && <GamePlanSheet draft={draft} setDraft={setDraft} busy={busy} insight={insight} onClose={() => setDraft(null)} onLock={lock} onSave={saveOnly} onRebuild={openBuilder} />}
      </AnimatePresence>
    </section>
  );
}

// ---- the sheet where a plan is reviewed and locked ---------------------

const LEVELS = [
  ["light", "Lighter"],
  ["balanced", "Balanced"],
  ["full", "Fuller"],
];

function GamePlanSheet({ draft, setDraft, busy, insight, onClose, onLock, onSave, onRebuild }) {
  const blocks = draft.blocks;
  return (
    <Sheet onClose={onClose} className="fd-gp-sheet" labelledBy="fd-gp-title">
      <h2 id="fd-gp-title" className="fd-welcome__title">Your Game Plan</h2>

      <div className="fd-gp__level" role="group" aria-label="How full should today be?">
        <span className="fd-gp__level-label">How full should today be?</span>
        <div className="fd-gp__level-row">
          {LEVELS.map(([key, label]) => (
            <button key={key} type="button" className={`fd-gp__level-btn ${draft.intensity === key ? "is-on" : ""}`} aria-pressed={draft.intensity === key} onClick={() => onRebuild(key)}>
              {label}
            </button>
          ))}
        </div>
      </div>

      {blocks.length === 0 ? (
        <p className="fd-welcome__body">{EMPTY_TEXT[draft.reason] || EMPTY_TEXT["no-time"]}</p>
      ) : (
        <>
          <p className="fd-welcome__body">
            Hard work goes in your best hours, light work where your focus dips, and nothing overlaps your calendar. {draft.plannedMinutes} minutes planned.
          </p>
          {insight && <p className="fd-gp__insight">{insight}</p>}
          <ul className="fd-gp__list">
            {blocks.map((b) => (
              <li key={b.id} className="fd-gp__row">
                <span className="fd-gp__time">
                  {timeText(b.start)}
                  <small>{b.minutes} min</small>
                </span>
                <span className="fd-gp__what">
                  <strong>{b.title}</strong>
                  <small>
                    {b.kind === "deep" ? "Deep" : "Light"}
                    {b.reason ? ` · ${b.reason}` : ""}
                  </small>
                </span>
                <button
                  type="button"
                  className="fd-gp__remove"
                  aria-label={`Remove ${b.title} at ${timeText(b.start)}`}
                  onClick={() => setDraft({ ...draft, blocks: blocks.filter((x) => x.id !== b.id) })}
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
          {draft.unplaced.length > 0 && (
            <p className="fd-gp__fine">Didn't fit today: {draft.unplaced.map((u) => `${u.title} (${u.minutes} min)`).join(", ")}.</p>
          )}
        </>
      )}

      <div className="fd-gp__actions-stack">
        {blocks.length > 0 && (
          <>
            <button type="button" className="fd-btn fd-btn--start" disabled={busy} onClick={() => onLock(blocks)}>
              {busy ? "Saving..." : "Lock and notify me"}
            </button>
            <p className="fd-gp__fine">Locking sets a notification 10 minutes before each block and when it starts, with the app closed.</p>
            <button type="button" className="fd-btn fd-gp__secondary" disabled={busy} onClick={() => onSave(blocks)}>
              Save without notifications
            </button>
          </>
        )}
        <button type="button" className="fd-link-btn fd-gp__close" onClick={onClose}>
          Close
        </button>
      </div>
    </Sheet>
  );
}

export { isoDay };
