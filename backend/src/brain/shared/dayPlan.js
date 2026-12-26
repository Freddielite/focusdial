// COPY of frontend/src - do not edit here. See backend/scripts/sync-brain.mjs.
// The rest of today as real blocks at real times.
//
// "4 slots left today" was a count: it didn't say what goes where. This
// places the top of Next up (priorityEngine.js) into the free time left
// today, using what the app already knows: each task's estimate (scaled by
// how your estimates for that tag really turn out), the usual length of a
// session on that tag, your best hours, calendar gaps, breaks, and the
// daily goal. Nothing is saved: it is rebuilt from the current numbers, so
// skipping a task, overrunning a block or a new meeting reshuffles the rest.
//
// One rule keeps the app to a single answer: the first block is always the
// task Next up shows (`ranked[0]`). Only the blocks after it are moved
// around to suit your best hours.
//
// Pure: no DOM, no storage. Tests: test/day-plan.test.js.

import { classifyTagType, ESTIMATE_HINT_MIN_SAMPLES } from "./priorityEngine.js";

export const MAX_BLOCK_MINUTES = 90;
export const MIN_BLOCK_MINUTES = 10;
export const MAX_BLOCKS_WITH_GOAL = 5;
export const MAX_BLOCKS_NO_GOAL = 3;
const MIN_SHRUNK_MINUTES = 25;
const MIN_SHRINK_RATIO = 0.6;
const FIVE_MIN = 5 * 60000;

const DEADLINE_SCORE = { overdue: 0.95, behind: 0.9, tight: 0.7, onTrack: 0.4, ahead: 0.2 };

const round5 = (m) => Math.round(m / 5) * 5;
const ceilFive = (ms) => Math.ceil(ms / FIVE_MIN) * FIVE_MIN;

export function breakAfter(minutes) {
  return minutes >= 75 ? 15 : minutes >= 35 ? 10 : 5;
}

function inPeak(peak, ms) {
  if (!peak) return false;
  const h = new Date(ms).getHours();
  return peak.endHour > peak.startHour ? h >= peak.startHour && h < peak.endHour : h >= peak.startHour || h < peak.endHour;
}

// Free stretches between `from` and `to` once busy blocks are taken out.
export function freeGaps(from, to, busyBlocks = []) {
  const busy = (busyBlocks || [])
    .map((b) => ({ start: new Date(b.start).getTime(), end: new Date(b.end).getTime() }))
    .filter((b) => b.end > from && b.start < to && b.end > b.start)
    .sort((a, b) => a.start - b.start);
  const gaps = [];
  let cursor = from;
  for (const b of busy) {
    if (b.start > cursor) gaps.push({ start: cursor, end: Math.min(b.start, to) });
    cursor = Math.max(cursor, b.end);
  }
  if (to > cursor) gaps.push({ start: cursor, end: to });
  return gaps;
}

// Minutes still needed for a task: your estimate, corrected by how
// estimates for that tag really turn out, minus what's already logged on
// it. With no estimate, what similar finished work took (taskGuess.js); null
// when there's neither.
export function taskMinutesLeft(task, tagEstimateStats, loggedSeconds = 0, guessed = null) {
  const est = Number(task.estimate_minutes) || 0;
  if (est <= 0) return guessed ? Math.max(15, round5(guessed - loggedSeconds / 60)) : null;
  const st = tagEstimateStats?.get(task.tag_id);
  const scale = st && st.samples >= ESTIMATE_HINT_MIN_SAMPLES && Math.abs(st.ratio - 1) >= 0.15 ? Math.min(3, Math.max(0.5, st.ratio)) : 1;
  return Math.max(15, round5(est * scale - loggedSeconds / 60));
}

/**
 * @param ranked            Next up's order (its current pick first)
 * @param deadlines         computeDeadlineProgress output; an open one with a
 *                          tag that no planned task covers gets its own block
 * @param preferredMinutes  the length you picked yourself, if you did
 * @param openEnded         you picked "Open": blocks still get a size on the
 *                          plan, but starting one starts an open session
 * @param running           the running session row, or null
 */
export function buildDayPlan({
  ranked = [],
  deadlines = [],
  tags = [],
  tagTypicalSeconds = new Map(),
  tagEstimateStats = new Map(),
  loggedByTask = new Map(),
  guessByTask = new Map(), // task id -> minutes, for tasks without an estimate
  loggedTodayByTag = new Map(),
  todaySeconds = 0,
  dailyGoalSeconds = null,
  busyBlocks = [],
  now = new Date(),
  dayStartHour = 0,
  dayEndHour = 21,
  // Learned from past plans (dayReview.js): how many blocks you really
  // finish, and the hour from which planned blocks rarely happen.
  maxBlocks = null,
  lateHour = null,
  // Sessions left today before your focus usually dips (focusLimits.js).
  sessionsBeforeDip = null,
  // Minutes for each deadline today from the week view (weekPlan.js), if the
  // week has been laid out: Map deadline id -> minutes still to do today.
  todayShares = null,
  peakWindow = null,
  preferredMinutes = null,
  openEnded = false,
  running = null,
  blocksDone = 0,
}) {
  const nowMs = now.getTime();
  const dayEnd = new Date(now);
  dayEnd.setHours(dayEndHour > 0 ? dayEndHour : 24, 0, 0, 0);
  if (lateHour != null && now.getHours() < lateHour && lateHour < (dayEndHour || 24)) dayEnd.setHours(lateHour, 0, 0, 0);
  const hasGoal = dailyGoalSeconds > 0;

  // A running session comes first: plan from when it should end.
  let runningLeft = 0;
  let from = nowMs;
  if (running) {
    const elapsedMin = (nowMs - new Date(running.started_at).getTime()) / 60000;
    runningLeft = running.planned_minutes ? Math.max(0, running.planned_minutes - elapsedMin) : 0;
    from = nowMs + (runningLeft + breakAfter(running.planned_minutes || elapsedMin)) * 60000;
  }
  // Opened before your day starts: plan from when it does.
  if (!running) from = Math.max(from, new Date(now).setHours(dayStartHour, 0, 0, 0));
  const base = todaySeconds + runningLeft * 60;
  // How long each task should run if started, planned today or not (the goal
  // may be met already): taskId -> minutes, null = open-ended.
  const sizes = new Map();
  const result = (blocks, reason, heldTo = null, heldBy = null) => {
    const planned = blocks.reduce((sum, b) => sum + b.minutes * 60, 0);
    const projectedSeconds = base + planned;
    return {
      blocks,
      sizes,
      heldTo, // the learned block limit, when it cut the plan short
      heldBy, // which one: "habit" (blocks you finish in a day) or "focus"
      reason, // null, "goal-met", "day-over", "focus-dip" or "nothing-to-plan"
      dayEnd: dayEnd.getTime(),
      finishAt: blocks.length ? blocks[blocks.length - 1].end : null,
      projectedSeconds,
      goalReached: hasGoal && projectedSeconds >= dailyGoalSeconds,
      missingSeconds: hasGoal ? Math.max(0, dailyGoalSeconds - projectedSeconds) : 0,
    };
  };
  const tagById = new Map(tags.map((t) => [t.id, t]));
  const usual = (tagId) => {
    const s = tagTypicalSeconds.get(tagId)?.medianSeconds;
    return s ? Math.min(MAX_BLOCK_MINUTES, Math.max(15, round5(s / 60))) : 50;
  };
  const candidates = ranked
    .filter((e) => e.task.id !== running?.task_id)
    .map((e, i) => {
      const left = taskMinutesLeft(e.task, tagEstimateStats, loggedByTask.get(e.task.id) || 0, guessByTask.get(e.task.id));
      const minutes = left ?? (preferredMinutes || usual(e.task.tag_id));
      return {
        id: `task-${e.task.id}`,
        kind: "task",
        entry: e,
        taskId: e.task.id,
        tagId: e.task.tag_id || null,
        title: e.task.title,
        minutes: Math.min(MAX_BLOCK_MINUTES, minutes),
        partial: minutes > MAX_BLOCK_MINUTES,
        startOpen: left == null && openEnded,
        reason: e.reason || "",
        score: e.score ?? 0,
        lead: i === 0,
        deep: classifyTagType(e.task.tag_id, tagTypicalSeconds) === "deep-work",
      };
    });
  for (const c of candidates) sizes.set(c.taskId, c.startOpen ? null : c.minutes);
  if (hasGoal && base >= dailyGoalSeconds) return result([], "goal-met");
  if (sessionsBeforeDip != null && sessionsBeforeDip <= 0) return result([], "focus-dip");
  const gaps = freeGaps(ceilFive(from), dayEnd.getTime(), busyBlocks).filter((g) => g.end - g.start >= MIN_BLOCK_MINUTES * 60000);
  if (gaps.length === 0) return result([], "day-over");

  const taskTags = new Set(candidates.map((c) => c.tagId).filter(Boolean));
  for (const d of deadlines) {
    if (d.status === "done" || d.status === "archived" || !d.tag_id || taskTags.has(d.tag_id) || !(d.remainingHours > 0)) continue;
    const share = todayShares ? todayShares.get(d.id) || 0 : Math.min(d.remainingHours, d.ownHoursPerDayNeeded ?? d.remainingHours) * 60 - (loggedTodayByTag.get(d.tag_id) || 0) / 60;
    if (share < MIN_BLOCK_MINUTES) continue; // today's share is already in
    candidates.push({
      id: `deadline-${d.id}`,
      kind: "deadline",
      taskId: null,
      tagId: d.tag_id,
      title: d.title,
      minutes: Math.min(MAX_BLOCK_MINUTES, Math.max(MIN_SHRUNK_MINUTES, round5(share))),
      partial: false,
      startOpen: false,
      reason: "Today's share of this deadline",
      score: DEADLINE_SCORE[d.status] ?? 0.3,
      lead: candidates.length === 0,
      deep: true,
    });
    taskTags.add(d.tag_id);
  }
  if (candidates.length === 0) return result([], "nothing-to-plan");

  // Does a stretch of your best hours still lie ahead today?
  const peakAhead = (ms) => {
    if (!peakWindow) return false;
    const start = new Date(now);
    start.setHours(peakWindow.startHour, 0, 0, 0);
    return start.getTime() > ms && start.getTime() < dayEnd.getTime();
  };

  const usualMax = hasGoal ? MAX_BLOCKS_WITH_GOAL : MAX_BLOCKS_NO_GOAL;
  // The limit is for the whole day, so blocks already behind you count.
  const byHabit = maxBlocks != null ? Math.max(1, maxBlocks - blocksDone) : Infinity;
  const byFocus = sessionsBeforeDip ?? Infinity;
  const max = Math.min(usualMax, byHabit, byFocus);
  let need = hasGoal ? (dailyGoalSeconds - base) / 60 : Infinity;
  const left = [...candidates];
  const blocks = [];
  for (const gap of gaps) {
    let cursor = gap.start;
    while (left.length && blocks.length < max && need >= MIN_BLOCK_MINUTES) {
      const room = Math.floor((gap.end - cursor) / 60000);
      const fit = (c) => {
        if (c.minutes <= room) return c.minutes;
        return room >= MIN_SHRUNK_MINUTES && room >= c.minutes * MIN_SHRINK_RATIO ? Math.floor(room / 5) * 5 : 0;
      };
      let best = null;
      for (const c of left) {
        const minutes = fit(c);
        if (!minutes) continue;
        let value = c.score;
        if (c.lead) value += 10;
        else if (inPeak(peakWindow, cursor)) value += c.deep ? 0.3 : -0.2;
        else if (peakAhead(cursor) && c.deep) value -= 0.3;
        if (!best || value > best.value) best = { c, minutes, value };
      }
      if (!best) break;
      const { c, minutes } = best;
      const tag = tagById.get(c.tagId);
      blocks.push({
        ...c,
        minutes,
        partial: c.partial || minutes < c.minutes,
        // What a Start button should pass on: null = open-ended.
        startMinutes: c.startOpen ? null : minutes,
        color: tag?.color || null,
        tagName: tag?.name || null,
        start: cursor,
        end: cursor + minutes * 60000,
        inPeak: inPeak(peakWindow, cursor),
      });
      left.splice(left.indexOf(c), 1);
      need -= minutes;
      cursor = ceilFive(cursor + (minutes + breakAfter(minutes)) * 60000);
    }
  }
  const cut = max < usualMax && blocks.length === max && left.length > 0 && need >= MIN_BLOCK_MINUTES;
  return result(blocks, blocks.length ? null : "day-over", cut ? max : null, cut ? (byFocus <= byHabit ? "focus" : "habit") : null);
}
