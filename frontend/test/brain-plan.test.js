// The brain's judgement (src/brainPlan.js). Whole days against a database:
// backend/test/brain.test.js.
process.env.TZ = "Africa/Lagos";
const { test } = await import("node:test");
const assert = (await import("node:assert/strict")).default;
const b = await import("../src/brainPlan.js");
const { buildDayPlan } = await import("../src/dayPlan.js");

const at = (h, m = 0) => new Date(2026, 11, 14, h, m);
const hm = (x) => new Date(x).toTimeString().slice(0, 5);
const weights = (...hours) => Array.from({ length: 24 }, (_, h) => (hours.includes(h) ? 1 : 0));
const block = (title, start, minutes, extra = {}) => ({ title, kind: "focus", task_id: null, tag_id: null, start: start.toISOString(), minutes, ...extra });
// totals in minutes, newest first
const daysOf = (totals, startMin = 600) => totals.map((t, i) => ({ date: new Date(2026, 11, 13 - i), total: t, parts: t ? [[startMin, startMin + t, true]] : [] }));

test("blocks go to the hours you work, in order, with breaks, around what's busy", () => {
  const three = [{ minutes: 60 }, { minutes: 60 }, { minutes: 45 }];
  const p = b.placeBlocks(three, { from: at(8, 7), to: at(21), weights: weights(10, 11, 19, 20) });
  assert.deepEqual(p.map((x) => hm(x.start)), ["10:00", "19:00", "20:15"]);
  const busy = [{ start: at(10), end: at(12) }];
  const q = b.placeBlocks(three, { from: at(8, 7), to: at(21), busy, weights: weights(10, 11, 19, 20) });
  for (const x of q) assert.ok(new Date(x.start) >= at(12) || new Date(new Date(x.start).getTime() + x.minutes * 60000) <= at(10));
  assert.equal(b.placeBlocks(three, { from: at(19, 30), to: at(21), weights: weights(10) }).length, 1, "only what fits");
  assert.deepEqual(b.placeBlocks(three, { from: at(20, 45), to: at(21), weights: weights(10) }), []);
  assert.deepEqual(b.placeBlocks([{ minutes: 30 }], { from: at(9), to: at(12), weights: new Array(24).fill(0) }).map((x) => hm(x.start)), ["09:00"], "nothing known: now");
});

test("the aim: a working day and a bit, never past the goal, easier or harder with the record", () => {
  const mixed = daysOf(Array.from({ length: 40 }, (_, i) => (i % 4 === 0 ? 0 : 60 + ((i * 7) % 13) * 12)));
  const aim = (record) => b.chooseAim({ days: mixed, goalMinutes: 240, record }).minutes;
  assert.ok(aim() >= 130 && aim() <= 180, `${aim()} (days off don't pull it down)`);
  const after = (hits, n = 10) => b.aimRecord(Array.from({ length: n }, (_, i) => ({ target: 100, done: i < hits ? 100 : 0 })));
  assert.ok(aim(after(1)) < aim());
  assert.ok(aim(after(10)) > aim());
  assert.ok(Math.abs(aim(after(6, 9)) - aim()) <= 10, "two in three reached: it stays about there");
  assert.ok(after(0, 14).factor === 0.5 && after(14, 14).factor === 1.4, "within bounds");
  assert.deepEqual(b.chooseAim({ days: mixed, goalMinutes: 60 }), { minutes: 60, why: "goal" });
  assert.deepEqual(b.chooseAim({ days: daysOf([60, 60]), goalMinutes: 240 }), { minutes: 120, why: "start" });
  assert.ok(b.chooseAim({ days: mixed, minute: 900, done: 200, goalMinutes: 480 }).minutes >= 230, "already past it: a little more");
  const two = b.aimRecord([{ target: 100, done: 96 }, { target: 100, done: 50 }, null]);
  assert.deepEqual([two.days, two.hit, two.factor.toFixed(3)], [2, 1, "0.917"]);
});

test("when to have the plan ready", () => {
  assert.equal(b.wakeHour(daysOf(new Array(20).fill(60), 10 * 60 + 20), 8, 21), 9);
  assert.equal(b.wakeHour(daysOf(new Array(20).fill(60), 6 * 60), 9, 21), 9, "not before the active hours");
  assert.equal(b.wakeHour(daysOf(new Array(20).fill(60), 20 * 60), 9, 21), 12, "not so late that the day is gone");
  assert.equal(b.wakeHour([], 9, 21), 9);
});

const inputs = (o = {}) => ({ now: at(9), tags: [{ id: "a", name: "Dev" }], dayStartHour: 8, dayEndHour: 21, busyBlocks: [], maxBlocks: null, sessionsBeforeDip: null, ...o });
const usual = { tagId: "a", minutes: 45 };
const task = (id, minutes) => ({ task: { id, title: id, tag_id: "a", estimate_minutes: minutes }, score: 0.5 });

test("tasks first, then focus time up to the aim; learned limits hold", () => {
  const p = b.planBlocks({ ranked: [task("Report", 60)], inputs: inputs(), aim: 150, done: 0, weights: weights(10), usual });
  assert.deepEqual(p.map((x) => [x.title, x.kind]), [["Report", "task"], ["Dev", "focus"], ["Dev", "focus"]]);
  assert.equal(p.reduce((a, x) => a + x.minutes, 0), 150);
  assert.equal(b.planBlocks({ ranked: [], inputs: inputs({ maxBlocks: 2 }), aim: 240, done: 0, weights: weights(10), usual }).length, 2);
  assert.equal(b.planBlocks({ ranked: [], inputs: inputs({ maxBlocks: 3 }), aim: 240, done: 60, weights: weights(10), usual, blocksBehind: 2 }).length, 1);
  assert.deepEqual(b.planBlocks({ ranked: [], inputs: inputs(), aim: 100, done: 95, weights: weights(10), usual }), []);
});

test("why a plan is redone", () => {
  const blocks = [block("One", at(10), 60, { tag_id: "a" }), block("T", at(14), 60, { task_id: "t", kind: "task" })];
  const open = [{ id: "t", title: "T" }];
  const why = (o) => b.whyReplan({ blocks, aim: 120, done: 0, sessions: [], openTasks: open, now: at(9), ...o })?.kind ?? null;
  assert.equal(why({}), null);
  assert.equal(why({ now: at(10, 15) }), null, "a little late is fine");
  assert.equal(why({ now: at(10, 25) }), "late");
  const s = { tag_id: "a", started_at: at(10).toISOString(), ended_at: at(10, 20).toISOString() };
  assert.equal(why({ now: at(10, 25), sessions: [s], done: 20 }), null, "started, so not missed");
  assert.equal(why({ busy: [{ start: at(14, 30), end: at(15) }] }), "busy");
  assert.equal(why({ busy: [{ start: at(11), end: at(14) }] }), null, "touching isn't a clash");
  assert.equal(why({ openTasks: [] }), "done");
  assert.equal(why({ dueToday: [{ id: "x", title: "X" }] }), "new");
  assert.equal(why({ dueToday: open }), null);
  assert.equal(why({ sessionChanged: true, done: 60 }), "ahead");
  assert.equal(why({ sessionChanged: true, aim: 200 }), "short");
  assert.equal(why({ aim: 200 }), null, "only looked at again after a session");
});

test("unfinished work goes to the first day with room", () => {
  const load = new Map([["2026-12-15", 100], ["2026-12-16", 30]]);
  const go = (o) => b.dayWithRoom({ tomorrow: new Date(2026, 11, 15), minutes: 60, load, usualDay: 120, ...o });
  assert.equal(go(), "2026-12-16");
  assert.equal(go({ restDay: 3 }), "2026-12-17", "the 16th is a Wednesday");
  assert.equal(go({ minutes: 500 }), "2026-12-15", "fits nowhere: tomorrow");
});

test("the app draws the brain's plan as if it were its own", () => {
  const ranked = [task("Other", 30), task("Report", 60)];
  const local = buildDayPlan({ ...inputs(), ranked, dailyGoalSeconds: 14400 });
  const brain = { target: 120, blocks: [block("Report", at(10), 50, { task_id: "Report", kind: "task", tag_id: "a" }), block("Dev", at(14), 60, { tag_id: "a" })] };
  const args = { brain, local, ranked, tags: [{ id: "a", name: "Dev", color: "#123" }], openTasks: ranked.map((r) => r.task), now: at(9), goalSeconds: 14400 };
  const p = b.brainToPlan(args);
  assert.deepEqual(p.blocks.map((x) => [x.title, hm(x.start), x.startMinutes, x.color]), [["Report", "10:00", 50, "#123"], ["Dev", "14:00", 60, "#123"]]);
  assert.equal(p.sizes.get("Report"), 50, "Start runs for the planned length");
  assert.equal(p.blocks[0].entry, ranked[1]);
  assert.equal(p.missingSeconds, 14400 - 110 * 60);
  assert.deepEqual(Object.keys(local).filter((k) => !(k in p)), []);
  assert.equal(b.brainToPlan({ ...args, brain: { target: 60, blocks: [] }, todaySeconds: 3600 }).reason, "aim-met");
});

test("a slump is a week far below the three before it, not a holiday or a comeback", () => {
  const now = new Date(2026, 11, 14, 9);
  const d = (recent, before) => daysOf([...new Array(7).fill(recent), ...new Array(30).fill(before)]);
  assert.deepEqual(b.findSlump(d(60, 150), now), { recent: 60, usual: 150 });
  assert.equal(b.findSlump(d(100, 150), now), null);
  assert.equal(b.findSlump(d(5, 20), now), null, "little to fall from");
  assert.equal(b.findSlump(d(60, 150).slice(0, 27), now), null, "too few days");
  assert.equal(b.findSlump(d(60, 150), new Date(2026, 11, 30)), null, "just back after weeks away");
  const days = d(60, 150);
  const calm = b.chooseAim({ days, goalMinutes: 240 }).minutes;
  const small = b.chooseAim({ days, goalMinutes: 240, slump: b.findSlump(days, now) });
  assert.ok(small.minutes < calm && small.minutes >= 30 && small.why === "slump");
});

test("asking about a silent block: after it's over, the same day, only if nothing was logged", () => {
  const one = block("One", at(10), 60);
  const s = (h, m, len) => ({ started_at: at(h, m).toISOString(), ended_at: at(h, m + len).toISOString() });
  assert.equal(b.askable(one, [], at(11, 5)), false);
  assert.equal(b.askable(one, [], at(11, 10)), true);
  assert.equal(b.askable(one, [], at(17, 30)), false, "too long ago to remember");
  assert.equal(b.askable(one, [s(10, 50, 30)], at(12)), false);
  assert.equal(b.askable(one, [s(9, 0, 60)], at(12)), true, "before it, not during");
});

test("a change of routine is seen within days; days that just vary, or one odd day, aren't one", () => {
  const day = (i, ...starts) => ({ date: new Date(2026, 11, 13 - i), total: starts.length * 60, parts: starts.map((h) => [h * 60, h * 60 + 60, true]) });
  const old = (from, n = 20) => Array.from({ length: n }, (_, i) => day(from + i, 9, 14));
  assert.equal(b.routineChange(old(0)), 0);
  assert.equal(b.routineChange([day(0, 19, 21), ...old(1)]), 0, "one evening");
  const moved = [day(0, 19, 21), day(1, 18, 20), ...old(2)];
  assert.equal(b.routineChange(moved), 2);
  assert.ok(b.hourWeights(moved)[19] > 0.4 && b.hourWeights(moved)[9] === 0);
  assert.equal(b.routineChange([day(0, 19, 21), day(1, 9, 14), day(2, 18, 20), ...old(3)]), 0, "back to usual in between");
  assert.equal(b.routineChange(moved.slice(0, 6)), 0, "too little to compare with");
});

test("someone who keeps starting late is left alone longer, short sessions in between or not", () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5].map((n) => b.backOff(n)), [0, 0, 45, 90, 180, 180]);
  assert.equal(b.backOff(1, 5), 0);
  assert.equal(b.backOff(1, 6), 45);
  assert.equal(b.backOff(3, 6), 90);
});
