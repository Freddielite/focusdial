// The brain runs the day, end to end against real Postgres: whole days, tick
// by tick (lib/brain.js). The planning itself is tested in
// frontend/test/brain-plan.test.js.
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { startServer, signUp, pool } from "./helpers.js";
import { _setBrainCalendarForTests, _setBrainRngForTests, answer, inZone, step } from "../src/lib/brain.js";
import { _setFcmSenderForTests } from "../src/lib/fcm.js";
import { stale } from "../scripts/sync-brain.mjs";

let srv;
let calendar = [];
const sent = [];
before(async () => {
  srv = await startServer();
  _setBrainCalendarForTests(async () => calendar);
  _setFcmSenderForTests(async (m) => {
    sent.push(m.notification);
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
  _setBrainRngForTests(() => 0.9); // no reminder held back
  calendar = [];
  sent.length = 0;
});

// Lagos (UTC+1). Monday 14 Dec 2026 is "today" unless said otherwise.
const at = (day, hour, minute = 0) => new Date(Date.UTC(2026, 11, day, hour - 1, minute));
const local = (iso) => new Date(new Date(iso).getTime() + 3600000).toISOString().slice(11, 16);

async function person({ days = 30, settings = {} } = {}) {
  const { c, user } = await signUp(srv.base);
  await c.put("/api/settings", { timezone: "Africa/Lagos", active_hours_start: 8, active_hours_end: 21, daily_focus_goal_seconds: 14400, brain_enabled: true, ...settings });
  const tag = (await c.post("/api/tags", { name: "Dev" })).body.id;
  // Every day: 10:00-11:00 and 15:00-16:00, some days 19:00-20:00 too.
  for (let d = 1; d <= days; d++)
    for (const h of d % 3 ? [10, 15] : [10, 15, 19]) await add(user.id, new Date(at(14, h).getTime() - d * 86400000), 60, tag);
  await pool.query(`INSERT INTO native_push_tokens (user_id, token) VALUES ($1, $2)`, [user.id, `tok-${user.id}`]);
  const row = async () => (await pool.query(`SELECT s.*, u.display_name FROM settings s JOIN users u ON u.id = s.user_id WHERE s.user_id = $1`, [user.id])).rows[0];
  return {
    c,
    user,
    tag,
    run: async (now, source) => step(user.id, await row(), { now, source }),
    log: async () => (await pool.query(`SELECT kind, text, why FROM brain_log WHERE user_id = $1 ORDER BY at, id`, [user.id])).rows,
  };
}
async function add(userId, start, minutes, tagId = null, taskId = null) {
  await pool.query(`INSERT INTO sessions (user_id, started_at, ended_at, source, tag_id, task_id) VALUES ($1, $2, $3, 'timer', $4, $5)`, [userId, start, new Date(start.getTime() + minutes * 60000), tagId, taskId]);
}
const day = async (p, d, from, to, every = 10) => {
  for (let t = at(d, from).getTime(); t < at(d, to).getTime(); t += every * 60000) await p.run(new Date(t));
};

test("the server's copy of the planning code is up to date", () => {
  assert.deepEqual(stale(), [], "run: node backend/scripts/sync-brain.mjs");
});

test("thinking in someone's zone leaves the server's alone", () => {
  const t = new Date("2026-12-14T20:00:00Z");
  const before = t.getHours();
  assert.equal(inZone({ timezone: "Africa/Lagos" }, () => t.getHours()), 21);
  assert.equal(inZone({ timezone: "Asia/Tokyo" }, () => t.getHours()), 5);
  assert.equal(inZone({ timezone: "Not/AZone", offsetMinutes: -300 }, () => t.getHours()), 15);
  assert.throws(() => inZone({ timezone: "Asia/Tokyo" }, () => { throw new Error("x"); }));
  assert.equal(t.getHours(), before);
});

test("off means off", async () => {
  const p = await person({ settings: { brain_enabled: false } });
  await day(p, 14, 8, 22, 60);
  assert.equal(sent.length, 0);
  assert.deepEqual(await p.log(), []);
});

test("a good day: planned in the morning, left alone while it goes well, closed at night", async () => {
  const p = await person();
  assert.equal((await p.run(at(14, 8))).brain, null, "too early: days usually start at 10");
  const { brain } = await p.run(at(14, 9));
  assert.ok(brain.target >= 120 && brain.target <= 240, `${brain.target}`);
  assert.equal(local(brain.blocks[0].start), "10:00", "at an hour this person works");
  assert.deepEqual(sent.map((s) => s.title), ["Your day is planned"]);
  assert.match(sent[0].body, /Aim for .* today\. First: Dev at 10:00/i);

  // Works each block as planned.
  let logged = 0;
  for (const b of brain.blocks) {
    await add(p.user.id, new Date(b.start), b.minutes, p.tag);
    logged += b.minutes;
    await p.run(new Date(new Date(b.start).getTime() + b.minutes * 60000 + 60000));
  }
  assert.ok(logged >= brain.target * 0.95);
  const kinds = (await p.log()).map((l) => l.kind);
  assert.deepEqual(kinds, ["plan", "reached"], "nothing to fix, so nothing changed");
  await p.run(at(14, 21));
  await p.run(at(14, 21, 10));
  const close = (await p.log()).at(-1);
  assert.equal(close.kind, "close");
  assert.match(close.text, /^Aim reached: /);
  assert.equal(sent.length, 1, "all went well: nothing to say in the evening");
});

test("a bad day: every missed block is moved, messages stay few, and it ends", async () => {
  const p = await person();
  await day(p, 14, 8, 24);
  const log = await p.log();
  const replans = log.filter((l) => l.kind === "replan");
  assert.ok(replans.length >= 2 && replans.length <= 14, `${replans.length} changes`);
  assert.match(replans[0].why, /didn't start on time|passed without/);
  assert.equal(sent.filter((s) => /^(Now: |In \d+ minutes: |Still time for )/.test(s.title)).length, 1);
  assert.equal(sent.length, 3, sent.map((s) => s.title).join(" / "));
  assert.match(sent.at(-1).body, /Nothing logged today\. Worked without the timer\?/i);
  const { rows } = await pool.query(`SELECT blocks, brain FROM day_plans WHERE user_id = $1`, [p.user.id]);
  assert.equal(rows[0].brain.closed.done, 0);
  assert.equal(rows[0].brain.closed.blocks, rows[0].blocks.length, "judged against the first plan");
  // Every block it ever planned was in the future and inside the active hours.
  for (const b of rows[0].brain.blocks) assert.ok(local(b.start) >= "08:00" && local(b.start) < "21:00");
});

test("the calendar, a finished task and a task due today all change the plan", async () => {
  const p = await person();
  const report = (await p.c.post("/api/tasks", { title: "Report", tag_id: p.tag, estimate_minutes: 60, due_date: "2026-12-16" })).body;
  const first = (await p.run(at(14, 9))).brain;
  assert.equal(first.blocks[0].title, "Report");
  calendar = [{ title: "Call", start: at(14, 10).toISOString(), end: at(14, 11, 30).toISOString() }];
  const moved = (await p.run(at(14, 9, 10))).brain;
  assert.ok(new Date(moved.blocks[0].start) >= at(14, 11, 30));
  await p.c.patch(`/api/tasks/${report.id}`, { status: "done" });
  const without = (await p.run(at(14, 9, 20))).brain;
  assert.ok(!without.blocks.some((b) => b.title === "Report" && !b.dropped));
  assert.ok(without.blocks.filter((b) => !b.dropped).reduce((a, b) => a + b.minutes, 0) >= without.target - 15, "its place is filled");
  await p.c.post("/api/tasks", { title: "Invoice", tag_id: p.tag, estimate_minutes: 30, due_date: "2026-12-14" });
  const withNew = (await p.run(at(14, 9, 30))).brain;
  assert.ok(withNew.blocks.some((b) => b.title === "Invoice"));
  const again = await p.run(at(14, 9, 40));
  assert.equal(again.brain.rev, withNew.rev, "settled");
  assert.deepEqual((await p.log()).filter((l) => l.kind === "replan").map((l) => l.why), ["Something in your calendar is in the way of “Report”.", "You finished a planned task.", "“Invoice” is due today and wasn't in the plan."]);
});

test("evening: unfinished tasks go to days with room; repeating and deadline ones stay; undo works once", async () => {
  const p = await person({ settings: { rest_day_of_week: 2 } });
  const mk = async (title, extra = {}) => (await p.c.post("/api/tasks", { title, tag_id: p.tag, estimate_minutes: 100, due_date: "2026-12-14", ...extra })).body.id;
  const [a, b] = [await mk("A"), await mk("B")];
  const daily = await mk("Daily", { recurrence: "daily" });
  const done = await mk("Done");
  await p.run(at(14, 9));
  await p.c.patch(`/api/tasks/${done}`, { status: "done" });
  await p.run(at(14, 21));
  const due = async (id) => (await pool.query(`SELECT due_date::text AS d FROM tasks WHERE id = $1`, [id])).rows[0].d;
  assert.deepEqual([await due(a), await due(b)].sort(), ["2026-12-16", "2026-12-17"], "Tuesday is the rest day, and one day can't hold both");
  assert.equal(await due(daily), "2026-12-14");
  assert.equal(await due(done), "2026-12-14");

  const state = (await p.c.get("/api/brain")).body;
  const move = state.log.find((l) => l.text.includes("“A”"));
  assert.match(move.text, /^Moved “A” to (Wednesday|Thursday)\.$/);
  assert.equal((await p.c.post(`/api/brain/undo/${move.id}`)).status, 200);
  assert.equal(await due(a), "2026-12-14");
  assert.equal((await p.c.post(`/api/brain/undo/${move.id}`)).status, 409, "only once");
  const other = await signUp(srv.base);
  const moveB = state.log.find((l) => l.text.includes("“B”"));
  assert.equal((await other.c.post(`/api/brain/undo/${moveB.id}`)).status, 409, "not someone else's");
  await p.c.patch(`/api/tasks/${b}`, { due_date: "2026-12-30" });
  assert.equal((await p.c.post(`/api/brain/undo/${moveB.id}`)).status, 409, "you've changed it since");
});

test("two at once: one plan, one message", async () => {
  const p = await person();
  await Promise.all([p.run(at(14, 9)), p.run(at(14, 9)), p.run(at(14, 9), "app")]);
  assert.equal((await p.log()).length, 1);
  assert.ok(sent.length <= 1);
});

test("while a session runs it keeps still; the rest day and quiet days are left alone", async () => {
  const p = await person();
  await p.run(at(14, 9));
  await pool.query(`INSERT INTO sessions (user_id, started_at, source, tag_id) VALUES ($1, $2, 'timer', $3)`, [p.user.id, at(14, 9, 30), p.tag]);
  const n = sent.length;
  await day(p, 14, 10, 23, 30);
  assert.deepEqual((await p.log()).map((l) => l.kind), ["plan"]);
  assert.equal(sent.length, n);

  const rest = await person({ settings: { rest_day_of_week: 1 } });
  await day(rest, 14, 8, 23, 60);
  assert.deepEqual(await rest.log(), []);

  const quiet = await person();
  const task = (await quiet.c.post("/api/tasks", { title: "Old", due_date: "2026-12-14" })).body.id;
  await day(quiet, 17, 8, 23, 60); // last session: the 13th
  assert.deepEqual(await quiet.log(), []);
  assert.equal((await pool.query(`SELECT due_date::text AS d FROM tasks WHERE id = $1`, [task])).rows[0].d, "2026-12-14");
  assert.ok((await quiet.run(at(17, 12), "app")).brain, "opening the app wakes it");
});

test("a day nobody closed is closed the next morning, without a message", async () => {
  const p = await person();
  await p.run(at(14, 9));
  await add(p.user.id, at(14, 10), 60, p.tag);
  sent.length = 0;
  await p.run(at(15, 8));
  const log = await p.log();
  assert.equal(log.at(-1).kind, "close");
  assert.match(log.at(-1).text, /1h of /);
  assert.equal(sent.length, 0);
});

test("the switch, taking over for a day, your own plan, export and reset", async () => {
  const p = await person();
  // These go through the API, so they happen today, whenever the test runs.
  const { c, user } = p;
  const zoneDay = new Date(Date.now() + 3600000).toISOString().slice(0, 10);
  await pool.query(`INSERT INTO day_plans (user_id, day, blocks, planned_at, brain) VALUES ($1, $2, '[]', now(), $3)`, [user.id, zoneDay, JSON.stringify({ rev: 1, target: 120, blocks: [], messages: [], mark: "", reached: true })]);
  assert.equal((await c.put("/api/brain/today", { paused: "yes" })).status, 400);
  const off = await c.put("/api/brain/today", { paused: true });
  assert.equal(off.status, 200);
  assert.equal(off.body.today.paused, true);
  assert.equal(off.body.on, true);
  await c.put("/api/brain/today", { paused: false });
  const mine = { title: "Mine", start: new Date().toISOString(), minutes: 40 };
  await c.put(`/api/day-plans/${zoneDay}`, { blocks: [mine], replace: true });
  const { rows } = await pool.query(`SELECT brain FROM day_plans WHERE user_id = $1 AND day = $2`, [user.id, zoneDay]);
  assert.equal(rows[0].brain.blocks[0].title, "Mine");
  // Late in the evening 2 hours no longer fit, and the aim comes down.
  assert.ok(rows[0].brain.target > 0 && rows[0].brain.target <= 120);
  assert.ok((await c.get("/api/account/export")).body.brain_log.length >= 3);
  await c.put("/api/settings", { brain_enabled: false });
  assert.equal((await c.get("/api/brain")).body.on, false);
  await c.post("/api/data/reset", { categories: ["sessions"] });
  assert.deepEqual((await c.get("/api/brain")).body.log, []);
});

const events = async (p, kind) => (await pool.query(`SELECT key, data FROM brain_events WHERE user_id = $1 AND kind = $2 ORDER BY key`, [p.user.id, kind])).rows;

test("a block that passed in silence is asked about; yes adds it once, and can be undone", async () => {
  const p = await person();
  const settings = { timezone: "Africa/Lagos" };
  const first = (await p.run(at(14, 9), "app")).brain.blocks[0];
  const end = new Date(new Date(first.start).getTime() + first.minutes * 60000);
  const brainNow = async () => (await pool.query(`SELECT brain FROM day_plans WHERE user_id = $1`, [p.user.id])).rows[0].brain;
  await p.run(at(14, 10, 25)); // too late to count as on time: replanned
  assert.equal((await brainNow()).ask ?? null, null, "but its time isn't over yet");
  await p.run(new Date(end.getTime() + 10 * 60000));
  const { ask } = await brainNow();
  assert.equal(ask.start, first.start);
  assert.match(sent.find((s) => s.title.startsWith("Did you")).body, /10:00 AM to 1\d:\d\d AM/);
  assert.deepEqual((await events(p, "block"))[0].data.status, "missed");

  assert.equal(await answer(p.user.id, settings, "2026-12-14T00:00:00.000Z", true, at(14, 13)), false, "only the question asked");
  assert.equal(await answer(p.user.id, settings, ask.start, true, at(14, 13)), true);
  assert.equal(await answer(p.user.id, settings, ask.start, true, at(14, 13)), false, "once");
  const mine = async () => (await pool.query(`SELECT source, tag_id, started_at, ended_at FROM sessions WHERE user_id = $1 AND started_at >= $2`, [p.user.id, at(14, 0)])).rows;
  const added = await mine();
  assert.equal(added.length, 1);
  assert.deepEqual([added[0].source, added[0].tag_id, added[0].started_at.toISOString()], ["manual", p.tag, first.start]);
  const block = (await events(p, "block")).find((e) => e.key === first.start).data;
  assert.deepEqual([block.status, block.byHand, block.hour, block.weekday], ["done", true, 10, 1]);

  const entry = (await p.c.get("/api/brain")).body.log.find((l) => l.kind === "added");
  assert.match(entry.text, /^Added Dev, .* from 10:00 AM\.$/);
  assert.equal((await p.c.post(`/api/brain/undo/${entry.id}`)).status, 200);
  assert.equal((await mine()).length, 0);
});

test("no question when that time was logged; a rated session it added stays yours", async () => {
  const p = await person();
  const first = (await p.run(at(14, 9))).brain.blocks[0];
  await day(p, 14, 9, 11, 10);
  await add(p.user.id, new Date(first.start), 15);
  await day(p, 14, 11, 13, 10);
  assert.equal(sent.filter((s) => /^Did you do/.test(s.title) && s.body.includes("10:00 AM")).length, 0);

  const q = await person();
  await day(q, 14, 9, 13, 10);
  const { ask } = (await pool.query(`SELECT brain FROM day_plans WHERE user_id = $1`, [q.user.id])).rows[0].brain;
  await answer(q.user.id, { timezone: "Africa/Lagos" }, ask.start, true, at(14, 13));
  await pool.query(`UPDATE sessions SET quality = 'focused' WHERE user_id = $1 AND source = 'manual'`, [q.user.id]);
  const entry = (await q.c.get("/api/brain")).body.log.find((l) => l.kind === "added");
  assert.equal((await q.c.post(`/api/brain/undo/${entry.id}`)).status, 409);
});

test("one reminder in five is held back, and both kinds are recorded", async () => {
  _setBrainRngForTests(() => 0.1);
  const p = await person();
  await day(p, 14, 8, 24);
  assert.equal(sent.filter((s) => /^(Now: |In \d+ minutes: |Still time for )/.test(s.title)).length, 0);
  const held = (await events(p, "message")).map((e) => e.data).filter((d) => d.type === "block");
  assert.equal(held.length, 2);
  assert.ok(held.every((d) => d.held && d.target > 0 && d.done === 0));
  const types = (await events(p, "message")).map((e) => e.data.type);
  assert.ok(types.includes("plan") && types.includes("ask"));
  const blocks = await events(p, "block");
  assert.equal(new Set(blocks.map((b) => b.key)).size, blocks.length);
  assert.ok(blocks.length >= 2 && blocks.every((b) => b.data.status === "missed"));
  assert.ok((await p.c.get("/api/account/export")).body.brain_events.length >= blocks.length);
});

test("a slump: said once, small days while it lasts", async () => {
  const p = await person({ days: 60 });
  const normal = (await p.run(at(14, 9))).brain;
  assert.equal(normal.slump, undefined);
  // The same person, but the last week is a third of what it was.
  const s = await person({ days: 60 });
  await pool.query(`UPDATE sessions SET ended_at = started_at + interval '15 minutes' WHERE user_id = $1 AND started_at > $2`, [s.user.id, at(7, 0)]);
  sent.length = 0;
  const slow = (await s.run(at(14, 9))).brain;
  assert.ok(slow.slump.recent < slow.slump.usual * 0.6);
  assert.ok(slow.target < normal.target, `${slow.target} against ${normal.target}`);
  assert.equal(sent[0].title, "You're slowing down");
  assert.match(sent[0].body, /down from 2h/);
  await add(s.user.id, at(14, 10), 20, s.tag);
  await day(s, 15, 8, 11);
  assert.equal((await s.log()).filter((l) => l.kind === "slump").length, 1, "news once");
  assert.ok(sent.some((m) => m.title === "Your day is planned"));
});

test("an aim that was reached is open again when the session goes", async () => {
  const p = await person();
  const { brain } = await p.run(at(14, 9));
  await add(p.user.id, at(14, 9, 10), brain.target, p.tag);
  const after = new Date(at(14, 9, 20).getTime() + brain.target * 60000);
  assert.equal((await p.run(after)).brain.reached, true);
  await pool.query(`DELETE FROM sessions WHERE user_id = $1 AND started_at >= $2`, [p.user.id, at(14, 9)]);
  const open = (await p.run(new Date(after.getTime() + 600000))).brain;
  assert.equal(open.reached, false);
  assert.ok(open.blocks.some((b) => new Date(b.start) > after), "planned again");
});

test("it learns: blocks move to the hours that get done, and it can be told to start over", async () => {
  const p = await person();
  // Six weeks of results: mornings always skipped, evenings always done.
  for (let d = 1; d <= 40; d++)
    for (const [h, status] of [[10, "missed"], [19, "done"]]) {
      const t = new Date(at(14, h).getTime() - d * 86400000);
      await pool.query(`DELETE FROM sessions WHERE user_id = $1 AND started_at::date = $2::date`, [p.user.id, t]);
      await pool.query(`INSERT INTO brain_events (user_id, day, at, kind, key, data) VALUES ($1, $2, $3, 'block', $4, $5)`, [p.user.id, t, t, t.toISOString(), JSON.stringify({ hour: h, weekday: t.getUTCDay(), minutes: 45, kind: "focus", status })]);
    }
  for (let d = 1; d <= 40; d++) await add(p.user.id, new Date(at(14, 19).getTime() - d * 86400000), 45, p.tag);
  const { brain, learned } = await p.run(at(14, 12));
  const evening = brain.blocks.filter((b) => local(b.start) >= "17:00").length;
  assert.ok(evening >= brain.blocks.length / 2, brain.blocks.map((b) => local(b.start)).join());
  assert.ok(learned.blocks.best.hour >= 17 && learned.blocks.worst.hour <= 12);
  assert.ok(learned.blocks.best.mean > 0.8 && learned.blocks.worst.mean < 0.3);
  assert.ok(learned.blocks.check.learned < learned.blocks.check.simple);
  assert.equal((await p.c.post("/api/learning/corrections", { key: "blockOdds" })).status, 200);
  assert.equal((await p.run(at(14, 12, 10))).learned.blocks.n, 0);
  await p.c.del("/api/learning/corrections/blockOdds");
  assert.equal((await p.run(at(14, 12, 20))).learned.blocks.n, 80);
});

test("one more: after a session, once a day, only when the plan leaves room", async () => {
  const p = await person();
  await p.run(at(14, 9));
  await pool.query(`UPDATE day_plans SET brain = jsonb_set(jsonb_set(brain, '{blocks}', '[]'), '{target}', '180') WHERE user_id = $1`, [p.user.id]);
  await add(p.user.id, at(14, 10), 40, p.tag);
  sent.length = 0;
  // The plan is short after that session, so blocks come back; put them late.
  await p.run(at(14, 10, 42));
  const { rows } = await pool.query(`SELECT brain FROM day_plans WHERE user_id = $1`, [p.user.id]);
  const gap = (new Date(rows[0].brain.blocks[0]?.start || at(14, 20)) - at(14, 10, 40)) / 60000;
  if (gap < 60) {
    assert.equal(rows[0].brain.more, undefined, "the next block is close: no need");
    const blocks = [{ title: "Dev", kind: "focus", task_id: null, tag_id: p.tag, start: at(14, 18).toISOString(), minutes: 140 }];
    await pool.query(`UPDATE day_plans SET brain = brain || $2 WHERE user_id = $1`, [p.user.id, JSON.stringify({ blocks })]);
  }
  await day(p, 14, 10.75, 12, 5);
  assert.equal(sent.filter((s) => s.title === "One more?").length, 1);
  const e = (await events(p, "message")).filter((x) => x.data.type === "more");
  assert.equal(e.length, 1);
  assert.ok([5, 15, 30].includes(e[0].data.offset));
});

test("a rest day: nothing until a session, then a small plan and no messages", async () => {
  const p = await person({ settings: { rest_day_of_week: 1 } }); // Monday
  await day(p, 14, 7, 11);
  let r = await p.run(at(14, 11), "app");
  assert.equal(r.brain, null);
  assert.equal(r.resting, true);
  await add(p.user.id, at(14, 11), 30, p.tag);
  r = await p.run(at(14, 11, 35));
  assert.equal(r.brain.light, true);
  assert.ok(r.brain.blocks.length >= 1 && r.brain.target <= 100, `${r.brain.target}`);
  await day(p, 14, 11.75, 22);
  assert.equal(sent.length, 0);
  assert.ok((await p.run(at(14, 22))).brain.closed);
});

test("the week: a budget is shared out, raises the aim, and slipping is said once", async () => {
  const p = await person();
  const plain = (await p.run(at(14, 9))).brain.target;
  const q = await person();
  const b = (await q.c.post("/api/budgets", { name: "Dev work", weekly_target_hours: 20 })).body;
  await pool.query(`UPDATE tags SET budget_id = $1 WHERE id = $2`, [b.id, q.tag]);
  sent.length = 0;
  const r = await q.run(at(14, 9));
  assert.equal(r.week.target, 1200);
  assert.ok(r.week.today > 100);
  assert.ok(r.brain.target >= plain);
  assert.equal((await q.log()).filter((e) => e.kind === "week").length, 0, "Monday is too early");
  for (const d of [16, 17]) {
    await add(q.user.id, at(d - 1, 20), 20, q.tag);
    await day(q, d, 8, 12, 30);
  }
  const news = (await q.log()).filter((e) => e.kind === "week");
  assert.equal(news.length, 1);
  assert.match(news[0].text, /Dev work: .* of 20h, \d days left\..*chance/);
  assert.equal(sent.filter((x) => x.title === "The week is slipping").length, 1);
  const { rows } = await pool.query(`SELECT weekly_target_seconds AS t FROM budgets WHERE id = $1`, [b.id]);
  assert.equal(rows[0].t, 72000);
});

test("Sunday: the day is closed, the week reviewed once, in one message", async () => {
  const p = await person();
  for (let d = 14; d <= 20; d++) {
    await p.run(at(d, 9));
    await add(p.user.id, at(d, 10), 50, p.tag);
    if (d === 20) sent.length = 0;
    await day(p, d, 20.5, 22);
  }
  const reviews = (await p.log()).filter((e) => e.kind === "review");
  assert.equal(reviews.length, 1);
  assert.equal(sent.filter((x) => x.title === "Your week").length, 1);
  assert.equal(sent.filter((x) => x.title === "Your day is closed").length, 0);
  const { review } = (await p.c.get("/api/brain")).body;
  assert.equal(review.week, "2026-12-14");
  assert.equal(review.aims.days, 7);
  // Two at once on Monday: still one.
  await Promise.all([p.run(at(21, 10)), p.run(at(21, 10), "app")]);
  assert.equal((await p.log()).filter((e) => e.kind === "review").length, 1);
});

test("a Sunday nobody closed is reviewed on Monday, not at night", async () => {
  const p = await person();
  for (let d = 14; d <= 19; d++) {
    await p.run(at(d, 9));
    await add(p.user.id, at(d, 10), 50, p.tag);
    await day(p, d, 21, 21.5);
  }
  await add(p.user.id, at(20, 15), 60, p.tag);
  await p.run(at(21, 5));
  assert.equal((await p.log()).filter((e) => e.kind === "review").length, 0);
  await p.run(at(21, 9));
  assert.equal((await p.log()).filter((e) => e.kind === "review").length, 1);
});

test("what next: taps are kept, one per session, and come back", async () => {
  const { c } = await person({ days: 1 });
  const tap = (more) => c.post("/api/brain/next", { session_id: "s1", choice: "go", offered: "break", reached: false, ...more });
  assert.equal((await tap({ choice: "party" })).status, 400);
  assert.equal((await tap({ reached: "no" })).status, 400);
  assert.equal((await tap()).status, 204);
  assert.equal((await tap({ choice: "stop" })).status, 204);
  assert.deepEqual((await c.get("/api/brain")).body.taps, [{ choice: "stop", reached: false }]);
});

test("someone who never starts is left alone more and more, not chased all day", async () => {
  const p = await person();
  await day(p, 14, 8, 21, 5);
  const changes = (await p.log()).filter((e) => e.kind === "replan").length;
  assert.ok(changes >= 2 && changes <= 7, `${changes}`);
});

test("more due today than fits: the plan is made once, not again at every look", async () => {
  const p = await person();
  for (let i = 0; i < 30; i++) await pool.query(`INSERT INTO tasks (user_id, title, tag_id, due_date, estimate_minutes) VALUES ($1, $2, $3, '2026-12-14', 45)`, [p.user.id, `T${i}`, p.tag]);
  const a = (await p.run(at(14, 9))).brain.rev;
  assert.equal((await p.run(at(14, 9, 5))).brain.rev, a);
  // One that comes in later does count.
  await pool.query(`INSERT INTO tasks (user_id, title, tag_id, due_date, estimate_minutes) VALUES ($1, 'New', $2, '2026-12-14', 45)`, [p.user.id, p.tag]);
  assert.ok((await p.run(at(14, 9, 10))).brain.rev > a);
});

test("a goal under half an hour is never topped, and untagged work counts for untagged time", async () => {
  const p = await person({ days: 0, settings: { daily_focus_goal_seconds: 900 } });
  assert.equal((await p.run(at(14, 9), "app")).brain.target, 15);
  const q = await person({ days: 0 });
  const first = (await q.run(at(14, 9), "app")).brain.blocks[0];
  assert.equal(first.tag_id, null);
  await add(q.user.id, new Date(first.start), first.minutes, null);
  await q.run(at(14, 21, 5));
  const { rows } = await pool.query(`SELECT brain->'closed'->>'blocksDone' AS n FROM day_plans WHERE user_id = $1`, [q.user.id]);
  assert.equal(rows[0].n, "1");
});

test("a review due on a rest day waits for the next day", async () => {
  const p = await person();
  for (let d = 14; d <= 19; d++) {
    await p.run(at(d, 9));
    await add(p.user.id, at(d, 10), 50, p.tag);
    await day(p, d, 21, 21.5);
  }
  await pool.query(`UPDATE settings SET rest_day_of_week = 0 WHERE user_id = $1`, [p.user.id]);
  sent.length = 0;
  await day(p, 20, 9, 22, 30);
  assert.equal(sent.length, 0);
  await p.run(at(21, 9));
  assert.equal((await p.log()).filter((e) => e.kind === "review").length, 1);
});

test("lowering the goal during the day brings the aim down with it", async () => {
  const p = await person();
  assert.ok((await p.run(at(14, 9))).brain.target > 60);
  await p.c.put("/api/settings", { daily_focus_goal_seconds: 3600 });
  assert.equal((await p.run(at(14, 9, 10))).brain.target, 60);
});

test("the hours moved: plans follow within days, and it says so", async () => {
  const p = await person();
  // The last three days: nothing at 10 or 15 any more, all of it in the evening.
  for (let d = 1; d <= 3; d++) {
    const from = new Date(at(14, 0).getTime() - d * 86400000);
    await pool.query(`DELETE FROM sessions WHERE user_id = $1 AND started_at >= $2 AND started_at < $3`, [p.user.id, from, new Date(from.getTime() + 86400000)]);
    for (const h of [18, 19.5]) await add(p.user.id, new Date(from.getTime() + h * 3600000), 70, p.tag);
  }
  const { brain, learned } = await p.run(at(14, 12));
  assert.equal(learned.movedOn.slice(0, 10), "2026-12-10"); // the 11th, in Lagos
  assert.ok(brain.blocks.every((b) => local(b.start) >= "17:00"), brain.blocks.map((b) => local(b.start)).join());
});
