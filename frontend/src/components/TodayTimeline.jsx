import { formatDuration } from "../format.js";

// Today at a glance: a strip of the day with each session drawn where it
// happened, and a short list of today's sessions. The full, searchable
// history (SessionLog) opens in a sheet from here, so it no longer takes
// up most of the Today tab.
//
// `sessions` is today's slice of liveSessions (App.jsx), so a running
// session is included and grows live.

const MAX_ROWS = 5;

function timeText(d) {
  return d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

function hourText(h) {
  const d = new Date();
  d.setHours(h, 0, 0, 0);
  return d.toLocaleTimeString(undefined, { hour: "numeric" }).replace(":00", "");
}

export default function TodayTimeline({ sessions = [], tags = [], runningId = null, activeStart = 9, activeEnd = 21, onOpenLog }) {
  const colorFor = (s) => s.tag_color || tags.find((t) => t.id === s.tag_id)?.color || "var(--parchment-dim)";
  const nameFor = (s) => s.tag_name || tags.find((t) => t.id === s.tag_id)?.name || "Untagged";
  const sorted = [...sessions].sort((a, b) => new Date(a.started_at) - new Date(b.started_at));

  // The strip spans your active hours, widened to fit any session
  // outside them, so early or late work is never cut off.
  let startH = Math.min(activeStart ?? 9, 24);
  let endH = Math.max(activeEnd ?? 21, startH + 1);
  for (const s of sorted) {
    const a = new Date(s.started_at);
    const b = new Date(s.ended_at || Date.now());
    startH = Math.min(startH, a.getHours());
    endH = Math.max(endH, Math.min(24, b.getHours() + (b.getMinutes() > 0 ? 1 : 0)));
  }
  const dayStart = new Date();
  dayStart.setHours(startH, 0, 0, 0);
  const spanMs = (endH - startH) * 3600000;
  const pct = (ms) => Math.max(0, Math.min(100, ((ms - dayStart.getTime()) / spanMs) * 100));
  const nowPct = pct(Date.now());

  const total = sorted.reduce((sum, s) => sum + (new Date(s.ended_at || Date.now()) - new Date(s.started_at)) / 1000, 0);
  const rows = [...sorted].reverse().slice(0, MAX_ROWS);
  const ticks = [];
  const step = endH - startH > 12 ? 4 : 3;
  for (let h = startH; h <= endH; h += step) ticks.push(h);

  return (
    <section className="fd-card fd-today-line" aria-label="Today's sessions">
      <div className="fd-today-line__head">
        <h2 className="fd-today-line__title">
          <em>Today</em> so far
        </h2>
        <span className="fd-today-line__total">{sorted.length ? formatDuration(total) : "Nothing yet"}</span>
      </div>

      <div className="fd-today-line__strip" style={{ "--hours": endH - startH }} role="img" aria-label={`${sorted.length} sessions today, ${formatDuration(total)} in total`}>
        {sorted.map((s) => {
          const a = new Date(s.started_at).getTime();
          const b = new Date(s.ended_at || Date.now()).getTime();
          const left = pct(a);
          const width = Math.max(0.8, pct(b) - left);
          return (
            <span
              key={s.id ?? "running"}
              className={`fd-today-line__block ${s.id === runningId ? "fd-today-line__block--live" : ""}`}
              style={{ left: `${left}%`, width: `${width}%`, background: colorFor(s) }}
            />
          );
        })}
        {nowPct > 0 && nowPct < 100 && <span className="fd-today-line__now" style={{ left: `${nowPct}%` }} />}
      </div>
      <div className="fd-today-line__ticks" aria-hidden="true">
        {ticks.map((h) => (
          <span key={h} style={{ left: `${((h - startH) / (endH - startH)) * 100}%` }}>
            {hourText(h % 24)}
          </span>
        ))}
      </div>

      {rows.length > 0 ? (
        <ul className="fd-today-line__list">
          {rows.map((s) => {
            const a = new Date(s.started_at);
            const live = s.id === runningId;
            const b = new Date(s.ended_at || Date.now());
            return (
              <li key={s.id ?? "running"} className="fd-today-line__row">
                <span className="fd-today-line__dot" style={{ background: colorFor(s) }} />
                <span className="fd-today-line__row-main">
                  <span className="fd-today-line__row-title">{s.task_title || s.note || nameFor(s)}</span>
                  <span className="fd-today-line__row-meta">
                    {s.task_title || s.note ? `${nameFor(s)} · ` : ""}
                    {timeText(a)} – {live ? "now" : timeText(b)}
                  </span>
                </span>
                <span className="fd-today-line__row-dur">{formatDuration((b - a) / 1000)}</span>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="fd-today-line__empty">Your sessions will appear here as you go.</p>
      )}

      {onOpenLog && (
        <button type="button" className="fd-today-line__all" onClick={onOpenLog}>
          All sessions
          {sorted.length > MAX_ROWS ? ` (${sorted.length - MAX_ROWS} more today)` : ""}
          <span aria-hidden="true"> →</span>
        </button>
      )}
    </section>
  );
}
