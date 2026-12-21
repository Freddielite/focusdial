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

export default function TodayTimeline({ sessions = [], tags = [], runningId = null, activeStart = 9, activeEnd = 21, onOpenLog, model = null, history = [], plan = [] }) {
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

  const planned = plan.map((b) => {
    const a = new Date(b.start);
    const e = new Date(b.end);
    const ha = Math.max(a.getHours() + a.getMinutes() / 60, startH);
    const hb = Math.min(e.getHours() + e.getMinutes() / 60, endH);
    if (hb <= ha) return null;
    return (
      <span
        key={b.id}
        className={`fd-today-line__planned fd-today-line__planned--${b.kind}`}
        style={{ left: `${((ha - startH) / span) * 100}%`, width: `${((hb - ha) / span) * 100}%` }}
        title={`Planned: ${b.title}`}
        aria-hidden="true"
      />
    );
  });

  const stripEl = (
  <div
    className="fd-today-line__strip"
    style={{ "--hours": endH - startH }}
    role="img"
    aria-label={`${sorted.length} sessions today, ${formatDuration(total)} in total${fc.state === "ready" ? `. Forecast: peak ${windowLabel(fc.peak.start, fc.peak.end)}, dip ${windowLabel(fc.dip.start, fc.dip.end)}` : ""}`}
  >
    {planned}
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
  );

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
            {fc.strength === "slight" && <em className="fd-today-line__weak"> (slight)</em>}
          </span>
          <span className="fd-today-line__chev" aria-hidden="true">{forecastOpen ? "▴" : "▾"}</span>
        </button>
      )}
      {fc.state === "learning" && <p className="fd-today-line__hint">Still learning your best hours. Rate a few more sessions.</p>}
      {fc.state === "flat" && <p className="fd-today-line__hint">{flatMessage(fc)}</p>}

      {fc.state === "ready" ? (
        <div className="fd-today-line__graph">
          <ForecastChart fc={fc} startH={startH} span={span} nowPct={nowPct} />
          {stripEl}
        </div>
      ) : (
        stripEl
      )}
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

// The forecast chart: the model's best-hours curve with the peak and dip as
// labelled bands, a dot on the best hour, and "now". It sits above the
// sessions lane and shares its hours, so a session lines up under the curve at
// the hour it happened. The curve is stretched to the day's own lowest and
// highest hour (see forecast.js): it shows which hours beat which, not a
// probability.
const CHART_TOP = 90; // y (of 100) of the day's lowest hour
const CHART_RISE = 68; // how far up the best hour goes

function ForecastChart({ fc, startH, span, nowPct }) {
  const X = (h) => ((h - startH) / span) * 100;
  const Y = (v) => CHART_TOP - v * CHART_RISE;
  const pts = fc.shape.map((p) => [X(p.hour), Y(p.v)]);
  const line = smoothPath(pts);
  const inPeak = fc.shape.filter((p) => p.hour >= fc.peak.start && p.hour <= fc.peak.end);
  const best = inPeak.length ? inPeak.reduce((a, b) => (b.v > a.v ? b : a)) : null;
  const band = (w) => ({ left: `${X(w.start)}%`, width: `${X(w.end) - X(w.start)}%` });
  return (
    <div className="fd-fc-chart" aria-hidden="true">
      <span className="fd-fc-band fd-fc-band--peak" style={band(fc.peak)}>
        <em>Peak</em>
      </span>
      <span className="fd-fc-band fd-fc-band--dip" style={band(fc.dip)}>
        <em>Dip</em>
      </span>
      <svg className="fd-fc-curve" viewBox="0 0 100 100" preserveAspectRatio="none">
        <defs>
          <linearGradient id="fd-fc-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="var(--orange)" stopOpacity="0.42" />
            <stop offset="1" stopColor="var(--orange)" stopOpacity="0.02" />
          </linearGradient>
        </defs>
        <path d={`${line} L100 100 L0 100 Z`} fill="url(#fd-fc-fill)" />
        <path d={line} fill="none" stroke="var(--orange)" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      </svg>
      {best && <span className="fd-fc-dot" style={{ left: `${X(best.hour)}%`, top: `${Y(best.v)}%` }} />}
      {nowPct > 0 && nowPct < 100 && <span className="fd-fc-now" style={{ left: `${nowPct}%` }} />}
    </div>
  );
}
