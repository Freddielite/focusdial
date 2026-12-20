import { useState } from "react";
import { AnimatePresence } from "framer-motion";
import { formatDuration } from "../format.js";
import { smoothPath, windowLabel, flatMessage } from "../forecast.js";
import Collapse from "./Collapse.jsx";
import { useFocusForecast, ForecastDetails } from "./FocusForecast.jsx";

// Today at a glance: a strip of the day with each session drawn where it
// happened, and a short list of today's sessions. The full, searchable
// history (SessionLog) opens in a sheet from here, so it no longer takes
// up most of the Today tab.
//
// `sessions` is today's slice of liveSessions (App.jsx), so a running
// session is included and grows live.
//
// The Focus Forecast is part of this card, not a card of its own: the
// model's best-hours curve is a soft shape behind the strip, the peak and
// dip are tinted windows on it, and one line under the title sums them up.
// Tapping that line opens the advice and the "remind me" button.

const MAX_ROWS = 5;

function timeText(d) {
  return d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

function hourText(h) {
  const d = new Date();
  d.setHours(h, 0, 0, 0);
  return d.toLocaleTimeString(undefined, { hour: "numeric" }).replace(":00", "");
}

export default function TodayTimeline({ sessions = [], tags = [], runningId = null, activeStart = 9, activeEnd = 21, onOpenLog, model = null, history = [] }) {
  const [forecastOpen, setForecastOpen] = useState(false);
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
  const forecast = useFocusForecast({ model, history, sessions: sorted, startH, endH });
  const fc = forecast.today;
  const dayStart = new Date();
  dayStart.setHours(startH, 0, 0, 0);
  const spanMs = (endH - startH) * 3600000;
  const pct = (ms) => Math.max(0, Math.min(100, ((ms - dayStart.getTime()) / spanMs) * 100));
  const nowPct = pct(Date.now());

  // Sessions that touch or overlap (under 2 minutes apart) are drawn as
  // one continuous block, with a hairline where one ended and the next
  // began. Drawn one by one, back-to-back sessions overlapped as a stack
  // of squashed rounded pills.
  const MERGE_GAP_MS = 2 * 60 * 1000;
  const blocks = [];
  for (const s of sorted) {
    const a = new Date(s.started_at).getTime();
    const b = new Date(s.ended_at || Date.now()).getTime();
    const last = blocks[blocks.length - 1];
    if (last && a - last.end <= MERGE_GAP_MS) {
      last.joins.push(Math.max(a, last.start));
      last.end = Math.max(last.end, b);
      last.parts.push(s);
    } else {
      blocks.push({ start: a, end: b, joins: [], parts: [s] });
    }
  }

  const total = sorted.reduce((sum, s) => sum + (new Date(s.ended_at || Date.now()) - new Date(s.started_at)) / 1000, 0);
  const rows = [...sorted].reverse().slice(0, MAX_ROWS);
  // Evenly spaced labels that always include both ends of the strip, so
  // its right edge is never unlabelled (it used to stop at e.g. 9 PM on
  // a strip running to midnight).
  // Four even gaps rounded to whole hours, so labels never crowd each
  // other (a fixed 4-hour step left "9 PM" jammed against "12 AM").
  const span = endH - startH;
  const intervals = Math.min(4, span);
  const ticks = [...new Set(Array.from({ length: intervals + 1 }, (_, i) => startH + Math.round((span * i) / intervals)))];

  return (
    <section className="fd-card fd-today-line" aria-label="Today's sessions">
      <div className="fd-today-line__head">
        <h2 className="fd-today-line__title">
          <em>Today</em> so far
        </h2>
        <span className="fd-today-line__total">{sorted.length ? formatDuration(total) : "Nothing yet"}</span>
      </div>

      {fc.state === "ready" && (
        <button type="button" className="fd-today-line__forecast" aria-expanded={forecastOpen} onClick={() => setForecastOpen((o) => !o)}>
          <span>
            <b>Peak</b> {windowLabel(fc.peak.start, fc.peak.end)} <i aria-hidden="true">·</i> <b className="is-dip">Dip</b> {windowLabel(fc.dip.start, fc.dip.end)}
          </span>
          <span className="fd-today-line__chev" aria-hidden="true">{forecastOpen ? "▴" : "▾"}</span>
        </button>
      )}
      {fc.state === "learning" && <p className="fd-today-line__hint">Still learning your best hours. Rate a few more sessions.</p>}
      {fc.state === "flat" && <p className="fd-today-line__hint">{flatMessage(fc)}</p>}

      <div
        className={`fd-today-line__strip ${fc.state === "ready" ? "fd-today-line__strip--forecast" : ""}`}
        style={{ "--hours": endH - startH }}
        role="img"
        aria-label={`${sorted.length} sessions today, ${formatDuration(total)} in total${fc.state === "ready" ? `. Forecast: peak ${windowLabel(fc.peak.start, fc.peak.end)}, dip ${windowLabel(fc.dip.start, fc.dip.end)}` : ""}`}
      >
        {fc.state === "ready" && (
          <>
            <span className="fd-today-line__win fd-today-line__win--peak" style={{ left: `${((fc.peak.start - startH) / span) * 100}%`, width: `${((fc.peak.end - fc.peak.start) / span) * 100}%` }} />
            <span className="fd-today-line__win fd-today-line__win--dip" style={{ left: `${((fc.dip.start - startH) / span) * 100}%`, width: `${((fc.dip.end - fc.dip.start) / span) * 100}%` }} />
            <ForecastShape shape={fc.shape} startH={startH} span={span} />
          </>
        )}
        {blocks.map((blk) => {
          const left = pct(blk.start);
          const width = Math.max(0.9, pct(blk.end) - left);
          const live = blk.parts.some((p) => p.id === runningId);
          // One colour per block when every part shares a tag; otherwise
          // each part keeps its own colour as a stripe inside the block.
          const sameTag = blk.parts.every((p) => colorFor(p) === colorFor(blk.parts[0]));
          const blkSpan = blk.end - blk.start || 1;
          let background = colorFor(blk.parts[0]);
          if (!sameTag) {
            const stops = blk.parts.map((p, i) => {
              const from = ((i === 0 ? blk.start : blk.joins[i - 1]) - blk.start) / blkSpan;
              const to = ((i < blk.joins.length ? blk.joins[i] : blk.end) - blk.start) / blkSpan;
              return `${colorFor(p)} ${(from * 100).toFixed(2)}% ${(to * 100).toFixed(2)}%`;
            });
            background = `linear-gradient(90deg, ${stops.join(", ")})`;
          }
          return (
            <span
              key={blk.parts[0].id ?? "running"}
              className={`fd-today-line__block ${live ? "fd-today-line__block--live" : ""}`}
              style={{ left: `${left}%`, width: `${width}%`, background }}
            >
              {blk.joins.map((j) => (
                <span key={j} className="fd-today-line__join" style={{ left: `${((j - blk.start) / blkSpan) * 100}%` }} />
              ))}
            </span>
          );
        })}
        {nowPct > 0 && nowPct < 100 && <span className="fd-today-line__now" style={{ left: `${nowPct}%` }} />}
      </div>
      <div className="fd-today-line__ticks" aria-hidden="true">
        {ticks.map((h) => (
          <span key={h} style={{ left: `${((h - startH) / span) * 100}%` }}>
            {hourText(h % 24)}
          </span>
        ))}
      </div>

      <AnimatePresence initial={false}>
        {fc.state === "ready" && forecastOpen && (
          <Collapse key="forecast">
            <ForecastDetails today={fc} nextPeak={forecast.nextPeak} sessionCount={forecast.sessionCount} tags={tags} />
          </Collapse>
        )}
      </AnimatePresence>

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

// The model's best-hours curve, drawn soft behind the sessions. It's
// stretched to the day's own lowest and highest hour (see forecast.js), so it
// shows which hours beat which, not a probability.
function ForecastShape({ shape, startH, span }) {
  if (shape.length < 2) return null;
  const pts = shape.map((p) => [((p.hour - startH) / span) * 100, 34 - p.v * 26]);
  const line = smoothPath(pts);
  return (
    <svg className="fd-today-line__shape" viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id="fd-shape-fill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="var(--orange)" stopOpacity="0.38" />
          <stop offset="1" stopColor="var(--orange)" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={`${line} L100 40 L0 40 Z`} fill="url(#fd-shape-fill)" />
      <path d={line} fill="none" stroke="var(--orange)" strokeOpacity="0.75" strokeWidth="1.6" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
