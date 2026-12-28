// COPY of frontend/src - do not edit here. See backend/scripts/sync-brain.mjs.
// The focus profile: everything FocusDial knows about how this person
// works, compiled into one picture from data the app already collects
// (session times, lengths, tags, focus ratings, planned lengths, task
// estimates vs actual time, deadline outcomes).
//
// Two jobs:
//   1. Drive the app. The planner uses weekday capacity, the session
//      length picker defaults to the sweet spot, Next up favours the peak
//      window, deadline forms warn using estimate accuracy.
//   2. Describe the person on the "You" page, in plain sentences, each
//      with its evidence ("from 42 rated sessions") and a confidence.
//
// Every finding has a minimum-data gate and returns null below it: a
// claim from three sessions is a guess, and showing nothing is better
// than showing something wrong. All of it is pure (no React, no I/O) and
// runs in the browser, which knows the person's real local time zone.

import { formatHour, formatHourRange } from "./format.js";
import {
  durationSeconds,
  splitSessionByLocalHour,
  buildDayTotals,
  activeHistoryDays,
  localDayKey,
  startOfLocalDay,
  computeAvgDailyFocusSeconds,
} from "./analytics.js";
import { computeWeekdayCapacity } from "./capacity.js";
import { computeTagEstimateStats } from "./priorityEngine.js";
import { computeRhythmShift } from "./learning.js";
import { isFocused } from "./quality.js";

const DAY_MS = 24 * 60 * 60 * 1000;
export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const QUALITY_WEIGHT = { great: 1.4, focused: 1.25, neutral: 1, distracted: 0.6 };

function confidenceFor(n, medium, high) {
  return n >= high ? "high" : n >= medium ? "medium" : "low";
}

function median(nums) {
  if (nums.length === 0) return null;
  const s = [...nums].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function round5(min) {
  return Math.max(5, Math.round(min / 5) * 5);
}

export function hourLabel(h) {
  return formatHour(((h % 24) + 24) % 24);
}

function hoursText(h) {
  const mins = Math.round(Math.max(0, h) * 60);
  const hh = Math.floor(mins / 60);
  const mm = mins % 60;
  if (hh === 0) return `${mm}m`;
  return mm ? `${hh}h ${mm}m` : `${hh}h`;
}

// ---------------------------------------------------------------------
// 1. Real capacity by weekday
// ---------------------------------------------------------------------
// The last 8 weeks of active history (breaks skipped, same rule as the
// daily average), averaged per weekday and pulled toward the overall
// average where a weekday has few samples (capacity.js).
export function computeWeekdayProfile(sessions, now, { skipBreaks = true } = {}) {
  const { dayTotals, earliestDayStart } = buildDayTotals(sessions);
  const days = activeHistoryDays(dayTotals, earliestDayStart, now, 56, skipBreaks);
  if (days.length < 14) return null;
  const avgHours = computeAvgDailyFocusSeconds(sessions, now, { skipBreaks }) / 3600;
  const entries = days.map((d) => ({ weekday: d.getDay(), hours: (dayTotals.get(localDayKey(d)) || 0) / 3600 }));
  const hours = computeWeekdayCapacity(entries, avgHours);
  const counts = new Array(7).fill(0);
  for (const e of entries) counts[e.weekday] += 1;
  let busiest = 0;
  let quietest = 0;
  hours.forEach((h, i) => {
    if (h > hours[busiest]) busiest = i;
    if (h < hours[quietest]) quietest = i;
  });
  const mean = hours.reduce((a, b) => a + b, 0) / 7;
  return {
    hours,
    counts,
    days: days.length,
    avgHours,
    busiest: { weekday: busiest, hours: hours[busiest] },
    quietest: { weekday: quietest, hours: hours[quietest] },
    // Worth mentioning only if the week genuinely has a shape.
    varied: mean > 0 && (hours[busiest] - hours[quietest]) / mean >= 0.5,
    confidence: confidenceFor(days.length, 21, 42),
  };
}

// ---------------------------------------------------------------------
// 2. Sweet-spot session length
// ---------------------------------------------------------------------
// With enough focus ratings: the length band where the Focused rate is
// highest (ties go to the longer band), and what happens past it.
// Without ratings: your typical timer session, labelled as such.
const LENGTH_BANDS = [
  [0, 25],
  [25, 40],
  [40, 55],
  [55, 70],
  [70, 90],
  [90, 120],
  [120, Infinity],
];

export function computeSweetSpot(sessions, now) {
  const since = now.getTime() - 120 * DAY_MS;
  const recent = sessions.filter((s) => new Date(s.started_at).getTime() >= since && durationSeconds(s) >= 5 * 60);
  const rated = recent.filter((s) => s.quality);
  if (rated.length >= 12) {
    const bands = LENGTH_BANDS.map(([lo, hi]) => {
      const inBand = rated.filter((s) => {
        const m = durationSeconds(s) / 60;
        return m >= lo && m < hi;
      });
      const focused = inBand.filter((s) => isFocused(s.quality)).length;
      return { lo, hi, n: inBand.length, rate: inBand.length ? focused / inBand.length : 0, items: inBand };
    });
    const eligible = bands.filter((b) => b.n >= 5);
    if (eligible.length >= 2) {
      let best = eligible[0];
      for (const b of eligible) if (b.rate >= best.rate) best = b;
      const longer = rated.filter((s) => durationSeconds(s) / 60 >= best.hi);
      const longerRate = longer.length >= 5 ? longer.filter((s) => isFocused(s.quality)).length / longer.length : null;
      return {
        minutes: round5(median(best.items.map((s) => durationSeconds(s) / 60))),
        basis: "ratings",
        focusedRate: best.rate,
        longerRate,
        dropsAfter: longerRate != null && best.rate - longerRate >= 0.1 ? best.hi : null,
        rated: rated.length,
        confidence: confidenceFor(rated.length, 25, 60),
      };
    }
  }
  const timed = recent.filter((s) => s.source !== "manual").slice(-60);
  if (timed.length >= 10) {
    return {
      minutes: round5(median(timed.map((s) => durationSeconds(s) / 60))),
      basis: "typical",
      sessions: timed.length,
      confidence: "low",
    };
  }
  return null;
}

// ---------------------------------------------------------------------
// 3. Real peak hours
// ---------------------------------------------------------------------
// The best 2-hour window of the day, by time worked there weighted by
// how those sessions were rated (Focused counts more, Distracted less).
// It can wrap past midnight.
export function computePeakWindow(sessions, now) {
  const since = now.getTime() - 90 * DAY_MS;
  const recent = sessions.filter((s) => new Date(s.started_at).getTime() >= since);
  if (recent.length < 15) return null;
  const weighted = new Array(24).fill(0);
  let rated = 0;
  for (const s of recent) {
    if (s.quality) rated += 1;
    const w = QUALITY_WEIGHT[s.quality] ?? 1;
    for (const part of splitSessionByLocalHour(s)) weighted[part.hour] += part.seconds * w;
  }
  const total = weighted.reduce((a, b) => a + b, 0);
  if (total <= 0) return null;
  let bestStart = 0;
  let bestSum = -1;
  for (let h = 0; h < 24; h++) {
    const sum = weighted[h] + weighted[(h + 1) % 24];
    if (sum > bestSum) {
      bestSum = sum;
      bestStart = h;
    }
  }
  // It's chosen by time worked, nudged by ratings, so it can be where you
  // focus most without being where you focus best. Say which.
  const inside = (s) => {
    const h = new Date(s.started_at).getHours();
    return h === bestStart || h === (bestStart + 1) % 24;
  };
  const rate = (l) => l.filter((s) => isFocused(s.quality)).length / l.length;
  const inRated = recent.filter((s) => s.quality && inside(s));
  const outRated = recent.filter((s) => s.quality && !inside(s));
  const comparable = inRated.length >= 4 && outRated.length >= 4;
  return {
    startHour: bestStart,
    endHour: (bestStart + 2) % 24,
    best: comparable && rate(inRated) >= rate(outRated),
    inPct: comparable ? rate(inRated) * 100 : null,
    outPct: comparable ? rate(outRated) * 100 : null,
    share: bestSum / total,
    basis: rated / recent.length >= 0.3 ? "ratings" : "time",
    sessions: recent.length,
    confidence: confidenceFor(recent.length, 30, 80),
  };
}

export function isInPeakWindow(peak, date) {
  if (!peak) return false;
  const h = date.getHours();
  return peak.endHour > peak.startHour ? h >= peak.startHour && h < peak.endHour : h >= peak.startHour || h < peak.endHour;
}

// ---------------------------------------------------------------------
// 4. Estimate accuracy
// ---------------------------------------------------------------------
// Actual time / estimated time, per tag, from two sources: finished
// tasks with an estimate (time logged against the task) and finished
// tag-linked deadlines (hours logged on the tag vs the estimate).
export function computeEstimateAccuracy(sessions, completedTasks, deadlinesProgress, tags) {
  const perTag = new Map(); // tagId -> ratio[]
  const taskStats = computeTagEstimateStats(completedTasks || [], sessions);
  for (const [tagId, st] of taskStats) {
    const arr = perTag.get(tagId) || [];
    for (let i = 0; i < st.samples; i++) arr.push(st.ratio);
    perTag.set(tagId, arr);
  }
  for (const d of deadlinesProgress || []) {
    if (d.status !== "done" || !d.tag_id || !(Number(d.estimated_hours) > 0) || !(d.completedHours > 0)) continue;
    const arr = perTag.get(d.tag_id) || [];
    arr.push(d.completedHours / Number(d.estimated_hours));
    perTag.set(d.tag_id, arr);
  }
  const byTag = [];
  let allRatios = [];
  for (const [tagId, ratios] of perTag) {
    if (tagId == null) continue;
    allRatios = allRatios.concat(ratios);
    if (ratios.length < 2) continue;
    const ratio = ratios.reduce((a, b) => a + b, 0) / ratios.length;
    const tag = tags.find((t) => t.id === tagId);
    byTag.push({ tagId, name: tag?.name || "Untagged", color: tag?.color || null, ratio, n: ratios.length });
  }
  if (allRatios.length < 3) return null;
  const overall = allRatios.reduce((a, b) => a + b, 0) / allRatios.length;
  const notable = byTag.filter((t) => Math.abs(t.ratio - 1) >= 0.15).sort((a, b) => Math.abs(b.ratio - 1) - Math.abs(a.ratio - 1));
  return {
    overall,
    n: allRatios.length,
    byTag,
    worst: notable[0] || null,
    confidence: confidenceFor(allRatios.length, 6, 15),
  };
}

// How much to scale an estimate for this tag, or null when there's no
// meaningful pattern. Used to warn, never to change what you typed.
export function estimateMultiplier(estimates, tagId) {
  if (!estimates) return null;
  const t = estimates.byTag.find((x) => x.tagId === tagId);
  if (t && Math.abs(t.ratio - 1) >= 0.15) return { ratio: t.ratio, n: t.n, name: t.name, scope: "tag" };
  if (!tagId && Math.abs(estimates.overall - 1) >= 0.15 && estimates.n >= 5)
    return { ratio: estimates.overall, n: estimates.n, name: null, scope: "overall" };
  return null;
}

// ---------------------------------------------------------------------
// 5. Follow-through
// ---------------------------------------------------------------------
export const TARGET_MIN_SHARE = 0.4;
export function computeFollowThrough(sessions, deadlineTrackRecord, now) {
  const since = now.getTime() - 60 * DAY_MS;
  const planned = sessions.filter((s) => s.planned_minutes - (s.extended_minutes || 0) > 0 && new Date(s.started_at).getTime() >= since);
  const finished = planned.filter((s) => durationSeconds(s) >= (s.planned_minutes - (s.extended_minutes || 0)) * 60 * 0.9).length;
  // Hardly ever reached: the length is a rough number for this person, not a
  // promise, so there's no follow-through to report (backend qualityModel.js
  // lengthIsTarget).
  const isTarget = planned.length >= 5 && finished / planned.length >= TARGET_MIN_SHARE;
  return {
    planned: isTarget ? { rate: finished / planned.length, n: planned.length } : null,
    deadlines:
      deadlineTrackRecord && deadlineTrackRecord.resolved >= 3
        ? { rate: deadlineTrackRecord.onTimeRatePct / 100, n: deadlineTrackRecord.resolved }
        : null,
  };
}

// ---------------------------------------------------------------------
// Day-level helpers for 6-8
// ---------------------------------------------------------------------
function dayHoursBetween(dayTotals, fromDay, toDay) {
  // [fromDay, toDay) as day-start Dates, returns hours per day
  const out = [];
  for (let d = new Date(fromDay); d < toDay; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) {
    out.push({ date: new Date(d), hours: (dayTotals.get(localDayKey(d)) || 0) / 3600 });
  }
  return out;
}

function inRange(s, fromMs, toMs) {
  const t = new Date(s.started_at).getTime();
  return t >= fromMs && t < toMs;
}

function focusedRate(list) {
  const rated = list.filter((s) => s.quality);
  if (rated.length < 6) return null;
  return rated.filter((s) => isFocused(s.quality)).length / rated.length;
}

// ---------------------------------------------------------------------
// 6. Warning signs
// ---------------------------------------------------------------------
// Gentle flags for patterns that tend to end badly. Each needs a clear
// signal against your own earlier baseline, never a fixed "too much".
export function computeWarnings(sessions, now, restDayOfWeek = null) {
  const warnings = [];
  const today = startOfLocalDay(now);
  const d14 = new Date(today.getTime() - 14 * DAY_MS);
  const d42 = new Date(today.getTime() - 42 * DAY_MS);
  const { dayTotals } = buildDayTotals(sessions);
  const last14 = sessions.filter((s) => inRange(s, d14.getTime(), today.getTime()));
  const prev28 = sessions.filter((s) => inRange(s, d42.getTime(), d14.getTime()));
  if (prev28.length < 8 || last14.length < 5) return warnings;

  const hoursOf = (list) => list.reduce((a, s) => a + durationSeconds(s), 0) / 3600;
  const perDayNow = hoursOf(last14) / 14;
  const perDayBefore = hoursOf(prev28) / 28;
  const rateNow = focusedRate(last14);
  const rateBefore = focusedRate(prev28);
  if (perDayBefore > 0 && perDayNow >= perDayBefore * 1.15 && rateNow != null && rateBefore != null && rateBefore - rateNow >= 0.1) {
    warnings.push({
      key: "hours-up-focus-down",
      title: "More hours, less focus",
      body: `You're working about ${Math.round((perDayNow / perDayBefore - 1) * 100)}% more than the month before, but fewer sessions feel focused (${Math.round(rateNow * 100)}%, down from ${Math.round(rateBefore * 100)}%). More time isn't buying more focus right now.`,
    });
  }

  // Late nights: share of time between 11pm and 4am.
  const lateShare = (list) => {
    let late = 0;
    let all = 0;
    for (const s of list)
      for (const p of splitSessionByLocalHour(s)) {
        all += p.seconds;
        if (p.hour >= 23 || p.hour < 4) late += p.seconds;
      }
    return all > 0 ? late / all : 0;
  };
  const lateNow = lateShare(last14);
  const lateBefore = lateShare(prev28);
  const lateSessions = last14.filter((s) => {
    const h = new Date(s.started_at).getHours();
    return h >= 23 || h < 4;
  }).length;
  if (lateNow >= 0.15 && lateSessions >= 3 && (lateBefore < 0.05 || lateNow >= lateBefore * 2)) {
    warnings.push({
      key: "late-nights",
      title: "Later and later nights",
      body: `${Math.round(lateNow * 100)}% of your focus time in the last two weeks was after 11 PM, up from ${Math.round(lateBefore * 100)}%. Late sessions often borrow from tomorrow.`,
    });
  }

  // Boom and bust: a big day followed by two empty (non-rest) days.
  const days = dayHoursBetween(dayTotals, new Date(today.getTime() - 28 * DAY_MS), today);
  const avg = days.reduce((a, d) => a + d.hours, 0) / Math.max(1, days.length);
  let busts = 0;
  for (let i = 0; i + 2 < days.length; i++) {
    const big = days[i].hours >= Math.max(2 * avg, 3);
    const nextEmpty = [days[i + 1], days[i + 2]].every((d) => d.hours === 0 && d.date.getDay() !== restDayOfWeek);
    if (big && nextEmpty) busts += 1;
  }
  if (busts >= 2 && avg > 0) {
    warnings.push({
      key: "boom-bust",
      title: "Big days, then nothing",
      body: `${busts} times this month a long day was followed by two days off. Steadier days usually add up to more than the swings.`,
    });
  }

  // Very long days, against your own norm.
  const longDays = days.slice(-14).filter((d) => d.hours >= Math.max(9, avg * 2.5)).length;
  if (longDays >= 3) {
    warnings.push({
      key: "long-days",
      title: "Several very long days",
      body: `${longDays} days in the last two weeks ran past ${hoursText(Math.max(9, avg * 2.5))}. Worth checking that's a sprint, not the new normal.`,
    });
  }
  return warnings;
}

// ---------------------------------------------------------------------
// 7. Forecasts
// ---------------------------------------------------------------------
const MILESTONES = [10, 25, 50, 100, 150, 200, 250, 300, 400, 500, 750, 1000, 1500, 2000, 3000, 5000, 10000];

export function computeForecast({ weekdayHours, avgHours, weekSoFarHours, todayHours, allTimeHours, now, restDayOfWeek = null }) {
  const capFor = (d) => (d.getDay() === restDayOfWeek ? 0 : weekdayHours ? weekdayHours[d.getDay()] : avgHours);
  if (!(avgHours > 0)) return null;
  // Rest of this (Monday-start) week: what's left of today's usual, plus
  // each remaining day's usual.
  const today = startOfLocalDay(now);
  let weekEnd = weekSoFarHours + Math.max(0, capFor(today) - todayHours);
  const daysToSunday = (7 - today.getDay()) % 7;
  for (let i = 1; i <= daysToSunday; i++) weekEnd += capFor(new Date(today.getFullYear(), today.getMonth(), today.getDate() + i));

  let milestone = null;
  const next = MILESTONES.find((m) => m > allTimeHours);
  if (next) {
    let acc = allTimeHours + Math.max(0, capFor(today) - todayHours);
    let d = today;
    for (let i = 1; i <= 366 && acc < next; i++) {
      d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + i);
      acc += capFor(d);
    }
    if (acc >= next) milestone = { hours: next, date: d };
  }
  return { weekEndHours: weekEnd, weekSoFarHours, milestone };
}

// ---------------------------------------------------------------------
// 8. What changed this month
// ---------------------------------------------------------------------
export function computeChanges(sessions, tags, now) {
  const today = startOfLocalDay(now);
  const a0 = today.getTime() - 30 * DAY_MS;
  const b0 = today.getTime() - 60 * DAY_MS;
  const last = sessions.filter((s) => inRange(s, a0, today.getTime()));
  const prev = sessions.filter((s) => inRange(s, b0, a0));
  const activeDays = (list) => new Set(list.map((s) => new Date(s.started_at).toDateString())).size;
  if (activeDays(last) < 8 || activeDays(prev) < 8) return [];
  const changes = [];

  // First session of each day, minutes after midnight.
  const firstStarts = (list) => {
    const byDay = new Map();
    for (const s of list) {
      const d = new Date(s.started_at);
      const key = d.toDateString();
      const m = d.getHours() * 60 + d.getMinutes();
      if (!byDay.has(key) || m < byDay.get(key)) byDay.set(key, m);
    }
    return median([...byDay.values()]);
  };
  const startNow = firstStarts(last);
  const startBefore = firstStarts(prev);
  if (startNow != null && startBefore != null && Math.abs(startNow - startBefore) >= 20) {
    const diff = Math.round(Math.abs(startNow - startBefore) / 5) * 5;
    const earlier = startNow < startBefore;
    changes.push({
      key: "start",
      direction: earlier ? "up" : "down",
      text: `You start about ${diff >= 60 ? hoursText(diff / 60) : `${diff} min`} ${earlier ? "earlier" : "later"} than last month`,
    });
  }

  const lenNow = median(last.map((s) => durationSeconds(s) / 60));
  const lenBefore = median(prev.map((s) => durationSeconds(s) / 60));
  if (lenNow && lenBefore && Math.abs(lenNow - lenBefore) >= 5 && Math.abs(lenNow / lenBefore - 1) >= 0.15) {
    const longer = lenNow > lenBefore;
    changes.push({
      key: "length",
      direction: longer ? "up" : "down",
      text: `Your sessions are ${longer ? "longer" : "shorter"}: about ${Math.round(lenNow)} min, from ${Math.round(lenBefore)}`,
    });
  }

  const hours = (list) => list.reduce((a, s) => a + durationSeconds(s), 0) / 3600;
  const perDayNow = hours(last) / 30;
  const perDayBefore = hours(prev) / 30;
  if (perDayBefore > 0 && Math.abs(perDayNow / perDayBefore - 1) >= 0.15) {
    const up = perDayNow > perDayBefore;
    changes.push({
      key: "hours",
      direction: up ? "up" : "down",
      text: `${up ? "More" : "Less"} focus time: ${hoursText(perDayNow)} a day, from ${hoursText(perDayBefore)}`,
    });
  }

  // Biggest shift in how time is split between tags.
  const shares = (list) => {
    const total = hours(list) || 1;
    const m = new Map();
    for (const s of list) m.set(s.tag_id ?? null, (m.get(s.tag_id ?? null) || 0) + durationSeconds(s) / 3600 / total);
    return m;
  };
  const sNow = shares(last);
  const sBefore = shares(prev);
  let biggest = null;
  for (const id of new Set([...sNow.keys(), ...sBefore.keys()])) {
    if (id == null) continue;
    const delta = (sNow.get(id) || 0) - (sBefore.get(id) || 0);
    if (Math.abs(delta) >= 0.1 && (!biggest || Math.abs(delta) > Math.abs(biggest.delta))) biggest = { id, delta };
  }
  if (biggest) {
    const name = tags.find((t) => t.id === biggest.id)?.name || "one tag";
    const up = biggest.delta > 0;
    changes.push({
      key: "tag",
      direction: up ? "up" : "down",
      text: `${up ? "More" : "Less"} ${name}: ${Math.round((sNow.get(biggest.id) || 0) * 100)}% of your time, from ${Math.round((sBefore.get(biggest.id) || 0) * 100)}%`,
    });
  }
  return changes;
}

// ---------------------------------------------------------------------
// The weekly note: three findings and one suggestion, in plain words.
// ---------------------------------------------------------------------
// Plain-language description of a rhythm shift (learning.js).
export function rhythmShiftText(shift) {
  const when = shift.daysAgo <= 1 ? "in the last couple of days" : `about ${shift.daysAgo} days ago`;
  if (shift.kind === "time") {
    // Around half a day apart, "later" and "earlier" mean the same.
    const direction = shift.hoursMoved >= 10 ? "" : `${shift.direction} `;
    return `Your rhythm moved ${direction}${when}: your focus now centres around ${hourLabel(Math.round(shift.afterHour) % 24)} instead of ${hourLabel(Math.round(shift.beforeHour) % 24)}`;
  }
  const fromWord = shift.direction === "less" ? "down from" : "up from";
  return `You've been doing ${shift.direction} ${when}: about ${hoursText(shift.afterHours)} on a working day, ${fromWord} ${hoursText(shift.beforeHours)}`;
}

function buildWeeklyNote(p) {
  // About this week, so it leads with the forecast; it borrows at most one
  // monthly change, since "What changed this month" lists them all below.
  const findings = [];
  // A recent change in how you work is the most "noticed you" thing the
  // note can say, so it goes first while it's news.
  const shift = p.rhythmShift;
  if (shift && !shift.ignored && shift.daysAgo <= 28) findings.push(rhythmShiftText(shift) + ".");
  if (p.warnings[0]) findings.push(p.warnings[0].title + ". " + p.warnings[0].body);
  if (p.forecast && p.forecast.weekEndHours > 0)
    findings.push(`At your usual pace you'll finish this week around ${hoursText(p.forecast.weekEndHours)}.`);
  if (findings.length < 3 && p.changes[0]) findings.push(p.changes[0].text + ".");
  if (findings.length < 3 && p.peakWindow)
    findings.push(`${p.peakWindow.best ? "Your strongest stretch is" : "You focus most"} ${formatHourRange(p.peakWindow.startHour, p.peakWindow.endHour)}.`);
  if (findings.length < 3 && p.sweetSpot?.basis === "ratings")
    findings.push(`Your focus holds best in sessions of about ${p.sweetSpot.minutes} minutes.`);

  let suggestion = null;
  if (p.warnings.some((w) => w.key === "late-nights")) suggestion = "Try ending your last session by 11 PM a few nights this week.";
  else if (p.warnings.some((w) => w.key === "boom-bust" || w.key === "long-days"))
    suggestion = "Aim for steadier days: your usual pace, every day, rather than one long push.";
  else if (p.estimates?.worst && p.estimates.worst.ratio > 1)
    suggestion = `Pad ${p.estimates.worst.name} estimates by about ${Math.round((p.estimates.worst.ratio - 1) * 100)}%.`;
  else if (p.peakWindow?.best)
    suggestion = `Protect ${formatHourRange(p.peakWindow.startHour, p.peakWindow.endHour)} for your hardest task.`;
  else if (p.sweetSpot) suggestion = `Try ${p.sweetSpot.minutes}-minute blocks with a short break between.`;

  if (findings.length === 0 && !suggestion) return null;
  return { findings: findings.slice(0, 3), suggestion };
}

// ---------------------------------------------------------------------
// Everything together.
// ---------------------------------------------------------------------
export function computeProfile({
  sessions = [],
  completedTasks = [],
  deadlinesProgress = [],
  deadlineTrackRecord = null,
  tags = [],
  restDayOfWeek = null,
  skipBreaks = true,
  weekSoFarSeconds = 0,
  todaySeconds = 0,
  allTimeSeconds = 0,
  now = new Date(),
  // Signature of a rhythm shift the person said is wrong (learning.js
  // corrections): it's still reported, marked ignored, but the profile
  // doesn't re-learn from it.
  ignoreShiftSignature = null,
  // Where the week is likely to end (dayOdds.js), so every screen says the same.
  weekEndHours = null,
}) {
  const weekday = computeWeekdayProfile(sessions, now, { skipBreaks });
  // When the working pattern has clearly changed, the peak window is
  // re-learned from the sessions since the change (if there are enough),
  // instead of averaging the old pattern with the new one.
  const shift = computeRhythmShift(sessions, now);
  const rhythmShift = shift ? { ...shift, ignored: shift.signature === ignoreShiftSignature } : null;
  let peakWindow = computePeakWindow(sessions, now);
  if (rhythmShift && !rhythmShift.ignored) {
    const sinceMs = rhythmShift.sinceDate.getTime();
    const relearned = computePeakWindow(
      sessions.filter((s) => new Date(s.started_at).getTime() >= sinceMs),
      now
    );
    if (relearned) {
      rhythmShift.relearnedPeak = Boolean(peakWindow && (peakWindow.startHour !== relearned.startHour));
      peakWindow = { ...relearned, sinceShift: rhythmShift.since };
    }
  }
  const avgHours = weekday ? weekday.avgHours : computeAvgDailyFocusSeconds(sessions, now, { skipBreaks }) / 3600;
  const p = {
    sessionCount: sessions.length,
    ratedCount: sessions.filter((s) => s.quality).length,
    avgHours,
    weekday,
    sweetSpot: computeSweetSpot(sessions, now),
    peakWindow,
    rhythmShift,
    estimates: computeEstimateAccuracy(sessions, completedTasks, deadlinesProgress, tags),
    followThrough: computeFollowThrough(sessions, deadlineTrackRecord, now),
    warnings: computeWarnings(sessions, now, restDayOfWeek),
    forecast: computeForecast({
      weekdayHours: weekday?.hours || null,
      avgHours,
      weekSoFarHours: weekSoFarSeconds / 3600,
      todayHours: todaySeconds / 3600,
      allTimeHours: allTimeSeconds / 3600,
      now,
      restDayOfWeek,
    }),
    changes: computeChanges(sessions, tags, now),
  };
  if (p.forecast && weekEndHours != null) p.forecast.weekEndHours = weekEndHours;
  p.weeklyNote = buildWeeklyNote(p);
  return p;
}
