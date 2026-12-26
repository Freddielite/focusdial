import { test } from "node:test";
import assert from "node:assert/strict";
import { buildDayPlan, freeGaps, taskMinutesLeft } from "../src/dayPlan.js";
import { computeOpenSlots } from "../src/analytics.js";

const at = (h, m = 0) => new Date(2026, 11, 28, h, m);
const entry = (id, minutes, score, tag = "code") => ({ task: { id, title: id, tag_id: tag, estimate_minutes: minutes }, score, reason: "" });
const typical = new Map([["code", { medianSeconds: 3000, count: 9 }], ["admin", { medianSeconds: 900, count: 9 }]]);
const hm = (ms) => `${new Date(ms).getHours()}:${String(new Date(ms).getMinutes()).padStart(2, "0")}`;

test("Next up's pick is always first, then breaks between blocks", () => {
  const p = buildDayPlan({ ranked: [entry("a", 50, 0.2), entry("b", 30, 0.9)], tagTypicalSeconds: typical, now: at(14, 32) });
  assert.deepEqual(p.blocks.map((b) => [b.title, hm(b.start), hm(b.end)]), [["a", "14:35", "15:25"], ["b", "15:35", "16:05"]]);
});

test("stops at the daily goal, and says what's missing when it can't get there", () => {
  const ranked = [entry("a", 60, 0.9), entry("b", 60, 0.8), entry("c", 60, 0.7)];
  const p = buildDayPlan({ ranked, now: at(9), todaySeconds: 2 * 3600, dailyGoalSeconds: 4 * 3600 });
  assert.equal(p.blocks.length, 2);
  assert.equal(p.goalReached, true);
  const short = buildDayPlan({ ranked: ranked.slice(0, 1), now: at(9), todaySeconds: 2 * 3600, dailyGoalSeconds: 4 * 3600 });
  assert.equal(short.missingSeconds, 3600);
  assert.equal(buildDayPlan({ ranked, now: at(9), todaySeconds: 4 * 3600, dailyGoalSeconds: 4 * 3600 }).reason, "goal-met");
});

test("works around calendar events and never overlaps them", () => {
  const busyBlocks = [{ start: at(10), end: at(11) }];
  const p = buildDayPlan({ ranked: [entry("a", 50, 0.9), entry("b", 50, 0.8)], busyBlocks, now: at(9) });
  for (const b of p.blocks) assert.ok(b.end <= +at(10) || b.start >= +at(11), `${hm(b.start)} overlaps`);
  assert.equal(hm(p.blocks[1].start), "11:00");
  assert.deepEqual(freeGaps(0, 100, [{ start: new Date(20), end: new Date(40) }, { start: new Date(30), end: new Date(60) }]), [{ start: 0, end: 20 }, { start: 60, end: 100 }]);
});

test("deep work is held for best hours still ahead, light work goes before", () => {
  const p = buildDayPlan({
    ranked: [entry("lead", 30, 0.9, "admin"), entry("deep", 50, 0.6), entry("light", 20, 0.5, "admin")],
    tagTypicalSeconds: typical, peakWindow: { startHour: 16, endHour: 18 }, now: at(15),
  });
  assert.deepEqual(p.blocks.map((b) => b.title), ["lead", "light", "deep"]);
  assert.equal(p.blocks[2].inPeak, true);
});

test("nothing is planned past the end of the day", () => {
  assert.equal(buildDayPlan({ ranked: [entry("a", 50, 1)], now: at(22) }).reason, "day-over");
  const p = buildDayPlan({ ranked: [entry("a", 60, 1)], now: at(20, 10) });
  assert.equal(p.blocks[0].minutes, 50);
  assert.equal(p.blocks[0].partial, true);
});

test("a running session comes first and its task isn't planned twice", () => {
  const running = { id: 1, task_id: "a", started_at: at(14).toISOString(), planned_minutes: 50 };
  const p = buildDayPlan({ ranked: [entry("a", 50, 0.9), entry("b", 30, 0.8)], running, todaySeconds: 1200, now: at(14, 20) });
  assert.deepEqual(p.blocks.map((b) => [b.title, hm(b.start)]), [["b", "15:00"]]);
});

test("estimates are corrected by how they really turn out, minus what's logged", () => {
  const stats = new Map([["code", { ratio: 1.5, samples: 4 }]]);
  assert.equal(taskMinutesLeft({ estimate_minutes: 60, tag_id: "code" }, stats, 1800), 60);
  assert.equal(taskMinutesLeft({ estimate_minutes: null }, stats), null);
});

test("a deadline with no task gets today's share, once", () => {
  const d = { id: "d", title: "Exam", tag_id: "study", status: "tight", remainingHours: 10, ownHoursPerDayNeeded: 1 };
  assert.equal(buildDayPlan({ deadlines: [d], now: at(9) }).blocks[0].minutes, 60);
  assert.equal(buildDayPlan({ deadlines: [d], loggedTodayByTag: new Map([["study", 3600]]), now: at(9) }).reason, "nothing-to-plan");
});

test("a length you picked sizes tasks with no estimate; Open starts open-ended", () => {
  assert.equal(buildDayPlan({ ranked: [entry("a", null, 1)], preferredMinutes: 25, now: at(9) }).blocks[0].startMinutes, 25);
  assert.equal(buildDayPlan({ ranked: [entry("a", null, 1)], openEnded: true, tagTypicalSeconds: typical, now: at(9) }).blocks[0].startMinutes, null);
});

test("open slots use your real session length, not always 25 minutes", () => {
  assert.equal(computeOpenSlots({ todaySeconds: 0, dailyGoalSeconds: 6000, tagTypicalSeconds: new Map([["a", { medianSeconds: 3000 }]]), now: at(9) }).count, 2);
});

test("a task keeps its own length after the goal is met", () => {
  const p = buildDayPlan({ ranked: [entry("a", 50, 1)], now: at(9), todaySeconds: 7200, dailyGoalSeconds: 7200 });
  assert.equal(p.blocks.length, 0);
  assert.equal(p.sizes.get("a"), 50);
});

test("stops where your focus usually dips, and says so when you're there", () => {
  const four = ["a", "b", "c", "d"].map((id) => ({ task: { id, title: id, tag_id: null, estimate_minutes: 25 }, score: 0.5, scores: {} }));
  const at = (sessionsBeforeDip, extra = {}) => buildDayPlan({ ranked: four, now: new Date(2026, 11, 28, 9), dayEndHour: 21, dailyGoalSeconds: 6 * 3600, sessionsBeforeDip, ...extra });
  assert.equal(at(null).blocks.length, 4);
  assert.deepEqual([at(2).blocks.length, at(2).heldBy], [2, "focus"]);
  assert.deepEqual([at(3, { maxBlocks: 2 }).blocks.length, at(3, { maxBlocks: 2 }).heldBy], [2, "habit"]);
  assert.deepEqual([at(0).blocks.length, at(0).reason], [0, "focus-dip"]);
  assert.equal(at(0).sizes.get("a"), 25, "Next up still knows how long to start for");
});

test("a task without an estimate gets the time similar work took", () => {
  const ranked = [{ task: { id: "a", title: "a", tag_id: null }, score: 0.5, scores: {} }];
  const p = (o) => buildDayPlan({ ranked, now: new Date(2026, 11, 28, 9), dayEndHour: 21, ...o }).blocks[0].minutes;
  assert.equal(p({}), 50);
  assert.equal(p({ guessByTask: new Map([["a", 70]]) }), 70);
  assert.equal(p({ guessByTask: new Map([["a", 70]]), loggedByTask: new Map([["a", 1800]]) }), 40);
});
