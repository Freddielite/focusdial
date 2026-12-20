import { useEffect, useMemo, useState } from "react";
import { createReminder } from "../api.js";
import { buildForecast, hourLabel, windowLabel, nextPeakStart } from "../forecast.js";

// Focus Forecast: the quality model's guess for every hour of today, drawn
// as a curve with the peak and the dip marked, plus where today's sessions
// and "now" sit on it. Logic and its assumptions: forecast.js.
//
// `model` is learned.qualityModel (already blended by confidence in
// forecast.js). Nothing is fetched except one POST when the person taps
// "Remind me".

const W = 340;
const H = 172;
const TOP = 14;
const BASE = 132;

function smoothPath(pts) {
  if (pts.length < 2) return "";
  const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  let d = `M${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`;
  const first = mid(pts[0], pts[1]);
  d += ` L${first[0].toFixed(1)} ${first[1].toFixed(1)}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const m = mid(pts[i], pts[i + 1]);
    d += ` Q${pts[i][0].toFixed(1)} ${pts[i][1].toFixed(1)} ${m[0].toFixed(1)} ${m[1].toFixed(1)}`;
  }
  const last = pts[pts.length - 1];
  return d + ` L${last[0].toFixed(1)} ${last[1].toFixed(1)}`;
}

function tickLabel(h) {
  const { n, suffix } = hourLabel(h);
  return `${n} ${suffix}`;
}

export default function FocusForecast({ model, history = [], todaySessions = [], tags = [], activeStart = 9, activeEnd = 21, runningSessionId = null }) {
  const [now, setNow] = useState(() => new Date());
  const [remind, setRemind] = useState({ status: "idle", text: "" });

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 60000);
    return () => clearInterval(t);
  }, []);

  // The curve spans the active hours, widened to fit any session outside them.
  const span = useMemo(() => {
    let start = Math.max(0, Math.min(activeStart ?? 9, 23));
    let end = Math.min(24, Math.max(activeEnd ?? 21, start + 6));
    for (const s of todaySessions) {
      const a = new Date(s.started_at);
      const b = new Date(s.ended_at || now);
      start = Math.min(start, a.getHours());
      end = Math.max(end, Math.min(24, b.getHours() + (b.getMinutes() > 0 ? 1 : 0)));
    }
    return { start, end: Math.max(end, start + 6) };
  }, [activeStart, activeEnd, todaySessions, now]);

  const all = useMemo(() => {
    const seen = new Set(history.map((s) => s.id));
    return [...history, ...todaySessions.filter((s) => s.ended_at && !seen.has(s.id))];
  }, [history, todaySessions]);

  const opts = { sessions: all, startHour: span.start, endHour: span.end, activeStart, activeEnd };
  const today = useMemo(() => buildForecast(model, { ...opts, date: now }), [model, all, span, activeStart, activeEnd, now.getDate()]); // eslint-disable-line react-hooks/exhaustive-deps
  const tomorrow = useMemo(() => {
    const d = new Date(now);
    d.setDate(d.getDate() + 1);
    return buildForecast(model, { ...opts, date: d });
  }, [model, all, span, activeStart, activeEnd, now.getDate()]); // eslint-disable-line react-hooks/exhaustive-deps

  const nextPeak = useMemo(() => nextPeakStart(now, today, tomorrow), [now, today, tomorrow]);

  if (today.state === "learning") {
    return (
      <section className="fd-card fd-forecast" aria-label="Focus forecast">
        <div className="fd-forecast__kicker">Focus forecast</div>
        <h2 className="fd-forecast__title">Still learning your rhythm</h2>
        <p className="fd-forecast__body">
          Rate a few more sessions (Focused or Distracted) and FocusDial will start showing which hours are your best.
        </p>
      </section>
    );
  }

  const x = (h) => ((h - span.start) / (span.end - span.start)) * W;
  const y = (p) => BASE - Math.max(0, Math.min(1, p)) * (BASE - TOP);
  const pts = today.points.map((pt) => [x(pt.hour), y(pt.p)]);
  const line = smoothPath(pts);
  const area = line ? `${line} L${W} ${BASE} L0 ${BASE} Z` : "";

  const nowH = now.getHours() + now.getMinutes() / 60;
  const showNow = nowH >= span.start && nowH <= span.end;

  const ticks = [];
  for (let h = span.start; h <= span.end; h += 4) ticks.push(h);

  const colorFor = (s) => s.tag_color || tags.find((t) => t.id === s.tag_id)?.color || "var(--on-ink-dim)";
  const blocks = todaySessions.map((s) => {
    const a = new Date(s.started_at);
    const b = new Date(s.ended_at || now);
    const ha = a.getHours() + a.getMinutes() / 60;
    const hb = b.getHours() + b.getMinutes() / 60;
    return { id: s.id, x: x(Math.max(ha, span.start)), w: Math.max(2.5, x(Math.min(hb, span.end)) - x(Math.max(ha, span.start))), color: colorFor(s) };
  });

  const peakText = today.peak ? windowLabel(today.peak.start, today.peak.end) : null;
  const dipText = today.dip ? windowLabel(today.dip.start, today.dip.end) : null;
  const topTag = tags.find((t) => t.id === today.typical.tagId)?.name || "your deep work";
  const outOf10 = today.peak ? Math.round(today.peak.p * 10) : 0;

  const ariaLabel =
    today.state === "ready"
      ? `Predicted focus across the day. Peak ${peakText}. Dip ${dipText}.`
      : "Predicted focus across the day. No hour stands out yet.";

  async function setReminder() {
    if (!nextPeak || remind.status === "busy") return;
    setRemind({ status: "busy", text: "" });
    try {
      await createReminder({
        title: `Protect your peak: ${windowLabel(nextPeak.window.start, nextPeak.window.end)}`,
        note: "Your forecast says this is your strongest window. Start your most important task.",
        remind_at: nextPeak.when.toISOString(),
      });
      const t = hourLabel(nextPeak.window.start);
      setRemind({ status: "done", text: `Reminder set for ${t.n} ${t.suffix} ${nextPeak.day}.` });
    } catch {
      setRemind({ status: "error", text: "Couldn't set the reminder. Try again in a moment." });
    }
  }

  const when = nextPeak ? hourLabel(nextPeak.window.start) : null;

  return (
    <section className="fd-card fd-forecast" aria-label="Focus forecast">
      <div className="fd-forecast__kicker">Focus forecast</div>
      <h2 className="fd-forecast__title">{today.state === "ready" ? `Your peak is ${peakText}` : "Your focus holds steady today"}</h2>
      <p className="fd-forecast__body">
        {today.state === "ready"
          ? `${topTag} tends to go best then. Focus usually dips around ${dipText}.`
          : "No hour stands out for you yet. It will, as FocusDial learns from more of your sessions."}
      </p>

      <svg className="fd-forecast__chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={ariaLabel}>
        <defs>
          <linearGradient id="fd-forecast-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="var(--orange)" stopOpacity="0.5" />
            <stop offset="1" stopColor="var(--orange)" stopOpacity="0" />
          </linearGradient>
        </defs>
        {today.peak && (
          <>
            <rect x={x(today.peak.start)} y={TOP - 2} width={x(today.peak.end) - x(today.peak.start)} height={BASE - TOP + 2} rx="10" className="fd-forecast__peak" />
            <text x={(x(today.peak.start) + x(today.peak.end)) / 2} y={TOP + 14} textAnchor="middle" className="fd-forecast__tag fd-forecast__tag--peak">Peak</text>
          </>
        )}
        {today.dip && (
          <>
            <rect x={x(today.dip.start)} y={TOP - 2} width={x(today.dip.end) - x(today.dip.start)} height={BASE - TOP + 2} rx="10" className="fd-forecast__dip" />
            <text x={(x(today.dip.start) + x(today.dip.end)) / 2} y={TOP + 14} textAnchor="middle" className="fd-forecast__tag fd-forecast__tag--dip">Dip</text>
          </>
        )}
        {area && <path d={area} fill="url(#fd-forecast-fill)" />}
        {line && <path d={line} className="fd-forecast__curve" />}
        <line x1="0" y1={BASE} x2={W} y2={BASE} className="fd-forecast__axis" />
        {blocks.map((b) => (
          <rect key={b.id} x={b.x} y={BASE + 4} width={b.w} height="8" rx="3" fill={b.color} opacity={b.id === runningSessionId ? 0.7 : 1} />
        ))}
        {showNow && (
          <>
            <line x1={x(nowH)} y1={TOP - 2} x2={x(nowH)} y2={BASE} className="fd-forecast__now" />
            <circle cx={x(nowH)} cy={TOP - 2} r="4" className="fd-forecast__now-dot" />
          </>
        )}
        <g className="fd-forecast__ticks">
          {ticks.map((h, i) => (
            <text key={h} x={x(h)} y={H - 6} textAnchor={i === 0 ? "start" : h === span.end ? "end" : "middle"}>
              {tickLabel(h)}
            </text>
          ))}
        </g>
      </svg>

      {today.state === "ready" && (
        <div className="fd-forecast__windows">
          <div className="fd-forecast__win fd-forecast__win--peak">
            <strong>{peakText} <span>Peak</span></strong>
            <p>{outOf10 >= 5 ? `Your strongest hours. About ${outOf10} in 10 sessions starting here go well.` : "Your strongest hours today."}</p>
          </div>
          <div className="fd-forecast__win fd-forecast__win--dip">
            <strong>{dipText} <span>Dip</span></strong>
            <p>Keep it light: quick tasks, admin, or a walk.</p>
          </div>
        </div>
      )}

      {nextPeak && today.state === "ready" && remind.status !== "done" && (
        <button type="button" className="fd-btn fd-btn--start fd-forecast__cta" onClick={setReminder} disabled={remind.status === "busy"}>
          {remind.status === "busy" ? "Setting it..." : `Remind me at ${when.n} ${when.suffix} ${nextPeak.day}`}
        </button>
      )}
      {remind.text && (
        <p className={`fd-forecast__note ${remind.status === "error" ? "is-error" : ""}`} role="status">
          {remind.text}
        </p>
      )}
      <p className="fd-forecast__fine">Learned from {all.filter((s) => s.ended_at).length} of your sessions. It sharpens as you rate more.</p>
    </section>
  );
}
