// COPY of frontend/src - do not edit here. See backend/scripts/sync-brain.mjs.
// How today, this week and a deadline are likely to turn out, and why a day
// went the way it did (see HANDOVER "Odds, not guesses").
//
// Everything is answered by the person's own past days, played out again:
// "of the days that looked like today at this hour, how did they end?".
// No fetching, no React. Tests: test/day-odds.test.js.
//
// Days are local calendar days, the same as the daily goal, the streak and the
// weekly budgets, so all of them give one answer. Breaks (7+ empty days) are
// left out by the same rule as every other average (analytics.js "Breaks").

import { activeHistoryDays, localDayKey, startOfLocalDay } from "./analytics.js";

// Fewer past days than this and nothing is claimed.
export const MIN_DAYS = 14;
export const HISTORY_DAYS = 120;
// Recent days count more; half as much every two weeks.
export const HALF_LIFE_DAYS = 14;
// How alike two days must be, by time logged so far (on a square-root scale:
// 0 against 20 minutes matters more than 200 against 220).
const ALIKE = 3;
// Room for a week that is simply better or worse than usual.
const LEVEL_DOUBT = 0.35;
const DRAWS = 3000;
const BIAS_POWER = 0.75;
// The range shown is meant to hold on 6 days in 10.
export const RANGE = [0.2, 0.8];

const DAY_MIN = 1440;

// ---------------------------------------------------------------------
// Days
// ---------------------------------------------------------------------
// Minutes since local midnight, per day: { key -> [[from, to, startedHere]] }.
function partsByDay(sessions, tagIds) {
  const map = new Map();
  for (const s of sessions) {
    if (!s.ended_at || (tagIds && !tagIds.has(s.tag_id))) continue;
    const end = new Date(s.ended_at);
    let from = new Date(s.started_at);
    let first = true;
    while (from < end) {
      const day = startOfLocalDay(from);
      const next = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1);
      const to = end < next ? end : next;
      const key = localDayKey(day);
      if (!map.has(key)) map.set(key, []);
      map.get(key).push([(from - day) / 60000, (to - day) / 60000, first]);
      from = to;
      first = false;
    }
  }
  return map;
}

const dayOf = (date, parts = []) => ({ date, parts, total: parts.reduce((a, [x, y]) => a + y - x, 0) });

/** Finished days, newest first, and today. `tagIds` (a Set) looks only at time
 *  on those tags; which days count as a break is still judged on all of it. */
export function prepareDays(sessions, now = new Date(), { skipBreaks = true, tagIds = null, count = HISTORY_DAYS } = {}) {
  const all = partsByDay(sessions, null);
  const own = tagIds ? partsByDay(sessions, tagIds) : all;
  let earliest = null;
  const totals = new Map();
  for (const s of sessions) if (s.ended_at && (!earliest || new Date(s.started_at) < earliest)) earliest = new Date(s.started_at);
  for (const [k, parts] of all) totals.set(k, dayOf(null, parts).total * 60);
  const days = activeHistoryDays(totals, earliest ? startOfLocalDay(earliest) : null, now, count, skipBreaks).map((d) => dayOf(d, own.get(localDayKey(d))));
  const today = startOfLocalDay(now);
  return { days, today: dayOf(today, own.get(localDayKey(today))), minute: (now - today) / 60000 };
}

/** Minutes logged on a day before `minute`. */
export function loggedBefore(day, minute) {
  let sum = 0;
  for (const [a, b] of day.parts) if (a < minute) sum += Math.min(b, minute) - a;
  return sum;
}

// ---------------------------------------------------------------------
// Today
// ---------------------------------------------------------------------
const recency = (i, half = HALF_LIFE_DAYS) => 0.5 ** (i / half);

// Each past day as a possible rest of today: [{ rest, w }]. `extra`: minutes of
// focus from now that are taken as given.
function restOfToday(days, minute, done, extra = 0) {
  return days.map((d, i) => {
    const gap = (Math.sqrt(loggedBefore(d, minute)) - Math.sqrt(done)) / ALIKE;
    return { rest: d.total - loggedBefore(d, minute + extra), w: recency(i) * (Math.exp(-0.5 * gap * gap) + 1e-3) };
  });
}

function weightedQuantile(items, q) {
  const s = [...items].sort((a, b) => a.v - b.v);
  const W = s.reduce((a, x) => a + x.w, 0);
  let acc = 0;
  let prev = null;
  for (const x of s) {
    const at = (acc + x.w / 2) / W;
    if (at >= q) return prev ? prev.v + ((x.v - prev.v) * (q - prev.at)) / (at - prev.at || 1) : x.v;
    prev = { v: x.v, at };
    acc += x.w;
  }
  return s[s.length - 1].v;
}

const share = (items, test) => items.reduce((a, x) => a + (test(x.v) ? x.w : 0), 0) / items.reduce((a, x) => a + x.w, 0);

/** @returns null below MIN_DAYS, else { done, low, mid, high, goal, chance,
 *  chanceWithHour } in minutes and 0..1. */
export function todayOdds(days, { minute, done, goalMinutes = null }) {
  if (days.length < MIN_DAYS) return null;
  const ends = restOfToday(days, minute, done).map((x) => ({ v: done + x.rest, w: x.w }));
  const out = { done, low: weightedQuantile(ends, RANGE[0]), mid: weightedQuantile(ends, 0.5), high: weightedQuantile(ends, RANGE[1]), goal: goalMinutes, chance: null, chanceWithHour: null };
  if (goalMinutes > 0) {
    out.chance = done >= goalMinutes ? 1 : share(ends, (v) => v >= goalMinutes);
    if (done < goalMinutes && minute + 60 <= DAY_MIN) {
      const more = restOfToday(days, minute, done, 60).map((x) => ({ v: done + 60 + x.rest, w: x.w }));
      out.chanceWithHour = Math.max(out.chance, share(more, (v) => v >= goalMinutes));
    }
  }
  return out;
}

// ---------------------------------------------------------------------
// Several days
// ---------------------------------------------------------------------
// The same numbers every time for the same inputs, so odds don't flicker.
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function picker(weights) {
  const cum = [];
  let acc = 0;
  for (const w of weights) cum.push((acc += w));
  return (u) => {
    const x = u * acc;
    let lo = 0;
    let hi = cum.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cum[mid] > x) hi = mid;
      else lo = mid + 1;
    }
    return lo;
  };
}

// How hopeful the past makes these odds. Someone doing a little less each week
// always looks busier in their history than in the days that follow. So the same
// forecast is made for each of the last BIAS_DAYS days, from what came before
// it, and compared with what those days really held. Half the average miss is
// taken off (or added): all of it would chase noise.
export const BIAS_DAYS = 28;
const BIAS_SPAN = 4;
export function forecastBias(days) {
  let real = 0;
  let expected = 0;
  let n = 0;
  for (let k = BIAS_SPAN - 1; k < BIAS_DAYS && days.length - k - 1 >= MIN_DAYS; k++) {
    let w = 0;
    let sum = 0;
    let all = 0;
    const m = days.length - k - 1;
    for (let i = 0; i < m; i++) {
      const v = days[k + 1 + i].total;
      w += recency(i);
      sum += recency(i) * v;
      all += v;
    }
    expected += (sum / w + all / m) / 2;
    for (let j = 0; j < BIAS_SPAN; j++) real += days[k - j].total / BIAS_SPAN;
    n += 1;
  }
  if (n < 7 || expected <= 0) return 1;
  return Math.max(0.5, Math.min(1.25, (real / expected) ** BIAS_POWER));
}

// Totals of `count` whole days ahead. Half the draws lean on the last weeks,
// half on everything: recent form alone was too sure of itself. Days are drawn
// in pairs, because good and bad days come in runs.
function drawAhead(days, count, r, out) {
  const bias = forecastBias(days);
  const recent = picker(days.map((_, i) => recency(i)));
  const any = picker(days.map(() => 1));
  for (let n = 0; n < out.length; n++) {
    const pick = n % 2 ? any : recent;
    let sum = 0;
    for (let left = count; left > 0; ) {
      const i = pick(r());
      sum += days[i].total * Math.min(1, left);
      left -= 1;
      if (left > 0) {
        sum += days[Math.max(0, i - 1)].total * Math.min(1, left);
        left -= 1;
      }
    }
    const z = Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
    out[n] += bias * sum * Math.exp(LEVEL_DOUBT * z);
  }
}

/** How much more focus is likely from now to the end of `daysAfterToday` more
 *  days (a fraction is part of a day). Returns every draw, in minutes. */
export function drawsAhead({ days, minute, done }, daysAfterToday, { extra = 0, untilMinute = DAY_MIN } = {}) {
  const r = rng(20261226 + days.length);
  const out = new Array(DRAWS).fill(0);
  const rest = restOfToday(days, minute, done, extra);
  const pick = picker(rest.map((x) => x.w));
  // Due later today: only the part of the day before that.
  const cut = untilMinute < DAY_MIN && daysAfterToday <= 0;
  for (let n = 0; n < DRAWS; n++) {
    const i = pick(r());
    out[n] = extra + (cut ? Math.max(0, loggedBefore(days[i], untilMinute) - loggedBefore(days[i], minute + extra)) : rest[i].rest);
  }
  if (daysAfterToday > 0) drawAhead(days, daysAfterToday, r, out);
  return out;
}

const chanceOf = (draws, need) => draws.reduce((a, v) => a + (v >= need ? 1 : 0), 0) / draws.length;

/** @returns null below MIN_DAYS, else { chance, chanceWithHour, expected } */
export function aheadOdds(state, needMinutes, daysAfterToday, opts = {}) {
  if (state.days.length < MIN_DAYS) return null;
  const draws = drawsAhead(state, daysAfterToday, opts);
  const expected = [...draws].sort((a, b) => a - b)[Math.floor(draws.length / 2)];
  if (needMinutes <= 0) return { chance: 1, chanceWithHour: null, expected };
  const chance = chanceOf(draws, needMinutes);
  const room = (daysAfterToday > 0 ? DAY_MIN : (opts.untilMinute ?? DAY_MIN)) - state.minute;
  const chanceWithHour = room >= 60 && state.minute + 60 <= DAY_MIN ? Math.max(chance, chanceOf(drawsAhead(state, daysAfterToday, { ...opts, extra: 60 }), needMinutes)) : null;
  return { chance, chanceWithHour, expected };
}

/** Whole days left after today in a Monday-start week. */
export function daysLeftInWeek(now) {
  return (7 - now.getDay()) % 7;
}

/** "40%", in steps of five; never 0% or 100% for something still open. */
export function chanceText(p) {
  if (p < 0.05) return "under 5%";
  if (p > 0.95) return "over 95%";
  return `${Math.round(p * 20) * 5}%`;
}

// ---------------------------------------------------------------------
// Checking itself
// ---------------------------------------------------------------------
export const CHECK_DAYS = 20;
export const CHECK_MINUTE = 16 * 60;

/** Replays the last finished days as they stood at 4 PM, each knowing only the
 *  days before it. "usual" always says whatever had happened most often. */
export function checkDays(days, goalMinutes = null, count = CHECK_DAYS) {
  let n = 0;
  let inRange = 0;
  let right = 0;
  let usualRight = 0;
  for (let k = 0; k < count && days.length - k - 1 >= MIN_DAYS; k++) {
    const d = days[k];
    const before = days.slice(k + 1);
    const o = todayOdds(before, { minute: CHECK_MINUTE, done: loggedBefore(d, CHECK_MINUTE), goalMinutes });
    n += 1;
    if (d.total >= o.low - 1 && d.total <= o.high + 1) inRange += 1;
    if (goalMinutes > 0) {
      const met = d.total >= goalMinutes;
      if (o.chance >= 0.5 === met) right += 1;
      if (before.filter((x) => x.total >= goalMinutes).length / before.length >= 0.5 === met) usualRight += 1;
    }
  }
  return n >= 10 ? { n, inRange, right, usualRight, goal: goalMinutes > 0 } : null;
}

// ---------------------------------------------------------------------
// Why
// ---------------------------------------------------------------------
const median = (v) => {
  const s = [...v].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
// A part under this is a false start, not a session.
const REAL_SESSION_MIN = 5;
const realParts = (d) => d.parts.filter(([a, b]) => b - a >= REAL_SESSION_MIN);
// Work begun before this hour is the end of last night, not an early start.
export const NIGHT_ENDS_MINUTE = 4 * 60;
const firstStart = (d) => {
  const own = realParts(d).filter(([a, , here]) => here && a >= NIGHT_ENDS_MINUTE);
  return own.length ? Math.min(...own.map(([a]) => a)) : null;
};

export const WHY_DAYS = 60;
const MIN_SIDE = 8;
const MIN_START_EFFECT = 0.25;

/** Do days that start earlier hold more focus? null unless clearly so. Split at
 *  the person's own middle start time, rounded to the hour. */
export function startEffect(days) {
  const rows = days
    .slice(0, WHY_DAYS)
    .map((d) => ({ start: firstStart(d), total: d.total }))
    .filter((r) => r.start != null);
  if (rows.length < MIN_SIDE * 2) return null;
  const hour = Math.round(median(rows.map((r) => r.start)) / 60);
  const early = rows.filter((r) => r.start < hour * 60).map((r) => r.total);
  const late = rows.filter((r) => r.start >= hour * 60).map((r) => r.total);
  if (early.length < MIN_SIDE || late.length < MIN_SIDE) return null;
  const mean = (v) => v.reduce((a, b) => a + b, 0) / v.length;
  const variance = (v) => v.reduce((a, b) => a + (b - mean(v)) ** 2, 0) / (v.length - 1);
  const a = mean(early);
  const b = mean(late);
  const t = (a - b) / Math.sqrt(variance(early) / early.length + variance(late) / late.length);
  if (a < b * (1 + MIN_START_EFFECT) || t < 2) return null;
  return { hour, early: a, late: b, days: rows.length, t };
}

/** Why a day (one of `days`, by position) was high or low. null when it was
 *  an ordinary day, an empty one, or nothing in it stands out. */
export function whyDay(days, index = 0) {
  const d = days[index];
  const others = days.slice(index + 1, index + 1 + WHY_DAYS).filter((x) => realParts(x).length > 0);
  if (!d || others.length < MIN_DAYS) return null;
  const mine = realParts(d);
  if (mine.length === 0) return null;
  const totals = others.map((x) => x.total).sort((a, b) => a - b);
  const usual = median(totals);
  const at = (q) => totals[Math.floor(q * (totals.length - 1))];
  const direction = d.total >= at(0.75) && d.total >= usual * 1.4 ? "high" : d.total <= at(0.25) && d.total <= usual * 0.7 ? "low" : null;
  if (!direction) return null;
  const sign = direction === "high" ? 1 : -1;

  // A day is sessions x length, so the two shares of the gap add up.
  const count = { mine: mine.length, usual: Math.max(1, Math.round(median(others.map((x) => realParts(x).length)))) };
  const length = (parts) => parts.reduce((a, [x, y]) => a + y - x, 0) / parts.length;
  const len = { mine: length(mine), usual: median(others.map((x) => length(realParts(x)))) };
  const byCount = sign * Math.log(count.mine / count.usual);
  const byLength = sign * Math.log(len.mine / len.usual);
  const gap = Math.max(0, byCount) + Math.max(0, byLength);
  const reasons = [];
  if (gap > 0 && byCount / gap >= 0.3) reasons.push({ kind: "count", ...count, size: byCount });
  if (gap > 0 && byLength / gap >= 0.3) reasons.push({ kind: "length", ...len, size: byLength });
  reasons.sort((a, b) => b.size - a.size);
  const effect = startEffect(days.slice(index + 1));
  const start = firstStart(d);
  if (effect && start != null && (start < effect.hour * 60) === (direction === "high")) reasons.push({ kind: "start", start, ...effect });
  if (reasons.length === 0) return null;
  return { direction, date: d.date, total: d.total, usual, reasons: reasons.slice(0, 2) };
}
