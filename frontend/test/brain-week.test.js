process.env.TZ = "Africa/Lagos";
const { test } = await import("node:test");
const assert = (await import("node:assert/strict")).default;
const { planWeek, reviewWeek, weekSlips, mondayOf } = await import("../src/brainWeek.js");
const { chooseAim } = await import("../src/brainPlan.js");
const { prepareDays } = await import("../src/dayOdds.js");

const tags = [{ id: "dev", budget_id: "b" }, { id: "fix", budget_id: "b" }, { id: "fun", budget_id: null }];
const budgets = [{ id: "b", name: "Dev work", weekly_target_seconds: 15 * 3600 }];
// Monday 14 Dec 2026 is day 14.
const s = (day, hour, minutes, tag = "dev") => {
  const a = new Date(2026, 11, day, hour);
  return { tag_id: tag, started_at: a.toISOString(), ended_at: new Date(a.getTime() + minutes * 60000).toISOString() };
};
const past = (minutes = 60) => Array.from({ length: 35 }, (_, i) => s(13 - i, 10, minutes));
const at = (day, hour = 8) => new Date(2026, 11, day, hour);
const plan = (sessions, now, more = {}) => planWeek({ sessions, budgets, tags, now, ...more });

test("shares what's left evenly over the days left, and again when a day goes over", () => {
  const mon = plan(past(), at(14), { restDay: 6 });
  assert.equal(mon.today, 150); // 15h over six days
  assert.deepEqual(mon.days.map((d) => d.share), [150, 150, 150, 150, 150, 0, 150]);
  assert.equal(mon.daysLeft, 6);
  const tue = plan([...past(), s(14, 9, 300)], at(15), { restDay: 6 });
  assert.equal(tue.done, 300);
  assert.equal(tue.today, 120);
  // Today's share stays put while the day runs; going over it eases the rest.
  const later = plan([...past(), s(14, 9, 300), s(15, 9, 240)], at(15, 15), { restDay: 6 });
  assert.equal(later.today, 120);
  assert.equal(later.days[2].share, 90);
});

test("only the budget's tags count; no budget, no week", () => {
  assert.equal(plan([...past(), s(14, 9, 200, "fun")], at(15)).done, 0);
  assert.equal(planWeek({ sessions: past(), budgets: [], tags, now: at(14) }), null);
  assert.equal(planWeek({ sessions: past(), budgets, tags: [], now: at(14) }), null);
  assert.equal(plan([...past(), s(14, 9, 60, "fix")], at(15)).tagId, "fix");
});

test("a budget that can't be met any more isn't pushed", () => {
  const w = plan([...past(), s(14, 9, 60)], at(19));
  assert.equal(w.lost, true);
  const { days } = prepareDays(past(), at(14));
  assert.notEqual(chooseAim({ days, minute: 480, goalMinutes: 240, week: { today: 400, lost: true } }).why, "week");
  assert.equal(plan(past(150), at(14)).lost, false);
});

test("done, a rest day, and Sunday with nothing after it", () => {
  const done = plan([...past(), s(14, 5, 900)], at(15));
  assert.deepEqual([done.need, done.today, done.chance, done.tagId], [0, 0, 1, null]);
  const rest = plan([...past(), s(14, 9, 300)], at(19), { restDay: 6 });
  assert.equal(rest.today, 0);
  assert.equal(rest.days[6].share, 600);
  assert.equal(rest.daysLeft, 1);
  const sun = plan([...past(), s(14, 9, 300)], at(20), { restDay: 0 });
  assert.equal(sun.daysLeft, 0);
  assert.ok(Number.isFinite(sun.perDay));
});

test("news of a slipping week: from Wednesday, with days left, and unlikely", () => {
  const slow = [...past(), s(14, 9, 60)];
  assert.equal(weekSlips(plan(slow, at(15)), at(15)), false);
  assert.equal(weekSlips(plan(slow, at(16)), at(16)), true);
  assert.equal(weekSlips(plan(slow, at(19)), at(19)), false);
  const back = [...past().map((x) => ({ ...x, started_at: new Date(new Date(x.started_at) - 40 * 86400000).toISOString(), ended_at: new Date(new Date(x.ended_at) - 40 * 86400000).toISOString() })), s(15, 9, 30)];
  assert.equal(weekSlips(plan(back, at(16)), at(16)), false, "just back from a break");
  const fine = [...past(150), s(14, 9, 300), s(15, 9, 300)];
  assert.equal(weekSlips(plan(fine, at(16)), at(16)), false);
});

test("the share raises the aim, but no further than a good day; a rest day is small", () => {
  const mixed = Array.from({ length: 35 }, (_, i) => s(13 - i, 10, i % 3 ? 80 : 160));
  const { days } = prepareDays(mixed, at(14));
  const aim = (more) => chooseAim({ days, minute: 480, goalMinutes: 240, ...more });
  const base = aim({}).minutes;
  assert.equal(aim({ week: { today: base - 20 } }).minutes, base);
  const up = aim({ week: { today: base + 20 } });
  assert.deepEqual(up, { minutes: base + 20, why: "week" });
  assert.ok(aim({ week: { today: 600 } }).minutes <= 170);
  const rest = aim({ light: true, week: { today: 600 } });
  assert.equal(rest.why, "rest");
  assert.ok(rest.minutes < base);
  assert.equal(aim({ slump: { recent: 1, usual: 9 }, week: { today: 200 } }).why, "slump");
});

const closed = (day, target, done, blocksDone = 1, blocks = 3) => ({ day: `2026-12-${day}`, brain: { closed: { target, done, blocksDone, blocks } } });
const review = (more = {}) =>
  reviewWeek({ monday: mondayOf(at(20)), sessions: past(), plans: [], events: [], budgets, tags, record: { days: 0, hit: 0 }, ...more });

test("the review: too few days says nothing; otherwise what was wrong and what follows", () => {
  assert.equal(review({ plans: [closed(14, 100, 50), closed(15, 100, 50)] }), null);
  const events = [14, 15, 16, 17].map((d, i) => ({ kind: "block", day: `2026-12-${d}`, data: { hour: 14.5, status: i ? "missed" : "done" } }));
  const sessions = [...past(), ...[14, 15, 16, 19].map((d) => s(d, 9, 90))];
  const r = review({ sessions, events, restDay: 6, plans: [14, 15, 16, 17, 18].map((d) => closed(d, 180, d === 14 ? 180 : 60)), record: { days: 8, hit: 2, factor: 0.5 } });
  assert.equal(r.week, "2026-12-14");
  assert.equal(r.total, 360);
  assert.equal(r.last, 420);
  assert.deepEqual(r.aims, { hit: 1, days: 5 });
  assert.deepEqual(r.budget, { name: "Dev work", target: 900, done: 360 });
  assert.match(r.wrong[0], /too high: you reached 1 of 5/);
  assert.match(r.wrong[1], /2 PM to 4 PM: 1 of 4/);
  assert.equal(r.next.length, 4);
  assert.match(r.next[2], /missed in 4 of your last 4/);
  assert.match(r.next[3], /Saturday/);
  const good = review({ sessions: [...past(200)], plans: [14, 15, 16].map((d) => closed(d, 100, 105)) });
  assert.deepEqual(good.wrong, []);
});
