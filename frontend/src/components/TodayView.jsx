import HeroCard from "./HeroCard.jsx";
import InsightCard from "./InsightCard.jsx";
import TimerPanel from "./TimerPanel.jsx";
import ManualEntryForm from "./ManualEntryForm.jsx";
import SessionLog from "./SessionLog.jsx";
import TasksWidget from "./TasksWidget.jsx";
import PriorityCard from "./PriorityCard.jsx";
import SuggestionCard from "./SuggestionCard.jsx";
import OpenSlotsCard from "./OpenSlotsCard.jsx";
import { useEffect, useState } from "react";

// Same hand-drawn feather-style icon convention as NotificationBell.jsx/
// InsightCard.jsx (stroke=currentColor, no fill) rather than an icon
// library - sun for the morning plan, moon for the evening reflection,
// same pairing as the dark-mode toggle already uses elsewhere in the app.
function SunIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
    </svg>
  );
}

function MoonIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M21 12.79A9 9 0 1 1 11.21 3a7 7 0 0 0 9.79 9.79Z" />
    </svg>
  );
}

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
  onRunningChange,
  onSessionCompleted,
  onSessionCreated,
  onSessionStarted,
  onDismissSuggestion,
  onSessionDeleted,
  onDataChanged,
}) {
  // "Forgot to log?" notifications open the app at /?tab=today&log=1 -
  // start with the manual-entry form open. The form reads logStart itself
  // on its first render; both are removed from the address afterwards so a
  // refresh doesn't reopen it.
  const [backfillOpen, setBackfillOpen] = useState(() => new URLSearchParams(window.location.search).get("log") === "1");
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

          {/* Priority engine, Feature 1 ("Do this next") and Feature 6
              (the unscheduled suggestion). The suggestion only ever
              appears when PriorityCard isn't confident about something
              (see computeUnscheduledSuggestion's gate), so they don't
              compete. */}
          {priorityRanking.ranked.length > 0 && (
            <PriorityCard
              ranked={priorityRanking.ranked}
              hasRunningSession={hasRunningSession}
              onSessionStarted={onSessionStarted}
            />
          )}
          {suggestion && (
            <SuggestionCard
              suggestion={suggestion}
              hasRunningSession={hasRunningSession}
              onSessionStarted={onSessionStarted}
              onDismiss={onDismissSuggestion}
            />
          )}
        </div>

        <div className="fd-today-grid__side">
          <TasksWidget tasks={tasks} tags={tags} tagEstimateStats={priorityRanking.tagEstimateStats} onDataChanged={onDataChanged} />
        </div>
      </div>

      <InsightCard insight={insightOfTheDay} />

      {onOpenDailyPlan && (
        <div className="fd-daily-ritual-cards">
          <button type="button" className="fd-daily-ritual-card" onClick={() => onOpenDailyPlan("morning")}>
            <span className="fd-daily-ritual-card__icon">
              <SunIcon />
            </span>
            <span className="fd-daily-ritual-card__label">Plan my day</span>
          </button>
          <button type="button" className="fd-daily-ritual-card" onClick={() => onOpenDailyPlan("evening")}>
            <span className="fd-daily-ritual-card__icon">
              <MoonIcon />
            </span>
            <span className="fd-daily-ritual-card__label">Reflect on today</span>
          </button>
        </div>
      )}

      <OpenSlotsCard
        openSlots={openSlots}
        ranked={priorityRanking.ranked}
        hasRunningSession={hasRunningSession}
        onSessionStarted={onSessionStarted}
      />

      <SessionLog
        sessionsVersion={sessionsVersion}
        tags={allTags}
        tasks={tasks}
        onSessionDeleted={onSessionDeleted}
        onSessionUpdated={onDataChanged}
      />
    </div>
  );
}
