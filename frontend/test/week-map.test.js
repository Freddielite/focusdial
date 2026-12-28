// The Week map's sums (src/weekMap.js) and "plan fewer sessions then".
process.env.TZ = "Africa/Lagos";
const { test } = await import("node:test");
const assert = (await import("node:assert/strict")).default;
const w = await import("../src/weekMap.js");
const { avoidHours } = await import("../src/brainLearn.js");
const { placeBlocks } = await import("../src/brainPlan.js");

const at = (d, h, m = 0) => new Date(2026, 11, d, h, m); // Dec 14 2026 is a Monday
const s = (d, h, minutes, more = {}) => ({ id: `${d}-${h}`, started_at: at(d, h).toISOString(), ended_at: new Date(at(d, h).getTime() + minutes * 60000).toISOString(), ...more });
const b = (d, h, title = "Dev", minutes = 50) => ({ title, start: at(d, h).toISOString(), minutes });
const plan = (d, ...blocks) => ({ day: `2026-12-${String(d).padStart(2, "0")}`, blocks });
const NOW = at(16, 13); // Wednesday, 1 PM
const map = (more) => w.buildWeekMap({ monday: w.mondayBack(NOW), now: NOW, ...more });

test("weeks start on Monday, also across a new year", () => {
  assert.equal(w.mondayBack(NOW).getTime(), at(14, 0).getTime());
  assert.equal(w.mondayBack(at(20, 23)).getTime(), at(14, 0).getTime(), "Sunday belongs to the week before it");
  assert.equal(w.mondayBack(new Date(2027, 0, 1), 1).getTime(), at(21, 0).getTime());
});

test("focus lands on its day and hour; work past midnight is split over two days", () => {
  const { days, from, to } = map({ sessions: [s(14, 10, 90), s(14, 23, 120, { pulled_minutes: [30, 90] })] });
  assert.deepEqual(days[0].focus.map((f) => [f.from, f.to]), [[10, 11.5], [23, 24]]);
  assert.deepEqual(days[1].focus.map((f) => [f.from, f.to]), [[0, 1]]);
  assert.deepEqual([days[0].seconds, days[1].seconds], [9000, 3600]);
  assert.deepEqual([days[0].focus[1].pulled, days[1].focus[0].pulled], [[23.5], [0.5]]);
  assert.deepEqual([from, to], [0, 24], "the hours stretch to fit");
  assert.deepEqual([map({}).from, map({}).to], [9, 21]);
});

test("planned: missed only when its time is over and nothing was done then; today follows the plan as it is now", () => {
  const plans = [plan(14, b(14, 9), b(14, 15)), plan(16, b(16, 9), b(16, 12, "Now", 90), b(16, 16)), plan(18, b(18, 10))];
  const { days } = map({ plans, sessions: [s(14, 9, 45)], today: [b(16, 18, "Moved")] });
  assert.deepEqual(days[0].missed.map((x) => x.from), [15]);
  assert.deepEqual(days[2].missed.map((x) => x.from), [9]);
  assert.deepEqual(days[2].ahead.map((x) => x.title), ["Moved"]);
  assert.deepEqual(days[4].ahead.map((x) => x.from), [10]);
  assert.equal(days[4].future, true);
  assert.deepEqual(map({ plans }).days[2].ahead.map((x) => x.title), ["Now", "Dev"], "without the brain, the saved plan");
});

test("calendar events are on their day, long ones on each", () => {
  const { days } = map({ busy: [{ title: "Trip", start: at(15, 20).toISOString(), end: at(17, 8).toISOString() }] });
  assert.deepEqual(days.map((d) => d.busy.map((x) => [x.from, x.to])), [[], [[20, 24]], [[0, 24]], [[0, 8]], [], [], []]);
});

test("the weak part of the day: found when clear, silent when thin, even or lucky", () => {
  const plans = [];
  const sessions = [];
  for (let d = 1; d <= 14; d++) {
    plans.push(plan(d, b(d, 9), b(d, 14)));
    if (d % 7) sessions.push(s(d, 9, 50));
    if (d === 3) sessions.push(s(d, 14, 50));
  }
  const f = w.findWeakPart({ plans, sessions, now: NOW });
  assert.deepEqual([f.worst.part.key, f.worst.done, f.worst.n], ["afternoon", 1, 14]);
  assert.deepEqual([f.best.part.key, f.best.done, f.best.n], ["morning", 12, 14]);
  assert.equal(w.findWeakPart({ plans: plans.slice(0, 4), sessions, now: NOW }), null);
  assert.equal(w.findWeakPart({ plans, sessions: [], now: NOW }), null, "nothing at all says nothing about afternoons");
  assert.equal(w.findWeakPart({ plans, sessions, now: new Date(2027, 1, 20) }), null, "old plans don't count");
  let claims = 0;
  let seed = 7;
  const luck = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let k = 0; k < 150; k++) {
    const done = [];
    for (let d = 1; d <= 14; d++) for (const h of [9, 14]) if (luck() < 0.45) done.push(s(d, h, 50));
    if (w.findWeakPart({ plans, sessions: done, now: NOW })) claims += 1;
  }
  assert.ok(claims <= 8, `${claims} of 150 from pure luck`);
});

test("most of the week's focus: only when it really is most", () => {
  assert.equal(w.mainPart(map({ sessions: [s(14, 9, 120), s(15, 9, 60), s(15, 14, 60)] }).days).part.key, "morning");
  assert.equal(w.mainPart(map({ sessions: [s(14, 9, 60)] }).days), null);
  assert.equal(w.mainPart(map({ sessions: [s(14, 9, 60), s(14, 14, 60), s(14, 18, 60)] }).days), null);
});

test("plan fewer then: other hours are used first, those only when nothing else is left", () => {
  assert.equal(w.partFromHours(w.hoursOf(w.partOf(14))).key, "afternoon");
  assert.equal(w.partFromHours("22-5").key, "night");
  const even = new Array(24).fill(1);
  assert.deepEqual([11, 12, 16, 17].map((h) => avoidHours(even, "12-17")[h]), [1, 0, 0, 1]);
  assert.deepEqual([21, 22, 4, 5].map((h) => avoidHours(even, "22-5")[h]), [1, 0, 0, 1]);
  assert.equal(avoidHours(even, null), even);
  const usual = even.map((_, h) => (h >= 12 && h < 17 ? 1 : 0.6));
  const hours = (weights, from, to) => placeBlocks([{ minutes: 50 }, { minutes: 50 }], { from: at(15, from).getTime(), to: at(15, to).getTime(), weights }).map((x) => new Date(x.start).getHours());
  assert.ok(hours(usual, 9, 21).every((h) => h >= 12 && h < 17));
  assert.ok(hours(avoidHours(usual, "12-17"), 9, 21).every((h) => h < 12 || h >= 17));
  assert.equal(hours(avoidHours(usual, "12-17"), 12, 17).length, 2);
});
