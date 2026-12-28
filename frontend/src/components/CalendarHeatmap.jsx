import { useEffect, useMemo, useRef, useState } from "react";
import GrowModal from "./GrowModal.jsx";
import { AnimatePresence } from "framer-motion";
import { formatDuration } from "../format.js";
import { startOfLocalDay } from "../analytics.js";
import { QUALITY_LABEL } from "../quality.js";
import WeekMap from "./WeekMap.jsx";
import { buildWeekMap, findWeakPart, mondayBack, partFromHours } from "../weekMap.js";
import { getWeekBusyBlocks } from "../api.js";

const ZOOMS = [
  [1, "Week"],
  [4, "4 weeks"],
  [12, "12 weeks"],
];
const NO_PLANS = [];
const DAYS = 7;

function timeRange(session) {
  const opts = { hour: "numeric", minute: "2-digit" };
  return `${new Date(session.started_at).toLocaleTimeString(undefined, opts)} \u2013 ${new Date(
    session.ended_at
  ).toLocaleTimeString(undefined, opts)}`;
}

// A session is included for a given day if it overlaps that day's
// [00:00, 24:00) window at all, not just if it started there - the same
// "which sessions touch this day" question splitSessionByLocalDay
// answers for the totals themselves (see analytics.js). `crossesBefore`/
// `crossesAfter` flag when a listed session actually started the
// previous day or continues into the next one, so the list can say so
// explicitly - otherwise the day's total (which only counts the portion
// that actually landed here) would look like it disagrees with a
// session shown at its full duration for no visible reason.
function sessionsForDay(history, dayDate) {
  const dayStart = startOfLocalDay(dayDate);
  const dayEnd = new Date(dayStart.getTime() + 24 * 60 * 60 * 1000);
  return history
    .filter((s) => new Date(s.started_at) < dayEnd && new Date(s.ended_at) > dayStart)
    .map((s) => ({
      ...s,
      crossesBefore: new Date(s.started_at) < dayStart,
      crossesAfter: new Date(s.ended_at) > dayEnd,
    }))
    .sort((a, b) => new Date(a.started_at) - new Date(b.started_at));
}

const WEEKDAY_LETTERS = ["M", "T", "W", "T", "F", "S", "S"];

function keyOf(d) {
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

// A real calendar now: rows are Monday-to-Sunday weeks ending with the
// current one, so a column is always the same weekday. Today is
// outlined; days still to come this week are dashed placeholders.
// `daily` (from computeSummary) covers the last 84 days, which is what
// caps the expanded view at 12 weeks.
//
// Three zooms on the same days: one week by the hour (WeekMap.jsx), four weeks
// or twelve. `weekMap` is what the week needs besides sessions (App.jsx).
const clockTime = (t) => new Date(t).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

export default function CalendarHeatmap({ daily, streakDays, history, weekMap = null }) {
  const [selectedDay, setSelectedDay] = useState(null);
  const fromRef = useRef(null); // the tapped cell or bar, for GrowModal
  const [weeksShown, setWeeksShown] = useState(1);
  const [back, setBack] = useState(0); // weeks before this one, in the week view

  const now = new Date();
  const minute = Math.floor(now.getTime() / 60000);
  const running = weekMap?.running;
  const live = useMemo(
    () => (running ? [...history, { ...running, ended_at: new Date().toISOString() }] : history),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [history, running, minute]
  );
  const plans = weekMap?.plans || NO_PLANS;
  const weak = useMemo(() => findWeakPart({ plans, sessions: history }), [plans, history]);

  // The week's calendar, once per week looked at. Without it the rest still shows.
  const [busyByWeek, setBusyByWeek] = useState({});
  const monday = mondayBack(now, back);
  const weekKey = keyOf(monday);
  const wanted = weeksShown === 1 && Boolean(weekMap?.calendar);
  useEffect(() => {
    if (!wanted) return undefined;
    let gone = false;
    const from = mondayBack(new Date(), back);
    const to = new Date(from.getFullYear(), from.getMonth(), from.getDate() + 7);
    getWeekBusyBlocks(from, to)
      .then((d) => !gone && setBusyByWeek((m) => ({ ...m, [keyOf(from)]: { blocks: d.blocks || [], failed: Boolean(d.error) } })))
      .catch(() => !gone && setBusyByWeek((m) => ({ ...m, [keyOf(from)]: { blocks: m[keyOf(from)]?.blocks || [], failed: true } })));
    return () => {
      gone = true;
    };
  }, [wanted, back, weekKey]);
  const mapOf = (start) =>
    buildWeekMap({
      monday: start,
      sessions: live,
      plans,
      today: weekMap?.todayBlocks || null,
      busy: weekMap?.calendar ? busyByWeek[keyOf(start)]?.blocks || [] : [],
      now,
      activeStart: weekMap?.activeStart,
      activeEnd: weekMap?.activeEnd,
    });
  const byKey = new Map(daily.map((d) => [d.dateKey, d]));
  const maxSeconds = Math.max(...daily.map((d) => d.seconds), 1);

  const today = startOfLocalDay(new Date());
  const todayKey = keyOf(today);
  const mondayOffset = (today.getDay() + 6) % 7;
  const thisMonday = new Date(today);
  thisMonday.setDate(today.getDate() - mondayOffset);

  const weeks = [];
  for (let w = weeksShown - 1; w >= 0; w--) {
    const row = [];
    for (let i = 0; i < DAYS; i++) {
      const date = new Date(thisMonday);
      date.setDate(thisMonday.getDate() - w * 7 + i);
      const key = keyOf(date);
      const entry = byKey.get(key);
      row.push({
        dateKey: key,
        date,
        seconds: entry?.seconds || 0,
        future: date > today,
        isToday: key === todayKey,
        known: !!entry,
      });
    }
    weeks.push(row);
  }

  function levelFor(seconds) {
    if (seconds === 0) return 0;
    const ratio = seconds / maxSeconds;
    if (ratio > 0.66) return 3;
    if (ratio > 0.33) return 2;
    return 1;
  }

  const dayLabel = (d) =>
    d.date.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });

  return (
    <section className="fd-card fd-heatmap-panel">
      <div className="fd-card__head">
        <h2 className="fd-section-title">
          <em>Consistency</em>
        </h2>
        <span className="fd-card__aside fd-card__aside--accent">
          {streakDays > 0 ? `${streakDays}-day streak` : "No streak yet"}
        </span>
      </div>
      <div className="fd-segmented fd-heatmap-zoom" role="group" aria-label="How much to show">
        {ZOOMS.map(([n, name]) => (
          <button key={n} type="button" aria-pressed={weeksShown === n} className={`fd-segmented__btn ${weeksShown === n ? "fd-segmented__btn--on" : ""}`} onClick={() => setWeeksShown(n)}>
            {name}
          </button>
        ))}
      </div>
      {weeksShown === 1 ? (
        <WeekMap
          map={mapOf(monday)}
          back={back}
          onBack={setBack}
          now={now}
          weak={weak}
          brainOn={Boolean(weekMap?.brainOn)}
          avoiding={partFromHours(weekMap?.avoid)}
          onAvoid={weekMap?.onAvoid}
          onUndoAvoid={weekMap?.onUndoAvoid}
          calendarFailed={wanted && Boolean(busyByWeek[weekKey]?.failed)}
          onOpenDay={(d, el) => {
            fromRef.current = el;
            setSelectedDay({ date: d.date, seconds: d.seconds });
          }}
        />
      ) : (
        <>
      <div className="fd-heatmap" style={{ "--weeks": weeksShown }}>
        {WEEKDAY_LETTERS.map((l, i) => (
          <div key={`h${i}`} className="fd-heatmap__head">
            {l}
          </div>
        ))}
        {weeks.flat().map((day) =>
          day.future ? (
            <div key={day.dateKey} className="fd-heatmap__cell fd-heatmap__cell--future" aria-hidden="true" />
          ) : (
            <button
              key={day.dateKey}
              type="button"
              className={`fd-heatmap__cell fd-heatmap__cell--${levelFor(day.seconds)}${day.isToday ? " fd-heatmap__cell--today" : ""}`}
              title={`${day.date.toLocaleDateString()}: ${formatDuration(day.seconds)}`}
              aria-label={`${dayLabel(day)}: ${formatDuration(day.seconds)}`}
              onClick={(e) => {
                fromRef.current = e.currentTarget;
                setSelectedDay(day);
              }}
              disabled={!day.known}
            />
          )
        )}
      </div>
      <div className="fd-heatmap-legend">
        <span>Less</span>
        {[0, 1, 2, 3].map((l) => (
          <span key={l} className={`fd-heatmap__swatch fd-heatmap__cell--${l}`} />
        ))}
        <span>More</span>
      </div>
        </>
      )}

      <AnimatePresence>
        {selectedDay && (
          <GrowModal from={fromRef.current} onClose={() => setSelectedDay(null)} label={dayLabel(selectedDay)} className="fd-day-detail-panel">
              <div className="fd-panel__label" style={{ marginBottom: 0 }}>
                {dayLabel(selectedDay)}
              </div>
              <div className="fd-day-detail__total">{formatDuration(selectedDay.seconds)} logged</div>

              {(() => {
                const sessions = sessionsForDay(live, selectedDay.date);
                if (sessions.length === 0) {
                  return <div className="fd-empty">Nothing logged this day.</div>;
                }
                return (
                  <div className="fd-log-list fd-day-detail__list">
                    {sessions.map((s) => (
                      <div key={s.id} className="fd-log-row-wrap">
                        <div
                          className="fd-log-row fd-check-card"
                          style={{ "--check-accent": s.tag_color || "var(--accent-session)" }}
                        >
                          <div className="fd-check-card__body">
                            <span className="fd-check-card__title">{s.tag_name || "Untagged"}</span>
                            {s.task_title && <span className="fd-check-card__note">{s.task_title}</span>}
                            <span className="fd-check-card__meta">
                              {timeRange(s)}
                              {s.quality && ` · ${QUALITY_LABEL[s.quality]}`}
                              {s.pulled_away > 0 && ` · pulled away ${s.pulled_away}×${s.pulled_apps?.length ? ` (${[...new Set(s.pulled_apps)].join(", ")})` : ""}`}
                            </span>
                            {s.note && <span className="fd-check-card__note">{s.note}</span>}
                            {(s.crossesBefore || s.crossesAfter) && (
                              <span className="fd-check-card__note">
                                {s.crossesBefore && "\u2190 started the day before"}
                                {s.crossesBefore && s.crossesAfter && " \u00b7 "}
                                {s.crossesAfter && "continues past midnight \u2192"}
                              </span>
                            )}
                          </div>
                          <div className="fd-check-card__value">
                            <span className="fd-check-card__value-num">
                              {s.quality && (
                                <span
                                  className={`fd-quality-dot fd-quality-dot--${s.quality}`}
                                  title={QUALITY_LABEL[s.quality]}
                                />
                              )}
                              {formatDuration((new Date(s.ended_at) - new Date(s.started_at)) / 1000)}
                            </span>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                );
              })()}

              {(() => {
                // Days run Monday to Sunday, so its place in the week is its weekday.
                const d = mapOf(mondayBack(selectedDay.date)).days[(selectedDay.date.getDay() + 6) % 7];
                const list = (title, items) =>
                  items.length > 0 && (
                    <>
                      <h3 className="fd-day-detail__sub">{title}</h3>
                      <ul className="fd-day-detail__plain">
                        {items.map((x) => (
                          <li key={`${x.start}${x.title}`}>
                            <span>{x.title}</span>
                            <span>
                              {clockTime(x.start)} – {clockTime(x.end || new Date(x.start).getTime() + x.minutes * 60000)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </>
                  );
                return (
                  <>
                    {list("Planned, missed", d.missed)}
                    {list("Still planned", d.ahead)}
                    {list("Calendar", d.busy)}
                  </>
                );
              })()}

              <button type="button" className="fd-link-btn fd-day-detail__close" onClick={() => setSelectedDay(null)}>
                Close
              </button>
          </GrowModal>
        )}
      </AnimatePresence>
    </section>
  );
}
