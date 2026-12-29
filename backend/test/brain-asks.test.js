// It asks before making the day smaller, keeps what it's told about other days,
// and reads what's typed in a notification (lib/brain.js, brainRules.js, say.js).
// Reading the sentences is tested in frontend/test.
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { middayZone, startServer, signUp, pool } from "./helpers.js";
import { _setBrainCalendarForTests, _setBrainRngForTests, brainState, setLater, setToday, shrink, skip, step, undo } from "../src/lib/brain.js";
import { say } from "../src/lib/say.js";
import { checkComeback } from "../src/routes/cron.js";
import { aimRecord } from "../src/brain/shared/brainPlan.js";
import { _setFcmSenderForTests } from "../src/lib/fcm.js";

let srv;
const sent = [];
before(async () => {
  srv = await startServer();
  _setBrainCalendarForTests(async () => []);
  _setFcmSenderForTests(async (m) => {
    sent.push(m);
    return { successCount: m.tokens.length, responses: m.tokens.map(() => ({ success: true })) };
  });
});
after(async () => {
  _setBrainRngForTests(null);
  _setBrainCalendarForTests(null);
  _setFcmSenderForTests(null);
  await srv.close();
});
beforeEach(() => {
  _setBrainRngForTests(() => 0.9);
  sent.length = 0;
});

const at = (d, h, m = 0) => new Date(Date.UTC(2026, 11, d, h - 1, m)); // Lagos; the 14th is a Monday
const live = (brain) => brain.blocks.filter((b) => !b.dropped);
const titles = () => sent.filter((m) => m.data?.fd === "note").map((m) => m.data.title);

async function person(settings = {}) {
  const { c, user } = await signUp(srv.base);
  await c.put("/api/settings", { timezone: "Africa/Lagos", active_hours_start: 8, active_hours_end: 21, daily_focus_goal_seconds: 14400, brain_enabled: true, ...settings });
  const dev = (await c.post("/api/tags", { name: "Dev" })).body.id;
  for (let d = 1; d <= 30; d++) for (const h of [10, 15, 19]) await pool.query(`INSERT INTO sessions (user_id, started_at, ended_at, source, tag_id) VALUES ($1, $2, $3, 'timer', $4)`, [user.id, at(14 - d, h), at(14 - d, h, 50), dev]);
  await c.post("/api/push/native/register", { token: `phone-${Math.random().toString(36).slice(2)}:APA91b${"x".repeat(60)}`, actions: true });
  const row = async () => (await pool.query(`SELECT s.*, u.display_name FROM settings s JOIN users u ON u.id = s.user_id WHERE s.user_id = $1`, [user.id])).rows[0];
  const run = async (now, source = "app") => (await step(user.id, await row(), { now, source })).brain;
  const state = async (now) => brainState(user.id, await row(), { now, ...(await step(user.id, await row(), { now, source: "app" })) });
  const log = async () => (await pool.query(`SELECT id, kind, text FROM brain_log WHERE user_id = $1 ORDER BY at, id`, [user.id])).rows;
  const work = (d, h, minutes) => pool.query(`INSERT INTO sessions (user_id, started_at, ended_at, source, tag_id) VALUES ($1, $2, $3, 'timer', $4)`, [user.id, at(d, h), at(d, h, minutes), dev]);
  const tell = async (text, now, about = null) => say(user.id, await row(), text, about, now);
  return { c, user, dev, row, run, state, log, work, tell };
}
// Runs the day until it asks. Returns { now, brain }.
async function untilAsked(p, source = "app", from = 8 * 60, day = 14) {
  for (let m = from; m < 21 * 60; m += 5) {
    const now = at(day, 0, m);
    const brain = await p.run(now, source);
    if (brain?.offer) return { now, brain };
  }
  return null;
}

// ---- Still this much today? ------------------------------------------
test("after two missed sessions it asks once, and the plan goes on meanwhile", async () => {
  const p = await person();
  const first = await p.run(at(14, 8));
  const got = await untilAsked(p);
  assert.ok(got, "it asked");
  assert.ok(got.brain.slips >= 2);
  assert.equal(got.brain.offer.from, got.brain.target);
  assert.equal(got.brain.target, first.target, "not smaller by itself");
  assert.ok(got.brain.offer.to < first.target && got.brain.offer.to >= 15);
  assert.ok(live(got.brain).some((b) => new Date(b.start) > got.now), "there's still a plan");
  const s = await p.state(got.now);
  assert.deepEqual(s.today.offer, { from: got.brain.offer.from, to: got.brain.offer.to });
  // Nobody answers: the day goes on and it doesn't ask again.
  await p.row().then((r) => shrink(p.user.id, r, false, "app", got.now));
  for (let m = 10; m < 300; m += 10) assert.equal((await p.run(new Date(got.now.getTime() + m * 60000)))?.offer || null, null);
});

test("one missed session is no reason to ask", async () => {
  const p = await person();
  const b = await p.run(at(14, 8));
  const start = new Date(live(b)[0].start);
  const after = await p.run(new Date(start.getTime() + 25 * 60000));
  assert.equal(after.slips, 1);
  assert.equal(after.offer, undefined);
});

test("smaller: the target, an undo, and a lesson that it was too much", async () => {
  const p = await person();
  const { target } = await p.run(at(14, 8));
  const { now, brain } = await untilAsked(p);
  assert.equal(await shrink(p.user.id, await p.row(), true, "phone", now), true);
  let b = await p.run(now);
  assert.equal(b.target, brain.offer.to);
  assert.equal(b.offer, null);
  assert.ok(live(b).filter((x) => new Date(x.start) > now).reduce((a, x) => a + x.minutes, 0) <= brain.offer.to + 15);
  assert.equal(await shrink(p.user.id, await p.row(), true, "phone", now), false, "answered already");
  const line = (await p.log()).find((l) => l.text.startsWith("You made today smaller"));
  assert.equal(await undo(p.user.id, line.id, await p.row(), now), true);
  b = await p.run(now);
  assert.equal(b.target, target);
  await setToday(p.user.id, await p.row(), { minutes: brain.offer.to }, now, { shrunk: true });
  await p.run(now);
  // The smaller one is reached. The next target still learns from the first.
  await p.work(14, 19, 59);
  await p.work(14, 20, 50);
  const { closed } = await p.run(at(14, 21, 5), "cron");
  assert.equal(closed.asked, target);
  assert.equal(closed.own, undefined);
  assert.ok(closed.done >= closed.target);
  const r = aimRecord([closed]);
  assert.deepEqual([r.hit, r.factor < 1], [1, true]);
  const { rows } = await pool.query(`SELECT data FROM brain_events WHERE user_id = $1 AND kind = 'answer' AND key LIKE 'shrink:%'`, [p.user.id]);
  assert.deepEqual([rows[0].data.answer, rows[0].data.via], ["smaller", "phone"]);
});

test("the question goes when it no longer fits, and isn't asked on an easy day", async () => {
  const p = await person();
  await p.run(at(14, 8));
  const { now, brain } = await untilAsked(p);
  const h = now.getUTCHours() + 1;
  await p.work(14, h + 1, 59);
  await p.work(14, h + 2, 59);
  const b = await p.run(at(14, h + 3, 1));
  assert.ok(brain.offer && !b.offer);
  const q = await person();
  await q.run(at(14, 8));
  await setToday(q.user.id, await q.row(), { easy: true }, at(14, 8, 5));
  assert.equal(await untilAsked(q), null);
});

test("\"Can't now\" twice counts too; aloud it keeps to the day's messages", async () => {
  const p = await person();
  let b = await p.run(at(14, 8)); // made by the open app: no morning message
  for (const m of [5, 10]) {
    assert.equal(await skip(p.user.id, await p.row(), live(b).find((x) => new Date(x.start) > at(14, 8, m)).start, at(14, 8, m)), true);
    b = await p.run(at(14, 8, m), "cron");
  }
  assert.ok(b.offer);
  assert.equal(titles().filter((t) => /^Still want/.test(t)).length, 1);
  const note = sent.find((m) => /^Still want/.test(m.data?.title));
  const act = JSON.parse(note.data.act);
  assert.deepEqual([act.kind, act.id], ["shrink", "shrink:2026-12-14"]);
  for (let m = 15; m < 12 * 60; m += 10) await p.run(at(14, 8, m), "cron");
  assert.ok(titles().length <= 2, titles().join(" / "));
});

// ---- Other days ------------------------------------------------------
test("said for tomorrow: tomorrow's plan keeps to it, and the day after doesn't", async () => {
  const p = await person();
  await p.run(at(14, 9));
  const r = await p.tell("I'm out tomorrow from 9 to 5 and only 1 hour", at(14, 9, 5));
  assert.deepEqual([r.ok, r.title, r.text], [true, "Tomorrow", "1h of focus, away 9 AM to 5 PM."]);
  assert.equal((await p.run(at(14, 9, 10))).rules, undefined, "today is as it was");
  await p.work(14, 10, 50);
  const b = await p.run(at(15, 8, 1));
  assert.equal(b.target, 60);
  assert.ok(live(b).length > 0);
  for (const x of live(b)) assert.ok(new Date(x.start) >= at(15, 17) || new Date(x.start).getTime() + x.minutes * 60000 <= at(15, 9).getTime(), x.start);
  assert.match(b.why, /what you told me/);
  // Theirs, so it says nothing about the brain's own targets.
  await p.work(15, 18, 50);
  assert.equal((await p.run(at(15, 21, 30), "cron")).closed.own, true);
  assert.equal((await p.run(at(16, 8, 1))).rules, undefined);
});

test("a rule for weekdays holds every such day; more said about them is added; removing it frees today", async () => {
  const p = await person();
  await p.run(at(14, 8));
  assert.equal((await p.tell("never before 12 on mondays", at(14, 8, 5))).title, "Mondays");
  let b = await p.run(at(14, 8, 6));
  assert.ok(live(b).every((x) => new Date(x.start) >= at(14, 12)), "today is one");
  await p.tell("nothing after 6 on mondays", at(14, 8, 10));
  let { kept } = await p.state(at(14, 8, 11));
  assert.equal(kept.length, 1);
  assert.deepEqual([kept[0].weekdays, kept[0].wish], [[1], { from: 720, to: 1080 }]);
  // Said for today, it wins for today.
  await p.tell("free from 9", at(14, 8, 15));
  b = await p.run(at(14, 8, 16));
  assert.ok(new Date(live(b)[0].start) < at(14, 12), live(b)[0].start);
  await p.tell("forget that", at(14, 8, 20));
  b = await p.run(at(14, 8, 21));
  assert.ok(live(b).every((x) => new Date(x.start) >= at(14, 12)), "and the rule is still there");
  assert.equal((await p.tell("forget what I said about mondays", at(14, 8, 25))).title, "Forgotten");
  ({ kept } = await p.state(at(14, 8, 26)));
  assert.equal(kept.length, 0);
  assert.equal((await p.run(at(14, 8, 27))).rules, null);
  assert.equal((await p.tell("forget what I said about mondays", at(14, 8, 30))).ok, false);
});

test("a day off: no plan, no messages, no tasks moved to it, and no 'you've been quiet'", async () => {
  const p = await person();
  await p.run(at(14, 9));
  await p.tell("I'm off tomorrow and wednesday", at(14, 9, 5));
  await p.c.post("/api/tasks", { title: "Fix login", tag_id: p.dev, due_date: "2026-12-14", estimate_minutes: 30 });
  await p.work(14, 10, 50);
  await p.run(at(14, 21, 5), "cron");
  assert.equal((await p.c.get("/api/tasks")).body[0].due_date.slice(0, 10), "2026-12-17");
  sent.length = 0;
  for (const d of [15, 16]) {
    for (let h = 8; h < 21; h += 2) assert.equal(await p.run(at(d, h), "cron"), null);
    assert.equal((await step(p.user.id, await p.row(), { now: at(d, 9), source: "app" })).resting, true);
    assert.equal(await checkComeback(p.user.id, { timezone: "Africa/Lagos" }, await p.row(), at(d, 19)), false);
  }
  assert.equal(sent.length, 0);
  // Two days away on purpose: Thursday is planned as usual.
  assert.ok(await p.run(at(17, 9, 30), "cron"));
});

test("hours said for the weekly rest day make it a working day, once", async () => {
  const p = await person({ rest_day_of_week: 2 });
  await p.run(at(14, 9));
  await p.tell("2 hours tomorrow", at(14, 9, 5));
  await p.work(14, 10, 50);
  const r = await step(p.user.id, await p.row(), { now: at(15, 9), source: "app" });
  assert.deepEqual([r.resting, r.brain?.target], [false, 120]);
  await p.work(15, 11, 50);
  assert.equal((await step(p.user.id, await p.row(), { now: at(22, 9), source: "app" })).resting, true);
});

test("undo puts a rule back as it was, unless something was said since", async () => {
  const p = await person();
  await p.run(at(14, 9));
  const a = await p.tell("never before 10 on fridays", at(14, 9, 1));
  const b = await p.tell("never before 11 on fridays", at(14, 9, 2));
  assert.equal(await undo(p.user.id, a.undo, await p.row(), at(14, 9, 3)), false);
  assert.equal(await undo(p.user.id, b.undo, await p.row(), at(14, 9, 3)), true);
  assert.deepEqual((await p.state(at(14, 9, 4))).kept[0].wish, { from: 600 });
  assert.equal(await undo(p.user.id, a.undo, await p.row(), at(14, 9, 5)), true);
  assert.equal((await p.state(at(14, 9, 6))).kept.length, 0);
  const gone = await p.tell("forget what I said about fridays", at(14, 9, 7));
  assert.equal(gone.ok, false);
});

// ---- Typed in a notification -----------------------------------------
test("typed in a notification: changes today, says what it left out, and can be undone", async () => {
  const p = await person();
  const { target } = await p.run(at(14, 9));
  await p.work(14, 9, 50);
  const r = await p.tell("only 1 hour left, my cousin is visiting", at(14, 11));
  assert.equal(r.ok, true);
  assert.match(r.text, /^1h more today\. I didn't understand “cousin visiting”\. Today's target is 1h 50m\. Next: Dev at /);
  assert.equal((await p.run(at(14, 11, 1))).target, 110);
  assert.equal(await undo(p.user.id, r.undo, await p.row(), at(14, 11, 2)), true);
  assert.equal((await p.run(at(14, 11, 3))).target, target);
  assert.equal(await undo(p.user.id, r.undo, await p.row(), at(14, 11, 4)), false);
});

test("typed in a notification: questions, why, reasons, and what it can't read", async () => {
  const p = await person();
  await p.run(at(14, 9));
  assert.match((await p.tell("How was last week?", at(14, 9, 5))).text, /^Last week \(Dec 7 to Dec 13\) you did 17h 30m in 21 sessions, on 7 days\./);
  assert.match((await p.tell("how long did I spend on dev", at(14, 9, 5))).text, /^Dev: 0m this week and 17h 30m last week/);
  assert.match((await p.tell("when do I focus best?", at(14, 9, 5))).text, /focus/);
  assert.match((await p.tell("why this target?", at(14, 9, 6))).text, /^Today's target is /);
  const no = await p.tell("my cousin is visiting", at(14, 9, 7));
  assert.deepEqual([no.ok, no.undo], [false, null]);
  // After "Can't now": the reason, in words.
  const block = live(await p.run(at(14, 9, 8)))[0];
  await skip(p.user.id, await p.row(), block.start, at(14, 9, 9));
  assert.equal((await p.tell("I just don't feel like it", at(14, 9, 10), block.start)).title, "Thanks");
  const { rows } = await pool.query(`SELECT data FROM brain_events WHERE user_id = $1 AND kind = 'block' AND key = $2`, [p.user.id, block.start]);
  assert.equal(rows[0].data.reason, "mood");
  const said = (await pool.query(`SELECT data FROM brain_events WHERE user_id = $1 AND kind = 'said' ORDER BY at`, [p.user.id])).rows.map((x) => [x.data.understood, x.data.via]);
  assert.deepEqual(said.at(-2), [false, "phone"]);
});

test("the routes check their input and only touch your own", async () => {
  const { c } = await signUp(srv.base);
  await c.put("/api/settings", { timezone: middayZone(), active_hours_start: 0, active_hours_end: 24, brain_enabled: true });
  const other = await signUp(srv.base);
  const theirs = (await other.c.post("/api/tags", { name: "Theirs" })).body.id;
  const bad = [
    { when: {}, rule: { from: 600 } }, { when: { weekdays: [] }, rule: { from: 600 } }, { when: { weekdays: [7] }, rule: { from: 600 } }, { when: { dates: ["2020-01-01"] }, rule: { from: 600 } }, { when: { dates: ["soon"] }, rule: { from: 600 } },
    { when: { weekdays: [1] } }, { when: { weekdays: [1] }, rule: {} }, { when: { weekdays: [1] }, rule: { from: 1500 } }, { when: { weekdays: [1] }, rule: { from: 700, to: 600 } }, { when: { weekdays: [1] }, rule: { out: [{ start: 5, end: 4 }] } }, { when: { weekdays: [1] }, wish: { easy: true } },
  ];
  for (const b of bad) assert.equal((await c.post("/api/brain/tell", b)).status, 400, JSON.stringify(b));
  assert.equal((await c.post("/api/brain/tell", { when: { weekdays: [1] }, rule: { focus: { type: "tag", id: theirs } } })).status, 409);
  const r = await c.post("/api/brain/tell", { text: "never before 10 on mondays", when: { weekdays: [1] }, rule: { from: 600 } });
  assert.equal(r.status, 200);
  const { id } = r.body.kept[0];
  assert.equal((await other.c.del(`/api/brain/rules/${id}`)).status, 404);
  assert.equal((await c.get("/api/account/export")).body.brain_rules.length, 1);
  assert.equal((await c.del(`/api/brain/rules/${id}`)).body.kept.length, 0);
  for (const b of [{}, { text: "" }, { text: "x".repeat(301) }, { text: "hi", about: "soon" }]) assert.equal((await c.post("/api/brain/say", b)).status, 400);
  const said = await c.post("/api/brain/say", { text: "how was last week?" });
  assert.deepEqual([said.status, said.body.text], [200, "There's nothing logged yet."]);
  assert.equal((await c.post("/api/brain/shrink", { smaller: "yes" })).status, 400);
  assert.equal((await c.post("/api/brain/shrink", { smaller: true })).status, 409);
  assert.equal((await c.post("/api/brain/tell", { text: "how was last week", asked: true })).status, 200);
});

test("asking \"Did you do it?\" isn't taken for being told something", async () => {
  const p = await person();
  _setBrainRngForTests(() => 0.05); // reminders held back, so there's room to ask
  await p.run(at(14, 8));
  for (let m = 5; m < 12 * 60; m += 5) await p.run(at(14, 8, m), "cron");
  assert.equal(titles().filter((t) => /^Did you do/.test(t)).length, 1, titles().join(" / "));
  const { rows } = await pool.query(`SELECT why FROM brain_log WHERE user_id = $1 AND kind = 'replan'`, [p.user.id]);
  assert.ok(rows.length > 0);
  assert.ok(rows.every((r) => r.why !== "You told me about your day."), JSON.stringify(rows));
});
