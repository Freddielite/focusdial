import { formatDuration } from "../format.js";

// The Today headline: a large serif greeting, one plain sentence about
// how today is going, then three pills (streak / this week / all time).
// Daily goal, the evening goal projection, the late-start note and the
// streak-grace shield all still live here, just quieter than the old
// balance-card layout.

function timeOfDayGreeting(hour) {
  if (hour < 5) return "Still up";
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

function FlameIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 2c.6 3.2-1 5-2.6 6.8C7.8 10.6 6 12.6 6 15.5A6 6 0 0 0 12 22a6 6 0 0 0 6-6.2c0-2.7-1.4-4.6-2.6-6-.3 1.6-1 2.7-2.2 3.2.4-3.9-.2-7.6-1.2-11Z" />
    </svg>
  );
}

function sessionsWord(n) {
  return n === 1 ? "1 session" : `${n} sessions`;
}

function clock(minuteOfDay) {
  const d = new Date();
  d.setHours(Math.floor(minuteOfDay / 60), Math.round(minuteOfDay % 60), 0, 0);
  return d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

export default function HeroCard({
  summary,
  streakAtRisk,
  dailyGoalSeconds,
  goalProjection,
  startTimeAnomaly,
  graceEnabled,
  userName,
  todaySessionCount = 0,
}) {
  const greeting = timeOfDayGreeting(new Date().getHours());
  const isQuestion = greeting === "Still up";
  const hasGoal = dailyGoalSeconds != null && dailyGoalSeconds > 0;
  const goalPct = hasGoal ? Math.min(1, summary.todaySeconds / dailyGoalSeconds) : 0;
  const goalMet = hasGoal && summary.todaySeconds >= dailyGoalSeconds;
  const showGraceNote = graceEnabled && summary.streakDays > 0;

  return (
    <section className="fd-hero">
      <h1 className="fd-hero__greeting">
        {greeting}
        {userName ? "," : isQuestion ? "?" : "."}
        {userName && (
          <>
            <br />
            <em>
              {userName}
              {isQuestion ? "?" : "."}
            </em>
          </>
        )}
      </h1>

      <p className="fd-hero__summary">
        {summary.todaySeconds > 0 ? (
          <>
            You&rsquo;ve done <strong>{formatDuration(summary.todaySeconds)}</strong> of deep work across{" "}
            {sessionsWord(Math.max(todaySessionCount, 1))} today.
          </>
        ) : summary.streakDays > 0 ? (
          <>Nothing logged yet today. One session keeps your streak going.</>
        ) : (
          <>Nothing logged yet today. A short session is a fine place to start.</>
        )}
      </p>

      {startTimeAnomaly && (
        <p className="fd-hero__note">
          Later start than usual: first session at {clock(startTimeAnomaly.todayStartMinute)}, you usually begin around{" "}
          {clock(startTimeAnomaly.avgStartMinute)}.
        </p>
      )}

      <div className="fd-hero__pills">
        {summary.streakDays > 0 && (
          <span className={`fd-pill fd-pill--streak ${streakAtRisk ? "fd-pill--risk" : ""}`}>
            <FlameIcon />
            {summary.streakDays}-day streak{streakAtRisk ? " at risk" : ""}
            {showGraceNote && (
              <span
                className={`fd-pill__grace ${summary.streakGraceAvailable ? "" : "fd-pill__grace--used"}`}
                title={
                  summary.streakGraceAvailable
                    ? "This week's protected miss hasn't been used yet"
                    : "This week's protected miss has already been used"
                }
              >
                {summary.streakGraceAvailable ? "🛡" : "🛡︎"}
              </span>
            )}
          </span>
        )}
        <span className="fd-pill">{formatDuration(summary.weekSeconds)} this week</span>
        <span className="fd-pill">{formatDuration(summary.allTimeSeconds)} all time</span>
      </div>

      {hasGoal && (
        <div className="fd-hero__goal">
          <div className="fd-hero__goal-track">
            <div
              className={`fd-hero__goal-fill ${goalMet ? "fd-hero__goal-fill--met" : ""}`}
              style={{ width: `${goalPct * 100}%` }}
            />
          </div>
          <span className="fd-hero__goal-label">
            {goalMet ? "Daily goal met · " : ""}
            {formatDuration(summary.todaySeconds)} of {formatDuration(dailyGoalSeconds)}
            {goalProjection &&
              (goalProjection.onPace
                ? " · on pace"
                : ` · ${formatDuration(goalProjection.remainingSeconds)} more to catch up`)}
          </span>
        </div>
      )}
    </section>
  );
}
