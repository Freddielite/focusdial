// "What if I did more hours a day, or moved this deadline?" The planner's
// own maths (capacity.js) run on changed inputs. Pure; nothing is saved.
// Tests: test/what-if.test.js.

import { capacityHoursBetween, computeCapacityPace, PACE_THRESHOLDS } from "./capacity.js";

const DAY_MS = 86400000;

/** Move a moment by whole local days (daylight saving safe). */
export function shiftDays(ms, days) {
  const d = new Date(ms);
  d.setDate(d.getDate() + days);
  return d.getTime();
}

// items: [{ id, remainingHours, dueMs }]. hoursPerDay replaces the overall
// average; each weekday keeps its own shape (a light Sunday stays light),
// scaled by the same factor.
export function runScenario(items, { avgDailyHours, weekdayHours = null, hoursPerDay = avgDailyHours, shifts = {}, nowMs, restDayOfWeek = null, weekdayOf }) {
  const k = avgDailyHours > 0 ? hoursPerDay / avgDailyHours : 1;
  return computeCapacityPace(
    items.map((i) => (shifts[i.id] ? { ...i, dueMs: shiftDays(i.dueMs, shifts[i.id]) } : i)),
    hoursPerDay,
    { nowMs, restDayOfWeek, weekdayOf, weekdayHours: weekdayHours ? weekdayHours.map((h) => h * k) : null }
  );
}

// The fewest hours a day (rounded up to a quarter hour) that put every
// deadline On track, or null when nothing needs more, or when a due date
// has passed (no pace fixes that).
export function hoursNeeded(items, opts) {
  const pace = runScenario(items, { ...opts, hoursPerDay: opts.avgDailyHours });
  let worst = 0;
  for (const p of pace.values()) {
    if (p.status === "done") continue;
    if (p.status === "overdue" || !(p.capacityHours > 0)) return null;
    worst = Math.max(worst, p.loadHours / p.capacityHours);
  }
  if (worst <= PACE_THRESHOLDS.onTrack) return null;
  return Math.ceil(((opts.avgDailyHours * worst) / PACE_THRESHOLDS.onTrack) * 4) / 4;
}

// How many days later a due moment has to be for `loadHours` to fit your
// usual hours, day by day (so a light Sunday doesn't count as a full day).
export function daysToFit(loadHours, dueMs, { avgDailyHours, weekdayHours = null, restDayOfWeek = null, weekdayOf, nowMs }) {
  for (let days = 1; days <= 120; days++) {
    const due = shiftDays(dueMs, days);
    if (capacityHoursBetween(nowMs, due, { avgDailyHours, weekdayHours, restDayOfWeek, weekdayOf }) >= loadHours) return days;
  }
  return Math.max(1, Math.ceil(((loadHours / Math.max(avgDailyHours, 0.01)) * DAY_MS - (dueMs - nowMs)) / DAY_MS));
}
