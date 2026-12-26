// The next seven days as a plan: what's left on each deadline and weekly
// budget, spread over the days by how much you usually do on each of them
// (a light Sunday gets little). Work you move by hand is pinned to its day
// and stays; everything else is laid out again around it. Pure.
// Tests: test/week-plan.test.js.

import { capacityHoursBetween } from "./capacity.js";
import { localDayKey } from "./learning.js";

export const WEEK_DAYS = 7;
const STEP = 15; // minutes
const MIN_CHUNK = 30;

const roundStep = (m) => Math.round(m / STEP) * STEP;

/**
 * @param pinsByDay  { "2026-12-28": { "deadline:<id>": 90 } } from /api/day-plans
 * @returns { days: [{ key, date, capacity, items, total, over }], unplaced: [{ key, title, minutes }], sources }
 *   Minutes everywhere. `capacity` for today is what's left of a usual day.
 */
export function buildWeekPlan({
  deadlines = [],
  budgets = [],
  avgDailyHours = 0,
  weekdayHours = null,
  restDayOfWeek = null,
  todayLoggedSeconds = 0,
  loggedTodayByTag = new Map(),
  pinsByDay = {},
  now = new Date(),
}) {
  const days = Array.from({ length: WEEK_DAYS }, (_, i) => {
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i);
    const wd = date.getDay();
    let capacity = wd === restDayOfWeek ? 0 : (weekdayHours ? weekdayHours[wd] : avgDailyHours) * 60;
    if (i === 0) capacity = Math.max(0, capacity - todayLoggedSeconds / 60);
    return { key: localDayKey(date), date, capacity, items: [], total: 0 };
  });
  const windowEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate() + WEEK_DAYS).getTime();
  const free = days.map((d) => d.capacity);
  const unplaced = [];
  const sources = new Map();

  // Lays `need` minutes of one source onto days[first..last].
  function place(source, need, first, last) {
    sources.set(source.key, { ...source, last });
    const eligible = [];
    let left = need;
    const put = (i, minutes, pinned) => {
      if (minutes <= 0) return;
      const had = days[i].items.find((x) => x.key === source.key);
      if (had) had.minutes += minutes;
      else days[i].items.push({ ...source, minutes, pinned });
      free[i] -= minutes;
      left -= minutes;
    };
    const pinnedDays = [];
    for (let i = first; i <= last; i++) {
      const pin = pinsByDay[days[i].key]?.[source.key];
      if (pin == null) {
        eligible.push(i);
        continue;
      }
      pinnedDays.push(i);
      const done = i === 0 && source.tagId ? (loggedTodayByTag.get(source.tagId) || 0) / 60 : 0;
      put(i, Math.min(Math.max(0, roundStep(pin - done)), Math.max(0, roundStep(left))), true);
    }
    if (left < STEP) return;
    // Evenly over the free room, in pieces of at least half an hour.
    const room = eligible.reduce((a, i) => a + Math.max(0, free[i]), 0);
    if (room > 0) {
      const share = Math.min(1, left / room);
      let carry = 0;
      const open = eligible.filter((i) => free[i] > 0);
      open.forEach((i, n) => {
        carry += Math.max(0, free[i]) * share;
        const final = n === open.length - 1;
        if (carry < MIN_CHUNK && !(final && carry >= STEP / 2)) return;
        // At most one rounding step over a day's room.
        const minutes = Math.min(final ? Math.max(STEP, roundStep(carry)) : roundStep(carry), Math.max(STEP, Math.ceil(free[i] / STEP) * STEP));
        put(i, minutes, false);
        carry -= minutes;
      });
    } else if (eligible.length === 0 && pinnedDays.length) {
      // Everything is pinned but there's more to do than when it was: add it
      // to the last pinned day that has some.
      const i = [...pinnedDays].reverse().find((d) => days[d].items.some((x) => x.key === source.key));
      if (i != null) put(i, roundStep(left), true);
    }
    if (left >= STEP) unplaced.push({ key: source.key, title: source.title, minutes: roundStep(left) });
  }

  const open = deadlines
    .filter((d) => d.status !== "done" && d.status !== "archived" && d.remainingHours > 0)
    .sort((a, b) => a.dueAt - b.dueAt);
  for (const d of open) {
    const dueMs = d.dueAt.getTime();
    let last = 0;
    for (let i = 0; i < WEEK_DAYS; i++) if (days[i].date.getTime() < dueMs) last = i;
    let need = d.remainingHours * 60;
    if (dueMs > windowEnd) {
      // Due after this week: only this week's fair share of it.
      const opts = { avgDailyHours, weekdayHours, restDayOfWeek, weekdayOf: (ms) => new Date(ms).getDay() };
      const inside = days.reduce((a, x) => a + x.capacity, 0);
      const later = capacityHoursBetween(windowEnd, dueMs, opts) * 60;
      need = inside + later > 0 ? (need * inside) / (inside + later) : 0;
    }
    place({ key: `deadline:${d.id}`, kind: "deadline", id: d.id, title: d.title, color: d.tag_color || null, tagId: d.tag_id || null, dueMs }, need, 0, last);
  }

  // Budgets count every hour on their tags, so deadline work on those tags
  // already covers part of them. This week's target runs to Sunday; the days
  // after belong to next week's.
  const sunday = days.findIndex((d) => d.date.getDay() === 0);
  for (const b of budgets) {
    const tagIds = new Set((b.tags || []).map((t) => t.id));
    if (tagIds.size === 0) continue;
    const color = b.color || b.tags[0]?.color || null;
    const source = { key: `budget:${b.id}`, kind: "budget", id: b.id, title: b.name, color, tagId: tagIds.size === 1 ? b.tags[0].id : null, dueMs: null };
    const covered = (from, to) => days.slice(from, to + 1).reduce((a, d) => a + d.items.reduce((x, it) => x + (it.kind === "deadline" && tagIds.has(it.tagId) ? it.minutes : 0), 0), 0);
    const thisWeek = (b.remainingSeconds || 0) / 60 - covered(0, sunday);
    if (thisWeek >= STEP) place(source, thisWeek, 0, sunday);
    if (sunday < WEEK_DAYS - 1) {
      const usual = (wd) => (wd === restDayOfWeek ? 0 : weekdayHours ? weekdayHours[wd] : avgDailyHours);
      const whole = [0, 1, 2, 3, 4, 5, 6].reduce((a, wd) => a + usual(wd), 0);
      const part = days.slice(sunday + 1).reduce((a, d) => a + usual(d.date.getDay()), 0);
      const next = whole > 0 ? ((b.targetSeconds || 0) / 60) * (part / whole) - covered(sunday + 1, WEEK_DAYS - 1) : 0;
      if (next >= STEP) place(source, next, sunday + 1, WEEK_DAYS - 1);
    }
  }

  for (const d of days) {
    d.total = d.items.reduce((a, i) => a + i.minutes, 0);
    d.over = d.total > d.capacity + STEP;
  }
  return { days, unplaced, sources };
}

/**
 * Moves one source's work from a day to another. Returns the pins to save,
 * { dayKey: { sourceKey: minutes } }: every day of that source is pinned as
 * shown, so nothing else of it shifts as a side effect.
 */
export function moveWork(plan, key, fromKey, toKey) {
  const changes = {};
  const from = plan.days.find((d) => d.key === fromKey)?.items.find((i) => i.key === key);
  if (!from || fromKey === toKey) return changes;
  const last = plan.sources.get(key)?.last ?? plan.days.length - 1;
  plan.days.forEach((d, i) => {
    if (i > last) return;
    const now = d.items.find((x) => x.key === key)?.minutes || 0;
    changes[d.key] = { [key]: d.key === fromKey ? 0 : d.key === toKey ? now + from.minutes : now };
  });
  return changes;
}
