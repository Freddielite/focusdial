import { test } from "node:test";
import assert from "node:assert/strict";
import { buildWeekPlan, moveWork } from "../src/weekPlan.js";

const now = new Date(2026, 11, 28, 8); // Monday
const due = (d) => new Date(2026, 11, d, 23, 59);
const D = (id, hours, day, tag = "t") => ({ id, title: id, status: "onTrack", remainingHours: hours, dueAt: due(day), tag_id: tag });
const sum = (plan, key) => plan.days.reduce((a, d) => a + d.items.filter((i) => i.key === key).reduce((x, i) => x + i.minutes, 0), 0);
const base = { avgDailyHours: 2, now };

test("all the work is laid out before it's due, within your usual days", () => {
  const p = buildWeekPlan({ ...base, deadlines: [D("a", 4, 30), D("b", 3, 33)] });
  assert.equal(sum(p, "deadline:a"), 240);
  assert.equal(sum(p, "deadline:b"), 180);
  assert.ok(p.days.slice(3).every((d) => d.items.every((i) => i.key !== "deadline:a")));
  assert.ok(p.days.every((d) => !d.over));
  assert.deepEqual(p.unplaced, []);
});

test("what doesn't fit is said, not hidden", () => {
  const p = buildWeekPlan({ ...base, deadlines: [D("a", 9, 30)] });
  assert.equal(sum(p, "deadline:a") + p.unplaced[0].minutes, 540);
  assert.equal(p.unplaced[0].minutes, 180);
});

test("a rest day stays free, and a light day gets little", () => {
  const p = buildWeekPlan({ ...base, restDayOfWeek: 3, weekdayHours: [0.5, 3, 3, 3, 3, 3, 3], deadlines: [D("a", 10, 34)] });
  assert.equal(p.days[2].total, 0);
  assert.ok(p.days[6].total < p.days[1].total);
});

test("work due after the week takes only its share of it", () => {
  const p = buildWeekPlan({ ...base, deadlines: [{ ...D("a", 14, 28), dueAt: new Date(2027, 0, 10, 23, 59) }] });
  const s = sum(p, "deadline:a");
  assert.ok(s > 360 && s < 480, String(s));
});

test("deadline work on a budget's tag counts toward the budget", () => {
  const budgets = [{ id: "g", name: "Deep", targetSeconds: 6 * 3600, remainingSeconds: 6 * 3600, tags: [{ id: "t" }] }];
  assert.equal(sum(buildWeekPlan({ ...base, budgets }), "budget:g"), 360);
  assert.equal(sum(buildWeekPlan({ ...base, budgets, deadlines: [D("a", 4, 34)] }), "budget:g"), 120);
});

test("moving work pins it: the total stays, nothing else of it shifts", () => {
  const input = { ...base, deadlines: [D("a", 6, 33)] };
  const p = buildWeekPlan(input);
  const [from, to] = [p.days[0].key, p.days[3].key];
  const before = p.days.map((d) => d.items[0]?.minutes || 0);
  const changes = moveWork(p, "deadline:a", from, to);
  const q = buildWeekPlan({ ...input, pinsByDay: changes });
  const after = q.days.map((d) => d.items[0]?.minutes || 0);
  assert.equal(after[0], 0);
  assert.equal(after[3], before[0] + before[3]);
  assert.deepEqual([after[1], after[2], after[4]], [before[1], before[2], before[4]]);
  assert.equal(sum(q, "deadline:a"), 360);
});

test("doing pinned work today takes it off today, and extra work isn't lost", () => {
  const input = { ...base, deadlines: [D("a", 2, 28)] };
  const pins = { "2026-12-28": { "deadline:a": 120 } };
  const half = buildWeekPlan({ ...input, deadlines: [D("a", 1, 28)], loggedTodayByTag: new Map([["t", 3600]]), pinsByDay: pins });
  assert.equal(half.days[0].total, 60);
  const more = buildWeekPlan({ ...input, deadlines: [D("a", 3, 28)], pinsByDay: pins });
  assert.equal(more.days[0].total, 180);
});
