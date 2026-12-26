// Focus Forecast: how good a focus session would be at each hour of a day,
// from the per-user quality model the app already learns (learning.js,
// mirror of backend qualityModel.js). Today's Next up uses the same model
// for "right now"; this asks it for every hour and finds the peak and the dip.
//
// Pure functions: no fetching, no React. The card is FocusForecast.jsx.
//
// Assumptions, in one place because they shape what the curve means:
// - "A session" is a typical one for this person: their median length, with
//   a task if most of their sessions have one, on the tag they use most.
// - It starts after a short break (ASSUMED_GAP_HOURS), with the minutes
//   they've actually logged so far today (none, for a day that hasn't started).
// - Each hour has the model's own probability (`raw`) and a version blended
//   toward neutral by the model's confidence (`p`, the way Next up does it).
//   The peak and dip are judged on `raw`: shrinking an hour effect for
//   display must not hide a real one. Claims like "8 in 10 go well" use the
//   cautious blended `p`. The curve that gets drawn is `shape`: the raw
//   values stretched to the day's own lowest and highest hour, since it
//   shows which hours are better than which, not an absolute probability.

import { qualityVector, predict, usableQualityModel, buildTagMedians, isDeepWork, knowsNoBetter } from "./learning.js";
import { NEUTRAL_FACTOR_SCORE } from "./priorityWeights.js";
import { durationSeconds, splitSessionByLocalHour } from "./analytics.js";
import { formatHour, usesHour12 } from "./format.js";

// Below this the model is too young to say anything about hours.
export const FORECAST_MIN_CONFIDENCE = 0.25;
export const ASSUMED_GAP_HOURS = 2;
// A peak/dip is a window of this many hour-starts (shown as that many hours).
export const WINDOW_HOURS = 2;
// A window is only compared if the person has really started sessions in each
// of its hours (this many, ever): the model can extrapolate to an hour they
// never work, but that guess isn't worth calling a "peak".
export const MIN_HOUR_SESSIONS = 3;
// If the best and worst windows differ by less than this (in the model's own
// probability of a good session, i.e. percentage points / 100), the day is
// "flat": no hour is worth calling out.
export const MIN_SPREAD = 0.06;
const TYPICAL_RECENT = 60;

function median(nums) {
  if (nums.length === 0) return null;
  const s = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

// The session this person usually does: median length (clamped to what the
// model has seen people plan), whether most have a task, and the busiest tag.
export function typicalSession(sessions) {
  const done = sessions
    .filter((s) => s.ended_at)
    .sort((a, b) => new Date(b.started_at) - new Date(a.started_at))
    .slice(0, TYPICAL_RECENT);
  const minutes = Math.round(Math.min(90, Math.max(15, median(done.map((s) => durationSeconds(s) / 60)) ?? 45)));
  const withTask = done.filter((s) => s.task_id).length;
  const counts = new Map();
  for (const s of done) if (s.tag_id) counts.set(s.tag_id, (counts.get(s.tag_id) || 0) + 1);
  let tagId = null;
  let best = 0;
  for (const [id, n] of counts) {
    if (n > best) {
      best = n;
      tagId = id;
    }
  }
  return { minutes, hasTask: done.length > 0 && withTask / done.length > 0.5, tagId };
}

function sameLocalDay(a, b) {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

// Minutes of that day's sessions that happened before `hour` (a number of
// hours since local midnight).
function minutesLoggedBefore(sessions, date, hour) {
  const cutoff = new Date(date);
  cutoff.setHours(0, 0, 0, 0);
  cutoff.setMinutes(Math.round(hour * 60));
  let total = 0;
  for (const s of sessions) {
    if (!s.ended_at) continue;
    const a = new Date(s.started_at);
    const b = new Date(s.ended_at);
    if (!sameLocalDay(a, date) || a >= cutoff) continue;
    total += (Math.min(b, cutoff) - a) / 60000;
  }
  return Math.max(0, total);
}

/**
 * @param model  the quality model from the server (or null)
 * @param opts.sessions   finished sessions, any range (history + today's)
 * @param opts.date       the day to forecast (default today)
 * @param opts.startHour  first hour on the curve (0-23)
 * @param opts.endHour    last hour on the curve (1-24)
 * @param opts.usualPeak  { startHour } your usual best hours, used as the peak
 * (The peak and dip are only looked for in hours the person has history in,
 *  MIN_HOUR_SESSIONS or more session starts each, not in their "active hours".)
 * @returns {state, points, shape, peak, dip, confidence, typical}
 *   state "learning": model missing or too young. "flat": no real difference
 *   between hours. "ready": peak (and usually dip) found.
 */
export function buildForecast(model, { sessions = [], date = new Date(), startHour = 9, endHour = 21, usualPeak = null } = {}) {
  const m = usableQualityModel(model);
  const confidence = m ? Math.max(0, Math.min(1, m.confidence ?? 0)) : 0;
  const typical = typicalSession(sessions);
  if (!m || confidence < FORECAST_MIN_CONFIDENCE) {
    return { state: "learning", points: [], shape: [], peak: null, dip: null, confidence, typical };
  }
  const tagMedians = buildTagMedians(sessions);
  const deepWork = isDeepWork(typical.tagId, tagMedians);
  const points = [];
  for (let hour = startHour; hour <= endHour; hour++) {
    const p = predict(
      m,
      qualityVector({
        hour: hour % 24,
        weekday: date.getDay(),
        sessionMinutes: typical.minutes,
        hasTask: typical.hasTask,
        ctx: { minutesLoggedTodayBefore: minutesLoggedBefore(sessions, date, hour), hoursSinceLastSession: ASSUMED_GAP_HOURS },
        deepWork,
      }),
      typical.tagId
    );
    if (p == null) return { state: "learning", points: [], shape: [], peak: null, dip: null, confidence, typical };
    points.push({ hour, raw: p, p: NEUTRAL_FACTOR_SCORE + confidence * (p - NEUTRAL_FACTOR_SCORE) });
  }

  // How many sessions have started in each hour of the day, ever.
  const startsAt = new Array(24).fill(0);
  for (const s of sessions) startsAt[new Date(s.started_at).getHours()]++;

  // Windows of WINDOW_HOURS session starts, in hours the person really works.
  const windows = [];
  for (let i = 0; i + WINDOW_HOURS - 1 < points.length; i++) {
    const slice = points.slice(i, i + WINDOW_HOURS);
    const start = slice[0].hour;
    if (slice.some((pt) => startsAt[pt.hour % 24] < MIN_HOUR_SESSIONS)) continue;
    windows.push({
      start,
      end: start + WINDOW_HOURS,
      raw: slice.reduce((a, b) => a + b.raw, 0) / WINDOW_HOURS,
      p: slice.reduce((a, b) => a + b.p, 0) / WINDOW_HOURS,
    });
  }
  const flat = { state: "flat", reason: "few-hours", spread: null, points, shape: [], peak: null, dip: null, confidence, typical };
  if (knowsNoBetter(m)) return { ...flat, reason: "no-better" };
  if (windows.length === 0) return flat;
  // Your usual best hours (profile.js computePeakWindow), when known, are the
  // peak here too: the app gives one answer to "when am I at my best?". The
  // model still draws the curve, sets the odds and finds the dip.
  const usual = usualPeak ? windows.find((w) => w.start % 24 === usualPeak.startHour) : null;
  const peak = usual || windows.reduce((a, b) => (b.raw > a.raw ? b : a));
  const rest = windows.filter((w) => w.end <= peak.start || w.start >= peak.end);
  const dip = rest.length ? rest.reduce((a, b) => (b.raw < a.raw ? b : a)) : null;
  if (!dip) return flat;
  const spread = peak.raw - dip.raw;
  if (spread < MIN_SPREAD) return { ...flat, reason: usual ? "usual" : "no-pattern", spread };

  const lo = Math.min(...points.map((pt) => pt.raw));
  const hi = Math.max(...points.map((pt) => pt.raw));
  const shape = points.map((pt) => ({ hour: pt.hour, v: hi > lo ? (pt.raw - lo) / (hi - lo) : 0.5 }));
  return { state: "ready", points, shape, peak, dip, confidence, typical };
}

// When the quality model can't tell hours apart, the card shows something that
// is known for certain instead: when this person usually works. Minutes logged
// in each hour on an average day, recent weeks counting most.
export const RHYTHM_MIN_DAYS = 10;
const RHYTHM_HALF_LIFE_DAYS = 30;
// Hours holding less than this share of the work don't stretch the chart.
const RHYTHM_MIN_SHARE = 0.03;
const RHYTHM_NEAR_TOP = 0.65;

export function buildRhythm(sessions, { date = new Date(), startHour = 9, endHour = 21 } = {}) {
  const minutes = new Array(24).fill(0);
  const days = new Set();
  for (const s of sessions) {
    if (!s.ended_at) continue;
    const started = new Date(s.started_at);
    const w = 0.5 ** (Math.max(0, date - started) / 86400000 / RHYTHM_HALF_LIFE_DAYS);
    for (const part of splitSessionByLocalHour(s)) minutes[part.hour] += (part.seconds / 60) * w;
    days.add(started.toDateString());
  }
  const total = minutes.reduce((a, b) => a + b, 0);
  if (days.size < RHYTHM_MIN_DAYS || total <= 0) return null;
  const busy = minutes.map((m, h) => (m / total >= RHYTHM_MIN_SHARE ? h : null)).filter((h) => h != null);
  const from = Math.min(startHour, ...busy);
  const to = Math.max(endHour, ...busy.map((h) => h + 1));
  // Everyone's day has its own number of busy stretches: up to three windows,
  // each nearly as busy as the busiest, none touching.
  const load = (h) => minutes[h] + minutes[h + 1];
  const windows = [];
  for (const h of Array.from({ length: 23 }, (_, i) => i).sort((x, y) => load(y) - load(x))) {
    if (windows.length === 3 || load(h) < load(windows[0]?.start ?? h) * RHYTHM_NEAR_TOP) break;
    if (windows.every((w) => Math.abs(w.start - h) > WINDOW_HOURS)) windows.push({ start: h, end: h + WINDOW_HOURS });
  }
  windows.sort((x, y) => x.start - y.start);
  const top = Math.max(...minutes);
  // Each hour's bar sits at its middle, so work from 9 to 10 peaks at 9:30.
  const shape = [];
  for (let h = from; h < to; h++) shape.push({ hour: h + 0.5, v: minutes[h] / top });
  shape.unshift({ hour: from, v: shape[0].v });
  shape.push({ hour: to, v: shape[shape.length - 1].v });
  return { windows, shape, startHour: from, endHour: to, days: days.size };
}

// A smooth SVG path through points [[x, y], ...] (quadratic segments through
// the midpoints, so it never overshoots).
export function smoothPath(pts) {
  if (pts.length < 2) return "";
  const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const f = (n) => n.toFixed(2);
  let d = `M${f(pts[0][0])} ${f(pts[0][1])}`;
  const first = mid(pts[0], pts[1]);
  d += ` L${f(first[0])} ${f(first[1])}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const m = mid(pts[i], pts[i + 1]);
    d += ` Q${f(pts[i][0])} ${f(pts[i][1])} ${f(m[0])} ${f(m[1])}`;
  }
  const last = pts[pts.length - 1];
  return d + ` L${f(last[0])} ${f(last[1])}`;
}

// Which part of the day a window starts in. Advice depends on it: "take a
// walk" is fine at 1 PM and silly at 1 AM.
export function partOfDay(startHour) {
  const h = ((startHour % 24) + 24) % 24;
  if (h >= 22 || h < 5) return "night";
  if (h < 8) return "early";
  if (h < 12) return "morning";
  if (h < 15) return "midday";
  if (h < 18) return "afternoon";
  return "evening";
}

// What to say about the best window. `outOf10` is the cautious blended
// probability times ten; it is only quoted when it's a real majority.
export function peakAdvice(peak, { tagName, outOf10 }) {
  const parts = [`${tagName} tends to go best here.`];
  if (outOf10 >= 5) parts.push(`About ${outOf10} in 10 sessions starting in this window go well.`);
  if (partOfDay(peak.start) === "night") parts.push("It's late, so keep an eye on your sleep.");
  return parts.join(" ");
}

// What to say about the worst window: always pointing at the peak for the
// hard work, and the rest matched to the time of day.
export function dipAdvice(dip, peak) {
  const save = `Save the hard work for ${windowLabel(peak.start, peak.end)}.`;
  switch (partOfDay(dip.start)) {
    case "night":
      return `Sessions starting this late tend to go worse for you. If you can, rest. ${save}`;
    case "early":
      return `Early starts here tend to go worse for you. Ease in with something small. ${save}`;
    case "morning":
      return `Sessions here tend to go worse for you. Warm up with small tasks. ${save}`;
    case "midday":
      return `A common slump. Keep it light with quick tasks, or step away for a break. ${save}`;
    case "afternoon":
      return `Sessions here tend to go worse for you. Quick tasks and admin fit best. ${save}`;
    default:
      return `Winding down: good for planning tomorrow or light tasks. ${save}`;
  }
}

// One honest line for a day with no peak to point at, so the card is never
// silently empty.
export function flatMessage(fc) {
  if (fc.reason === "few-hours") return "Your sessions fall in too few hours to compare yet.";
  if (fc.reason === "usual") return "Today's forecast has nothing to add to your usual best hours.";
  if (fc.reason === "no-better") return "No hour is reliably better for you yet, so there's no best time to point at.";
  const pts = Math.round((fc.spread ?? 0) * 100);
  return `No hour stands out yet: your best and worst hours differ by ${pts < 1 ? "under 1 point" : pts === 1 ? "1 point" : `${pts} points`}.`;
}

/** "6 to 8 AM, 10 AM to 12 PM and 9 to 11 PM" */
export function windowsText(windows) {
  const t = windows.map((w) => windowLabel(w.start, w.end));
  return t.length > 1 ? `${t.slice(0, -1).join(", ")} and ${t[t.length - 1]}` : t[0];
}

// "9 to 11 AM", "11 AM to 1 PM", "9 PM to 12 AM": hours are 0-24.
export function hourLabel(h) {
  const hh = ((h % 24) + 24) % 24;
  const suffix = hh < 12 ? "AM" : "PM";
  const n = hh % 12 === 0 ? 12 : hh % 12;
  return { n, suffix };
}

export function windowLabel(start, end) {
  if (!usesHour12()) return `${formatHour(start)} to ${formatHour(end)}`;
  const a = hourLabel(start);
  const b = hourLabel(end);
  return a.suffix === b.suffix ? `${a.n} to ${b.n} ${b.suffix}` : `${a.n} ${a.suffix} to ${b.n} ${b.suffix}`;
}

// Where a reminder for the peak should go: today's peak if it's still at
// least 15 minutes away, else tomorrow's. `forToday`/`forTomorrow` are
// buildForecast results for those two days.
export function nextPeakStart(now, forToday, forTomorrow) {
  const at = (day, h) => {
    const d = new Date(day);
    d.setHours(h, 0, 0, 0);
    return d;
  };
  if (forToday?.peak) {
    const t = at(now, forToday.peak.start);
    if (t.getTime() - now.getTime() >= 15 * 60000) return { when: t, day: "today", window: forToday.peak };
  }
  if (forTomorrow?.peak) {
    const tomorrow = new Date(now);
    tomorrow.setDate(tomorrow.getDate() + 1);
    return { when: at(tomorrow, forTomorrow.peak.start), day: "tomorrow", window: forTomorrow.peak };
  }
  return null;
}
