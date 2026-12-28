import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { animate } from "framer-motion";
import { formatDuration, formatHour, formatHourRange, formatTimeOfDay, ordinal, windowName } from "../format.js";
import { prefersReducedMotion, haptic } from "../motion.js";
import { arcPath, DAY_MIN, minuteOfDay, point as pointAt } from "../dialGeometry.js";
import { landOnRing } from "../flyTo.js";
import { BigDuration, FlameIcon } from "./HeroCard.jsx";

// Today as a 24-hour dial, midnight at the top: what you did (solid, in the
// tag's colour), what's planned (faded, dayPlan.js), calendar events (grey),
// your best hours (the band outside the ring) and now (the hand). Replaces
// the goal bar and the "Today so far" strip.
//
// Tap any block to see it in the row under the dial; a planned one starts
// from there. A tap never starts a session by itself. When one starts, the
// focus room's dial grows out of this one (FocusRoom.jsx finds it by
// data-day-dial).

const VIEW = 340;
const C = VIEW / 2;
const R = 126;
const WIDTH = 26;
const PEAK_R = 149;
const LABEL_R = 160;
// A 5-minute session is a sliver at this scale; never draw thinner.
const MIN_ARC = 7;

let introPlayed = false;

const point = (minute, r) => pointAt(minute, r, C);
const arc = (from, to, r) => arcPath(from, to, r, C);

const spanOf = (from, to) => {
  const mid = (from + to) / 2;
  const half = Math.max(to - from, MIN_ARC) / 2;
  return [Math.max(0, mid - half), Math.min(DAY_MIN, mid + half)];
};
const hitArc = (a, b) => arc(Math.max(0, a - 8), Math.min(DAY_MIN, b + 8), R);

// glide: a planned block that gets a new time travels there along the ring.
// landing: a session that was just saved flies onto the ring, once whatever
// covers the dial is out of the way.
function Arc({ from, to, color, className, label, selected, onSelect, order, glide = false, landing = false, onLanded }) {
  const [a, b] = spanOf(from, to);
  const group = useRef(null);
  const last = useRef(null);
  useLayoutEffect(() => {
    const prev = last.current;
    last.current = [from, to];
    if (!glide || prefersReducedMotion()) return undefined;
    if (!prev) {
      if (introPlayed) group.current.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: 300 });
      return undefined;
    }
    if (Math.abs(prev[0] - from) + Math.abs(prev[1] - to) < 1) return undefined;
    const [hit, line] = group.current.querySelectorAll("path");
    const at = (k) => {
      const [x, y] = spanOf(prev[0] + (from - prev[0]) * k, prev[1] + (to - prev[1]) * k);
      hit.setAttribute("d", hitArc(x, y));
      line.setAttribute("d", arc(x, y, R));
    };
    at(0);
    const run = animate(0, 1, { duration: 0.55, ease: [0.3, 0.9, 0.3, 1], onUpdate: at });
    return () => {
      run.stop();
      at(1);
    };
  }, [from, to, glide]);

  useLayoutEffect(() => {
    if (!landing) return undefined;
    const el = group.current;
    el.style.opacity = "0";
    const [x, y] = point((from + to) / 2, R);
    let tries = 0;
    const t = setInterval(() => {
      // The focus room is still closing over the dial.
      if (document.querySelector(".fd-room") && ++tries < 40) return;
      clearInterval(t);
      el.style.opacity = "";
      const r = el.ownerSVGElement.getBoundingClientRect();
      if (r.bottom > 60 && r.top < window.innerHeight - 60) landOnRing(el, C - x, C - y);
      onLanded?.();
    }, 80);
    return () => {
      clearInterval(t);
      el.style.opacity = "";
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [landing]);

  return (
    <g
      ref={group}
      role="button"
      tabIndex={0}
      aria-label={label}
      aria-pressed={selected}
      className={`fd-dd__seg ${className} ${selected ? "is-on" : ""}`}
      style={{ "--c": color, "--i": order }}
      onClick={onSelect}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect();
        }
      }}
    >
      {/* Wide invisible stroke: a finger-sized target on a thin block. */}
      <path d={hitArc(a, b)} className="fd-dd__hit" />
      <path d={arc(a, b, R)} className="fd-dd__arc" strokeWidth={WIDTH} />
    </g>
  );
}

function planLine(plan, hasGoal, running, goalMet, stopAfter) {
  if (plan.reason === "aim-met") return "Today's target is reached. Anything more is a bonus.";
  if (plan.reason === "goal-met") return running && !goalMet ? "This one gets you to today's goal." : "Goal met. Anything more today is extra.";
  if (plan.reason === "day-over") return running ? "Nothing more fits today after this." : "Nothing more fits before the end of your day.";
  if (plan.reason === "focus-dip")
    return running ? `Your focus usually dips after the ${ordinal(stopAfter)} session. Good one to finish on.` : `Your focus usually dips after the ${ordinal(stopAfter)} session. Good place to finish.`;
  if (plan.reason === "nothing-to-plan") return "Add a task and it gets a place on the dial.";
  const n = plan.blocks.length;
  if (plan.heldTo && plan.heldBy === "focus")
    return `${n} session${n === 1 ? "" : "s"}, done around ${formatTimeOfDay(plan.finishAt)}. Your focus usually dips after the ${ordinal(stopAfter)} session.`;
  // Kept to what you usually finish (dayReview.js learnPlanHabits).
  if (plan.heldTo) return `${n} session${n === 1 ? "" : "s"}, done around ${formatTimeOfDay(plan.finishAt)}. That's about what you finish in a day.`;
  const head = `${n} session${n === 1 ? "" : "s"} to go, done around ${formatTimeOfDay(plan.finishAt)}`;
  if (!hasGoal) return `${head}.`;
  // The brain aims for less than the goal on purpose: don't call that short.
  if (plan.byBrain && !plan.goalReached) return `${head}.`;
  return plan.goalReached
    ? `${head}, goal met.`
    : plan.missingSeconds < 300
      ? `${head}, right at your goal.`
    : `${head}, ${formatDuration(plan.missingSeconds)} short of your goal.`;
}

export default function DayDial({
  segments = [],
  sessionSlot = null,
  tags = [],
  plan,
  busyBlocks = [],
  peakWindow = null,
  todaySeconds = 0,
  weekSeconds = 0,
  streakDays = 0,
  streakAtRisk = false,
  graceEnabled = false,
  graceAvailable = false,
  dailyGoalSeconds = null,
  goalProjection = null,
  running = null,
  stopAfter = null, // the session after which your focus usually dips
  onStartBlock,
  startingId = null,
}) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30000);
    return () => clearInterval(t);
  }, []);
  const [intro] = useState(() => !introPlayed && !prefersReducedMotion());
  useEffect(() => {
    introPlayed = true;
  }, []);
  const [picked, setPicked] = useState(null); // "s:<id>" | "p:<id>" | null

  // The session that was running a moment ago and is now saved.
  const [landingId, setLandingId] = useState(null);
  const runningId = running?.id ?? null;
  const [lastRunning, setLastRunning] = useState(runningId);
  if (lastRunning !== runningId) {
    setLastRunning(runningId);
    if (lastRunning && !runningId && !prefersReducedMotion()) setLandingId(lastRunning);
  }

  const minuteOf = (ms) => minuteOfDay(ms, now);
  const nowMin = now.getHours() * 60 + now.getMinutes();

  const done = useMemo(
    () => [...segments].sort((a, b) => new Date(a.started_at) - new Date(b.started_at)),
    [segments]
  );
  const tagOf = (s) => tags.find((t) => t.id === s.tag_id);
  const colorOf = (s) => s.tag_color || tagOf(s)?.color || "var(--on-ink-dim)";
  const nameOf = (s) => s.tag_name || tagOf(s)?.name || "No tag";
  const isLive = (s) => !!running && (s.id ?? null) === (running.id ?? null);
  const endOf = (s) => (isLive(s) ? now.getTime() : new Date(s.ended_at || now).getTime());

  const hasGoal = dailyGoalSeconds > 0;
  const goalPct = hasGoal ? Math.min(1, todaySeconds / dailyGoalSeconds) : 0;
  const goalMet = hasGoal && todaySeconds >= dailyGoalSeconds;

  const pickedSession = picked?.startsWith("s:") ? done.find((s) => `s:${s.id}` === picked) : null;
  const pickedBlock = picked?.startsWith("p:") ? plan.blocks.find((b) => `p:${b.id}` === picked) : null;
  const toggle = (key) => {
    haptic("tick");
    setPicked((p) => (p === key ? null : key));
  };

  const peakSpans = peakWindow
    ? peakWindow.endHour > peakWindow.startHour
      ? [[peakWindow.startHour * 60, peakWindow.endHour * 60]]
      : [[peakWindow.startHour * 60, DAY_MIN], [0, peakWindow.endHour * 60]].filter(([a, b]) => b > a)
    : [];
  const [hx1, hy1] = point(nowMin, R - WIDTH / 2 - 7);
  const [hx2, hy2] = point(nowMin, R + WIDTH / 2 + 4);

  return (
    <section className="fd-dark-card fd-dd" aria-label="Your day">
      <div className="fd-dd__top">
        {streakDays > 0 ? (
          <span className={`fd-dd__streak ${streakAtRisk ? "is-risk" : ""}`}>
            <FlameIcon />
            {streakDays}-day streak{streakAtRisk ? ", at risk" : ""}
            {graceEnabled && (
              <span className={graceAvailable ? "" : "fd-pill__grace--used"} title={graceAvailable ? "This week's protected miss hasn't been used yet" : "This week's protected miss has already been used"}>
                🛡
              </span>
            )}
          </span>
        ) : (
          <span />
        )}
        <span className="fd-dd__week">{formatDuration(weekSeconds)} this week</span>
      </div>

      <div className="fd-dd__face">
        <svg viewBox={`0 0 ${VIEW} ${VIEW}`} className={`fd-dd__svg ${intro ? "is-intro" : ""}`} data-day-dial="" role="group" aria-label={`24-hour dial: ${done.length} session${done.length === 1 ? "" : "s"} today, ${plan.blocks.length} planned`}>
          <circle cx={C} cy={C} r={R} className="fd-dd__track" strokeWidth={WIDTH} />
          {Array.from({ length: 24 }, (_, h) => {
            const [x1, y1] = point(h * 60, R - WIDTH / 2 - 5);
            const [x2, y2] = point(h * 60, R - WIDTH / 2 - (h % 6 === 0 ? 12 : 8));
            return <line key={h} x1={x1} y1={y1} x2={x2} y2={y2} className="fd-dd__tick" />;
          })}
          {peakSpans.map(([a, b]) => (
            <path key={a} d={arc(a, b, PEAK_R)} className="fd-dd__peak" />
          ))}
          {busyBlocks.map((b, i) => {
            const a = minuteOf(new Date(b.start).getTime());
            const z = minuteOf(new Date(b.end).getTime());
            return z > a ? (
              <path key={i} d={arc(a, z, R)} className="fd-dd__busy" strokeWidth={WIDTH - 14}>
                <title>{b.title || "Busy"}</title>
              </path>
            ) : null;
          })}
          {plan.blocks.map((b, i) => (
            <Arc
              key={b.id}
              from={minuteOf(b.start)}
              to={minuteOf(b.end)}
              color={b.color || "var(--on-ink-dim)"}
              className="fd-dd__seg--plan"
              glide
              order={done.length + i}
              label={`Planned: ${b.title}, ${formatTimeOfDay(b.start)}, ${b.minutes} minutes`}
              selected={picked === `p:${b.id}`}
              onSelect={() => toggle(`p:${b.id}`)}
            />
          ))}
          {done.map((s, i) => (
            <Arc
              key={s.id ?? "running"}
              from={minuteOf(new Date(s.started_at).getTime())}
              to={minuteOf(endOf(s))}
              color={colorOf(s)}
              className={isLive(s) ? "fd-dd__seg--live" : ""}
              landing={landingId != null && s.id === landingId}
              onLanded={() => setLandingId(null)}
              order={i}
              label={`${nameOf(s)}, ${formatTimeOfDay(s.started_at)} to ${isLive(s) ? "now" : formatTimeOfDay(s.ended_at)}`}
              selected={picked === `s:${s.id}`}
              onSelect={() => toggle(`s:${s.id}`)}
            />
          ))}
          <g className="fd-dd__now" aria-hidden="true">
            <line x1={hx1} y1={hy1} x2={hx2} y2={hy2} />
            <circle cx={hx1} cy={hy1} r="4.5" />
          </g>
          {[0, 6, 12, 18].map((h) => {
            const [x, y] = point(h * 60, LABEL_R);
            const side = h === 6 ? "end" : h === 18 ? "start" : "middle";
            return (
              <text key={h} x={h === 6 ? VIEW - 1 : h === 18 ? 1 : x} y={y} className="fd-dd__label" textAnchor={side} dominantBaseline="middle">
                {formatHour(h).replace(":00", "")}
              </text>
            );
          })}
        </svg>
        <div className="fd-dd__hub">
          <BigDuration seconds={todaySeconds} />
          {hasGoal ? (
            <>
              <span className="fd-dd__goal" aria-hidden="true">
                <span className={goalMet ? "is-met" : ""} style={{ width: `${goalPct * 100}%` }} />
              </span>
              <span className="fd-dd__sub">{goalMet ? "goal met" : `of ${formatDuration(dailyGoalSeconds)} today`}</span>
            </>
          ) : (
            <span className="fd-dd__sub">focused today</span>
          )}
        </div>
      </div>

      <div className="fd-dd__legend" aria-hidden="true">
        <span><i className="is-done" />Done</span>
        {plan.blocks.length > 0 && <span><i className="is-plan" />Planned</span>}
        {busyBlocks.length > 0 && <span><i className="is-busy" />Calendar</span>}
        {peakWindow && <span><i className="is-peak" />{peakWindow.best ? "Best" : "Main"} hours {formatHourRange(peakWindow.startHour, peakWindow.endHour)}</span>}
      </div>

      {/* The running session sits here (TimerPanel draws it): one card for the
          day, not one for the day and another for right now. */}
      <div className="fd-dd__session" ref={sessionSlot} />

      {/* Mid-session with the goal met, the hub has said it already. */}
      {!(running && goalMet && !pickedBlock && !pickedSession) && (
      <div className="fd-dd__row" aria-live="polite">
        {pickedBlock ? (
          <>
            <span className="fd-dd__dot fd-dd__dot--plan" style={{ "--c": pickedBlock.color || "var(--on-ink-dim)" }} />
            <span className="fd-dd__row-main">
              <strong>{pickedBlock.title}</strong>
              <span>
                {formatTimeOfDay(pickedBlock.start)}–{formatTimeOfDay(pickedBlock.end)}
                {pickedBlock.partial ? ", part of it" : ""}
                {pickedBlock.inPeak ? `, in your ${windowName(peakWindow)}` : ""}
              </span>
            </span>
            {!running && (
              <button type="button" className="fd-dd__start" onClick={() => onStartBlock?.(pickedBlock)} disabled={startingId != null}>
                {startingId === pickedBlock.id ? "Starting…" : pickedBlock.startMinutes ? `Start ${pickedBlock.startMinutes}m` : "Start"}
              </button>
            )}
          </>
        ) : pickedSession ? (
          <>
            <span className="fd-dd__dot" style={{ "--c": colorOf(pickedSession) }} />
            <span className="fd-dd__row-main">
              <strong>{pickedSession.task_title || pickedSession.note || nameOf(pickedSession)}</strong>
              <span>
                {formatTimeOfDay(pickedSession.started_at)}–{isLive(pickedSession) ? "now" : formatTimeOfDay(pickedSession.ended_at)}
                {pickedSession.quality ? `, ${pickedSession.quality}` : ""}
              </span>
            </span>
            <span className="fd-dd__row-num">{formatDuration((endOf(pickedSession) - new Date(pickedSession.started_at)) / 1000)}</span>
          </>
        ) : (
          <span className="fd-dd__row-main">
            <span className="fd-dd__plan">{planLine(plan, hasGoal, running, goalMet, stopAfter)}</span>
            {goalProjection && !goalMet && !plan.goalReached && plan.reason !== "focus-dip" && !goalProjection.onPace && <span>{formatDuration(goalProjection.remainingSeconds)} more to catch up</span>}
          </span>
        )}
      </div>
      )}
    </section>
  );
}
