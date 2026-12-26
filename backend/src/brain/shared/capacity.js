// COPY of frontend/src - do not edit here. See backend/scripts/sync-brain.mjs.
// Capacity-aware deadline pace.
//
// The old check judged every deadline on its own against your whole
// daily average: two deadlines needing 1h 54m and 1h 40m a day were
// both "On track" against a 1h 52m average, even though together they
// need 3h 34m a day. Your hours are shared, so this judges each
// deadline by everything that is due on or before it (earliest
// deadline first, the standard feasibility test for a single worker):
//
//   load(d) = remaining hours of every open deadline due no later than d
//   pace(d) = load(d) / working days until d is due
//
// "Working days" leaves out the weekly rest day, if one is set: you
// said you won't work then, so it isn't capacity.
//
// This file is pure (no imports, no DOM) and kept byte-for-byte
// identical to backend/src/lib/capacity.js, so the cards in the app and
// the push alerts from the cron job always agree. Change both together.

export const PACE_THRESHOLDS = { ahead: 0.7, onTrack: 1.05, tight: 1.5 };

const DAY_MS = 24 * 60 * 60 * 1000;

// Days between nowMs and dueMs (fractional), minus whole rest days that
// fall inside that window. `weekdayOf(ms)` returns 0-6 for the local
// weekday of a moment; the caller decides what "local" means (the
// browser's zone, or the cron job's shifted clock).
export function workingDaysBetween(nowMs, dueMs, restDayOfWeek, weekdayOf) {
  const total = (dueMs - nowMs) / DAY_MS;
  if (total <= 0 || restDayOfWeek == null || !weekdayOf) return total;
  let rest = 0;
  // Walk day by day; capped at about two years so a far-off deadline
  // can't make this loop long.
  const steps = Math.min(Math.ceil(total), 730);
  for (let i = 0; i < steps; i++) {
    const segStart = nowMs + i * DAY_MS;
    const segEnd = Math.min(segStart + DAY_MS, dueMs);
    if (weekdayOf(segStart) === restDayOfWeek) rest += (segEnd - segStart) / DAY_MS;
  }
  // Never let rest days eat the whole window: a deadline due on your
  // rest day still has the time before it.
  return Math.max(total - rest, Math.min(total, 0.25));
}

// Your usual hours for each weekday, from recent active-history days:
// days = [{ weekday: 0-6, hours }]. A weekday with few samples is pulled
// toward your overall average (adds PRIOR_DAYS imaginary average days),
// so two lucky Saturdays don't make Saturday look like a 6-hour day.
// Returns an array of 7 numbers (hours), or null with no data.
const PRIOR_DAYS = 2;
export function computeWeekdayCapacity(days, overallAvgHours) {
  if (!days || days.length === 0 || !(overallAvgHours >= 0)) return null;
  const sum = new Array(7).fill(0);
  const n = new Array(7).fill(0);
  for (const d of days) {
    sum[d.weekday] += d.hours;
    n[d.weekday] += 1;
  }
  return sum.map((s, i) => (s + PRIOR_DAYS * overallAvgHours) / (n[i] + PRIOR_DAYS));
}

// Hours your pace covers between two moments: each (part of a) day
// counts that weekday's capacity, the rest day counts zero. With no
// weekday capacity this is exactly avg x working days, as before.
export function capacityHoursBetween(nowMs, dueMs, { avgDailyHours, weekdayHours = null, restDayOfWeek = null, weekdayOf = null }) {
  if (!(dueMs > nowMs)) return 0;
  if (!weekdayHours || !weekdayOf) {
    return Math.max(0, avgDailyHours) * workingDaysBetween(nowMs, dueMs, restDayOfWeek, weekdayOf);
  }
  let total = 0;
  const steps = Math.min(Math.ceil((dueMs - nowMs) / DAY_MS), 730);
  for (let i = 0; i < steps; i++) {
    const segStart = nowMs + i * DAY_MS;
    const segEnd = Math.min(segStart + DAY_MS, dueMs);
    const wd = weekdayOf(segStart);
    if (wd === restDayOfWeek) continue;
    total += ((segEnd - segStart) / DAY_MS) * Math.max(0, weekdayHours[wd] || 0);
  }
  return total;
}

export function statusForRatio(ratio) {
  if (ratio <= PACE_THRESHOLDS.ahead) return "ahead";
  if (ratio <= PACE_THRESHOLDS.onTrack) return "onTrack";
  if (ratio <= PACE_THRESHOLDS.tight) return "tight";
  return "behind";
}

// items: [{ id, remainingHours, dueMs }] for open deadlines only (not
// done/archived). Returns a Map id -> {
//   status, ownHoursPerDay, sharedHoursPerDay, sharedWith, workingDays
// }. `sharedWith` counts the other open deadlines due first that this
// one has to share time with.
// weekdayHours (optional, from computeWeekdayCapacity): judge against
// what you usually do on the actual days ahead instead of a flat average.
export function computeCapacityPace(items, avgDailyHours, { nowMs, restDayOfWeek = null, weekdayOf = null, weekdayHours = null } = {}) {
  const out = new Map();
  const sorted = [...items].sort((a, b) => a.dueMs - b.dueMs);
  let cumulative = 0;
  let open = 0;
  for (const item of sorted) {
    const remaining = Math.max(0, Number(item.remainingHours) || 0);
    if (remaining > 0) {
      cumulative += remaining;
      open += 1;
    }
    const hoursLeft = (item.dueMs - nowMs) / 3_600_000;
    const workingDays = workingDaysBetween(nowMs, item.dueMs, restDayOfWeek, weekdayOf);
    const perDay = (hours) => (workingDays > 0 ? hours / Math.max(workingDays, 1 / 24) : hours);
    const ownHoursPerDay = perDay(remaining);
    const sharedHoursPerDay = perDay(cumulative);

    const capacityHours = capacityHoursBetween(nowMs, item.dueMs, { avgDailyHours, weekdayHours, restDayOfWeek, weekdayOf });

    let status;
    if (remaining <= 0) status = "done";
    else if (hoursLeft <= 0) status = "overdue";
    else if (!(avgDailyHours > 0)) status = "unknown";
    // Load vs what your pace covers by the due date. With a flat average
    // this equals (shared per-day pace / average), the original rule.
    else status = capacityHours > 0 ? statusForRatio(cumulative / capacityHours) : "behind";

    out.set(item.id, {
      status,
      ownHoursPerDay,
      sharedHoursPerDay,
      sharedWith: remaining > 0 ? open - 1 : 0,
      workingDays,
      loadHours: cumulative,
      capacityHours,
    });
  }
  return out;
}

// This week, everything you've promised vs what your pace covers.
// budgets: [{ id, name, remainingHours, tagIds:Set }] (this week's
// targets, minus what's logged). deadlines: [{ id, title, tagId,
// remainingHours, ownHoursPerDay, dueMs }] (open ones). Deadline work is
// only counted for the part that falls before the week ends, and is
// skipped when its tag already belongs to a budget (that budget's hours
// are what you'd spend on it - counting both would double up).
export function computeWeekCommitment({ budgets = [], deadlines = [], avgDailyHours, nowMs, weekEndMs, restDayOfWeek = null, weekdayOf = null, weekdayHours = null }) {
  if (!(avgDailyHours > 0) || !(weekEndMs > nowMs)) return null;
  const daysLeft = workingDaysBetween(nowMs, weekEndMs, restDayOfWeek, weekdayOf);
  const budgetTagIds = new Set();
  for (const b of budgets) for (const id of b.tagIds || []) budgetTagIds.add(id);
  const budgetHours = budgets.reduce((sum, b) => sum + Math.max(0, b.remainingHours || 0), 0);
  let deadlineHours = 0;
  for (const d of deadlines) {
    if (!(d.remainingHours > 0)) continue;
    if (d.tagId != null && budgetTagIds.has(d.tagId)) continue;
    const daysInWeek = Math.min(daysLeft, workingDaysBetween(nowMs, Math.min(d.dueMs, weekEndMs), restDayOfWeek, weekdayOf));
    deadlineHours += Math.min(d.remainingHours, Math.max(0, d.ownHoursPerDay || 0) * Math.max(0, daysInWeek));
  }
  const committedHours = budgetHours + deadlineHours;
  const capacityHours = capacityHoursBetween(nowMs, weekEndMs, { avgDailyHours, weekdayHours, restDayOfWeek, weekdayOf });
  const biggest = [...budgets].sort((a, b) => (b.remainingHours || 0) - (a.remainingHours || 0))[0] || null;
  return {
    committedHours,
    budgetHours,
    deadlineHours,
    capacityHours,
    daysLeft,
    overByHours: Math.max(0, committedHours - capacityHours),
    overcommitted: committedHours > capacityHours * PACE_THRESHOLDS.onTrack && committedHours - capacityHours >= 0.5,
    biggestBudget: biggest && biggest.remainingHours > 0 ? biggest : null,
  };
}

// The whole picture in one read, for the planner's headline: the
// busiest stretch is the deadline whose shared pace is highest. Returns
// null when nothing is open.
export function summarizeCapacity(paceById, avgDailyHours) {
  let worst = null;
  for (const [id, p] of paceById) {
    if (p.status === "done" || p.status === "overdue") continue;
    if (!worst || p.sharedHoursPerDay > worst.sharedHoursPerDay) worst = { id, ...p };
  }
  if (!worst) return null;
  return {
    peakId: worst.id,
    peakHoursPerDay: worst.sharedHoursPerDay,
    avgDailyHours,
    ratio: avgDailyHours > 0 ? worst.sharedHoursPerDay / avgDailyHours : null,
    overcommitted: avgDailyHours > 0 && worst.sharedHoursPerDay / avgDailyHours > PACE_THRESHOLDS.onTrack,
  };
}
