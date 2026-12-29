// Reminders on the phone (lib/brain.js syncPhone, migration 029): the list it
// sets by itself, buttons, and older apps that know nothing of either.
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { middayZone, startServer, signUp, pool } from "./helpers.js";
import { _setBrainCalendarForTests, _setBrainRngForTests, skip, snooze, step } from "../src/lib/brain.js";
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
  _setBrainRngForTests(() => 0.9); // nothing held back
  sent.length = 0;
});

const at = (d, h, m = 0) => new Date(Date.UTC(2026, 11, d, h - 1, m)); // Lagos
const plans = () => sent.filter((m) => m.data?.fd === "plan").map((m) => JSON.parse(m.data.reminders));
const notes = () => sent.filter((m) => m.data?.fd === "note").map((m) => ({ ...m.data, act: JSON.parse(m.data.act) }));
const plainOnes = () => sent.filter((m) => m.notification);
const token = (label) => `${label}-${Math.random().toString(36).slice(2)}:APA91b${"x".repeat(60)}`;

async function person({ actions = true, settings = {} } = {}) {
  const { c, user } = await signUp(srv.base);
  await c.put("/api/settings", { timezone: "Africa/Lagos", active_hours_start: 8, active_hours_end: 21, daily_focus_goal_seconds: 14400, brain_enabled: true, ...settings });
  const tag = (await c.post("/api/tags", { name: "Dev" })).body.id;
  for (let d = 1; d <= 30; d++) for (const h of [10, 15, 19]) await pool.query(`INSERT INTO sessions (user_id, started_at, ended_at, source, tag_id) VALUES ($1, $2, $3, 'timer', $4)`, [user.id, at(14 - d, h), at(14 - d, h + 1), tag]);
  await c.post("/api/push/native/register", { token: token("phone"), actions });
  const row = async () => (await pool.query(`SELECT s.*, u.display_name FROM settings s JOIN users u ON u.id = s.user_id WHERE s.user_id = $1`, [user.id])).rows[0];
  return { c, user, tag, row, run: async (now, source) => step(user.id, await row(), { now, source }) };
}
const events = async (p, kind) => (await pool.query(`SELECT key, data FROM brain_events WHERE user_id = $1 AND kind = $2 ORDER BY key`, [p.user.id, kind])).rows;

test("the phone gets the day's reminders with the morning plan, and nothing when nothing changed", async () => {
  const p = await person();
  const { brain } = await p.run(at(14, 9));
  assert.equal(plans().length, 1);
  const [r] = plans()[0];
  assert.equal(plans()[0].length, 1, "the morning message took one of the day's two");
  const block = brain.blocks.find((b) => b.start === r.start);
  assert.deepEqual([r.title, r.minutes, r.tag_id, r.id], ["Dev", block.minutes, p.tag, `block:${block.start}`]);
  assert.ok(Math.abs(new Date(r.at) - new Date(r.start)) <= 10 * 60000);
  const morning = notes()[0];
  assert.equal(plainOnes().length, 0);
  assert.deepEqual([morning.act.kind, morning.act.day, morning.title], ["morning", "2026-12-14", "Your day is planned"]);
  assert.equal(sent.find((m) => m.data.fd === "note").android.priority, "high");
  await p.run(at(14, 9, 5));
  await p.run(at(14, 9, 10));
  assert.equal(plans().length, 1);
});

test("the server's own reminder comes at the time the phone was given, with the same id, and is recorded once", async () => {
  const p = await person();
  await p.run(at(14, 9));
  const [r] = plans()[0];
  let first = null;
  for (let t = at(14, 9, 5).getTime(); t < at(14, 12).getTime() && !first; t += 60000) {
    await p.run(new Date(t));
    if (notes().some((n) => n.act.kind === "block")) first = t;
  }
  const n = notes().find((x) => x.act.kind === "block");
  assert.equal(n.act.id, r.id);
  assert.ok(first - new Date(r.at) >= 0 && first - new Date(r.at) < 2 * 60000, `${(first - new Date(r.at)) / 60000} minutes off`);
  const recorded = (await events(p, "message")).filter((e) => e.data.type === "block");
  assert.equal(recorded.length, 1);
  assert.equal(recorded[0].data.offset, (new Date(r.at) - new Date(r.start)) / 60000);
});

test("held back means the phone stays silent too", async () => {
  _setBrainRngForTests(() => 0.05); // always held
  const p = await person();
  await p.run(at(14, 9));
  assert.deepEqual(plans().flat(), []);
  for (let m = 5; m < 90; m += 5) await p.run(new Date(at(14, 9).getTime() + m * 60000));
  assert.equal(notes().filter((n) => n.act.kind === "block").length, 0);
  assert.equal((await events(p, "message")).find((e) => e.data.type === "block").data.held, true);
});

test("an older app gets ordinary messages and no lists; with both, each gets its own", async () => {
  const old = await person({ actions: false });
  await old.run(at(14, 9));
  assert.deepEqual([plans().length, notes().length, plainOnes().length], [0, 0, 1]);
  assert.doesNotMatch(plainOnes()[0].notification.body, /sleep/);
  assert.equal((await old.run(at(14, 9, 5))).brain.phone, undefined);
  sent.length = 0;
  const both = await person();
  await both.c.post("/api/push/native/register", { token: token("old") });
  await both.run(at(14, 9));
  assert.deepEqual([plans().length, notes().length, plainOnes().length], [1, 1, 1]);
  assert.ok(sent.every((m) => m.tokens.length === 1));
});

test("a session, pausing, the end of the day and switching off all clear the phone's list", async () => {
  const p = await person();
  await p.run(at(14, 9));
  assert.equal(plans().at(-1).length, 1);
  const { rows } = await pool.query(`INSERT INTO sessions (user_id, started_at, source, tag_id) VALUES ($1, $2, 'timer', $3) RETURNING id`, [p.user.id, at(14, 9, 10), p.tag]);
  await p.run(at(14, 9, 15));
  assert.deepEqual(plans().at(-1), [], "while a session runs, on whatever device");
  await pool.query(`DELETE FROM sessions WHERE id = $1`, [rows[0].id]);
  await p.run(at(14, 9, 20));
  assert.equal(plans().at(-1).length, 1);
  await pool.query(`UPDATE day_plans SET brain = brain || '{"paused": true}' WHERE user_id = $1`, [p.user.id]);
  await p.run(at(14, 9, 25));
  assert.deepEqual(plans().at(-1), []);
  await pool.query(`UPDATE day_plans SET brain = brain - 'paused' WHERE user_id = $1`, [p.user.id]);
  await p.run(at(14, 9, 30));
  const n = plans().length;
  await p.c.put("/api/settings", { push_enabled: false });
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(plans().length, n + 1);
  assert.deepEqual(plans().at(-1), []);
});

test("in 15 minutes: the block moves, later ones make room, and it's reminded of on time", async () => {
  const p = await person();
  const { brain } = await p.run(at(14, 9));
  const first = brain.blocks[0];
  const to = new Date(new Date(first.start).getTime() + 15 * 60000);
  const now = new Date(first.start);
  assert.equal(await snooze(p.user.id, await p.row(), first.start, to.toISOString(), now), true);
  assert.equal(await snooze(p.user.id, await p.row(), first.start, to.toISOString(), now), false, "it isn't there any more");
  const after = (await p.run(new Date(now.getTime() + 60000))).brain;
  const blocks = after.blocks.filter((b) => !b.dropped);
  assert.equal(blocks[0].start, to.toISOString());
  for (let i = 1; i < blocks.length; i++) assert.ok(new Date(blocks[i].start) >= new Date(blocks[i - 1].start).getTime() + blocks[i - 1].minutes * 60000, "no overlap");
  assert.ok(plans().at(-1).some((r) => r.id === `block:${to.toISOString()}` && r.at === to.toISOString()));
  await p.run(new Date(to.getTime() + 60000));
  assert.ok(notes().some((n) => n.act.id === `block:${to.toISOString()}`));
});

test("can't now: missed, planned again an hour on, no question later, and the reason is kept", async () => {
  const p = await person();
  const first = (await p.run(at(14, 9))).brain.blocks[0];
  const now = new Date(first.start);
  assert.equal(await skip(p.user.id, await p.row(), first.start, now), true);
  assert.equal(await skip(p.user.id, await p.row(), first.start, now), false);
  const next = (await p.run(new Date(now.getTime() + 60000))).brain;
  assert.equal(next.skipped, null);
  assert.ok(next.blocks.filter((b) => !b.dropped).every((b) => new Date(b.start) >= now.getTime() + 60 * 60000));
  assert.equal((await events(p, "block")).find((e) => e.key === first.start).data.status, "missed");
  assert.equal((await p.c.post("/api/brain/reason", { start: first.start, reason: "busy" })).status, 200);
  for (let m = 10; m < 120; m += 10) await p.run(new Date(now.getTime() + m * 60000));
  assert.ok(!notes().some((n) => n.act.id === `ask:${first.start}`), "already answered");
  const { rows } = await pool.query(`SELECT why FROM brain_log WHERE user_id = $1 AND kind = 'replan' ORDER BY at LIMIT 1`, [p.user.id]);
  assert.match(rows[0].why, /You couldn't do “Dev” then/);
});

test("the morning question isn't asked when it's answered or switched off", async () => {
  const off = await person({ settings: { checkin_enabled: false } });
  await off.run(at(14, 9));
  const done = await person();
  await pool.query(`INSERT INTO day_checkins (user_id, day, sleep) VALUES ($1, '2026-12-14', 2)`, [done.user.id]);
  await done.run(at(14, 9));
  // Still one message each, without the question but with room for a reply.
  assert.deepEqual(notes().map((n) => [n.act.kind, n.act.id]), [["plan", "plan:2026-12-14"], ["plan", "plan:2026-12-14"]]);
  assert.equal(plainOnes().length, 0);
});

test("the routes check their input and only touch your own plan", async () => {
  const { c } = await signUp(srv.base);
  await c.put("/api/settings", { timezone: middayZone(), active_hours_start: 0, active_hours_end: 24, brain_enabled: true });
  const plan = (await c.get("/api/brain")).body;
  const start = plan.today.blocks[0].start;
  const soon = new Date(Date.now() + 15 * 60000).toISOString();
  for (const b of [{}, { start }, { start, to: "x" }, { start, to: new Date(Date.now() + 5 * 3600000).toISOString() }]) assert.equal((await c.post("/api/brain/snooze", b)).status, 400);
  assert.equal((await c.post("/api/brain/skip", {})).status, 400);
  const other = (await signUp(srv.base)).c;
  assert.equal((await other.post("/api/brain/snooze", { start, to: soon })).status, 409);
  assert.equal((await other.post("/api/brain/skip", { start })).status, 409);
  const moved = await c.post("/api/brain/snooze", { start, to: soon });
  assert.equal(moved.status, 200);
  assert.ok(moved.body.today.blocks.some((b) => b.start === soon));
  assert.deepEqual((await other.get("/api/brain")).body.phone, []);
});

test("answers are kept beside the reminder: start, later, can't, yes; the first one counts", async () => {
  const p = await person();
  const { brain } = await p.run(at(14, 9));
  const key = plans()[0][0].id;
  await p.run(new Date(plans()[0][0].at));
  const told = (await events(p, "message")).find((e) => e.key === key);
  assert.equal(told.data.buttons, true, "so no answer means ignored");

  const s = await p.c.post("/api/sessions/start", { tag_id: p.tag, planned_minutes: 30, reminder: key });
  assert.equal(s.status, 201);
  await p.c.post(`/api/sessions/${s.body.id}/stop`, {});
  for (const reminder of ["nonsense", 5, "ask:2026-12-14T09:00:00.000Z"]) {
    const r = await p.c.post("/api/sessions/start", { reminder });
    assert.equal(r.status, 201, "never in the way of starting");
    await p.c.post(`/api/sessions/${r.body.id}/stop`, {});
  }
  await new Promise((r) => setTimeout(r, 200));
  assert.deepEqual((await events(p, "answer")).map((e) => [e.key, e.data.answer]), [[key, "start"]]);

  await p.c.post("/api/brain/skip", { start: key.slice(6) });
  const later = "2026-12-14T17:00:00.000Z";
  await p.c.post("/api/brain/snooze", { start: later, to: new Date(Date.now() + 15 * 60000).toISOString() });
  await p.c.post("/api/brain/answer", { start: later, yes: true });
  await p.c.post("/api/brain/answer", { start: later, yes: false, via: "app" });
  const got = Object.fromEntries((await events(p, "answer")).map((e) => [e.key, e.data]));
  assert.equal(got[key].answer, "start");
  assert.equal(got[`block:${later}`].answer, "later");
  assert.deepEqual(got[`ask:${later}`], { answer: "yes", via: "phone" });
  assert.ok((await p.c.get("/api/account/export")).body.brain_events.some((e) => e.kind === "answer"));
  assert.ok(brain.blocks.length);
});
