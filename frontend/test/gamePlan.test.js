import { test } from "node:test";
import assert from "node:assert/strict";
import { buildGamePlan, collectPlanItems, freeIntervals, blockStatus, planSummary, isoDay, followThrough, planBlockMinutes, applyCarryOver, CARRIED, capFactorFor, hourBonusFor, planInsight, INTENSITY, MIN_BLOCKS_TO_LEARN, MIN_BLOCK_MINUTES, BREAK_MINUTES } from "../src/gamePlan.js";

const at = (h, m = 0) => new Date(2026, 11, 21, h, m, 0); // Monday 21 Dec 2026, local
const pts = (fn) => Array.from({ length: 13 }, (_, i) => ({ hour: 9 + i, raw: fn(9 + i), p: fn(9 + i) }));
// A forecast peaking 10-12 and dipping 14-16.
const forecast = {
  state: "ready",
  points: pts((h) => (h >= 10 && h <= 12 ? 0.9 : h >= 14 && h <= 16 ? 0.3 : 0.6)),
  peak: { start: 10, end: 12 },
  dip: { start: 14, end: 16 },
};
const deep = (title, minutes, priority = 0.9) => ({ key: title, title, taskId: null, tagId: null, minutes, deep: true, priority, reason: "Behind" });
const light = (title, minutes, priority = 0.5) => ({ key: title, title, taskId: null, tagId: null, minutes, deep: false, priority, reason: "Quick" });
const base = { now: at(8), forecast, busyBlocks: [], activeStart: 9, activeEnd: 21, doneTodayMinutes: 0, capMinutes: 240, blockMinutes: 50 };
const hourOf = (iso) => new Date(iso).getHours() + new Date(iso).getMinutes() / 60;

test("the hard work lands in the peak and light work in the dip", () => {
  const plan = buildGamePlan({ ...base, items: [deep("Dev work", 50), light("Admin", 25)] });
  const [dev, admin] = [plan.blocks.find((b) => b.title === "Dev work"), plan.blocks.find((b) => b.title === "Admin")];
  assert.ok(hourOf(dev.start) >= 10 && hourOf(dev.end) <= 12.01, `Dev work at ${dev.start}`);
  assert.match(dev.reason, /in your peak window/);
  assert.ok(hourOf(admin.start) >= 14 && hourOf(admin.end) <= 16.01, `Admin at ${admin.start}`);
  assert.match(admin.reason, /light work for your dip/);
  assert.equal(dev.kind, "deep");
  assert.equal(admin.kind, "light");
});

test("blocks are in time order, inside active hours, after now, with breaks between", () => {
  const plan = buildGamePlan({ ...base, items: [deep("A", 100), deep("B", 50), light("C", 25)] });
  const starts = plan.blocks.map((b) => new Date(b.start).getTime());
  assert.deepEqual([...starts].sort((a, b) => a - b), starts);
  for (const b of plan.blocks) {
    assert.ok(new Date(b.start) >= at(9) && new Date(b.end) <= at(21));
    assert.ok(new Date(b.start) > base.now);
    assert.ok(b.minutes >= MIN_BLOCK_MINUTES);
  }
  for (let i = 1; i < plan.blocks.length; i++) {
    const gap = (new Date(plan.blocks[i].start) - new Date(plan.blocks[i - 1].end)) / 60000;
    assert.ok(gap >= BREAK_MINUTES, `gap ${gap} min`);
  }
});

test("calendar events are never overlapped", () => {
  const busy = [{ start: at(10).toISOString(), end: at(11, 30).toISOString(), title: "Meeting" }];
  const plan = buildGamePlan({ ...base, busyBlocks: busy, items: [deep("Dev work", 50)] });
  const b = plan.blocks[0];
  assert.ok(new Date(b.end) <= at(9, 55) || new Date(b.start) >= at(11, 35), `block ${b.start} - ${b.end} clashes with the meeting`);
  // And the peak is still used where it is free (11:35-12:00 is too short for 50 min, so it ends up elsewhere).
  assert.ok(plan.blocks.length === 1);
});

test("the plan never asks for more than a realistic day, less what is done", () => {
  const items = [deep("A", 150), deep("B", 150), light("C", 60)];
  const plan = buildGamePlan({ ...base, items, capMinutes: 180, doneTodayMinutes: 60 });
  assert.ok(plan.plannedMinutes <= 120, `planned ${plan.plannedMinutes}`);
  assert.ok(plan.unplaced.length > 0, "what doesn't fit is reported, not hidden");
  assert.equal(buildGamePlan({ ...base, items, capMinutes: 120, doneTodayMinutes: 110 }).reason, "goal-met");
});

test("it plans from now on, not the past", () => {
  const plan = buildGamePlan({ ...base, now: at(15, 7), items: [deep("Dev work", 50)] });
  assert.ok(new Date(plan.blocks[0].start) >= at(15, 12), plan.blocks[0].start);
  const late = buildGamePlan({ ...base, now: at(20, 50), items: [deep("Dev work", 50)] });
  assert.equal(late.reason, "no-time");
  assert.equal(buildGamePlan({ ...base, items: [] }).reason, "nothing-to-plan");
});

test("without a forecast it simply fills the earliest free time, in priority order", () => {
  const plan = buildGamePlan({ ...base, forecast: null, items: [deep("First", 50, 0.95), deep("Second", 50, 0.9)] });
  assert.equal(plan.blocks[0].title, "First");
  assert.ok(hourOf(plan.blocks[0].start) < 9.2, "starts when the day does");
  assert.doesNotMatch(plan.blocks[0].reason, /peak/);
});

test("long work is split into session-sized blocks", () => {
  const plan = buildGamePlan({ ...base, items: [deep("Big", 170)] });
  const big = plan.blocks.filter((b) => b.title === "Big");
  assert.equal(big.length, 3);
  assert.ok(big.every((b) => b.minutes >= 50 && b.minutes <= 60), big.map((b) => b.minutes).join());
});

test("free time is the day minus busy blocks with a buffer", () => {
  const free = freeIntervals(at(9).getTime(), at(12).getTime(), [{ start: at(10).toISOString(), end: at(11).toISOString() }]);
  assert.equal(free.length, 2);
  assert.equal(new Date(free[0][1]).getHours() * 60 + new Date(free[0][1]).getMinutes(), 9 * 60 + 55);
  assert.equal(new Date(free[1][0]).getHours() * 60 + new Date(free[1][0]).getMinutes(), 11 * 60 + 5);
});

test("items: budgets and deadlines first, tasks count toward their tag, estimates are corrected", () => {
  const now = at(9);
  const budgetsProgress = [{ id: "b", name: "Dev work", tags: [{ id: "t1" }], remainingSeconds: 3 * 3600, secondsPerDayNeeded: 2 * 3600, dayTotals: [0, 0, 0, 0, 0, 0, 0], hoursLeftInWeek: 24 * 4, pct: 0.2 }];
  const deadlinesProgress = [{ id: "d", title: "Report", status: "behind", hoursPerDayNeeded: 1, tag_id: "t2", dueAt: at(17) }, { id: "d2", title: "Fine", status: "on-track", hoursPerDayNeeded: 1 }];
  const ranked = [{ task: { id: "k1", title: "Fix bug", tag_id: "t1", estimate_minutes: 30 } }];
  const items = collectPlanItems({ ranked, budgetsProgress, deadlinesProgress, estimateHint: (tag, m) => (tag === "t1" ? Math.round(m * 1.5) : null), now });
  const byTitle = Object.fromEntries(items.map((i) => [i.title, i]));
  assert.ok(byTitle["Dev work"] && byTitle["Report"] && byTitle["Fix bug"]);
  assert.equal(byTitle["Fine"], undefined, "on-track deadlines are left alone");
  assert.equal(byTitle["Fix bug"].minutes, 45, "30 min corrected by the person's own x1.5");
  assert.equal(byTitle["Dev work"].minutes, 75, "120 min a day minus the 45 the task covers");
  assert.match(byTitle["Dev work"].reason, /Behind/);
  assert.equal(byTitle["Report"].reason, "Due today");
  assert.deepEqual(items.map((i) => i.priority), [...items.map((i) => i.priority)].sort((a, b) => b - a), "most important first");
});

test("block status: done, now, next, missed; and the summary", () => {
  const block = { start: at(10).toISOString(), end: at(11).toISOString(), minutes: 60 };
  const s = (a, b) => ({ started_at: a.toISOString(), ended_at: b.toISOString() });
  assert.equal(blockStatus(block, [s(at(10, 5), at(10, 50))], at(12)), "done");
  assert.equal(blockStatus(block, [s(at(10, 5), at(10, 20))], at(12)), "missed");
  assert.equal(blockStatus(block, [], at(10, 30)), "now");
  assert.equal(blockStatus(block, [], at(9)), "next");
  const sum = planSummary([block, { ...block, start: at(14).toISOString(), end: at(15).toISOString() }], [s(at(10), at(11))], at(13));
  assert.deepEqual([sum.done, sum.total, sum.missed], [1, 2, 0]);
});

test("isoDay is a zero-padded local date", () => {
  assert.equal(isoDay(new Date(2026, 0, 5, 23, 59)), "2026-01-05");
});

// ---- adapting to how past plans went ----
const day = (d, h, m = 0) => new Date(2026, 11, d, h, m, 0);
const blockOn = (d, h, minutes = 60) => ({ id: `d${d}h${h}`, start: day(d, h).toISOString(), end: day(d, h, minutes).toISOString(), minutes });
const sess = (d, h, minutes) => ({ started_at: day(d, h).toISOString(), ended_at: day(d, h, minutes).toISOString() });
const NOW = day(22, 20);

test("follow-through counts only locked plans and blocks that are over", () => {
  const plans = [
    { locked_at: "x", blocks: [blockOn(20, 10), blockOn(20, 14)] },
    { locked_at: null, blocks: [blockOn(21, 10)] },
    { locked_at: "x", blocks: [{ ...blockOn(22, 21), end: day(22, 22).toISOString() }] },
  ];
  const stats = followThrough(plans, [sess(20, 10, 55)], NOW);
  assert.equal(stats.total, 2, "the unlocked plan and the unfinished block are ignored");
  assert.equal(stats.done, 1);
  assert.equal(stats.rate, 0.5);
});

test("the day grows for someone who finishes plans and shrinks for someone who doesn't, once there's enough to go on", () => {
  assert.equal(capFactorFor(null), 1);
  assert.equal(capFactorFor({ total: MIN_BLOCKS_TO_LEARN - 1, rate: 1 }), 1, "too little history to adapt");
  assert.equal(capFactorFor({ total: 20, rate: 0.9 }), 1.1);
  assert.equal(capFactorFor({ total: 20, rate: 0.7 }), 1);
  assert.equal(capFactorFor({ total: 20, rate: 0.5 }), 0.85);
  assert.equal(capFactorFor({ total: 20, rate: 0.2 }), 0.7);
  const items = [deep("A", 150), deep("B", 150), deep("C", 150)];
  const normal = buildGamePlan({ ...base, items, capMinutes: 200 });
  const lighter = buildGamePlan({ ...base, items, capMinutes: 200, capFactor: 0.7 });
  assert.ok(lighter.plannedMinutes < normal.plannedMinutes, `${lighter.plannedMinutes} < ${normal.plannedMinutes}`);
  assert.equal(INTENSITY.balanced, 1);
  assert.ok(INTENSITY.light < 1 && INTENSITY.full > 1);
});

test("hours they follow through in get a small, bounded nudge", () => {
  const byHour = new Map([[10, { done: 5, total: 5 }], [14, { done: 0, total: 5 }], [16, { done: 1, total: 2 }]]);
  const bonus = hourBonusFor({ total: 12, rate: 0.5, byHour });
  assert.ok(bonus(10) > 0 && bonus(10) <= 0.05);
  assert.ok(bonus(14) < 0 && bonus(14) >= -0.05);
  assert.equal(bonus(16), 0, "two blocks isn't enough to say");
  assert.equal(bonus(3), 0);
  assert.equal(hourBonusFor({ total: 3, rate: 1, byHour }), null);
  // And it can move a block: two equal hours, one the person follows through in.
  const flat = { state: "ready", points: pts(() => 0.6), peak: { start: 9, end: 11 }, dip: { start: 19, end: 21 } };
  const nudged = buildGamePlan({ ...base, forecast: flat, items: [deep("Dev", 50)], hourBonus: (h) => (h >= 15 && h < 16 ? 0.05 : 0) });
  assert.ok(hourOf(nudged.blocks[0].start) >= 14.5 && hourOf(nudged.blocks[0].start) <= 15.5, nudged.blocks[0].start);
});

test("the insight names a missed hour, or says why the day is bigger or smaller", () => {
  const week = new Map([[14, { done: 0, total: 3 }], [10, { done: 3, total: 3 }]]);
  assert.match(planInsight({ total: 20, rate: 0.5, weekByHour: week }), /missed the 2 PM block 3 times this week/);
  assert.match(planInsight({ total: 20, rate: 0.9, weekByHour: new Map() }), /90%.*a little more/);
  assert.match(planInsight({ total: 20, rate: 0.4, weekByHour: new Map() }), /40%.*lighter/);
  assert.equal(planInsight({ total: 20, rate: 0.7, weekByHour: new Map() }), null);
  assert.equal(planInsight({ total: 2, rate: 0, weekByHour: week }), null, "not enough history");
});

test("work split into parts says which part, in time order", () => {
  const plan = buildGamePlan({ ...base, items: [deep("Dev work", 100)], blockMinutes: 50 });
  const parts = plan.blocks.map((b) => b.reason);
  assert.equal(plan.blocks.length, 2);
  assert.match(parts[0], /part 1 of 2/);
  assert.match(parts[1], /part 2 of 2/);
});

test("short sessions in history don't shrink the blocks", () => {
  const plan = buildGamePlan({ ...base, items: [deep("Dev work", 75)], blockMinutes: 50 });
  assert.ok(plan.blocks.every((b) => b.minutes >= 35), plan.blocks.map((b) => b.minutes).join());
  assert.ok(plan.blocks.length <= 2);
});

test("block length comes from the all-day sweet spot, not 'right now' or tiny sessions", () => {
  const long = (m) => ({ started_at: at(9).toISOString(), ended_at: at(9, m).toISOString() });
  assert.equal(planBlockMinutes({ sweetSpot: { minutes: 45 }, lengthToday: { minutes: 25 }, sessions: [] }), 45, "the 25 for this hour is ignored");
  assert.equal(planBlockMinutes({ sweetSpot: null, lengthToday: { minutes: 25 }, sessions: [] }), 25, "used only when there is no sweet spot");
  const many = [...Array.from({ length: 30 }, () => long(5)), ...Array.from({ length: 6 }, () => long(60))];
  assert.equal(planBlockMinutes({ sessions: many }), 60, "short stop-start sessions don't count");
  assert.equal(planBlockMinutes({ sessions: [] }), 50);
  assert.equal(planBlockMinutes({ sweetSpot: { minutes: 200 } }), 90, "clamped");
  assert.equal(planBlockMinutes({ sweetSpot: { minutes: 5 } }), 25);
});

// ---- carrying over ----
const yesterdayPlan = (blocks, locked = true) => ({ date: "2026-12-21", locked_at: locked ? "x" : null, blocks });
const yBlock = (id, h, extra = {}) => ({ id, start: day(21, h).toISOString(), end: day(21, h, 60).toISOString(), minutes: 60, title: "Dev work", kind: "deep", task_id: null, tag_id: null, reason: "Behind", ...extra });
const NOW22 = day(22, 8);

test("a missed task block comes back today, high priority, if the task is still open", () => {
  const plan = yesterdayPlan([yBlock("a", 10, { title: "Fix bug", task_id: "k1", tag_id: "t1" })]);
  const open = applyCarryOver([deep("Other", 50, 0.6)], [plan], [], { openTaskIds: new Set(["k1"]), now: NOW22 });
  assert.equal(open[0].title, "Fix bug");
  assert.equal(open[0].reason, CARRIED);
  assert.equal(open[0].taskId, "k1");
  assert.equal(open.length, 2);
  const closed = applyCarryOver([deep("Other", 50, 0.6)], [plan], [], { openTaskIds: new Set(), now: NOW22 });
  assert.equal(closed.length, 1, "a finished task isn't resurrected");
});

test("a missed budget block bumps the matching item instead of adding a duplicate, and is dropped when nothing asks for it", () => {
  const plan = yesterdayPlan([yBlock("a", 10, { title: "Dev work", tag_id: "t1" })]);
  const mine = [{ ...deep("Dev work", 45, 0.8), tagId: "t1", reason: "Part of your Dev work budget" }];
  const out = applyCarryOver(mine, [plan], [], { now: NOW22 });
  assert.equal(out.length, 1);
  assert.equal(out[0].reason, CARRIED);
  assert.ok(out[0].priority >= 0.97);
  assert.equal(out[0].minutes, 60, "at least what was planned yesterday");
  assert.equal(applyCarryOver([deep("Something else", 45, 0.8)], [plan], [], { now: NOW22 }).length, 1, "no matching work today: not carried");
});

test("done blocks, unlocked plans, other days and already-carried blocks are not carried", () => {
  const items = [{ ...deep("Dev work", 45, 0.8), tagId: "t1" }];
  const done = yesterdayPlan([yBlock("a", 10, { tag_id: "t1" })]);
  const worked = [{ started_at: day(21, 10).toISOString(), ended_at: day(21, 10, 55).toISOString() }];
  assert.equal(applyCarryOver(items, [done], worked, { now: NOW22 })[0].reason, "Behind", "done: untouched");
  assert.equal(applyCarryOver(items, [yesterdayPlan([yBlock("a", 10, { tag_id: "t1" })], false)], [], { now: NOW22 })[0].reason, "Behind", "unlocked");
  assert.equal(applyCarryOver(items, [{ ...done, date: "2026-12-19" }], [], { now: NOW22 })[0].reason, "Behind", "not yesterday");
  const again = yesterdayPlan([yBlock("a", 10, { tag_id: "t1", reason: `${CARRIED}, in your peak window` })]);
  assert.equal(applyCarryOver(items, [again], [], { now: NOW22 })[0].reason, "Behind", "carried once, not forever");
});
