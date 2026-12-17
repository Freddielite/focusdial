import { useEffect, useRef, useState } from "react";
import { animate } from "framer-motion";
import { formatDuration } from "../format.js";
import { prefersReducedMotion } from "../motion.js";

// The big numbers count up from zero once per app launch (not on every
// return to the Today tab - replaying on each tab switch reads as a
// website scroll-reveal; see HANDOVER "Entrance animations").
let countedUp = false;
let countUpTimer = null;
function markCountUpStarted() {
  // The intro count-up lasts ~1.1s; after that every change is instant,
  // whether or not an individual animation happened to finish.
  if (!countUpTimer) countUpTimer = setTimeout(() => (countedUp = true), 1200);
}

function useCountUp(target) {
  const [value, setValue] = useState(() => (countedUp || prefersReducedMotion() ? target : 0));
  // Where the number currently is, so a target that changes mid-count
  // (today's total ticks live while a session runs) continues from here
  // instead of restarting from zero.
  const current = useRef(value);
  useEffect(() => {
    if (countedUp || prefersReducedMotion()) {
      current.current = target;
      setValue(target);
      return undefined;
    }
    markCountUpStarted();
    const controls = animate(current.current, target, {
      duration: 1.1,
      ease: [0.16, 1, 0.3, 1],
      onUpdate: (v) => {
        current.current = v;
        setValue(v);
      },
    });
    return () => controls.stop();
  }, [target]);
  return value;
}

// "6h 20m" as big numerals with small units, like a fitness app's
// rings summary. Under an hour shows minutes only.
function BigDuration({ seconds }) {
  const s = useCountUp(Math.max(0, seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return (
    <span className="fd-score__value">
      {h > 0 && (
        <>
          <span className="fd-score__num">{h}</span>
          <span className="fd-score__unit">h</span>
        </>
      )}
      <span className="fd-score__num">{h > 0 ? String(m).padStart(2, "0") : m}</span>
      <span className="fd-score__unit">m</span>
    </span>
  );
}

function BigCount({ n }) {
  const v = useCountUp(n);
  return (
    <span className="fd-score__value">
      <span className="fd-score__num">{Math.round(v)}</span>
    </span>
  );
}

// The Today headline: a large serif greeting, a scoreboard with today's
// focus time and the streak in big numerals, then this-week / all-time
// pills.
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

      {/* Scoreboard: today's focus time and the streak, big. */}
      <div className="fd-score">
        <div className="fd-score__item">
          <BigDuration seconds={summary.todaySeconds} />
          <span className="fd-score__label">
            {summary.todaySeconds > 0 ? `focused today · ${sessionsWord(Math.max(todaySessionCount, 1))}` : "focused today"}
          </span>
        </div>
        {summary.streakDays > 0 && (
          <div className={`fd-score__item fd-score__item--streak ${streakAtRisk ? "fd-score__item--risk" : ""}`}>
            <BigCount n={summary.streakDays} />
            <span className="fd-score__label">
              <FlameIcon />
              day streak{streakAtRisk ? " · at risk" : ""}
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
          </div>
        )}
      </div>

      {summary.todaySeconds === 0 && (
        <p className="fd-hero__summary">
          {summary.streakDays > 0
            ? "Nothing logged yet today. One session keeps your streak going."
            : "Nothing logged yet today. A short session is a fine place to start."}
        </p>
      )}

      {startTimeAnomaly && (
        <p className="fd-hero__note">
          Later start than usual: first session at {clock(startTimeAnomaly.todayStartMinute)}, you usually begin around{" "}
          {clock(startTimeAnomaly.avgStartMinute)}.
        </p>
      )}

      <div className="fd-hero__pills">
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
