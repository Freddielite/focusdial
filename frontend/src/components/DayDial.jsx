import { useEffect, useMemo, useState } from "react";
import { formatDuration, formatHour, formatHourRange, formatTimeOfDay } from "../format.js";
import { prefersReducedMotion, haptic } from "../motion.js";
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
const DAY_MIN = 1440;
// A 5-minute session is a sliver at this scale; never draw thinner.
const MIN_ARC = 7;

let introPlayed = false;

function point(minute, r) {
  const a = (minute / DAY_MIN) * 2 * Math.PI - Math.PI / 2;
  return [C + r * Math.cos(a), C + r * Math.sin(a)];
}

function arc(from, to, r) {
  const end = Math.min(to, from + DAY_MIN - 0.5);
  const [x1, y1] = point(from, r);
  const [x2, y2] = point(end, r);
  return `M${x1.toFixed(2)} ${y1.toFixed(2)} A${r} ${r} 0 ${end - from > DAY_MIN / 2 ? 1 : 0} 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`;
}

function Arc({ from, to, color, className, label, selected, onSelect, order }) {
  const mid = (from + to) / 2;
  const span = Math.max(to - from, MIN_ARC);
  const a = Math.max(0, mid - span / 2);
  const b = Math.min(DAY_MIN, mid + span / 2);
  return (
    <g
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
      <path d={arc(Math.max(0, a - 8), Math.min(DAY_MIN, b + 8), R)} className="fd-dd__hit" />
      <path d={arc(a, b, R)} className="fd-dd__arc" strokeWidth={WIDTH} />
    </g>
  );
}

function planLine(plan, hasGoal, running, goalMet) {
  if (plan.reason === "goal-met") return running && !goalMet ? "This one gets you to today's goal." : "Goal met. Anything more today is extra.";
  if (plan.reason === "day-over") return running ? "Nothing more fits today after this." : "Nothing more fits before the end of your day.";
  if (plan.reason === "nothing-to-plan") return "Add a task and it gets a place on the dial.";
  const n = plan.blocks.length;
  const head = `${n} block${n === 1 ? "" : "s"} to go, done around ${formatTimeOfDay(plan.finishAt)}`;
  if (!hasGoal) return `${head}.`;
  return plan.goalReached
    ? `${head}, goal met.`
    : plan.missingSeconds < 300
      ? `${head}, right at your goal.`
    : `${head}, ${formatDuration(plan.missingSeconds)} short of your goal.`;
}

export default function DayDial({
  segments = [],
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

  const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  // Wall-clock minutes, so a daylight-saving day still lines up with the
  // hour labels.
  const minuteOf = (ms) => {
    if (ms <= dayStart) return 0;
    const d = new Date(ms);
    if (d.getDate() !== now.getDate()) return DAY_MIN;
    return d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60;
  };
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
        {peakWindow && <span><i className="is-peak" />Best hours {formatHourRange(peakWindow.startHour, peakWindow.endHour)}</span>}
      </div>

      <div className="fd-dd__row" aria-live="polite">
        {pickedBlock ? (
          <>
            <span className="fd-dd__dot fd-dd__dot--plan" style={{ "--c": pickedBlock.color || "var(--on-ink-dim)" }} />
            <span className="fd-dd__row-main">
              <strong>{pickedBlock.title}</strong>
              <span>
                {formatTimeOfDay(pickedBlock.start)}–{formatTimeOfDay(pickedBlock.end)}
                {pickedBlock.partial ? ", part of it" : ""}
                {pickedBlock.inPeak ? ", in your best hours" : ""}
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
            <span className="fd-dd__plan">{planLine(plan, hasGoal, running, goalMet)}</span>
            {goalProjection && !goalMet && !plan.goalReached && !goalProjection.onPace && <span>{formatDuration(goalProjection.remainingSeconds)} more to catch up</span>}
          </span>
        )}
      </div>
    </section>
  );
}
