import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence } from "framer-motion";
import HeroCard from "./HeroCard.jsx";
import { takeAppAction, onAppActionPosted } from "../appActions.js";
import TimerPanel from "./TimerPanel.jsx";
import ManualEntryForm from "./ManualEntryForm.jsx";
import SessionLog from "./SessionLog.jsx";
import TasksWidget from "./TasksWidget.jsx";
import NextUpCard from "./NextUpCard.jsx";
import TodayTimeline from "./TodayTimeline.jsx";
import DayDial from "./DayDial.jsx";
import { BrainMore, BrainOffer, BrainStatus } from "./BrainCard.jsx";
import Fold from "./Fold.jsx";
import { rangeText } from "../oddsText.js";
import CheckinCard from "./CheckinCard.jsx";
import TodayOdds from "./TodayOdds.jsx";
import { mergeWish } from "../tellBrain.js";
import ComebackCard, { quietDaysNow } from "./ComebackCard.jsx";
import { startSession } from "../offline.js";
import { nextMove } from "../nextMove.js";
import { postLearningEvent, postNextMove } from "../api.js";
import { useDeviceName } from "../hooks/useDeviceName.js";
import { useToast } from "./Toast.jsx";
import { haptic } from "../motion.js";
import { windowName } from "../format.js";
import Sheet from "./Sheet.jsx";

// Today answers, in order: what should I do now (NextUpCard.jsx, with the
// brain's target on it), how is my day going (the day dial), what else is there
// (tasks, "Start something else"), and, folded away, everything that explains it
// (the odds, the week, today's sessions and hours). They all follow one plan
// (dayPlan.js), so they can't suggest different things. Before adding a card
// here, see whether it belongs in the fold. The full session history used to sit at
// the bottom of this tab (search, four filters, ten rows per page) and
// made it about four and a half phone screens long; it now opens in a
// sheet from "All sessions".

const PAUSE_KEEPS_MS = 6 * 3600000;

export default function TodayView({
  tags,
  allTags,
  summary,
  streakAtRisk,
  sessionsVersion,
  tasks,
  insightOfTheDay,
  dailyGoalSeconds,
  goalProjection,
  odds = null,
  weekOdds = null,
  whyYesterday = null,
  graceEnabled,
  tagVocabulary,
  userName,
  todaySessionCount,
  priorityRanking,
  suggestion,
  planInputs,
  planFor,
  checkin = null,
  brain = null,
  brainInCharge = false,
  brainActions,
  getSessionImpact,
  getStopNote,
  workLog = null,
  onPlanShown,
  planSaved = false,
  reminders = [],
  onReminderCreated,
  onOpenDailyPlan,
  hasRunningSession,
  todaySessions = [],
  history = [],
  runningSessionId = null,
  runningSession = null,
  profile = null,
  learned = null,
  activeHoursStart = 9,
  activeHoursEnd = 21,
  onRunningChange,
  onSessionCompleted,
  onSessionCreated,
  onSessionStarted,
  onDismissSuggestion,
  onSessionDeleted,
  onSessionUpdated,
  onDataChanged,
}) {
  // "Forgot to log?" notifications open the app at /?tab=today&log=1 -
  // start with the manual-entry form open. The form reads logStart itself
  // on its first render; both are removed from the address afterwards so a
  // refresh doesn't reopen it.
  const [sessionSlot, setSessionSlot] = useState(null);
  const [logOpen, setLogOpen] = useState(false);
  const [startOpen, setStartOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [timerNeedsYou, setTimerNeedsYou] = useState(false);
  const [backfillOpen, setBackfillOpen] = useState(() => new URLSearchParams(window.location.search).get("log") === "1");
  // "Log session" from the launcher shortcut (appActions.js).
  useEffect(() => {
    const run = () => takeAppAction("log") && setBackfillOpen(true);
    run();
    return onAppActionPosted((type) => type === "log" && run());
  }, []);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (!params.has("log") && !params.has("logStart")) return;
    params.delete("log");
    params.delete("logStart");
    window.history.replaceState({}, "", `${window.location.pathname}${params.toString() ? `?${params}` : ""}`);
  }, []);

  // "Not this one" rotates the ranking; the plan, the dial and the Start
  // card all follow the rotated order.
  const [skip, setSkip] = useState(0);
  const order = useMemo(() => {
    const r = priorityRanking.ranked;
    const k = r.length ? skip % r.length : 0;
    if (k > 0 || !brainInCharge) return [...r.slice(k), ...r.slice(0, k)];
    // The brain's next task leads, so Next up and the plan name the same one.
    const lead = planFor(r).blocks.find((b) => b.entry)?.entry;
    return lead ? [lead, ...r.filter((e) => e !== lead)] : r;
  }, [priorityRanking.ranked, skip, brainInCharge, planFor]);
  // "Not this one" is a wish of your own: the plan is worked out around it.
  const plan = useMemo(() => planFor(order, { own: skip > 0 }), [planFor, order, skip]);
  // Keep the first plan of the day once it's been on screen for a while, so
  // the evening review has something to compare with (App.jsx rememberPlan).
  const planRef = useRef(plan);
  planRef.current = plan;
  const canKeep = !planSaved && plan.blocks.length > 0;
  useEffect(() => {
    if (!canKeep) return undefined;
    const t = setTimeout(() => document.visibilityState === "visible" && onPlanShown?.(planRef.current.blocks), 12000);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canKeep]);
  const first = plan.blocks[0] || null;
  const next = order[0]
    ? { title: order[0].task.title, tagId: order[0].task.tag_id || null, minutes: plan.sizes.get(order[0].task.id) || null }
    : first
      ? { title: first.title, tagId: first.tagId, minutes: first.startMinutes || null }
      : suggestion
        ? { title: null, tagId: suggestion.tagId, minutes: null }
        : null;

  // "I want to work on Dev today", and no Dev task is open: the time set aside
  // for it is the thing to do now, not the top task.
  const lead = plan.blocks[0];
  const askedFor = !hasRunningSession && plan.byBrain && lead && !lead.taskId && mergeWish(brain?.today?.rules, brain?.today?.wish)?.focus?.id === lead.tagId;

  // "What next?" on the wrap-up screen, only while the brain runs the day.
  // taskStays: the session's task isn't finished, so one more goes on with it.
  const brainRuns = brainInCharge && brain?.today && !brain.today.paused;
  const getNextMove = ({ session, elapsed, dip, taskStays }) => {
    if (!brainRuns) return null;
    const block = plan.blocks.find((b) => b.taskId && b.taskId !== session.task_id) || null;
    const size = Math.round((plan.blocks[0]?.minutes || session.planned_minutes || 45) / 5) * 5;
    const tag = allTags.find((t) => t.id === session.tag_id);
    const stays = taskStays ? tasks.find((t) => t.id === session.task_id) : null;
    const goal = mergeWish(brain.today.rules, brain.today.wish)?.minutes ? brain.today.target * 60 : Math.min(brain.today.target * 60, dailyGoalSeconds || Infinity);
    const reached = Boolean(brain.today.reached) || summary.todaySeconds >= goal * 0.95;
    const next = stays
      ? { title: stays.title, tagId: session.tag_id, taskId: stays.id, minutes: size }
      : block
        ? { title: block.title, tagId: block.tagId, taskId: block.taskId, minutes: block.minutes }
        : { title: tag?.name || "Focus", tagId: session.tag_id || null, taskId: null, minutes: size };
    return { ...nextMove({ taps: brain.taps || [], reached, dip, elapsedSeconds: elapsed, next }), reached };
  };
  const onNextMove = (session, move, choice) => postNextMove({ session_id: String(session.id), choice, offered: move.pick, reached: move.reached }).catch(() => {});

  // Everything drawn on the dial: today's sessions plus the part of a late
  // one that ran past midnight.
  const segments = useMemo(() => {
    const start = new Date(planInputs.now);
    start.setHours(0, 0, 0, 0);
    const late = history.filter((s) => s.ended_at && new Date(s.started_at) < start && new Date(s.ended_at) > start);
    return [...late, ...todaySessions];
  }, [history, todaySessions, planInputs.now]);

  // Paused: the newest session was ended by Pause, not long ago. Starting
  // anything else makes that one the newest, which clears this by itself.
  const last = history[history.length - 1];
  const paused =
    !hasRunningSession && last?.paused_at && planInputs.now.getTime() - new Date(last.paused_at).getTime() < PAUSE_KEEPS_MS ? last : null;

  const [deviceName] = useDeviceName();
  const toast = useToast();
  const [startingId, setStartingId] = useState(null);
  async function startBlock(block) {
    if (startingId) return;
    setStartingId(block.id);
    haptic("medium");
    if (block.entry) {
      // Same lesson for the ranking as picking it in Next up.
      const others = order.filter((e) => e !== block.entry).slice(0, 4).map((e) => e.scores);
      if (others.length)
        postLearningEvent({ kind: "nextup_pick", chosen: block.entry.scores, others })
          .then((st) => st && learned?.onReaction?.(st))
          .catch(() => {});
    }
    try {
      await startSession(block.tagId, null, block.taskId, deviceName, block.startMinutes);
      window.dispatchEvent(new Event("fd-session-started-elsewhere"));
      onSessionStarted?.();
    } catch (err) {
      toast({ title: "Couldn't start that", body: err.message, tone: "danger" });
    } finally {
      setStartingId(null);
    }
  }
  // Back after a few quiet days, often from the reminder: the two things worth
  // doing, right at the top.
  const quiet = hasRunningSession ? 0 : quietDaysNow(history, planInputs.now);
  const bestHours = learned ? learned.peakWindow : profile?.peakWindow || null;

  // The Start card is for anything else, so it waits behind one tap. It's always
  // there (the running session and the focus room are drawn by it), and shows by
  // itself when there's nothing to suggest, something paused, a break, or a session on another device.
  const showStart = startOpen || backfillOpen || !!paused || timerNeedsYou || !next;
  const likely = odds ? rangeText(odds).text : null;
  const moreSummary = [
    todaySessions.length > 0 ? `${todaySessions.length} session${todaySessions.length === 1 ? "" : "s"}` : null,
    likely ? `likely ${likely} today` : null,
  ]
    .filter(Boolean)
    .join(", ");
  return (
    <div className="fd-view fd-view--today">
      <HeroCard summary={summary} startTimeAnomaly={summary.startTimeAnomaly} userName={userName} />

      {quiet >= 2 && todaySessions.length === 0 && !backfillOpen && (
        <ComebackCard
          days={quiet}
          busy={!!startingId}
          onStart={() => startBlock({ id: "comeback", tagId: next?.tagId || last?.tag_id || null, taskId: null, startMinutes: 25 })}
          onLog={() => {
            setBackfillOpen(true);
            setTimeout(() => document.querySelector(".fd-page:not(.fd-page--side) .fd-manual-form")?.scrollIntoView({ behavior: "smooth", block: "center" }), 350);
          }}
        />
      )}
      {checkin && !hasRunningSession && <CheckinCard entry={checkin.entry} now={planInputs.now} onSave={checkin.onSave} />}

      {/* One thing to do. While a session runs that's the session, which the dial
          card holds, so the dial goes first then (dial.css). */}
      <div className={`fd-today-top ${hasRunningSession ? "is-running" : ""}`}>
        <NextUpCard
          status={brain?.on ? <BrainStatus brain={brain} doneSeconds={summary.todaySeconds} running={hasRunningSession} now={planInputs.now} actions={brainActions} tags={allTags} tasks={tasks} startHour={planInputs.dayStartHour} history={history} peakWindow={bestHours} /> : null}
          peakWindow={bestHours}
          weights={learned?.weights}
          onReaction={learned?.onReaction}
          order={askedFor ? [] : order}
          onSkip={() => setSkip((n) => n + 1)}
          plan={plan}
          suggestion={suggestion}
          insight={insightOfTheDay}
          hasRunningSession={hasRunningSession}
          runningTaskId={runningSession?.task_id || null}
          onSessionStarted={onSessionStarted}
          onDismissSuggestion={onDismissSuggestion}
          onOpenDailyPlan={onOpenDailyPlan}
        />
        <DayDial
          sessionSlot={setSessionSlot}
          segments={segments}
          tags={allTags}
          plan={plan}
          busyBlocks={planInputs.busyBlocks}
          peakWindow={bestHours}
          todaySeconds={summary.todaySeconds}
          weekSeconds={summary.weekSeconds}
          streakDays={summary.streakDays}
          streakAtRisk={streakAtRisk}
          graceEnabled={graceEnabled}
          graceAvailable={summary.streakGraceAvailable}
          dailyGoalSeconds={dailyGoalSeconds}
          goalProjection={goalProjection}
          running={runningSession}
          stopAfter={learned?.stopPoint?.after ?? null}
          onStartBlock={startBlock}
          startingId={startingId}
        />
      </div>

      <div className={`fd-today-grid ${next ? "" : "start-first"}`}>
        <div className="fd-today-grid__main">
          <TasksWidget tasks={tasks} tags={tags} tagEstimateStats={priorityRanking.tagEstimateStats} tagVocabulary={tagVocabulary} workLog={workLog} onDataChanged={onDataChanged} />
        </div>
        <div className="fd-today-grid__side">
          {!showStart && !hasRunningSession && (
            <button type="button" className="fd-start-else" onClick={() => setStartOpen(true)}>
              Start something else
            </button>
          )}
          <div className={`fd-start-panel ${showStart ? "" : "is-closed"}`}>
            <TimerPanel
              tags={tags}
              tasks={tasks}
              hourlyTagSuggestions={summary.hourlyTagSuggestions}
              tagVocabulary={tagVocabulary}
              onSessionCompleted={onSessionCompleted}
              onDataChanged={onDataChanged}
              onRunningChange={onRunningChange}
              todaySeconds={summary.todaySeconds}
              todaySessionCount={todaySessionCount}
              peakHour={bestHours?.startHour ?? null}
              peakLabel={windowName(bestHours)}
              next={next}
              getSessionImpact={getSessionImpact}
              getStopNote={getStopNote}
              getNextMove={getNextMove}
              onNextMove={onNextMove}
              distractions={learned?.distractions || null}
              paused={paused}
              slot={sessionSlot}
              onSessionUpdated={onSessionUpdated}
              onAttention={setTimerNeedsYou}
            onToggleBackfill={() => setBackfillOpen((v) => !v)}
              initialRunning={runningSession}
              sweetSpot={learned ? learned.sweetSpot : profile?.sweetSpot || null}
              lengthToday={learned?.lengthToday || null}
            />
            <ManualEntryForm
              tags={tags}
              tasks={tasks}
              onSessionCreated={onSessionCreated}
              onDataChanged={onDataChanged}
              open={backfillOpen}
              onOpenChange={setBackfillOpen}
              hideTrigger
            />
          </div>
        </div>
      </div>

      <Fold title="More about today" summary={moreSummary || "Your sessions, your hours and the week"} open={moreOpen} onToggle={() => setMoreOpen((v) => !v)}>
        <BrainMore brain={brain} corrections={learned?.corrections} actions={brainActions} />
        <TodayOdds odds={odds} week={weekOdds} why={whyYesterday} />
        {insightOfTheDay && insightOfTheDay.tone !== "warning" && <p className="fd-card fd-today-insight">{insightOfTheDay.message}</p>}
        <TodayTimeline
          model={learned?.qualityModel || null}
          reminders={reminders}
          onReminderCreated={onReminderCreated}
          peakWindow={bestHours}
          history={history}
          sessions={todaySessions}
          tags={allTags}
          runningId={runningSessionId}
          activeStart={activeHoursStart}
          activeEnd={activeHoursEnd}
          onOpenLog={() => setLogOpen(true)}
        />
      </Fold>

      {brain && !brain.on && <BrainOffer actions={brainActions} />}

      <AnimatePresence>
        {logOpen && (
          <Sheet onClose={() => setLogOpen(false)} className="fd-log-sheet" labelledBy="fd-log-sheet-title">
            <SessionLog
              sessionsVersion={sessionsVersion}
              tags={allTags}
              tasks={tasks}
              onSessionDeleted={onSessionDeleted}
              onSessionUpdated={onSessionUpdated ?? onDataChanged}
              titleId="fd-log-sheet-title"
            />
          </Sheet>
        )}
      </AnimatePresence>
    </div>
  );
}
