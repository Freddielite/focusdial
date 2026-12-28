// The Week map (components/WeekMap.jsx): a week's sessions, plans, calendar and
// distractions on one grid of days and hours, and what the last four weeks say
// about planning at each part of the day. Pure. Tests: test/week-map.test.js.
import { clearDifference, workedAt } from "./brainLearn.js";
import { localDayKey } from "./learning.js";

const MIN = 60000;
export const FINDING_DAYS = 28;
const MIN_BLOCKS = 12; // in all
const MIN_PER_PART = 4;

// An hour is in one part only. `night` runs past midnight.
export const PARTS = [
  { key: "morning", from: 5, to: 12, name: "morning", plural: "mornings" },
  { key: "afternoon", from: 12, to: 17, name: "afternoon", plural: "afternoons" },
  { key: "evening", from: 17, to: 22, name: "evening", plural: "evenings" },
  { key: "night", from: 22, to: 5, name: "night", plural: "nights" },
];
const holds = (p, h) => (p.from < p.to ? h >= p.from && h < p.to : h >= p.from || h < p.to);
export const partOf = (hour) => PARTS.find((p) => holds(p, hour));
/** "12-17", as saved with "Plan fewer then", back to its part. */
export const partFromHours = (text) => PARTS.find((p) => `${p.from}-${p.to}` === text) || null;
export const hoursOf = (part) => `${part.from}-${part.to}`;

/** The Monday `back` weeks before this one, at midnight. */
export function mondayBack(now, back = 0) {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7) - back * 7);
}

// A stretch of time as hours on one day's column, or null when it's not on it.
function onDay(from, to, start, end) {
  const a = Math.max(from, start.getTime());
  const b = Math.min(to, end.getTime());
  if (!(b > a)) return null;
  const hour = (t) => new Date(t).getHours() + new Date(t).getMinutes() / 60;
  return { from: a === start.getTime() ? 0 : hour(a), to: b === end.getTime() ? 24 : hour(b) };
}

/**
 * @param sessions  finished ones, and a running one with ended_at set to now
 * @param plans     day_plans rows: each day's plan as first made
 * @param today     the plan as it stands now ([{ title, start, minutes }]), or null
 * @param busy      calendar events ([{ title, start, end }])
 * @returns { days: [{ date, key, isToday, future, seconds, focus, missed, ahead, busy }], from, to }
 */
export function buildWeekMap({ monday, sessions = [], plans = [], today = null, busy = [], now = new Date(), activeStart = 9, activeEnd = 21 }) {
  const t = now.getTime();
  const todayKey = localDayKey(now);
  const spans = sessions.map((s) => [new Date(s.started_at).getTime(), new Date(s.ended_at).getTime()]);
  const days = Array.from({ length: 7 }, (_, i) => {
    const start = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i);
    const end = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i + 1);
    const key = localDayKey(start);
    const focus = [];
    let seconds = 0;
    sessions.forEach((s, j) => {
      const at = onDay(spans[j][0], spans[j][1], start, end);
      if (!at) return;
      seconds += (Math.min(spans[j][1], end) - Math.max(spans[j][0], start)) / 1000;
      const pulled = (s.pulled_minutes || []).map((m) => onDay(spans[j][0] + m * MIN, spans[j][0] + m * MIN + 1000, start, end)?.from).filter((h) => h != null);
      focus.push({ id: s.id, color: s.tag_color || null, pulled, ...at });
    });
    const block = (b) => ({ title: b.title, minutes: b.minutes, start: b.start, ...onDay(new Date(b.start).getTime(), new Date(b.start).getTime() + b.minutes * MIN, start, end) });
    const ends = (b) => new Date(b.start).getTime() + b.minutes * MIN;
    const planned = (plans.find((p) => p.day === key)?.blocks || []).filter((b) => ends(b) > start.getTime() && new Date(b.start) < end);
    const missed = planned.filter((b) => ends(b) <= t && workedAt(new Date(b.start).getTime(), b.minutes, spans) === 0).map(block);
    // What's still to come follows the plan as it is now, not as it was this morning.
    const ahead = (key === todayKey && today ? today : planned).filter((b) => ends(b) > t && new Date(b.start) >= start && new Date(b.start) < end && workedAt(new Date(b.start).getTime(), b.minutes, spans) === 0).map(block);
    const events = busy.map((e) => ({ title: e.title, start: e.start, end: e.end, at: onDay(new Date(e.start).getTime(), new Date(e.end).getTime(), start, end) })).filter((e) => e.at).map(({ at, ...e }) => ({ ...e, ...at }));
    return { date: start, key, isToday: key === todayKey, future: start.getTime() > t, seconds, focus, missed, ahead, busy: events };
  });
  // Your active hours, wider when something lies outside them.
  let from = activeStart;
  let to = Math.max(activeEnd, activeStart + 6);
  for (const d of days)
    for (const x of [...d.focus, ...d.missed, ...d.ahead]) {
      from = Math.min(from, Math.floor(x.from));
      to = Math.max(to, Math.ceil(x.to));
    }
  return { days, from: Math.max(0, from), to: Math.min(24, to) };
}

/**
 * The part of the day where planned sessions don't happen, against the one where
 * they do, over the last four weeks. Null unless luck would almost never make so
 * big a difference (clearDifference), and plans there mostly fail.
 * @returns null or { worst: { part, done, n }, best: { part, done, n } }
 */
export function findWeakPart({ plans = [], sessions = [], now = new Date() }) {
  const today = localDayKey(now);
  const since = localDayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - FINDING_DAYS));
  const spans = sessions.map((s) => [new Date(s.started_at).getTime(), new Date(s.ended_at).getTime()]);
  const ys = [];
  const groups = new Map();
  for (const p of plans) {
    if (p.day >= today || p.day < since || !p.blocks?.length) continue;
    const got = p.blocks.map((b) => (workedAt(new Date(b.start).getTime(), b.minutes, spans) > 0 ? 1 : 0));
    const start = new Date(`${p.day}T00:00:00`).getTime();
    // A day off says nothing about afternoons: all its misses count as one.
    const idle = !spans.some(([a, b]) => b > start && a < start + 86400000);
    p.blocks.forEach((b, i) => {
      const part = partOf(new Date(b.start).getHours());
      const g = groups.get(part.key) || { key: part.key, part, items: [], n: 0, done: 0 };
      g.items.push([ys.length, idle ? 1 / p.blocks.length : 1]);
      g.n += 1;
      g.done += got[i];
      groups.set(part.key, g);
      ys.push(got[i]);
    });
  }
  if (ys.length < MIN_BLOCKS) return null;
  const tried = [...groups.values()].filter((g) => g.items.reduce((a, [, w]) => a + w, 0) >= MIN_PER_PART);
  // Same order whatever order the plans came in, so the answer holds still.
  tried.sort((a, b) => a.part.from - b.part.from);
  const d = clearDifference(tried, ys, "parts");
  if (!d) return null;
  const pick = (key) => (({ part, done, n }) => ({ part, done, n }))(groups.get(key));
  const worst = pick(d.worst.key);
  const best = pick(d.best.key);
  return worst.done / worst.n <= 0.4 && best.done / best.n >= 0.5 ? { worst, best } : null;
}

/** Where most of a week's focus was: { part, seconds, total }, or null when it's
 *  spread out or there's too little to say. */
export function mainPart(days) {
  const sums = new Map(PARTS.map((p) => [p.key, 0]));
  let total = 0;
  for (const d of days)
    for (const f of d.focus)
      for (let m = Math.round(f.from * 60); m < Math.round(f.to * 60); m++) {
        const { key } = partOf(Math.floor(m / 60));
        sums.set(key, sums.get(key) + 60);
        total += 60;
      }
  const [key, seconds] = [...sums].sort((a, b) => b[1] - a[1])[0];
  return total >= 2 * 3600 && seconds / total >= 0.5 ? { part: PARTS.find((p) => p.key === key), seconds, total } : null;
}
