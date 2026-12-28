// COPY of frontend/src - do not edit here. See backend/scripts/sync-brain.mjs.
// All the "does the thinking for you" logic lives here, computed from raw
// session history rather than as a server-side aggregate - see the comment
// on GET /sessions/history in the backend for why (timezone correctness).
import { formatDuration, endOfLocalDate, formatHourRange } from "./format.js";
import { computeCapacityPace } from "./capacity.js";
import { isFocused } from "./quality.js";

// Formats a decimal-hours number the same "Xh Ym" way session durations
// are shown elsewhere (formatDuration works in seconds), instead of a
// raw decimal like "0.3h" -- matters once a deadline's pace can be a
// small fraction of an hour (a short, minutes-scale deadline).
function formatHoursShort(hours) {
  return formatDuration(Math.max(0, hours) * 3600);
}

// Same fix as the Deadlines tab's card: a "per day" rate stops meaning
// anything once less than a day is left before the deadline -- dividing
// a large chunk of remaining work by a sliver of a day produces a
// number like "157h/day", which is technically correct but reads as
// broken. Below a day left, this switches to stating remaining work
// against remaining time directly instead.
export function deadlinePaceFragment(d) {
  const hoursLeft = d.daysLeft * 24;
  if (hoursLeft > 0 && hoursLeft < 24) {
    return `${formatHoursShort(d.remainingHours)}, with only ${formatHoursShort(hoursLeft)} left`;
  }
  return `${formatHoursShort(d.hoursPerDayNeeded)}/day`;
}

export function durationSeconds(session) {
  return (new Date(session.ended_at).getTime() - new Date(session.started_at).getTime()) / 1000;
}

export function localDayKey(date) {
  // getFullYear/getMonth/getDate (no UTC prefix) read the browser's local
  // timezone, which is exactly what we want for "what day did this happen
  // on, from the user's own perspective."
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

export function startOfLocalDay(date) {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return d;
}

// Splits a session's duration across local-midnight boundaries it
// crosses, so a session running 11:45pm-12:15am counts 15m toward the
// day it started and 15m toward the day it ended, instead of the whole
// 30m landing on just one of those days. Every place below that
// attributes time *to a specific calendar day* (streaks, the calendar
// heatmap, "today"/"this week" totals, best-day, weekly/monthly trend
// charts, budget progress) walks these segments rather than assuming a
// session belongs entirely to the day it started.
export function splitSessionByLocalDay(session) {
  const end = new Date(session.ended_at);
  let cursor = new Date(session.started_at);
  const segments = [];
  while (cursor < end) {
    const dayStart = startOfLocalDay(cursor);
    const nextDayStart = new Date(dayStart.getTime() + 24 * 60 * 60 * 1000);
    const segmentEnd = end < nextDayStart ? end : nextDayStart;
    segments.push({ date: dayStart, seconds: (segmentEnd.getTime() - cursor.getTime()) / 1000 });
    cursor = segmentEnd;
  }
  return segments;
}

// ---------- Breaks: time away from the app ----------
// A run of BREAK_MIN_DAYS or more days in a row with nothing logged is a
// break: the app wasn't being used, so those days aren't "zero focus".
// The look-back windows below (30-day average, 14-day steadiness, 8-week
// weekday comparison) walk back over *active history* instead of plain
// calendar days, stepping over breaks, so coming back after weeks away
// doesn't collapse every average towards zero. Gaps of 1-6 days still
// count as zeros. Nothing is deleted. Settings → "Skip breaks in stats"
// (settings.skip_breaks) turns it off. The backend has the same rule in
// backend/src/lib/breaks.js: keep the two in step.
export const BREAK_MIN_DAYS = 7;

function addLocalDays(date, n) {
  const d = new Date(date);
  d.setDate(d.getDate() + n);
  return startOfLocalDay(d);
}

// Local day key -> seconds, and the start of the first day with a session.
export function buildDayTotals(sessions) {
  const dayTotals = new Map();
  let earliest = null;
  for (const s of sessions) {
    const started = new Date(s.started_at);
    if (earliest === null || started < earliest) earliest = started;
    for (const seg of splitSessionByLocalDay(s)) {
      const key = localDayKey(seg.date);
      dayTotals.set(key, (dayTotals.get(key) || 0) + seg.seconds);
    }
  }
  return { dayTotals, earliestDayStart: earliest ? startOfLocalDay(earliest) : null };
}

// Up to `count` completed days (day-start Dates, most recent first),
// walking back from yesterday and never before the first session. With
// skipBreaks, runs of BREAK_MIN_DAYS+ empty days are left out, including
// one leading up to yesterday (someone away right now sees their stats
// from before they left).
export function activeHistoryDays(dayTotals, earliestDayStart, now, count, skipBreaks = true) {
  if (!earliestDayStart) return [];
  const result = [];
  let pending = [];
  for (let d = addLocalDays(startOfLocalDay(now), -1); d >= earliestDayStart && result.length < count; d = addLocalDays(d, -1)) {
    if ((dayTotals.get(localDayKey(d)) || 0) > 0) {
      if (!skipBreaks || pending.length < BREAK_MIN_DAYS) result.push(...pending);
      pending = [];
      result.push(d);
    } else {
      pending.push(d);
    }
  }
  return result.slice(0, count);
}

// The most recent break, for the "Welcome back" note: { from, to, days,
// ongoing } with from/to the first and last empty day, or null. `ongoing`
// means nothing has been logged since (today included).
export function computeLatestBreak(sessions, now = new Date()) {
  const { dayTotals, earliestDayStart } = buildDayTotals(sessions);
  if (!earliestDayStart) return null;
  const today = startOfLocalDay(now);
  let lastEmpty = null;
  let run = 0;
  for (let d = today; d >= earliestDayStart; d = addLocalDays(d, -1)) {
    const active = (dayTotals.get(localDayKey(d)) || 0) > 0;
    if (!active) {
      if (run === 0) lastEmpty = d;
      run += 1;
      continue;
    }
    if (run >= BREAK_MIN_DAYS) {
      const ongoing = lastEmpty.getTime() === today.getTime();
      return { from: addLocalDays(d, 1), to: lastEmpty, days: run, ongoing };
    }
    run = 0;
  }
  return null;
}

function mondayOf(date) {
  const d = startOfLocalDay(date);
  const day = d.getDay(); // 0 = Sunday ... 6 = Saturday
  const diff = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diff);
  return d;
}

// Last `weeksBack` calendar weeks (Monday-start), ending with the current
// week, filled in even for weeks with zero sessions so the chart shows a
// continuous timeline rather than only the weeks that happen to have data.
function computeWeeklyTotals(sessions, weeksBack = 12) {
  const totals = new Map();
  for (const s of sessions) {
    for (const seg of splitSessionByLocalDay(s)) {
      const key = localDayKey(mondayOf(seg.date));
      totals.set(key, (totals.get(key) || 0) + seg.seconds);
    }
  }
  const thisMonday = mondayOf(new Date());
  const result = [];
  for (let i = weeksBack - 1; i >= 0; i--) {
    const weekStart = new Date(thisMonday.getTime() - i * 7 * 24 * 60 * 60 * 1000);
    result.push({
      periodStart: weekStart,
      seconds: totals.get(localDayKey(weekStart)) || 0,
      isCurrent: i === 0,
    });
  }
  return result;
}

// Last `monthsBack` calendar months, ending with the current month, same
// zero-filling approach as weekly totals above.
function computeMonthlyTotals(sessions, monthsBack = 6) {
  const totals = new Map();
  for (const s of sessions) {
    for (const seg of splitSessionByLocalDay(s)) {
      const key = `${seg.date.getFullYear()}-${seg.date.getMonth()}`;
      totals.set(key, (totals.get(key) || 0) + seg.seconds);
    }
  }
  const now = new Date();
  const result = [];
  for (let i = monthsBack - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const key = `${d.getFullYear()}-${d.getMonth()}`;
    result.push({ periodStart: d, seconds: totals.get(key) || 0, isCurrent: i === 0 });
  }
  return result;
}

// Average seconds of focus per calendar day, over the last 30 completed
// days (or since your first-ever session, if you've been using this
// less than 30 days). Deliberately averaged over every completed day in
// the window - including zero-session days - not just the days you
// happened to work, since a deadline plan needs a realistic "what can I
// actually sustain every day," not a best-case "when I do sit down, how
// long" number.
//
// Day-granular window, stopping at yesterday - same "today's still in
// progress, don't compare it against finished days" convention as
// computeConsistencyScore and the Trend chart's average line (see
// HANDOVER Session 2/20/21). This used to use the *exact timestamp* of
// your earliest session through the current moment instead, which both
// pulled today's still-accumulating total into the sum and rounded the
// day-count with Math.round on a continuously moving elapsed time -
// meaning it could report a different "per day" figure than
// computeConsistencyScore for the same underlying data depending on
// what time of day you happened to check, exactly the kind of
// disagreement Session 17 already fixed once for weekSeconds. Matching
// the same completed-days convention here fixes that class of bug for
// this figure too.
export function computeAvgDailyFocusSeconds(sessions, now = new Date(), { skipBreaks = true } = {}) {
  if (sessions.length === 0) return 0;
  const { dayTotals, earliestDayStart } = buildDayTotals(sessions);
  // Last 30 completed days of active history (see "Breaks" above). No
  // completed days yet (everything logged today) -> nothing to average.
  const days = activeHistoryDays(dayTotals, earliestDayStart, now, 30, skipBreaks);
  if (days.length === 0) return 0;
  return days.reduce((sum, d) => sum + (dayTotals.get(localDayKey(d)) || 0), 0) / days.length;
}

// How many completed days actually feed the average above, so the UI can
// say "over the last N days" truthfully (a newer account, or one just
// back from a break, has fewer than 30).
export function computeAvgDailyFocusWindowDays(sessions, now = new Date(), { skipBreaks = true } = {}) {
  if (sessions.length === 0) return 0;
  const { dayTotals, earliestDayStart } = buildDayTotals(sessions);
  return activeHistoryDays(dayTotals, earliestDayStart, now, 30, skipBreaks).length;
}

// How steady your daily focus time actually is, not just how much of
// it there is -- two people can average the same 2h/day with totally
// different feels: one logging ~2h every day, the other alternating
// 5h binges with multi-day gaps. Total/average alone can't tell those
// apart; this looks at the *spread* of daily totals instead.
//
// Population stddev (not sample) over up to the 14 most recent
// *completed* calendar days -- today is deliberately excluded, same
// convention as the Trend chart's average line (see HANDOVER Session
// 2): comparing a still-in-progress day against finished ones
// understates it, since an early-in-the-day zero isn't a real skipped
// day yet.
//
// The window is also clamped to never reach earlier than your first-
// ever session -- same trap computeAvgDailyFocusSeconds's windowStart
// and the Trend chart's average-line fix both already avoid. Without
// this, a brand-new account (or the first fortnight after signup)
// would have days *before it existed* zero-filled into the variance,
// making "just started, only 6 days old" indistinguishable from "6
// active days out of a real, lived-in 14."
//
// Needs at least 5 active days within whatever window is actually
// available (never more than 14, but fewer for a newer account)
// before trusting a score -- same "don't manufacture a pattern from
// too little evidence" bar as computeHourlyTagSuggestions/
// mostSustainedTag (those use >=3 sessions; this uses >=5 days since
// it's a short rolling window, not an all-time one). A window that
// hasn't even reached 5 days yet (account younger than 5 days) can't
// clear that bar regardless of how many of those days were active.
const CONSISTENCY_WINDOW_DAYS = 14;
const CONSISTENCY_MIN_ACTIVE_DAYS = 5;
export function computeConsistencyScore(sessions, now = new Date(), { skipBreaks = true } = {}) {
  if (sessions.length === 0) return null;
  const { dayTotals, earliestDayStart } = buildDayTotals(sessions);
  // Up to 14 completed days of active history (breaks stepped over).
  const days = activeHistoryDays(dayTotals, earliestDayStart, now, CONSISTENCY_WINDOW_DAYS, skipBreaks);
  const windowDays = days.length;
  if (windowDays < CONSISTENCY_MIN_ACTIVE_DAYS) return null; // too little history for even a partial read

  const values = days.map((d) => dayTotals.get(localDayKey(d)) || 0);
  const activeDays = values.filter((v) => v > 0).length;
  if (activeDays < CONSISTENCY_MIN_ACTIVE_DAYS) return null;

  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  if (mean <= 0) return null;
  const variance = values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / values.length;
  const stddev = Math.sqrt(variance);
  const score = Math.round(100 / (1 + stddev / mean));

  return { score, avgSeconds: mean, stddevSeconds: stddev, activeDays, windowDays };
}

// Whether jumping between tags a lot in a day comes with a real cost to
// how long individual sessions run -- a different question from the
// existing "which hour/tag am I best in," this looks at same-day
// churn instead of time-of-day or subject matter.
//
// Groups sessions by the local day they *started* on (not split across
// midnight -- a session belongs to one day for switch-counting, unlike
// the duration-attribution elsewhere in this file), sorts each day's
// sessions by start time, and counts how many times the tag actually
// changes between consecutive sessions. Days are bucketed
// high-switch (>=5 tag changes) vs low-switch (0-4), then average
// session length is compared between the two buckets -- only surfaced
// once both buckets have >=3 days behind them (same sample-size bar as
// qualityByDuration) and the gap is at least 15% relative, so a couple
// of noisy days can't manufacture a false "switching costs you" story.
const HIGH_SWITCH_THRESHOLD = 5;
const CONTEXT_SWITCH_MIN_DAYS = 3;
const CONTEXT_SWITCH_MIN_GAP_PCT = 0.15;
// Same "today's still in progress, don't judge it yet" rule as
// computeConsistencyScore and computeComparativeInsights - a day with
// only one session logged so far would otherwise look like a
// zero-switch day and get bucketed as "low switch" with a short average
// duration, even though the day isn't over and more tag-hopping (or a
// longer session) could still happen. Confirmed this actually flipped a
// day's bucket in practice before the fix: a single 20-minute session
// logged so far today landed in the "low switch" bucket next to three
// real 3-hour low-switch days, dragging that bucket's average down.
export function computeContextSwitchCost(sessions, now = new Date()) {
  const todayKey = localDayKey(now);
  const byDay = new Map(); // localDayKey -> sessions[]
  for (const s of sessions) {
    const key = localDayKey(new Date(s.started_at));
    if (key === todayKey) continue;
    if (!byDay.has(key)) byDay.set(key, []);
    byDay.get(key).push(s);
  }

  const highSwitchDurations = [];
  const lowSwitchDurations = [];
  byDay.forEach((daySessions) => {
    if (daySessions.length === 0) return;
    const sorted = [...daySessions].sort((a, b) => new Date(a.started_at) - new Date(b.started_at));
    let switches = 0;
    for (let i = 1; i < sorted.length; i++) {
      if ((sorted[i].tag_id ?? null) !== (sorted[i - 1].tag_id ?? null)) switches += 1;
    }
    const avgDuration = sorted.reduce((sum, s) => sum + durationSeconds(s), 0) / sorted.length;
    (switches >= HIGH_SWITCH_THRESHOLD ? highSwitchDurations : lowSwitchDurations).push(avgDuration);
  });

  if (highSwitchDurations.length < CONTEXT_SWITCH_MIN_DAYS || lowSwitchDurations.length < CONTEXT_SWITCH_MIN_DAYS) {
    return null;
  }

  const highAvg = highSwitchDurations.reduce((a, b) => a + b, 0) / highSwitchDurations.length;
  const lowAvg = lowSwitchDurations.reduce((a, b) => a + b, 0) / lowSwitchDurations.length;
  if (lowAvg <= 0) return null;
  const pctShorter = (lowAvg - highAvg) / lowAvg;
  if (pctShorter < CONTEXT_SWITCH_MIN_GAP_PCT) return null;

  return {
    highSwitchAvgSeconds: highAvg,
    lowSwitchAvgSeconds: lowAvg,
    highSwitchDayCount: highSwitchDurations.length,
    lowSwitchDayCount: lowSwitchDurations.length,
    pctShorter,
  };
}

// "You focus 23% more on Tuesdays than your daily average" -- turns the
// weekday chart (WeekdayBreakdown) that's already on Insights into
// plain-language callouts instead of leaving the "how much is that,
// really" read to whoever's eyeballing the bars. Comparative against
// your *own* baseline, not anyone else's numbers.
//
// Same zero-fill + account-age-clamped-window convention as
// computeConsistencyScore: a weekday's average is total seconds logged
// on that weekday divided by how many times that weekday has actually
// *occurred* in the window (including zero-session occurrences), not
// just the sessions that happened to land on it -- otherwise a weekday
// you skip a lot would look artificially high from having fewer,
// larger data points pulling its average up.
//
// Window is 8 calendar weeks (56 completed days), clamped to never
// reach earlier than the account's first-ever session -- same trap
// computeConsistencyScore's windowDays clamp and
// computeAvgDailyFocusSeconds's windowStart both already guard against.
// Today is excluded (in-progress days understate, same as everywhere
// else in this file that deals with "today" vs. completed days).
//
// Each weekday needs >=3 occurrences within whatever window is actually
// available before it's trusted -- same "don't manufacture a pattern"
// bar as mostSustainedTag/computeHourlyTagSuggestions -- and the
// deviation from the overall window average needs to be >=15% relative
// to be worth a sentence, same gap threshold computeContextSwitchCost
// uses for the same reason: a 4% difference is real but not a useful
// thing to tell someone. Returns up to 3 candidates, largest deviation
// first, so a very lopsided week doesn't drown a shorter list in noise.
//
// Concretely: no weekday can clear the >=3-occurrences bar before day
// 15 of an account's history at the very earliest (occurrences of any
// single weekday land 7 days apart, so the 3rd one is day 15) - a
// brand-new account, even a perfect daily streak, will see this stay
// empty until then. ComparativeInsightsCard's empty state says so
// explicitly rather than a vague "check back later," since "why is
// this empty despite a real streak" is the obvious question to ask
// before that point.
const COMPARATIVE_WINDOW_DAYS = 56;
const COMPARATIVE_MIN_OCCURRENCES = 3;
const COMPARATIVE_MIN_DEVIATION_PCT = 0.15;
const COMPARATIVE_MAX_INSIGHTS = 3;
const WEEKDAY_LABELS_PLURAL = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"];

export function computeComparativeInsights(sessions, now = new Date(), { skipBreaks = true } = {}) {
  if (sessions.length === 0) return [];
  const { dayTotals, earliestDayStart } = buildDayTotals(sessions);
  // Up to 8 weeks of completed active-history days (breaks stepped over:
  // a 7-week absence used to fill this window with zeros, turning one
  // Thursday back into "322% more on Thursdays").
  const days = activeHistoryDays(dayTotals, earliestDayStart, now, COMPARATIVE_WINDOW_DAYS, skipBreaks);
  const windowDays = days.length;
  if (windowDays === 0) return [];

  const perWeekday = Array.from({ length: 7 }, () => []); // getDay() -> [seconds,...]
  let windowTotal = 0;
  for (const d of days) {
    const seconds = dayTotals.get(localDayKey(d)) || 0;
    perWeekday[d.getDay()].push(seconds);
    windowTotal += seconds;
  }
  const overallAvg = windowTotal / windowDays;
  if (overallAvg <= 0) return [];

  const candidates = [];
  perWeekday.forEach((values, day) => {
    if (values.length < COMPARATIVE_MIN_OCCURRENCES) return;
    const avg = values.reduce((a, b) => a + b, 0) / values.length;
    const pctDiff = (avg - overallAvg) / overallAvg;
    if (Math.abs(pctDiff) < COMPARATIVE_MIN_DEVIATION_PCT) return;
    const direction = pctDiff > 0 ? "more" : "less";
    candidates.push({
      id: `weekday-${day}`,
      weekdayAvgSeconds: avg,
      overallAvgSeconds: overallAvg,
      occurrences: values.length,
      pctDiff,
      direction,
      text: pctDiff <= -0.9 ? `You rarely focus on ${WEEKDAY_LABELS_PLURAL[day]}.` : `You focus ${Math.round(Math.abs(pctDiff) * 100)}% ${direction} on ${WEEKDAY_LABELS_PLURAL[day]} than your daily average.`,
    });
  });

  return candidates
    .sort((a, b) => Math.abs(b.pctDiff) - Math.abs(a.pctDiff))
    .slice(0, COMPARATIVE_MAX_INSIGHTS);
}

// Linear same-pace projection of today's total, for the one question
// the existing goal bar (HeroCard) can't answer on its own: "at this
// rate, will I actually get there." Deliberately naive (today's total
// divided by how much of the day has elapsed, extrapolated to
// midnight) rather than anything session-pattern-aware -- a simple,
// legible number a person can sanity-check in their head beats a
// cleverer model they'd have to trust blindly.
//
// Returns null once the goal's already met (nothing to project) or
// before there's enough of the day elapsed to extrapolate from
// (before 6am, or on a goal-free day) -- an 8am projection off of one
// early session would swing wildly and just be noise.
const GOAL_PROJECTION_MIN_DAY_FRACTION = 0.25; // 6am
export function computeGoalProjection({ todaySeconds, dailyGoalSeconds, now = new Date() }) {
  if (!dailyGoalSeconds || dailyGoalSeconds <= 0) return null;
  if (todaySeconds >= dailyGoalSeconds) return null;

  const dayStart = startOfLocalDay(now);
  const dayMs = 24 * 60 * 60 * 1000;
  const elapsedFraction = (now.getTime() - dayStart.getTime()) / dayMs;
  if (elapsedFraction < GOAL_PROJECTION_MIN_DAY_FRACTION) return null;

  const projectedSeconds = todaySeconds / elapsedFraction;
  const onPace = projectedSeconds >= dailyGoalSeconds;
  const remainingSeconds = Math.max(0, dailyGoalSeconds - todaySeconds);
  const remainingDayMs = Math.max(0, dayMs - (now.getTime() - dayStart.getTime()));

  return { projectedSeconds, onPace, remainingSeconds, remainingDayMs };
}

// Flags when today's first session started meaningfully later than
// usual, purely from mean/stddev of past start times -- no ML, same
// spirit as the rest of this file's "cheap, explainable stats beat a
// black box" approach. A late start is often the earliest visible
// sign of a day slipping, before it shows up in any totals.
//
// Baseline is each of the last 30 days' *first* session's start time
// (minutes since local midnight), excluding today. Needs at least 7
// of those days present -- a full week's worth -- before trusting a
// mean/stddev enough to call anything "unusual" against it; fewer than
// that and one early riser or one late night skews the baseline too
// much to mean anything. Requires stddev > 0 too, since a baseline
// with zero spread would flag any deviation at all as an "anomaly."
const START_TIME_LOOKBACK_DAYS = 30;
const START_TIME_MIN_BASELINE_DAYS = 7;
const START_TIME_ANOMALY_STDDEVS = 2;
export function computeStartTimeAnomaly(sessions, now = new Date()) {
  const todayKey = localDayKey(now);
  const windowStart = new Date(now.getTime() - START_TIME_LOOKBACK_DAYS * 24 * 60 * 60 * 1000);

  const firstStartByDay = new Map(); // dayKey -> earliest started_at
  for (const s of sessions) {
    const started = new Date(s.started_at);
    if (started < windowStart) continue;
    const key = localDayKey(started);
    const existing = firstStartByDay.get(key);
    if (!existing || started < existing) firstStartByDay.set(key, started);
  }

  const minuteOfDay = (d) => d.getHours() * 60 + d.getMinutes();
  const todayFirst = firstStartByDay.get(todayKey);
  if (!todayFirst) return null; // nothing logged yet today, nothing to compare

  const baselineMinutes = [];
  firstStartByDay.forEach((d, key) => {
    if (key === todayKey) return;
    baselineMinutes.push(minuteOfDay(d));
  });
  if (baselineMinutes.length < START_TIME_MIN_BASELINE_DAYS) return null;

  const mean = baselineMinutes.reduce((a, b) => a + b, 0) / baselineMinutes.length;
  const variance = baselineMinutes.reduce((sum, v) => sum + (v - mean) ** 2, 0) / baselineMinutes.length;
  const stddev = Math.sqrt(variance);
  if (stddev <= 0) return null;

  const todayMinute = minuteOfDay(todayFirst);
  const deltaMinutes = todayMinute - mean;
  if (deltaMinutes <= stddev * START_TIME_ANOMALY_STDDEVS) return null;

  return { todayStartMinute: todayMinute, avgStartMinute: mean, deltaMinutes, baselineDays: baselineMinutes.length };
}

// Rolls each budget's assigned tags up into "how much of this week's
// target have I actually logged," using the same Monday-start week
// convention as the weekly trend chart.
export function computeBudgetProgress(budgets, sessions) {
  const now = new Date();
  const weekStart = mondayOf(now);
  // End of the current Monday-start week (i.e. end of Sunday), same
  // "end of the last day" convention computeDueAt uses for a deadline
  // with no time-of-day set.
  const weekEnd = new Date(weekStart.getTime() + 7 * 24 * 60 * 60 * 1000 - 1);
  const hoursLeftInWeek = (weekEnd.getTime() - now.getTime()) / 3_600_000;

  return budgets.map((b) => {
    const tagIds = new Set((b.tags || []).map((t) => t.id));
    // Split by local day rather than filtering whole sessions on
    // started_at >= weekStart -- a session starting Sunday night and
    // ending Monday morning has a real Monday portion that belongs to
    // this week's budget, which a whole-session filter would drop
    // entirely.
    let actualSeconds = 0;
    // Same split, bucketed Monday..Sunday - drives the per-day bars on
    // the Plan tab's budget card.
    const dayTotals = [0, 0, 0, 0, 0, 0, 0];
    for (const s of sessions) {
      if (!s.tag_id || !tagIds.has(s.tag_id)) continue;
      for (const seg of splitSessionByLocalDay(s)) {
        if (seg.date >= weekStart) {
          actualSeconds += seg.seconds;
          const idx = Math.round((seg.date - weekStart) / 86400000);
          if (idx >= 0 && idx < 7) dayTotals[idx] += seg.seconds;
        }
      }
    }
    const targetSeconds = b.weekly_target_seconds;
    const remainingSeconds = Math.max(0, targetSeconds - actualSeconds);

    // Same fractional-day math as Deadlines (see computeDeadlineProgress
    // below) rather than rounding "days left in the week" to a whole
    // number, for the same reason: that rounding is what let a
    // deadline's countdown and pace figure disagree with each other.
    const daysLeftInWeek = hoursLeftInWeek / 24;
    const secondsPerDayNeeded =
      remainingSeconds <= 0 ? 0 : daysLeftInWeek > 0 ? remainingSeconds / daysLeftInWeek : remainingSeconds;

    return {
      ...b,
      actualSeconds,
      targetSeconds,
      pct: targetSeconds ? actualSeconds / targetSeconds : 0,
      remainingSeconds,
      hoursLeftInWeek,
      secondsPerDayNeeded,
      dayTotals,
      weekStart,
    };
  });
}

// Exact moment a deadline is due. With no due_time, that's end-of-day
// on due_date. due_date comes back from the database as a full
// timestamp string (e.g. "2026-08-13T00:00:00.000Z"), not a plain
// "2026-08-13" -- gluing due_time directly onto it produces a malformed
// string, so the date portion is extracted first.
function computeDueAt(d) {
  const dueDatePart = String(d.due_date).slice(0, 10);
  // `${date}T${time}` without a zone is parsed as local time, so the
  // timed case was already right; the date-only case went through
  // new Date("YYYY-MM-DD") (UTC) and landed a day early west of UTC.
  return d.due_time ? new Date(`${dueDatePart}T${d.due_time}`) : endOfLocalDate(dueDatePart);
}

// Computes real progress + a feasibility read for each deadline, comparing
// the pace it actually requires against your real historical average - // this is the "does the thinking for you" part: it's not just a countdown,
// it's telling you whether the plan is realistic given how you actually work.
export function computeDeadlineProgress(deadlines, sessions, avgDailyFocusSeconds, { restDayOfWeek = null, weekdayHours = null, now = new Date() } = {}) {
  const avgDailyFocusHours = avgDailyFocusSeconds / 3600;
  const nowMs = now.getTime();
  const monthAgoMs = nowMs - 30 * 24 * 60 * 60 * 1000;

  const base = deadlines.map((d) => {
    let completedHours;
    if (d.tag_id) {
      // Only counts sessions logged since the deadline was created, so
      // pre-existing history on that tag doesn't count as progress you
      // hadn't actually made toward this specific goal yet.
      const createdAt = new Date(d.created_at);
      const seconds = sessions
        .filter((s) => s.tag_id === d.tag_id && new Date(s.started_at) >= createdAt)
        .reduce((sum, s) => sum + durationSeconds(s), 0);
      completedHours = seconds / 3600;
    } else {
      completedHours = Number(d.manual_hours_logged) || 0;
    }

    const estimatedHours = Number(d.estimated_hours) || 0;
    const remainingHours = Math.max(0, estimatedHours - completedHours);

    // Same fix as before: derived from the exact due moment (date +
    // optional time-of-day), not a whole-calendar-day count, so this
    // can never disagree with the live countdown.
    const dueAt = computeDueAt(d);
    const hoursLeft = (dueAt.getTime() - nowMs) / 3_600_000;
    const daysLeft = hoursLeft / 24; // fractional now, not rounded to whole days

    // How much this tag usually gets per day (last 30 days). Not used for
    // the status - your hours are shared, so the status is judged against
    // total capacity - but it's the honest comparison for "is this
    // realistic for *this* kind of work".
    let tagAvgDailyHours = null;
    if (d.tag_id) {
      const tagSeconds = sessions
        .filter((s) => s.tag_id === d.tag_id && new Date(s.started_at).getTime() >= monthAgoMs)
        .reduce((sum, s) => sum + durationSeconds(s), 0);
      tagAvgDailyHours = tagSeconds / 3600 / 30;
    }
    return { ...d, completedHours, remainingHours, daysLeft, hoursLeft, dueAt, tagAvgDailyHours };
  });

  // Every open deadline competes for the same hours - see capacity.js.
  const open = base.filter((d) => d.status !== "done" && d.status !== "archived");
  const pace = computeCapacityPace(
    open.map((d) => ({ id: d.id, remainingHours: d.remainingHours, dueMs: d.dueAt.getTime() })),
    avgDailyFocusHours,
    { nowMs, restDayOfWeek, weekdayOf: (ms) => new Date(ms).getDay(), weekdayHours }
  );

  return base.map((d) => {
    const p = pace.get(d.id);
    let status;
    if (d.status === "done" || d.status === "archived") {
      // Manually set (e.g. the checkmark in DeadlinesView) - this is a
      // deliberate user action, so it must win over the derived pace
      // status instead of being silently recalculated away.
      status = d.status;
    } else {
      status = p.status;
    }
    return {
      ...d,
      // Kept under its old name for every reader (insights, reminders,
      // the weekly review): now the *shared* pace, since that's what you
      // actually have to do per day.
      hoursPerDayNeeded: p ? p.sharedHoursPerDay : d.remainingHours,
      ownHoursPerDayNeeded: p ? p.ownHoursPerDay : d.remainingHours,
      sharedWith: p ? p.sharedWith : 0,
      status,
    };
  });
}

// Looks back across every deadline that has actually been resolved one
// way or another (marked done, or its due date has already passed) and
// asks a question none of the real-time pace/status logic above
// answers: over time, do you actually hit your deadlines? Takes
// computeDeadlineProgress's own output (deadlinesProgress), not raw
// deadlines, so it reuses the exact same dueAt every card already
// computed instead of re-deriving it a third time.
//
// "Completed at" is approximated as the deadline's updated_at at the
// moment its status last became "done" -- there's no separate
// completed_at column, but updated_at is stamped on every write
// (routes/deadlines.js) and the checkmark in DeadlinesView is the only
// thing that sets status to "done", so in practice this is accurate
// unless a done deadline gets edited again afterward (rare, and only
// off by however long between completing it and touching it again).
//
// Archived deadlines are excluded entirely -- that status means
// "cancelled," not "missed," so counting it against the rate would
// punish clearing out a deadline that no longer applies the same as
// actually blowing through one.
export function computeDeadlineTrackRecord(deadlinesProgress) {
  const now = Date.now();
  let onTime = 0;
  let late = 0;
  let missed = 0;

  for (const d of deadlinesProgress) {
    if (d.status === "archived") continue;
    if (d.status === "done") {
      const completedAt = new Date(d.updated_at).getTime();
      if (completedAt <= d.dueAt.getTime()) onTime += 1;
      else late += 1;
    } else if (d.dueAt.getTime() < now) {
      // Still active (or already flagged overdue) and the due moment
      // has passed without ever being marked done -- a real miss, not
      // just "not resolved yet."
      missed += 1;
    }
    // Anything else (active, not yet due) hasn't been resolved either
    // way and is excluded, the same way an in-progress deadline
    // shouldn't count against or for the rate.
  }

  const resolved = onTime + late + missed;
  return {
    onTime,
    late,
    missed,
    resolved,
    onTimeRatePct: resolved > 0 ? (onTime / resolved) * 100 : null,
  };
}

// Common enough in "what are you working on" phrasing that they'd
// otherwise pollute every tag's vocabulary about equally and add
// nothing distinguishing - filtered out before counting.
const QUICK_START_STOPWORDS = new Set([
  "the", "a", "an", "to", "of", "for", "and", "or", "in", "on", "at",
  "with", "my", "this", "that", "it", "is", "was", "be", "do", "doing",
  "working", "work", "today", "some", "just", "up", "about", "on",
]);

function quickStartTokenize(text) {
  return (text.toLowerCase().match(/[a-z0-9]+/g) || []).filter(
    (w) => w.length > 2 && !QUICK_START_STOPWORDS.has(w)
  );
}

// Builds, per tag, how often each word has actually appeared in that
// tag's own session notes and linked task titles - this person's own
// vocabulary for each tag, learned from their real history, rather than
// a fixed guess at what words "should" mean Coding vs Writing for
// everyone. Only sessions with both a tag and some note/task text
// contribute; a tagged session with neither has nothing to learn from.
// Naturally gets better over time as more tagged sessions carry a note
// or a linked task - there's no separate "training" step, every
// completed session is already a data point.
export function buildTagVocabulary(sessions) {
  const byTag = new Map(); // tagId -> Map(word -> count)
  for (const s of sessions) {
    if (!s.tag_id) continue;
    const text = [s.note, s.task_title].filter(Boolean).join(" ");
    const words = quickStartTokenize(text);
    if (words.length === 0) continue;
    if (!byTag.has(s.tag_id)) byTag.set(s.tag_id, new Map());
    const wordCounts = byTag.get(s.tag_id);
    for (const w of words) wordCounts.set(w, (wordCounts.get(w) || 0) + 1);
  }
  return byTag;
}

// Scores every tag in `vocabulary` against freshly-typed quick-start
// text and returns the tag id with the strongest match - but only once
// it clears a minimum bar (2+ points of matched word-frequency), so one
// word that happened to appear once in some tag's history doesn't force
// a confident-looking guess. Below that bar, or with no vocabulary yet
// (a brand-new account, or a tag nobody's ever left a note on) this
// returns null on purpose - per how this is meant to be used, null
// means "leave it to the person to pick," not "guess something anyway."
export function matchTagForText(text, vocabulary) {
  const words = quickStartTokenize(text);
  if (words.length === 0 || vocabulary.size === 0) return null;
  let bestTagId = null;
  let bestScore = 0;
  for (const [tagId, wordCounts] of vocabulary) {
    let score = 0;
    for (const w of words) score += wordCounts.get(w) || 0;
    if (score > bestScore) {
      bestScore = score;
      bestTagId = tagId;
    }
  }
  return bestScore >= 2 ? bestTagId : null;
}

// For each hour of day (0-23), which tag has the most historical seconds
// logged starting in that hour - used both to pre-select a tag when
// starting a new timer around that time, and (see TimerPanel's
// proactive nudge) to actively suggest starting one. Returns a plain
// object keyed by hour (0-23) to { tagId, name, color, seconds, count }
// or null for hours with no clear tag history. `count` (how many past
// sessions contributed) is what lets a consumer distinguish "this is a
// real pattern" from "one session happened to land in this hour once."
export function computeHourlyTagSuggestions(sessions) {
  // hour -> tagId -> { seconds, count }
  const perHourTagStats = Array.from({ length: 24 }, () => new Map());
  const tagInfo = new Map(); // tagId -> { name, color }

  for (const s of sessions) {
    if (!s.tag_id) continue;
    const hour = new Date(s.started_at).getHours();
    const seconds = durationSeconds(s);
    const bucket = perHourTagStats[hour];
    const existing = bucket.get(s.tag_id) || { seconds: 0, count: 0 };
    existing.seconds += seconds;
    existing.count += 1;
    bucket.set(s.tag_id, existing);
    if (!tagInfo.has(s.tag_id)) {
      tagInfo.set(s.tag_id, { name: s.tag_name, color: s.tag_color });
    }
  }

  const suggestions = {};
  perHourTagStats.forEach((bucket, hour) => {
    if (bucket.size === 0) {
      suggestions[hour] = null;
      return;
    }
    let bestTagId = null;
    let bestStats = { seconds: 0, count: 0 };
    bucket.forEach((stats, tagId) => {
      if (stats.seconds > bestStats.seconds) {
        bestStats = stats;
        bestTagId = tagId;
      }
    });
    suggestions[hour] = bestTagId
      ? { tagId: bestTagId, ...tagInfo.get(bestTagId), seconds: bestStats.seconds, count: bestStats.count }
      : null;
  });
  return suggestions;
}

// Focused-count / rated-count over a subset of sessions, ignoring
// sessions with no quality rating at all (there's no "neutral default"
// to fall back on - an unrated session simply doesn't count toward the
// rate either way). ratePct is null (not 0) when there's no rated
// session in the subset, so callers can tell "0% focused" apart from
// "no data yet."
function qualityRate(sessions) {
  let focused = 0;
  let rated = 0;
  for (const s of sessions) {
    if (!s.quality) continue;
    rated += 1;
    if (isFocused(s.quality)) focused += 1;
  }
  return { focused, rated, ratePct: rated > 0 ? (focused / rated) * 100 : null };
}

// Answers a different question than the hourly quality breakdown above
// ("when do I focus best") -- "are my longest sessions actually my best
// ones, or just the longest." Every session already carries an
// optional Focused/Neutral/Distracted rating; this is the first thing
// in the app that buckets it by how long the session ran instead of
// when it happened. Only surfaces once there's a real contrast between
// at least two buckets with enough rated sessions to trust (same "at
// least 3" bar used elsewhere -- mostSustainedTag, bestFocusHour), so a
// single outlier long session can't manufacture a false pattern.
const QUALITY_DURATION_BUCKETS = [
  { key: "under30", label: "under 30m", maxSeconds: 30 * 60 },
  { key: "30to60", label: "30m-1h", maxSeconds: 60 * 60 },
  { key: "1to2h", label: "1-2h", maxSeconds: 2 * 60 * 60 },
  { key: "over2h", label: "over 2h", maxSeconds: Infinity },
];

function qualityByDuration(sessions) {
  const buckets = QUALITY_DURATION_BUCKETS.map((b) => ({ ...b, sessions: [] }));
  for (const s of sessions) {
    if (!s.quality) continue;
    const seconds = durationSeconds(s);
    const bucket = buckets.find((b) => seconds <= b.maxSeconds) || buckets[buckets.length - 1];
    bucket.sessions.push(s);
  }
  const eligible = buckets
    .map((b) => ({ key: b.key, label: b.label, ...qualityRate(b.sessions) }))
    .filter((b) => b.rated >= 3);
  if (eligible.length < 2) return null; // nothing to contrast yet

  const best = eligible.reduce((a, b) => (b.ratePct > a.ratePct ? b : a));
  const worst = eligible.reduce((a, b) => (b.ratePct < a.ratePct ? b : a));
  return { buckets: eligible, best, worst };
}

// Personal records: longest single session, best single day, and the
// longest streak ever run - "was this a good stretch, historically" is
// a different question than anything else in computeSummary answers,
// which is all either "right now" (today/week/current streak) or
// "typically" (averages, patterns). None of those tell you whether
// today's 3-hour session was actually your longest ever, or whether the
// streak you're on now has already beaten your old record.
//
// Takes the same `restDayOfWeek`/`graceEnabled` as computeSummary's own
// current-streak walk (rather than a plain "any run of consecutive
// days") specifically so the two numbers stay comparable - if "record:
// 20 days" used a plainer definition than the "current: 25-day streak"
// badge above it, seeing current > record would look like a bug, not a
// milestone.
export function computeMilestones(sessions, restDayOfWeek = null, graceEnabled = false, now = new Date()) {
  if (sessions.length === 0) {
    return { longestSession: null, bestDay: null, longestStreak: null };
  }

  let longestSession = null;
  for (const s of sessions) {
    const seconds = durationSeconds(s);
    if (!longestSession || seconds > longestSession.seconds) {
      longestSession = {
        seconds,
        date: new Date(s.started_at),
        tagName: s.tag_name || null,
        tagColor: s.tag_color || null,
      };
    }
  }

  // Same local-day splitting as everywhere else in this file
  // (splitSessionByLocalDay) so a session crossing midnight is
  // attributed to both days it actually touched, not counted whole
  // toward whichever one it started in.
  //
  // Each entry pairs its localDayKey (for the O(1) lookups the streak
  // walk below needs) with the actual start-of-day Date it came from -
  // localDayKey's own string format (unpadded, 0-indexed month, e.g.
  // "2026-7-30" for Aug 30th) is only ever meant to be compared against
  // itself elsewhere in this file, never parsed back into a Date; doing
  // that via the Date string constructor silently misreads it (that
  // constructor expects 1-indexed, padded fields, so "2026-7-30" comes
  // back as July 30th, not August). Carrying the real Date alongside
  // sidesteps that trap entirely instead of writing a parser for a
  // format that was never meant to round-trip.
  const dayTotals = new Map(); // key -> { seconds, date }
  let earliestDay = null;
  for (const s of sessions) {
    for (const seg of splitSessionByLocalDay(s)) {
      const key = localDayKey(seg.date);
      const dayStart = startOfLocalDay(seg.date);
      const existing = dayTotals.get(key);
      if (existing) {
        existing.seconds += seg.seconds;
      } else {
        dayTotals.set(key, { seconds: seg.seconds, date: dayStart });
      }
      if (!earliestDay || dayStart < earliestDay) earliestDay = dayStart;
    }
  }
  // Every session so far is zero-length - in practice, a brand-new
  // account's very first timer at the instant it starts (the live,
  // just-started session App.jsx appends to history). No day has any
  // time yet, so there's no best day or streak to report. Without this,
  // earliestDay stays null and the streak walk below starts at
  // `cursor = null` - `null <= walkEnd` is true in JS (null coerces to
  // 0), so localDayKey(null) threw and crashed the whole app the moment
  // a new user pressed Start.
  if (!earliestDay) {
    return { longestSession, bestDay: null, longestStreak: null };
  }

  let bestDay = null;
  for (const [, info] of dayTotals) {
    if (!bestDay || info.seconds > bestDay.seconds) {
      bestDay = { date: info.date, seconds: info.seconds };
    }
  }

  // Longest streak ever: walks the *entire* history forward (oldest to
  // newest, unlike computeSummary's own backward walk from today, which
  // only ever needs to find one break rather than track a running max
  // across many) applying the exact same day-counts / rest-day-skips /
  // one-grace-per-Monday-week rules. Same "today doesn't break an
  // in-progress streak just for not having a session logged yet"
  // carve-out computeSummary's walk uses, applied here by simply not
  // walking into today at all when it's still empty - the current run
  // ending "yesterday" is exactly what computeSummary's own streakDays
  // would report for today in that case.
  const todayKey = localDayKey(now);
  const walkEnd = dayTotals.has(todayKey)
    ? startOfLocalDay(now)
    : new Date(startOfLocalDay(now).getTime() - 24 * 60 * 60 * 1000);
  const walkStart = earliestDay;

  const graceUsedWeeks = new Set();
  let runLength = 0;
  let longestStreak = 0;
  let longestStreakEndDate = null;
  for (let cursor = walkStart; cursor <= walkEnd; cursor = new Date(cursor.getTime() + 24 * 60 * 60 * 1000)) {
    const key = localDayKey(cursor);
    if (dayTotals.has(key)) {
      runLength += 1;
    } else if (restDayOfWeek !== null && cursor.getDay() === restDayOfWeek) {
      // Rest day, skipped without breaking or counting - run continues.
    } else if (graceEnabled && !graceUsedWeeks.has(localDayKey(mondayOf(cursor)))) {
      graceUsedWeeks.add(localDayKey(mondayOf(cursor)));
      // Protected miss - run continues without counting the day itself.
    } else {
      runLength = 0;
    }
    // >= rather than > so that a tie updates the recorded end date to
    // this later occurrence - if the current run ties the old record,
    // that should read as "you're tying your record" (isCurrent: true
    // below), not silently lose to whichever earlier run hit that same
    // length first.
    if (runLength >= longestStreak) {
      longestStreak = runLength;
      longestStreakEndDate = cursor;
    }
  }

  return {
    longestSession,
    bestDay,
    longestStreak:
      longestStreak > 0
        ? { days: longestStreak, endDate: longestStreakEndDate, isCurrent: longestStreakEndDate.getTime() === walkEnd.getTime() }
        : null,
  };
}

// How much a rated session counts toward "your best hour". Gentle on
// purpose: ratings refine the answer, they don't override how much you
// actually worked then.
const QUALITY_WEIGHT = { great: 1.4, focused: 1.25, neutral: 1, distracted: 0.6 };

// Splits a session into the local clock hours it covers:
// [{ hour: 0-23, seconds }]. Walks hour boundaries with setHours so a DST
// change (a 23- or 25-hour day) is handled by the Date object itself.
export function splitSessionByLocalHour(session) {
  const start = new Date(session.started_at);
  const end = new Date(session.ended_at);
  const parts = [];
  if (!(end > start)) return parts;
  let cursor = start;
  // Cap the walk (a forgotten timer can run for days); past a week the
  // per-hour picture is meaningless anyway.
  for (let guard = 0; cursor < end && guard < 24 * 7; guard++) {
    const next = new Date(cursor);
    next.setMinutes(0, 0, 0);
    next.setHours(next.getHours() + 1);
    const segEnd = next < end ? next : end;
    parts.push({ hour: cursor.getHours(), seconds: (segEnd - cursor) / 1000 });
    cursor = segEnd;
  }
  return parts;
}

export function computeSummary(sessions, restDayOfWeek = null, graceEnabled = false, skipBreaks = true) {
  const now = new Date();
  const todayKey = localDayKey(now);
  // Monday-start calendar week, matching the convention used everywhere
  // else in this file (mondayOf(), weekOverWeek, computeBudgetProgress,
  // computeWeeklyTotals, computeWeeklyReview) - this used to be a
  // trailing 7-day rolling window instead (today back through 6 days
  // ago), which quietly disagreed with all of those any day that isn't
  // a Monday, worst by Sunday (up to 6 extra days of the *previous*
  // calendar week counted as "this week"). That's what made the Today
  // tab's "This week" stat and the Insights tab's Weekly Review total
  // show two different numbers for what's supposed to be the same
  // question.
  const thisWeekStart = mondayOf(now);

  let todaySeconds = 0;
  let weekSeconds = 0;
  let allTimeSeconds = 0;

  const dayTotals = new Map(); // localDayKey -> seconds, for streak + heatmap
  const hourly = Array.from({ length: 24 }, (_, hour) => ({ hour, seconds: 0 }));
  const hourlyWeighted = new Array(24).fill(0);
  // Parallel to `hourly` above but tallying quality ratings instead of
  // duration - "which hour do I log the most time in" and "which hour
  // do I actually focus best in" are different questions, and only the
  // first one was answerable before this existed.
  const hourlyQuality = Array.from({ length: 24 }, () => ({ focused: 0, rated: 0 }));
  // Indexed by JS's native getDay() (0 = Sunday ... 6 = Saturday) so the
  // accumulation loop below can write straight into it, same shape as
  // `hourly` above. Reordered to Monday-first only for display, right
  // before it's returned - see `weekday` below.
  const weekdayByGetDay = Array.from({ length: 7 }, (_, day) => ({ day, seconds: 0 }));
  const tagTotals = new Map(); // tag_id ('untagged' if none) -> {name,color,seconds,count}

  for (const s of sessions) {
    const started = new Date(s.started_at);
    const seconds = durationSeconds(s);
    allTimeSeconds += seconds;

    // Calendar-day attribution (streak, heatmap, today/week totals, the
    // weekday pattern) splits at local midnight -- see
    // splitSessionByLocalDay -- so a session crossing midnight counts
    // toward both days it actually touched, not just the one it started
    // on.
    for (const seg of splitSessionByLocalDay(s)) {
      const dayKey = localDayKey(seg.date);
      dayTotals.set(dayKey, (dayTotals.get(dayKey) || 0) + seg.seconds);
      if (dayKey === todayKey) todaySeconds += seg.seconds;
      if (seg.date >= thisWeekStart) weekSeconds += seg.seconds;
      weekdayByGetDay[seg.date.getDay()].seconds += seg.seconds;
    }

    // Spread across every local clock hour the session actually covered
    // (a 2:40-4:10 session puts 20m in 2pm, 60m in 3pm, 10m in 4pm). It
    // used to land entirely in its start hour, which crowned whatever
    // hour you tend to *start* in rather than the hours you work through.
    // A parallel quality-weighted tally decides the peak - see bestHour.
    const weight = QUALITY_WEIGHT[s.quality] ?? 1;
    for (const part of splitSessionByLocalHour(s)) {
      hourly[part.hour].seconds += part.seconds;
      hourlyWeighted[part.hour] += part.seconds * weight;
    }

    if (s.quality) {
      const bucket = hourlyQuality[started.getHours()];
      bucket.rated += 1;
      if (isFocused(s.quality)) bucket.focused += 1;
    }

    const tagKey = s.tag_id || "untagged";
    const existing = tagTotals.get(tagKey) || {
      tagId: s.tag_id,
      name: s.tag_name || "Untagged",
      color: s.tag_color || "#8C8074",
      seconds: 0,
      count: 0,
    };
    existing.seconds += seconds;
    existing.count += 1;
    tagTotals.set(tagKey, existing);
  }

  // Streak: walk backwards day by day from today. If today has no logged
  // session yet, that's not a broken streak - the day isn't over - so
  // start counting from yesterday instead in that case. A configured
  // rest day (see Settings) doesn't break the streak even with zero
  // sessions logged - it's skipped over rather than counted, so it
  // neither extends nor resets the streak on its own. Addresses the
  // open question from the original streak design: previously a single
  // missed day fully reset it, with no concept of a planned day off.
  //
  // Recovery grace (opt-in, separate from the rest day): one protected
  // miss per Monday-start calendar week. Unlike the rest day, this isn't
  // tied to a specific weekday - it's a one-time-per-week allowance that
  // covers whichever day actually gets missed. `graceUsedWeeks` tracks
  // which weeks (by Monday key) have already spent their one protected
  // miss during this walk, so a second miss in the same week still
  // breaks the streak as normal - only the first one per week is
  // forgiven. `streakGraceAvailable` specifically answers "is *this*
  // week's grace still unspent as of right now" - flipped false the
  // moment the walk consumes it while still inside the current week -
  // so the UI can tell "a miss tonight would still be safe" apart from
  // "the safety net for this week is already used."
  let streakDays = 0;
  let cursor = startOfLocalDay(now);
  if (!dayTotals.has(todayKey)) {
    cursor = new Date(cursor.getTime() - 24 * 60 * 60 * 1000);
  }
  const graceUsedWeeks = new Set();
  const nowWeekKey = localDayKey(mondayOf(now));
  let streakGraceAvailable = graceEnabled;
  while (true) {
    const key = localDayKey(cursor);
    if (dayTotals.has(key)) {
      streakDays += 1;
    } else if (restDayOfWeek !== null && cursor.getDay() === restDayOfWeek) {
      // Rest day, nothing logged - skip without breaking or counting.
    } else if (graceEnabled && !graceUsedWeeks.has(localDayKey(mondayOf(cursor)))) {
      // Protected miss - consumes this week's one grace, streak
      // continues without counting the day itself.
      const weekKey = localDayKey(mondayOf(cursor));
      graceUsedWeeks.add(weekKey);
      if (weekKey === nowWeekKey) streakGraceAvailable = false;
    } else {
      break;
    }
    cursor = new Date(cursor.getTime() - 24 * 60 * 60 * 1000);
  }

  // Week-over-week: "this week so far" (Monday through today) against
  // the equivalent Monday-through-same-weekday slice of last week - not
  // full 7-day totals, since comparing a partial current week against a
  // complete previous one would always show a misleading drop, worse the
  // earlier in the week it is. Both slices cover the same day count, so
  // the comparison is fair at any point in the week. Reuses
  // `thisWeekStart` from the top of this function rather than a second
  // `mondayOf(now)` call - that's also what `weekSeconds` above is now
  // scoped to, so this and the hero card's "This week" stat agree.
  const daysElapsedThisWeek = Math.floor((startOfLocalDay(now) - thisWeekStart) / 86400000) + 1;
  let thisWeekSoFarSeconds = 0;
  let lastWeekSameSpanSeconds = 0;
  for (let i = 0; i < daysElapsedThisWeek; i++) {
    const day = new Date(thisWeekStart.getTime() + i * 24 * 60 * 60 * 1000);
    thisWeekSoFarSeconds += dayTotals.get(localDayKey(day)) || 0;
    const lastWeekDay = new Date(day.getTime() - 7 * 24 * 60 * 60 * 1000);
    lastWeekSameSpanSeconds += dayTotals.get(localDayKey(lastWeekDay)) || 0;
  }
  const weekOverWeek = {
    thisWeekSoFarSeconds,
    lastWeekSameSpanSeconds,
    deltaSeconds: thisWeekSoFarSeconds - lastWeekSameSpanSeconds,
    // null (not 0 or Infinity) when there's no prior-week baseline to
    // compare against - a percentage against zero is meaningless, not
    // "infinitely up."
    deltaPct: lastWeekSameSpanSeconds > 0 ? (thisWeekSoFarSeconds - lastWeekSameSpanSeconds) / lastWeekSameSpanSeconds : null,
  };

  // Your peak is the hour with the most *good* time: hours of focus,
  // counting a session rated Focused a bit more and Distracted a bit
  // less (QUALITY_WEIGHT). Unrated time counts as-is, so people who never
  // rate get the plain "most time" answer. `seconds` stays the real total
  // for display; `qualityAdjusted` says whether ratings moved the peak.
  const plainBest = hourly.reduce((best, h) => (h.seconds > best.seconds ? h : best), hourly[0]);
  const weightedBestHour = hourlyWeighted.reduce((bi, v, i) => (v > hourlyWeighted[bi] ? i : bi), 0);
  const bestHour = {
    ...hourly[weightedBestHour],
    qualityAdjusted: weightedBestHour !== plainBest.hour && hourlyWeighted[weightedBestHour] > 0,
  };

  // Same "at least 3 rated sessions" bar as mostSustainedTag below, for
  // the same reason - one lucky/unlucky rating in an otherwise-empty
  // hour shouldn't crown it "best" or "worst." Null (not hour 0) when
  // nothing clears that bar, so callers can tell "no confident answer
  // yet" apart from a real result at midnight.
  const MIN_RATED_FOR_HOUR = 3;
  let bestFocusHour = null;
  hourlyQuality.forEach((bucket, hour) => {
    if (bucket.rated < MIN_RATED_FOR_HOUR) return;
    const ratePct = (bucket.focused / bucket.rated) * 100;
    if (!bestFocusHour || ratePct > bestFocusHour.ratePct) {
      bestFocusHour = { hour, ratePct, rated: bucket.rated };
    }
  });

  // Quality (focus-rate) trend, same "this week so far vs. the same
  // number of days last week" fairness rule as weekOverWeek above - // reusing thisWeekStart/daysElapsedThisWeek rather than a second
  // definition of "this week."
  const thisWeekQuality = qualityRate(sessions.filter((s) => new Date(s.started_at) >= thisWeekStart));
  const lastWeekQualityStart = new Date(thisWeekStart.getTime() - 7 * 24 * 60 * 60 * 1000);
  const lastWeekQualityEnd = new Date(lastWeekQualityStart.getTime() + daysElapsedThisWeek * 24 * 60 * 60 * 1000);
  const lastWeekQuality = qualityRate(
    sessions.filter((s) => {
      const started = new Date(s.started_at);
      return started >= lastWeekQualityStart && started < lastWeekQualityEnd;
    })
  );
  const overallQuality = qualityRate(sessions);
  const quality = {
    ratedCount: overallQuality.rated,
    totalCount: sessions.length,
    focusRatePct: overallQuality.ratePct,
    thisWeekFocusRatePct: thisWeekQuality.ratePct,
    byDuration: qualityByDuration(sessions),
    lastWeekFocusRatePct: lastWeekQuality.ratePct,
    // Percentage-point change (not a ratio) - null unless both weeks
    // have at least one rated session to compare, same reasoning as
    // weekOverWeek's deltaPct null-vs-zero distinction above.
    deltaPct:
      thisWeekQuality.ratePct != null && lastWeekQuality.ratePct != null
        ? thisWeekQuality.ratePct - lastWeekQuality.ratePct
        : null,
    bestHour: bestFocusHour,
  };

  const bestWeekday = weekdayByGetDay.reduce(
    (best, d) => (d.seconds > best.seconds ? d : best),
    weekdayByGetDay[0]
  );
  // Monday-first for display, consistent with this app's Monday-start
  // week convention (see mondayOf() above) - the accumulation above still
  // uses getDay()'s native Sunday-first indexing, this just reorders the
  // same 7 entries for the chart.
  const MONDAY_FIRST = [1, 2, 3, 4, 5, 6, 0];
  const weekday = MONDAY_FIRST.map((day) => weekdayByGetDay[day]);

  const byTag = [...tagTotals.values()]
    .map((t) => ({ ...t, avgSeconds: t.count ? t.seconds / t.count : 0 }))
    .sort((a, b) => b.seconds - a.seconds);

  // "Most productive" tag: longest average session length among tags with
  // at least 3 sessions (enough to not be a fluke from one long outlier),
  // not just whichever tag has the most total time - total time mostly
  // just reflects what you do most, not what you're best at sustaining
  // focus on.
  const eligibleForAvg = byTag.filter((t) => t.count >= 3);
  const mostSustainedTag =
    eligibleForAvg.length > 0
      ? eligibleForAvg.reduce((best, t) => (t.avgSeconds > best.avgSeconds ? t : best))
      : null;

  // Last 12 weeks (84 days) of daily totals, oldest first, for the
  // calendar heatmap.
  const daily = [];
  for (let i = 83; i >= 0; i--) {
    const d = new Date(now.getTime() - i * 24 * 60 * 60 * 1000);
    daily.push({ dateKey: localDayKey(d), date: d, seconds: dayTotals.get(localDayKey(d)) || 0 });
  }

  return {
    todaySeconds,
    weekSeconds,
    allTimeSeconds,
    streakDays,
    streakGraceAvailable,
    hourly,
    bestHour,
    weekday,
    bestWeekday,
    weekOverWeek,
    byTag,
    mostSustainedTag,
    quality,
    daily,
    weeklyTotals: computeWeeklyTotals(sessions),
    monthlyTotals: computeMonthlyTotals(sessions),
    avgDailyFocusSeconds: computeAvgDailyFocusSeconds(sessions, now, { skipBreaks }),
    avgDailyFocusWindowDays: computeAvgDailyFocusWindowDays(sessions, now, { skipBreaks }),
    hourlyTagSuggestions: computeHourlyTagSuggestions(sessions),
    consistency: computeConsistencyScore(sessions, now, { skipBreaks }),
    startTimeAnomaly: computeStartTimeAnomaly(sessions, now),
    contextSwitchCost: computeContextSwitchCost(sessions, now),
    comparativeInsights: computeComparativeInsights(sessions, now, { skipBreaks }),
    latestBreak: computeLatestBreak(sessions, now),
    milestones: computeMilestones(sessions, restDayOfWeek, graceEnabled, now),
  };
}

// Picks the single most notable, actionable thing to surface right now
// out of everything the app already knows - a prioritized list of
// candidate observations, evaluated top-down, first one whose
// condition actually holds wins. Order matters: it's roughly "most
// urgent to act on" first (an overdue deadline) down to "just a nice
// thing to know" last (your best-sustained tag), so the one thing shown
// is the one most worth seeing today, not whichever happens to compute
// first.
export function computeInsightOfTheDay({ summary, budgetsProgress = [], deadlinesProgress = [], displayName = null, peakWindow = null }) {
  const candidates = [];

  const overdue = deadlinesProgress.filter((d) => d.status === "overdue");
  if (overdue.length > 0) {
    candidates.push({
      tone: "danger",
      message:
        overdue.length === 1
          ? `"${overdue[0].title}" is now overdue.`
          : `${overdue.length} deadlines are now overdue, including "${overdue[0].title}."`,
    });
  }

  // Compounding risk: a tag that's behind on both its weekly budget and
  // a deadline riding on that same tag - worth calling out together
  // since either alone might look manageable.
  const behindBudgets = budgetsProgress.filter((b) => b.pct < 0.7);
  for (const d of deadlinesProgress) {
    if (!d.tag_id || !["tight", "behind"].includes(d.status)) continue;
    const matchedBudget = behindBudgets.find((b) => (b.tags || []).some((t) => t.id === d.tag_id));
    if (matchedBudget) {
      candidates.push({
        tone: "warning",
        message: `"${d.title}" is ${d.status === "tight" ? "tight" : "behind pace"}, and its "${matchedBudget.name}" budget is behind${d.status === "tight" ? "" : " too"}. This tag needs more time this week.`,
      });
      break; // one compounding example is enough to make the point
    }
  }

  const behind = deadlinesProgress.filter((d) => d.status === "behind");
  if (behind.length > 0) {
    candidates.push({
      tone: "warning",
      message: `"${behind[0].title}" is behind pace. You need ${deadlinePaceFragment(behind[0])} to catch up.`,
    });
  }

  const q = summary.quality;
  if (q.deltaPct != null && q.deltaPct <= -10) {
    candidates.push({
      tone: "warning",
      message: `Your focus rate dropped ${Math.abs(Math.round(q.deltaPct))} points this week (${Math.round(q.thisWeekFocusRatePct)}% vs ${Math.round(q.lastWeekFocusRatePct)}% last week).`,
    });
  }
  if (q.deltaPct != null && q.deltaPct >= 10) {
    candidates.push({
      tone: "positive",
      message: `Your focus rate is up ${Math.round(q.deltaPct)} points this week (${Math.round(q.thisWeekFocusRatePct)}% vs ${Math.round(q.lastWeekFocusRatePct)}% last week). Whatever changed, keep it up.`,
    });
  }

  if (peakWindow) {
    // Names the tag you tend to work on when the window opens, if there's a
    // real pattern (>=3 sessions). The window is the shared one from
    // profile.js, so this can't name a different hour than Insights or You.
    const tagThen = summary.hourlyTagSuggestions?.[peakWindow.startHour];
    const activityText = tagThen && tagThen.count >= 3 ? tagThen.name : "your most demanding work";
    candidates.push({
      tone: "neutral",
      message: peakWindow.best
        ? `Your best hours are ${formatHourRange(peakWindow.startHour, peakWindow.endHour)}. Worth protecting for ${activityText}.`
        : `You focus most ${formatHourRange(peakWindow.startHour, peakWindow.endHour)}. A good slot for ${activityText}.`,
    });
  }

  if (summary.streakDays >= 3) {
    // The one candidate here that's a direct, personal congratulation
    // rather than an analytical observation - the natural place to use
    // a name, if there is one, rather than mechanically tacking it onto
    // every candidate below (most of which read like a data readout,
    // not something you'd actually address to someone by name).
    candidates.push({
      tone: "positive",
      message: displayName
        ? `You're on a ${summary.streakDays}-day streak, ${displayName}. Keep it going.`
        : `You're on a ${summary.streakDays}-day streak. Keep it going.`,
    });
  }

  if (summary.weekOverWeek.deltaPct != null && summary.weekOverWeek.deltaPct >= 0.15) {
    candidates.push({
      tone: "positive",
      message: `You've logged ${Math.round(summary.weekOverWeek.deltaPct * 100)}% more focus time this week than the same point last week.`,
    });
  }

  if (summary.mostSustainedTag) {
    candidates.push({
      tone: "neutral",
      message: `Your longest average sessions are on "${summary.mostSustainedTag.name}" (${Math.round(summary.mostSustainedTag.avgSeconds / 60)}m each). That's where your focus holds up best.`,
    });
  }

  if (summary.contextSwitchCost) {
    const c = summary.contextSwitchCost;
    candidates.push({
      tone: "neutral",
      message: `Days with ${HIGH_SWITCH_THRESHOLD}+ tag switches average ${Math.round(c.pctShorter * 100)}% shorter sessions (${Math.round(c.highSwitchAvgSeconds / 60)}m vs ${Math.round(c.lowSwitchAvgSeconds / 60)}m). Fewer switches, longer stretches.`,
    });
  }

  if (candidates.length === 0) {
    candidates.push({
      tone: "neutral",
      message:
        summary.allTimeSeconds === 0
          ? "Log a few sessions to start seeing personalized insights here."
          : "Keep logging sessions (and rating them) to unlock more personalized insights.",
    });
  }

  return candidates[0];
}

// Everything currently worth a "heads up" across Budgets and Deadlines,
// in one list - cross-referencing by shared tag so a tag that's behind
// on both fronts shows up as one combined line instead of two
// disconnected ones. Severity order: overdue > behind > tight budget
// alone, so the most urgent item leads.
export function computeRiskDigest({ budgetsProgress = [], deadlinesProgress = [] }) {
  const behindBudgets = budgetsProgress.filter((b) => b.pct < 0.7);
  const riskyDeadlines = deadlinesProgress.filter((d) => ["tight", "behind", "overdue"].includes(d.status));
  const crossMatchedBudgetIds = new Set();
  const items = [];

  const severityRank = { overdue: 0, behind: 1, tight: 2 };

  for (const d of riskyDeadlines) {
    const matchedBudget = d.tag_id ? behindBudgets.find((b) => (b.tags || []).some((t) => t.id === d.tag_id)) : null;
    if (matchedBudget) {
      crossMatchedBudgetIds.add(matchedBudget.id);
      items.push({
        key: `deadline-${d.id}-budget-${matchedBudget.id}`,
        tone: d.status === "overdue" ? "danger" : "warning",
        rank: severityRank[d.status],
        message:
          d.status === "overdue"
            ? `"${d.title}" is overdue, and its "${matchedBudget.name}" budget is behind too.`
            : `"${d.title}" is ${d.status} on pace, and its "${matchedBudget.name}" budget is behind (${Math.round(matchedBudget.pct * 100)}% of this week's goal).`,
      });
    } else {
      items.push({
        key: `deadline-${d.id}`,
        tone: d.status === "overdue" ? "danger" : "warning",
        rank: severityRank[d.status],
        message:
          d.status === "overdue"
            ? `"${d.title}" is overdue.`
            : `"${d.title}" is ${d.status} on pace, needs ${deadlinePaceFragment(d)} to finish in time.`,
      });
    }
  }

  for (const b of behindBudgets) {
    if (crossMatchedBudgetIds.has(b.id)) continue; // already surfaced above, combined with a deadline
    items.push({
      key: `budget-${b.id}`,
      tone: "warning",
      rank: 3,
      message: `"${b.name}" is behind this week, ${Math.round(b.pct * 100)}% of its ${formatDuration(b.targetSeconds)} goal so far.`,
    });
  }

  items.sort((a, b) => a.rank - b.rank);
  return { items, allClear: items.length === 0 };
}

const WEEKDAY_LONG = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

// The in-app counterpart to the Sunday-evening push digest
// (routes/cron.js's checkWeeklyDigest) -- richer than that push (which
// only has room for "X hours, best day was Y"), since this reuses
// everything already computed for Insights instead of being limited to
// what fits in a notification. Deliberately a separate, self-contained
// function (own Monday-start week walk, own quality tally) rather than
// bolted onto computeSummary -- it answers "how was this week"
// specifically, not "give me every angle on all-time history," and
// keeping it separate means it can take deadlines/reminders as input
// without computeSummary's signature (sessions + restDayOfWeek only)
// having to grow to accommodate it.
export function computeWeeklyReview({ sessions, deadlinesProgress = [], reminders = [] }) {
  const now = new Date();
  const thisMonday = mondayOf(now);
  const daysElapsed = Math.floor((startOfLocalDay(now) - thisMonday) / 86400000) + 1;
  const lastWeekStart = new Date(thisMonday.getTime() - 7 * 24 * 60 * 60 * 1000);
  const lastWeekEnd = new Date(lastWeekStart.getTime() + daysElapsed * 24 * 60 * 60 * 1000);

  // Overlap-based (not just started_at >= thisMonday) so a session that
  // started Sunday night and ran past midnight is still counted as
  // touching this week -- its tag/quality apply to the whole session
  // (see tagTotals/weekQuality below), while its actual *time* is split
  // per calendar day just below.
  const thisWeekSessions = sessions.filter((s) => new Date(s.ended_at) > thisMonday);
  const lastWeekSessions = sessions.filter((s) => {
    const started = new Date(s.started_at);
    const ended = new Date(s.ended_at);
    return ended > lastWeekStart && started < lastWeekEnd;
  });

  // Splits each session by local day and only counts the portion that
  // actually falls within [rangeStart, rangeEnd) -- so a session
  // crossing midnight into this week contributes just its this-week
  // minutes, not the whole thing (and not zero, either).
  function secondsByDayInRange(sessionsList, rangeStart, rangeEnd) {
    let total = 0;
    const perDay = new Map();
    for (const s of sessionsList) {
      for (const seg of splitSessionByLocalDay(s)) {
        if (seg.date >= rangeStart && seg.date < rangeEnd) {
          total += seg.seconds;
          const key = localDayKey(seg.date);
          perDay.set(key, (perDay.get(key) || 0) + seg.seconds);
        }
      }
    }
    return { total, perDay };
  }

  const thisWeekFull = new Date(thisMonday.getTime() + 7 * 24 * 60 * 60 * 1000);
  const { total: totalSeconds, perDay: dayTotals } = secondsByDayInRange(
    thisWeekSessions,
    thisMonday,
    thisWeekFull
  );
  const { total: lastWeekSeconds } = secondsByDayInRange(lastWeekSessions, lastWeekStart, lastWeekEnd);
  const deltaPct = lastWeekSeconds > 0 ? (totalSeconds - lastWeekSeconds) / lastWeekSeconds : null;

  let bestDay = null;
  for (let i = 0; i < daysElapsed; i++) {
    const day = new Date(thisMonday.getTime() + i * 24 * 60 * 60 * 1000);
    const seconds = dayTotals.get(localDayKey(day)) || 0;
    if (!bestDay || seconds > bestDay.seconds) {
      bestDay = { label: WEEKDAY_LONG[day.getDay()], seconds };
    }
  }
  if (bestDay && bestDay.seconds === 0) bestDay = null; // no sessions at all yet this week

  const tagTotals = new Map();
  for (const s of thisWeekSessions) {
    if (!s.tag_id) continue;
    const existing = tagTotals.get(s.tag_id) || { name: s.tag_name, color: s.tag_color, seconds: 0 };
    existing.seconds += durationSeconds(s);
    tagTotals.set(s.tag_id, existing);
  }
  const topTag = [...tagTotals.values()].sort((a, b) => b.seconds - a.seconds)[0] || null;

  const weekQuality = qualityRate(thisWeekSessions);

  const weekFromNow = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
  // No lower bound on dueAt/remindAt here on purpose - this used to
  // require dueAt >= now / remindAt >= now, which meant the moment
  // something actually became due it vanished from "Coming up" instead
  // of showing as overdue. That's exactly backwards for a "what's on my
  // plate" list: the things you most need to see are the ones already
  // due, not just the ones still ahead. formatDueIn/formatRemindIn in
  // WeeklyReviewCard.jsx handle the negative (overdue) case explicitly.
  const upcomingDeadlines = deadlinesProgress
    .filter((d) => d.status !== "done" && d.status !== "archived" && d.dueAt <= weekFromNow)
    .sort((a, b) => a.dueAt - b.dueAt)
    .slice(0, 5);
  const upcomingReminders = reminders
    .filter((r) => new Date(r.remind_at) <= weekFromNow)
    .sort((a, b) => new Date(a.remind_at) - new Date(b.remind_at))
    .slice(0, 5);

  return {
    totalSeconds,
    lastWeekSeconds,
    deltaPct,
    bestDay,
    topTag,
    qualityRatePct: weekQuality.ratePct,
    qualityRatedCount: weekQuality.rated,
    qualityTotalCount: thisWeekSessions.length,
    upcomingDeadlines,
    upcomingReminders,
  };
}

// "How many more sessions could realistically fit today" - the count
// that drives the Open Slots card (see OpenSlotsCard.jsx and
// TodayView.jsx). Deliberately simple: remaining goal time divided by a
// typical session length, not anything that tries to model actual free
// time on a calendar (this app has no calendar integration) - a rough
// "you could probably still fit 3 more" beats a falsely precise number
// built on data the app doesn't have.
//
// Requires a daily goal to be set (same precondition as
// computeGoalProjection) - without one there's no "remaining" to
// measure against, so this returns null rather than guessing at an
// arbitrary end-of-day cutoff.
// Month-to-date counterpart to computeWeeklyReview, for the Insights
// tab's Week/Month toggle. Same shape for the fields the headline and
// stat tiles read (totalSeconds, lastPeriodSeconds, deltaPct, bestDay,
// topTag, quality*), with the same "compare against the same span of
// the previous period, not the whole of it" rule, so the 16th of this
// month is judged against the 1st-16th of last month rather than all 30
// days of it. Last month's span is clamped to its own length (31 Mar ->
// 28/29 Feb).
export function computeMonthlyReview({ sessions }) {
  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const nextMonthStart = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  const daysElapsed = now.getDate();
  const lastMonthStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const lastMonthLength = new Date(now.getFullYear(), now.getMonth(), 0).getDate();
  const lastMonthEnd = new Date(
    lastMonthStart.getFullYear(),
    lastMonthStart.getMonth(),
    Math.min(daysElapsed, lastMonthLength) + 1
  );

  let totalSeconds = 0;
  let lastPeriodSeconds = 0;
  const perDay = new Map();
  const tagTotals = new Map();
  const inMonth = [];
  for (const s of sessions) {
    let touchedThisMonth = false;
    for (const seg of splitSessionByLocalDay(s)) {
      if (seg.date >= monthStart && seg.date < nextMonthStart) {
        totalSeconds += seg.seconds;
        const key = localDayKey(seg.date);
        perDay.set(key, { date: seg.date, seconds: (perDay.get(key)?.seconds || 0) + seg.seconds });
        touchedThisMonth = true;
        if (s.tag_id) {
          const t = tagTotals.get(s.tag_id) || { name: s.tag_name, color: s.tag_color, seconds: 0 };
          t.seconds += seg.seconds;
          tagTotals.set(s.tag_id, t);
        }
      } else if (seg.date >= lastMonthStart && seg.date < lastMonthEnd) {
        lastPeriodSeconds += seg.seconds;
      }
    }
    if (touchedThisMonth) inMonth.push(s);
  }

  let bestDay = null;
  for (const d of perDay.values()) {
    if (!bestDay || d.seconds > bestDay.seconds) {
      bestDay = {
        label: d.date.toLocaleDateString(undefined, { weekday: "short", day: "numeric" }),
        seconds: d.seconds,
      };
    }
  }
  const topTag = [...tagTotals.values()].sort((a, b) => b.seconds - a.seconds)[0] || null;
  const q = qualityRate(inMonth);

  return {
    totalSeconds,
    lastPeriodSeconds,
    deltaPct: lastPeriodSeconds > 0 ? (totalSeconds - lastPeriodSeconds) / lastPeriodSeconds : null,
    bestDay,
    topTag,
    qualityRatePct: q.ratePct,
    qualityRatedCount: q.rated,
    qualityTotalCount: inMonth.length,
    activeDays: perDay.size,
  };
}

const DEFAULT_SESSION_SECONDS = 25 * 60; // used only before there's enough history to know a real typical length
const OPEN_SLOTS_DAY_END_HOUR = 21; // matches fetchTodaysBusyBlocks' default on the backend (lib/google.js)

// Sums, gap by gap, how many whole avgSessionSeconds-sized sessions
// could fit between `now` and dayEnd once the real calendar's busy
// blocks are carved out - not just total free time, since a 90-minute
// gap and three 30-minute gaps hold very different numbers of
// real sessions once a meeting can split them apart.
function countSlotsAroundBusyBlocks(now, dayEnd, busyBlocks, avgSessionSeconds) {
  const blocks = busyBlocks
    .map((b) => ({ start: new Date(b.start), end: new Date(b.end) }))
    .filter((b) => b.end > now && b.start < dayEnd)
    .sort((a, b) => a.start - b.start);

  let cursor = now;
  let count = 0;
  for (const block of blocks) {
    const gapEnd = block.start < dayEnd ? block.start : dayEnd;
    if (gapEnd > cursor) count += Math.floor((gapEnd - cursor) / 1000 / avgSessionSeconds);
    if (block.end > cursor) cursor = block.end;
  }
  if (dayEnd > cursor) count += Math.floor((dayEnd - cursor) / 1000 / avgSessionSeconds);
  return count;
}

// "How many more sessions could realistically fit today" - the count
// that drives the Open Slots card (see OpenSlotsCard.jsx and
// TodayView.jsx). Two independent ceilings, and the tighter one wins:
// - goal-based: remaining daily-goal time / a typical session length
// - calendar-based: real gaps between now and end of day, once actual
//   meetings (busyBlocks, from fetchTodaysBusyBlocks on the backend)
//   are carved out of the day - only computed when Google Calendar is
//   connected and busyBlocks was actually passed; without it, this
//   behaves exactly as before (goal-math only), so a person who's never
//   connected a calendar sees no change.
//
// Requires a daily goal to be set (same precondition as
// computeGoalProjection) - without one there's no "remaining" to
// measure against, so this returns null rather than guessing at an
// arbitrary end-of-day cutoff.
export function computeOpenSlots({ todaySeconds, dailyGoalSeconds, tagTypicalSeconds, busyBlocks, now = new Date() }) {
  if (!dailyGoalSeconds || dailyGoalSeconds <= 0) return null;
  const remainingSeconds = Math.max(0, dailyGoalSeconds - todaySeconds);
  if (remainingSeconds <= 0) return null;

  // computeTagTypicalSeconds holds { medianSeconds, count } per tag. This
  // used to filter the objects themselves as numbers, which dropped every
  // one, so slots were always counted as 25-minute sessions.
  const typicalValues = [...(tagTypicalSeconds?.values() || [])].map((v) => v?.medianSeconds ?? v).filter((v) => v > 0);
  const avgSessionSeconds = typicalValues.length
    ? typicalValues.reduce((sum, v) => sum + v, 0) / typicalValues.length
    : DEFAULT_SESSION_SECONDS;

  const goalBasedCount = Math.floor(remainingSeconds / avgSessionSeconds);

  let count = goalBasedCount;
  let limitedByCalendar = false;
  if (Array.isArray(busyBlocks) && busyBlocks.length > 0) {
    const dayEnd = new Date(now);
    dayEnd.setHours(OPEN_SLOTS_DAY_END_HOUR, 0, 0, 0);
    if (dayEnd > now) {
      const calendarBasedCount = countSlotsAroundBusyBlocks(now, dayEnd, busyBlocks, avgSessionSeconds);
      if (calendarBasedCount < goalBasedCount) {
        count = calendarBasedCount;
        limitedByCalendar = true;
      }
    }
  }

  if (count === 0) return null;
  return { count, remainingSeconds, avgSessionSeconds, limitedByCalendar };
}

// Rule-based automation (as opposed to everything else in this file,
// which only ever surfaces an insight for a person to read and act on
// themselves): when a deadline slips to behind/overdue, or a budget
// drops under 70% with the week more than half over, this returns a
// Reminder to actually create - a persistent, dismissible artifact
// rather than a banner that vanishes the moment the underlying number
// recovers.
//
// `existingReminders` is checked so the same deadline/budget doesn't
// get a fresh reminder every time this runs (see auto_source_type/
// auto_source_id on the reminders table, db.js) - once one's pending
// for a given source, this simply won't return a duplicate for it
// until that one's dismissed/converted/completed.
//
// Deliberately narrower than automation_deadline_pace's push
// notification (which also fires on "tight"): a real, persistent
// Reminder is a stronger claim on someone's attention than a
// notification that disappears, so this only fires on behind/overdue,
// not merely tight.
const BUDGET_RISK_PCT = 0.7;
const BUDGET_RISK_MIN_WEEKDAY = 4; // Thursday (0=Sun) - before that, "behind" is just "the week isn't over yet"
export function computeAutomationTriggers({ deadlinesProgress = [], budgetsProgress = [], existingReminders = [], now = new Date() }) {
  const hasPendingFor = (type, id) =>
    existingReminders.some((r) => r.auto_source_type === type && r.auto_source_id === id);

  const triggers = [];

  for (const d of deadlinesProgress) {
    if (d.status !== "behind" && d.status !== "overdue") continue;
    if (hasPendingFor("deadline_risk", d.id)) continue;
    triggers.push({
      auto_source_type: "deadline_risk",
      auto_source_id: d.id,
      title: d.status === "overdue" ? `"${d.title}" is overdue` : `Catch up on "${d.title}"`,
      note:
        d.status === "overdue"
          ? "This deadline's due date has passed."
          : `You need ${deadlinePaceFragment(d)} to catch up.`,
      remind_at: now.toISOString(),
    });
  }

  if (now.getDay() >= BUDGET_RISK_MIN_WEEKDAY) {
    for (const b of budgetsProgress) {
      if (b.pct >= BUDGET_RISK_PCT) continue;
      if (hasPendingFor("budget_risk", b.id)) continue;
      triggers.push({
        auto_source_type: "budget_risk",
        auto_source_id: b.id,
        title: `"${b.name}" budget is behind this week`,
        note: `You're at ${Math.round(b.pct * 100)}% of the ${formatDuration(b.targetSeconds)} weekly target, with ${formatDuration(
          Math.max(0, b.hoursLeftInWeek * 3600)
        )} left in the week.`,
        remind_at: now.toISOString(),
      });
    }
  }

  return triggers;
}

