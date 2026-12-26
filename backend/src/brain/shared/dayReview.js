// COPY of frontend/src - do not edit here. See backend/scripts/sync-brain.mjs.
// Looking back at a plan: what of it happened, and what that says about the
// next one. Saved plans come from /api/day-plans. Pure.
// Tests: test/day-review.test.js.

import { localDayKey } from "./learning.js";

const MIN = 60000;
const DONE_SHARE = 0.8;
const KEPT_SHARE = 0.5;
export const HABIT_DAYS = 28;
export const HABIT_MIN_DAYS = 6;

const secondsOf = (s) => Math.max(0, (new Date(s.ended_at || Date.now()) - new Date(s.started_at)) / 1000);

// Shares a day's sessions out over its planned blocks. A session on the
// block's task counts there; time on the same tag with no planned task of its
// own then fills blocks of that tag in order, up to their length (people
// often just start the tag). The rest is unplanned time.
export function matchBlocks(blocks, sessions) {
  const logged = blocks.map(() => 0);
  const spare = new Map(); // tagId -> seconds
  let unplanned = 0;
  for (const s of sessions) {
    const i = s.task_id ? blocks.findIndex((b) => b.task_id === s.task_id) : -1;
    if (i !== -1) logged[i] += secondsOf(s);
    else if (s.tag_id && blocks.some((b) => b.tag_id === s.tag_id)) spare.set(s.tag_id, (spare.get(s.tag_id) || 0) + secondsOf(s));
    else unplanned += secondsOf(s);
  }
  blocks.forEach((b, i) => {
    const have = spare.get(b.tag_id) || 0;
    const take = Math.min(have, Math.max(0, b.minutes * 60 - logged[i]));
    logged[i] += take;
    if (have) spare.set(b.tag_id, have - take);
  });
  for (const rest of spare.values()) unplanned += rest;
  // Plain focus time, with no task or tag: any other work is that.
  blocks.forEach((b, i) => {
    if (b.task_id || b.tag_id || b.kind !== "focus") return;
    const take = Math.min(unplanned, Math.max(0, b.minutes * 60 - logged[i]));
    logged[i] += take;
    unplanned -= take;
  });
  return { logged, unplanned };
}

/**
 * @param blocks       the saved plan ([{ title, task_id, tag_id, start, minutes }])
 * @param sessions     that day's sessions (a running one included)
 * @param openTasks    open tasks, to tell a finished task from an unfinished one
 * @returns { rows: [{ ...block, loggedSeconds, status, overSeconds, movable }], unplannedSeconds, done, total }
 *   status: "done" | "part" | "missed" | "ahead" (its time hasn't passed yet)
 */
export function reviewDay({ blocks = [], sessions = [], openTasks = [], now = new Date() }) {
  const { logged, unplanned } = matchBlocks(blocks, sessions);
  const open = new Map(openTasks.map((t) => [t.id, t]));
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const rows = blocks.map((b, i) => {
    const target = b.minutes * 60;
    const finished = !!b.task_id && !open.has(b.task_id);
    const ends = new Date(b.start).getTime() + b.minutes * MIN;
    const status =
      finished || logged[i] >= target * DONE_SHARE ? "done" : ends > now.getTime() ? "ahead" : logged[i] >= 60 ? "part" : "missed";
    const task = open.get(b.task_id);
    const due = task?.due_date ? String(task.due_date).slice(0, 10) : null;
    return {
      ...b,
      loggedSeconds: logged[i],
      status,
      overSeconds: logged[i] - target >= Math.max(600, target * 0.2) ? logged[i] - target : 0,
      // Worth offering "tomorrow" only if it would otherwise be left behind;
      // a task due later comes back up by itself.
      movable: !!task && status !== "done" && (!due || due < localDayKey(tomorrow)),
      due,
    };
  });
  return { rows, unplannedSeconds: unplanned, done: rows.filter((r) => r.status === "done").length, total: rows.length };
}

// Saving a new plan part-way through the day keeps what was already under
// way: blocks whose time has come stay, the rest are replaced.
export function mergePlan(savedBlocks, nextBlocks, now = new Date()) {
  const kept = (savedBlocks || []).filter((b) => new Date(b.start).getTime() <= now.getTime());
  const has = (b) => kept.some((k) => (b.task_id ? k.task_id === b.task_id : !k.task_id && k.tag_id === b.tag_id));
  return [...kept, ...nextBlocks.filter((b) => !has(b))].slice(0, 12);
}

/** dayPlan.js blocks -> what is saved. */
export function toSavedBlocks(blocks) {
  return blocks.map((b) => ({ title: b.title, kind: b.kind, task_id: b.taskId, tag_id: b.tagId, start: new Date(b.start).toISOString(), minutes: b.minutes }));
}

/**
 * What past plans say about the next one, from the last four weeks:
 *   load: { max, kept, planned, days }  you finish fewer blocks than you plan
 *   late: { hour, kept, planned }       blocks from this hour on rarely happen
 * Each is null without enough days. A plan that's mostly kept is never cut,
 * and because it looks only four weeks back, a limit wears off and is tried
 * again.
 */
export function learnPlanHabits(plans = [], history = [], now = new Date()) {
  const todayKey = localDayKey(now);
  const sinceKey = localDayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - HABIT_DAYS));
  const past = plans.filter((p) => p.day < todayKey && p.day >= sinceKey && p.blocks?.length);
  if (past.length < HABIT_MIN_DAYS) return { load: null, late: null };
  const byDay = new Map();
  for (const s of history) {
    const k = localDayKey(new Date(s.started_at));
    if (k >= sinceKey) byDay.set(k, [...(byDay.get(k) || []), s]);
  }
  const all = [];
  const perDay = past.map((p) => {
    const { logged } = matchBlocks(p.blocks, byDay.get(p.day) || []);
    const kept = p.blocks.map((b, i) => logged[i] >= b.minutes * 60 * KEPT_SHARE);
    p.blocks.forEach((b, i) => all.push({ hour: new Date(b.start).getHours(), kept: kept[i] }));
    return { planned: p.blocks.length, kept: kept.filter(Boolean).length };
  });

  let load = null;
  const full = perDay.filter((d) => d.planned >= 2);
  if (full.length >= HABIT_MIN_DAYS) {
    const planned = full.reduce((a, d) => a + d.planned, 0) / full.length;
    const kept = full.reduce((a, d) => a + d.kept, 0) / full.length;
    const max = Math.max(1, Math.ceil(kept));
    if (kept / planned < 0.75 && max < Math.round(planned)) load = { max, kept, planned, days: full.length };
  }

  let late = null;
  for (let h = 15; h <= 23 && !late; h++) {
    const after = all.filter((b) => b.hour >= h);
    const before = all.filter((b) => b.hour < h);
    if (after.length < 5 || before.length < 5) continue;
    const rate = (l) => l.filter((b) => b.kept).length / l.length;
    // This hour itself must be weak, not only the hours after it.
    const here = after.filter((b) => b.hour === h);
    if (rate(after) <= 0.25 && rate(before) >= 0.45 && here.length > 0 && rate(here) <= 0.34) {
      late = { hour: h, kept: after.filter((b) => b.kept).length, planned: after.length };
    }
  }
  return { load, late };
}
