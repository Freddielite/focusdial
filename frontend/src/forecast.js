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
// - The prediction is blended toward neutral by the model's confidence, the
//   same way Next up does it, so an early model draws a gentle curve and a
//   well-fed one a decisive one.

import { qualityVector, predict, usableQualityModel, buildTagMedians, isDeepWork } from "./learning.js";
import { NEUTRAL_FACTOR_SCORE } from "./priorityWeights.js";
import { durationSeconds } from "./analytics.js";

// Below this the model is too young to say anything about hours.
export const FORECAST_MIN_CONFIDENCE = 0.25;
export const ASSUMED_GAP_HOURS = 2;
// A peak/dip is a window of this many hour-starts (shown as that many hours).
export const WINDOW_HOURS = 2;
// If the best and worst windows differ by less than this, the day is "flat".
export const MIN_SPREAD = 0.08;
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
 * @param opts.activeStart/activeEnd  the person's active hours: the peak and
 *        dip are only looked for inside them
 * @returns {state, points, peak, dip, confidence, typical}
 *   state "learning": model missing or too young. "flat": no real difference
 *   between hours. "ready": peak (and usually dip) found.
 */
export function buildForecast(model, { sessions = [], date = new Date(), startHour = 9, endHour = 21, activeStart = 9, activeEnd = 21 } = {}) {
  const m = usableQualityModel(model);
  const confidence = m ? Math.max(0, Math.min(1, m.confidence ?? 0)) : 0;
  const typical = typicalSession(sessions);
  if (!m || confidence < FORECAST_MIN_CONFIDENCE) {
    return { state: "learning", points: [], peak: null, dip: null, confidence, typical };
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
      })
    );
    if (p == null) return { state: "learning", points: [], peak: null, dip: null, confidence, typical };
    points.push({ hour, p: NEUTRAL_FACTOR_SCORE + confidence * (p - NEUTRAL_FACTOR_SCORE) });
  }

  // Windows of WINDOW_HOURS session starts, inside the active hours.
  const windows = [];
  for (let i = 0; i + WINDOW_HOURS - 1 < points.length; i++) {
    const slice = points.slice(i, i + WINDOW_HOURS);
    const start = slice[0].hour;
    if (start < activeStart || start + WINDOW_HOURS > activeEnd) continue;
    windows.push({ start, end: start + WINDOW_HOURS, p: slice.reduce((a, b) => a + b.p, 0) / WINDOW_HOURS });
  }
  if (windows.length === 0) return { state: "flat", points, peak: null, dip: null, confidence, typical };
  const peak = windows.reduce((a, b) => (b.p > a.p ? b : a));
  const rest = windows.filter((w) => w.end <= peak.start || w.start >= peak.end);
  const dip = rest.length ? rest.reduce((a, b) => (b.p < a.p ? b : a)) : null;
  if (!dip || peak.p - dip.p < MIN_SPREAD) return { state: "flat", points, peak: null, dip: null, confidence, typical };
  return { state: "ready", points, peak, dip, confidence, typical };
}

// "9 to 11 AM", "11 AM to 1 PM", "9 PM to 12 AM": hours are 0-24.
export function hourLabel(h) {
  const hh = ((h % 24) + 24) % 24;
  const suffix = hh < 12 ? "AM" : "PM";
  const n = hh % 12 === 0 ? 12 : hh % 12;
  return { n, suffix };
}

export function windowLabel(start, end) {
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
