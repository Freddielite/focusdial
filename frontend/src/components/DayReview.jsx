import { useState } from "react";
import { arcPath, DAY_MIN, minuteOfDay } from "../dialGeometry.js";
import { formatDuration, formatHour, formatTimeOfDay } from "../format.js";
import { localDayKey } from "../learning.js";
import { updateTask } from "../offline.js";
import { haptic } from "../motion.js";

// The evening look back (dayReview.js): the plan as an outline outside the
// ring, what really happened as the solid ring, then each block with what
// became of it and a way to carry it over.

const VIEW = 300;
const C = VIEW / 2;
const R = 100;
const PLAN_R = 124;

function ReviewDial({ blocks, sessions, tags, now, center, sub }) {
  const color = (id, own) => own || tags.find((t) => t.id === id)?.color || "var(--on-ink-dim)";
  return (
    <div className="fd-review__dial">
      <svg viewBox={`0 0 ${VIEW} ${VIEW}`} role="img" aria-label={`${blocks.length} planned blocks outside, ${sessions.length} sessions inside`}>
        <circle cx={C} cy={C} r={R} className="fd-dd__track" strokeWidth="24" />
        {blocks.map((b, i) => {
          const from = minuteOfDay(new Date(b.start).getTime(), now);
          return (
            <path key={i} d={arcPath(from, Math.min(DAY_MIN, from + Math.max(b.minutes, 12)), PLAN_R, C)} className="fd-review__plan" style={{ "--c": color(b.tag_id) }} />
          );
        })}
        {sessions.map((s, i) => {
          const from = minuteOfDay(new Date(s.started_at).getTime(), now);
          const to = minuteOfDay(new Date(s.ended_at || now).getTime(), now);
          return <path key={s.id ?? i} d={arcPath(from, Math.max(to, from + 7), R, C)} className="fd-review__did" style={{ "--c": color(s.tag_id, s.tag_color) }} />;
        })}
        {[0, 6, 12, 18].map((h) => (
          <text key={h} x={h === 6 ? VIEW - 1 : h === 18 ? 1 : C} y={h === 0 ? 11 : h === 12 ? VIEW - 5 : C} className="fd-dd__label" textAnchor={h === 6 ? "end" : h === 18 ? "start" : "middle"} dominantBaseline="middle">
            {formatHour(h).replace(":00", "")}
          </text>
        ))}
      </svg>
      <div className="fd-review__hub">
        <strong>{center}</strong>
        <span>{sub}</span>
      </div>
    </div>
  );
}

function outcome(r) {
  const logged = formatDuration(r.loggedSeconds);
  if (r.status === "done") return r.overSeconds ? `Done, ${formatDuration(r.overSeconds)} over` : r.loggedSeconds >= 60 ? `Done, ${logged}` : "Done";
  if (r.status === "part") return `${logged} of ${r.minutes}m`;
  if (r.status === "ahead") return r.loggedSeconds >= 60 ? `${logged} so far` : "Still to come";
  return "Didn't happen";
}

const MARK = { done: "✓", part: "◐", missed: "–", ahead: "·" };

export default function DayReview({ review, blocks, sessions, tags, todaySeconds, dailyGoalSeconds, now, onDataChanged }) {
  const [moved, setMoved] = useState({}); // task id -> the due date it had
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const tomorrow = localDayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));
  const waiting = review.rows.filter((r) => r.movable && r.status !== "ahead" && !(r.task_id in moved));

  async function run(rows, dueOf, after) {
    setBusy(true);
    setError("");
    try {
      for (const r of rows) await updateTask(r.task_id, { due_date: dueOf(r) });
      haptic("success");
      after();
      onDataChanged?.();
    } catch {
      setError("Couldn't move that. Try again in a moment.");
    } finally {
      setBusy(false);
    }
  }
  const move = (rows) => run(rows, () => tomorrow, () => setMoved((m) => ({ ...m, ...Object.fromEntries(rows.map((r) => [r.task_id, r.due ?? null])) })));
  const back = (r) =>
    run([r], () => moved[r.task_id], () =>
      setMoved((m) => {
        const next = { ...m };
        delete next[r.task_id];
        return next;
      })
    );

  return (
    <div className="fd-review">
      <div className="fd-dark-card fd-review__top">
        <ReviewDial
          blocks={blocks}
          sessions={sessions}
          tags={tags}
          now={now}
          center={blocks.length ? `${review.done} of ${review.total}` : formatDuration(todaySeconds)}
          sub={blocks.length ? "blocks done" : "focused today"}
        />
        <div className="fd-dd__legend" aria-hidden="true">
          {blocks.length > 0 && <span><i className="fd-review__key-plan" />Planned</span>}
          <span><i className="is-done" />What you did</span>
        </div>
        <p className="fd-review__line">
          {formatDuration(todaySeconds)} focused{dailyGoalSeconds > 0 ? ` of ${formatDuration(dailyGoalSeconds)}` : ""}
          {blocks.length > 0 && review.unplannedSeconds >= 300 ? `, ${formatDuration(review.unplannedSeconds)} of it unplanned` : ""}.
        </p>
      </div>

      {blocks.length === 0 ? (
        <p className="fd-review__empty">No plan was saved for today. When you open Today with tasks on it, the plan is kept so you can look back at it here.</p>
      ) : (
        <ul className="fd-review__list">
          {review.rows.map((r, i) => (
            <li key={i} className={`is-${r.status}`}>
              <span className="fd-review__mark" aria-hidden="true">{MARK[r.status]}</span>
              <span className="fd-review__text">
                <strong>{r.title}</strong>
                <span>
                  {formatTimeOfDay(r.start)} · {outcome(r)}
                </span>
              </span>
              {r.task_id in moved ? (
                <button type="button" className="fd-link-btn" onClick={() => back(r)} disabled={busy}>
                  Undo
                </button>
              ) : (
                r.movable && (
                  <button type="button" className="fd-review__move" onClick={() => move([r])} disabled={busy} aria-label={`Move ${r.title} to tomorrow`}>
                    Tomorrow
                  </button>
                )
              )}
            </li>
          ))}
        </ul>
      )}
      {waiting.length > 1 && (
        <button type="button" className="fd-review__all" onClick={() => move(waiting)} disabled={busy}>
          Move all {waiting.length} to tomorrow
        </button>
      )}
      {Object.keys(moved).length > 0 && <p className="fd-review__note" role="status">{Object.keys(moved).length === 1 ? "1 task is" : `${Object.keys(moved).length} tasks are`} due tomorrow now.</p>}
      {error && <div className="fd-inline-error">{error}</div>}
    </div>
  );
}
