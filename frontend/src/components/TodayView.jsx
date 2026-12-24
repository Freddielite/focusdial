import { useEffect, useState } from "react";
import { AnimatePresence } from "framer-motion";
import HeroCard from "./HeroCard.jsx";
import { takeAppAction, onAppActionPosted } from "../appActions.js";
import TimerPanel from "./TimerPanel.jsx";
import ManualEntryForm from "./ManualEntryForm.jsx";
import SessionLog from "./SessionLog.jsx";
import TasksWidget from "./TasksWidget.jsx";
import NextUpCard from "./NextUpCard.jsx";
import TodayTimeline from "./TodayTimeline.jsx";
import { GamePlanCard, useGamePlan, isoDay } from "./GamePlan.jsx";
import Sheet from "./Sheet.jsx";

// Today answers three questions, in order: how am I doing (hero), what
// am I doing (timer), what's next (one Next up card + tasks). Then a
// glance at today's sessions. The full session history used to sit at
// the bottom of this tab (search, four filters, ten rows per page) and
// made it about four and a half phone screens long; it now opens in a
// sheet from "All sessions".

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
  graceEnabled,
  tagVocabulary,
  userName,
  todaySessionCount,
  priorityRanking,
  suggestion,
  openSlots,
  onOpenDailyPlan,
  hasRunningSession,
  todaySessions = [],
  history = [],
  budgetsProgress = [],
  deadlinesProgress = [],
  busyBlocks = [],
  todaySeconds = 0,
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
  const [logOpen, setLogOpen] = useState(false);
  const [backfillOpen, setBackfillOpen] = useState(() => new URLSearchParams(window.location.search).get("log") === "1");
  // "Log session" from the launcher shortcut (appActions.js).
  useEffect(() => {
    const run = () => takeAppAction("log") && setBackfillOpen(true);
    run();
    return onAppActionPosted((type) => type === "log" && run());
  }, []);
  // The Game Plan: today's saved plan, and the notification tap (?plan=1)
  // that opens it.
  const gamePlan = useGamePlan(isoDay(new Date()));
  const [planFromLink, setPlanFromLink] = useState(() => new URLSearchParams(window.location.search).get("plan") === "1");
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (!params.has("plan")) return;
    params.delete("plan");
    window.history.replaceState({}, "", `${window.location.pathname}${params.toString() ? `?${params}` : ""}`);
  }, []);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (!params.has("log") && !params.has("logStart")) return;
    params.delete("log");
    params.delete("logStart");
    window.history.replaceState({}, "", `${window.location.pathname}${params.toString() ? `?${params}` : ""}`);
  }, []);
  return (
    <div className="fd-view fd-view--today">
      <HeroCard
        summary={summary}
        streakAtRisk={streakAtRisk}
        dailyGoalSeconds={dailyGoalSeconds}
        goalProjection={goalProjection}
        startTimeAnomaly={summary.startTimeAnomaly}
        graceEnabled={graceEnabled}
        userName={userName}
        todaySessionCount={todaySessionCount}
      />

      <div className="fd-today-grid">
        <div className="fd-today-grid__main">
          {/* Starting a session is the core action, so it sits right under
              the greeting. While a session runs this card shrinks to a
              compact "in focus" summary and the full-screen focus room
              (FocusRoom.jsx, opened by TimerPanel) takes over. */}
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
            peakHour={summary.bestHour?.seconds > 0 ? summary.bestHour.hour : null}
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

          <NextUpCard
            peakWindow={learned ? learned.peakWindow : profile?.peakWindow || null}
            weights={learned?.weights}
            onReaction={learned?.onReaction}
            ranked={priorityRanking.ranked}
            suggestion={suggestion}
            openSlots={openSlots}
            insight={insightOfTheDay}
            hasRunningSession={hasRunningSession}
            onSessionStarted={onSessionStarted}
            onDismissSuggestion={onDismissSuggestion}
            onOpenDailyPlan={onOpenDailyPlan}
          />
        </div>

        <div className="fd-today-grid__side">
          <TasksWidget tasks={tasks} tags={tags} tagEstimateStats={priorityRanking.tagEstimateStats} onDataChanged={onDataChanged} />
        </div>
      </div>

      <GamePlanCard
        gamePlan={gamePlan}
        todaySessions={todaySessions}
        hasRunningSession={hasRunningSession}
        onSessionStarted={onSessionStarted}
        startOpen={planFromLink}
        onStartOpenHandled={() => setPlanFromLink(false)}
        builderProps={{
          model: learned?.qualityModel || null,
          history,
          todaySessions,
          budgetsProgress,
          deadlinesProgress,
          busyBlocks,
          priorityRanking,
          dailyGoalSeconds,
          todaySeconds,
          activeStart: activeHoursStart,
          activeEnd: activeHoursEnd,
          lengthToday: learned?.lengthToday || null,
          sweetSpot: learned ? learned.sweetSpot : profile?.sweetSpot || null,
        }}
      />

      <TodayTimeline
        plan={gamePlan.plan?.blocks || []}
        model={learned?.qualityModel || null}
        history={history}
        sessions={todaySessions}
        tags={allTags}
        runningId={runningSessionId}
        activeStart={activeHoursStart}
        activeEnd={activeHoursEnd}
        onOpenLog={() => setLogOpen(true)}
      />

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
