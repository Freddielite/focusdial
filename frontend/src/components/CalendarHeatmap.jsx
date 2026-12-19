import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { spring } from "../motion.js";
import { freezeScroll } from "../scrollLock.js";
import { formatDuration } from "../format.js";
import { startOfLocalDay } from "../analytics.js";
import { QUALITY_LABEL } from "./SessionLog.jsx";

const WEEKS = 12;
const DAYS = 7;

function timeRange(session) {
  const opts = { hour: "numeric", minute: "2-digit" };
  return `${new Date(session.started_at).toLocaleTimeString(undefined, opts)} \u2013 ${new Date(
    session.ended_at
  ).toLocaleTimeString(undefined, opts)}`;
}

// `history` only carries id/tag_id/started_at/ended_at/source/quality/
// tag_name/tag_color (see /sessions/history's own comment on why it's a
// separate, leaner shape from the paginated Session Log endpoint) -
// no note or task title here, so the modal doesn't show either.
//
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
export default function CalendarHeatmap({ daily, streakDays, history }) {
  const [selectedDay, setSelectedDay] = useState(null);
  useEffect(() => (selectedDay ? freezeScroll() : undefined), [selectedDay]);
  const [weeksShown, setWeeksShown] = useState(4);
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
              onClick={() => setSelectedDay(day)}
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
        <button
          type="button"
          className="fd-text-link fd-heatmap-legend__toggle"
          onClick={() => setWeeksShown((w) => (w === 4 ? WEEKS : 4))}
        >
          {weeksShown === 4 ? `Show ${WEEKS} weeks` : "Show 4 weeks"}
        </button>
      </div>

      <AnimatePresence>
        {selectedDay && (
          <motion.div
            className="fd-modal-overlay"
            onClick={() => setSelectedDay(null)}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18, ease: "easeOut" }}
          >
            <motion.div
              className="fd-panel fd-modal-panel fd-day-detail-panel"
              onClick={(e) => e.stopPropagation()}
              initial={{ opacity: 0, scale: 0.95, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.97, y: 6 }}
              transition={spring.bouncy}
            >
              <div className="fd-panel__label" style={{ marginBottom: 0 }}>
                {dayLabel(selectedDay)}
              </div>
              <div className="fd-day-detail__total">{formatDuration(selectedDay.seconds)} logged</div>

              {(() => {
                const sessions = sessionsForDay(history, selectedDay.date);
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
                            <span className="fd-check-card__meta">{timeRange(s)}</span>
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

              <button type="button" className="fd-link-btn fd-day-detail__close" onClick={() => setSelectedDay(null)}>
                Close
              </button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}
