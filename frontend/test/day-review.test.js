import { test } from "node:test";
import assert from "node:assert/strict";
import { learnPlanHabits, matchBlocks, mergePlan, reviewDay } from "../src/dayReview.js";
import { buildDayPlan } from "../src/dayPlan.js";
import { localDayKey } from "../src/learning.js";

const at = (h, m = 0, d = 28) => new Date(2026, 11, d, h, m);
const block = (o) => ({ title: "x", task_id: null, tag_id: null, minutes: 50, start: at(10).toISOString(), ...o });
const sess = (h, min, o = {}, d = 28) => ({ started_at: at(h, 0, d).toISOString(), ended_at: new Date(+at(h, 0, d) + min * 60000).toISOString(), ...o });

test("time counts for its task first, then for a block on the same tag, then as unplanned", () => {
  const blocks = [block({ task_id: "a", tag_id: "t" }), block({ task_id: "b", tag_id: "t" })];
  const r = matchBlocks(blocks, [sess(9, 30, { task_id: "b", tag_id: "t" }), sess(10, 60, { tag_id: "t" }), sess(12, 20, { tag_id: "z" })]);
  assert.deepEqual(r.logged.map((s) => s / 60), [50, 40]);
  assert.equal(r.unplanned / 60, 20);
});

test("each block says what became of it, and only unfinished ones can move", () => {
  const blocks = [
    block({ task_id: "done", tag_id: "t" }), block({ task_id: "half" }), block({ task_id: "none" }),
    block({ task_id: "later" }), block({ task_id: "evening", start: at(20).toISOString() }),
  ];
  const openTasks = [{ id: "half" }, { id: "none", due_date: "2026-12-28T00:00:00.000Z" }, { id: "later", due_date: "2026-12-30" }, { id: "evening" }];
  const r = reviewDay({ blocks, openTasks, sessions: [sess(10, 20, { task_id: "half" })], now: at(18) });
  assert.deepEqual(r.rows.map((x) => x.status), ["done", "part", "missed", "missed", "ahead"]);
  assert.deepEqual(r.rows.map((x) => x.movable), [false, true, true, false, true]);
  assert.equal(r.done, 1);
});

test("running well over is mentioned", () => {
  const r = reviewDay({ blocks: [block({ task_id: "a" })], openTasks: [{ id: "a" }], sessions: [sess(10, 80, { task_id: "a" })], now: at(18) });
  assert.equal(r.rows[0].overSeconds, 1800);
});

test("confirming a new plan keeps what already started", () => {
  const saved = [block({ task_id: "a", start: at(9).toISOString() }), block({ task_id: "b", start: at(15).toISOString() })];
  assert.deepEqual(mergePlan(saved, [block({ task_id: "a" }), block({ task_id: "c" })], at(12)).map((b) => b.task_id), ["a", "c"]);
});

// n days of plans; keep(hour) says whether that block happened.
function past(n, hours, keep) {
  const plans = [];
  const history = [];
  for (let d = 1; d <= n; d++) {
    plans.push({ day: localDayKey(at(0, 0, d)), blocks: hours.map((h) => block({ task_id: `${d}-${h}`, start: at(h, 0, d).toISOString() })) });
    for (const h of hours) if (keep(h, d)) history.push(sess(h, 50, { task_id: `${d}-${h}` }, d));
  }
  return [plans, history, at(12)];
}

test("learns that you finish two of four", () => {
  const h = learnPlanHabits(...past(10, [9, 11, 13, 14], (x) => x <= 11));
  assert.deepEqual([h.load.max, h.load.kept, h.load.planned], [2, 2, 4]);
});

test("learns the hour after which plans don't happen", () => {
  const h = learnPlanHabits(...past(10, [9, 11, 19, 20], (x) => x <= 11));
  assert.equal(h.late.hour, 19);
});

test("says nothing when plans are kept, or too few days are known", () => {
  assert.deepEqual(learnPlanHabits(...past(10, [9, 11, 19], () => true)), { load: null, late: null });
  assert.deepEqual(learnPlanHabits(...past(4, [9, 11, 13, 14], () => false)), { load: null, late: null });
});

test("the day plan stops at what you finish, and at the hour plans stop happening", () => {
  const ranked = [1, 2, 3, 4].map((i) => ({ task: { id: `t${i}`, title: `t${i}`, estimate_minutes: 30 }, score: 1 - i / 10 }));
  const p = buildDayPlan({ ranked, now: at(9), dailyGoalSeconds: 6 * 3600, maxBlocks: 2 });
  assert.equal(p.blocks.length, 2);
  assert.equal(p.heldTo, 2);
  assert.equal(buildDayPlan({ ranked, now: at(9), dailyGoalSeconds: 6 * 3600, maxBlocks: 3, blocksDone: 1 }).blocks.length, 2);
  assert.ok(buildDayPlan({ ranked, now: at(17, 30), dailyGoalSeconds: 6 * 3600, lateHour: 19 }).blocks.every((b) => b.end <= +at(19)));
  assert.equal(new Date(buildDayPlan({ ranked, now: at(6), dayStartHour: 9 }).blocks[0].start).getHours(), 9);
});
