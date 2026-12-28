// "Tell the brain": what it's told about today changes today's plan, and only
// that (lib/brain.js tellDay). Reading the sentence is tested in
// frontend/test/tell-brain.test.js.
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { middayZone, startServer, signUp, pool } from "./helpers.js";
import { _setBrainCalendarForTests, _setBrainRngForTests, cleanWish, step, tellDay } from "../src/lib/brain.js";
import { _setFcmSenderForTests } from "../src/lib/fcm.js";

let srv;
let sent = 0;
before(async () => {
  srv = await startServer();
  _setBrainCalendarForTests(async () => []);
  _setFcmSenderForTests(async (m) => {
    sent += 1;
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
  sent = 0;
});

const at = (d, h, m = 0) => new Date(Date.UTC(2026, 11, d, h - 1, m)); // Lagos
const iso = (h, m = 0) => at(14, h, m).toISOString();
const live = (brain) => brain.blocks.filter((b) => !b.dropped);
const planned = (brain) => live(brain).reduce((a, b) => a + b.minutes, 0);

async function person(settings = {}) {
  const { c, user } = await signUp(srv.base);
  await c.put("/api/settings", { timezone: "Africa/Lagos", active_hours_start: 8, active_hours_end: 21, daily_focus_goal_seconds: 14400, brain_enabled: true, ...settings });
  const dev = (await c.post("/api/tags", { name: "Dev" })).body.id;
  const music = (await c.post("/api/tags", { name: "Music" })).body.id;
  for (let d = 1; d <= 30; d++) for (const h of [10, 15, 19]) await pool.query(`INSERT INTO sessions (user_id, started_at, ended_at, source, tag_id) VALUES ($1, $2, $3, 'timer', $4)`, [user.id, at(14 - d, h), at(14 - d, h, 50), dev]);
  await pool.query(`INSERT INTO native_push_tokens (user_id, token) VALUES ($1, $2)`, [user.id, `tok-${user.id}`]);
  const row = async () => (await pool.query(`SELECT s.*, u.display_name FROM settings s JOIN users u ON u.id = s.user_id WHERE s.user_id = $1`, [user.id])).rows[0];
  const run = async (now, source = "app") => (await step(user.id, await row(), { now, source })).brain;
  const tell = async (wish, now) => {
    assert.equal(await tellDay(user.id, await row(), wish && cleanWish(wish), now), null);
    return run(now);
  };
  return { c, user, dev, music, row, run, tell };
}

test("any number of hours becomes the target, over the goal too, and undo brings the old one back", async () => {
  const p = await person();
  const before = await p.run(at(14, 8));
  for (const [i, minutes] of [60, 120, 180, 240, 330].entries()) {
    const b = await p.tell({ minutes }, at(14, 8, 1 + i));
    assert.equal(b.target, minutes);
    assert.ok(Math.abs(planned(b) - minutes) <= 15, `${minutes}: ${planned(b)}`);
    assert.equal((await p.run(at(14, 8, 10))).target, minutes, "and it stays");
  }
  const back = await p.tell(null, at(14, 8, 15));
  assert.equal(back.target, before.target);
  assert.equal(back.wish, null);
  const texts = (await pool.query(`SELECT text FROM brain_log WHERE user_id = $1 AND kind = 'you' ORDER BY at, id`, [p.user.id])).rows.map((r) => r.text);
  assert.equal(texts[0], "You said: 1h today.");
  assert.equal(texts.at(-1), "You took back what you said about today.");
});

test("more than still fits: it says what does", async () => {
  const p = await person();
  await p.run(at(14, 8));
  const b = await p.tell({ minutes: 480 }, at(14, 18));
  assert.ok(b.target < 180 && b.target >= 130, `${b.target}`);
});

test("nothing before, nothing after and away are kept to, all day", async () => {
  const p = await person();
  await p.run(at(14, 8));
  let b = await p.tell({ from: iso(14) }, at(14, 8, 5));
  b = await p.tell({ to: iso(20), out: [{ start: iso(15), end: iso(17) }] }, at(14, 8, 10));
  const ok = (x) => {
    for (const k of live(x)) {
      const s = Date.parse(k.start);
      const e = s + k.minutes * 60000;
      assert.ok(s >= at(14, 14).getTime() && e <= at(14, 20).getTime() && !(s < at(14, 17).getTime() && e > at(14, 15).getTime()), k.start);
    }
  };
  assert.ok(live(b).length > 0);
  ok(b);
  for (let h = 9; h < 20; h++) ok(await p.run(at(14, h, 30))); // missed ones are planned again, still inside
});

test("an easier day: smaller, one reminder, and it teaches the next target nothing", async () => {
  const p = await person();
  const before = await p.run(at(14, 8));
  const b = await p.tell({ easy: true }, at(14, 8, 5));
  assert.equal(b.target, Math.max(30, Math.round((before.target * 0.6) / 10) * 10));
  for (let m = 10; m < 13 * 60; m += 10) await p.run(at(14, 8, m), "cron");
  assert.equal(sent <= 3, true, `${sent}`);
  const { rows } = await pool.query(`SELECT count(*)::int AS n FROM brain_events WHERE user_id = $1 AND kind = 'message' AND key LIKE 'block:%'`, [p.user.id]);
  assert.ok(rows[0].n <= 1);
  const closed = await p.run(at(14, 21, 30), "cron");
  assert.equal(closed.closed.own, true);
});

test("what comes first: a tag without tasks, one with, and a task", async () => {
  const p = await person();
  await p.c.post("/api/tasks", { title: "Fix login", tag_id: p.dev, due_date: "2026-12-14", estimate_minutes: 60 });
  await p.run(at(14, 8));
  let b = await p.tell({ focus: { type: "tag", id: p.music } }, at(14, 8, 5));
  assert.equal(live(b)[0].tag_id, p.music);
  assert.equal(live(b)[0].title, "Music");
  assert.ok(planned(b) <= b.target + 15);
  const song = (await p.c.post("/api/tasks", { title: "Learn the song", tag_id: p.music, estimate_minutes: 30 })).body.id;
  b = await p.tell({ focus: { type: "tag", id: p.music } }, at(14, 8, 10));
  assert.equal(live(b)[0].task_id, song);
  const login = (await p.c.get("/api/tasks")).body.find((t) => t.title === "Fix login").id;
  b = await p.tell({ focus: { type: "task", id: login } }, at(14, 8, 15));
  assert.equal(live(b)[0].task_id, login);
  assert.equal(b.wish.focus.name, "Fix login");
});

test("during a session the plan waits until it ends", async () => {
  const p = await person();
  const before = await p.run(at(14, 8));
  const { rows } = await pool.query(`INSERT INTO sessions (user_id, started_at, source, tag_id) VALUES ($1, $2, 'timer', $3) RETURNING id`, [p.user.id, at(14, 9), p.dev]);
  let b = await p.tell({ minutes: 90 }, at(14, 9, 10));
  assert.equal(b.target, 90);
  assert.deepEqual(b.blocks, before.blocks);
  await pool.query(`UPDATE sessions SET ended_at = $2 WHERE id = $1`, [rows[0].id, at(14, 9, 30)]);
  b = await p.run(at(14, 9, 31));
  assert.ok(planned(b) <= 75, `${planned(b)}`);
});

test("tomorrow starts fresh", async () => {
  const p = await person();
  await p.run(at(14, 8));
  await p.tell({ minutes: 60, from: iso(14) }, at(14, 8, 5));
  await pool.query(`INSERT INTO sessions (user_id, started_at, ended_at, source, tag_id) VALUES ($1, $2, $3, 'timer', $4)`, [p.user.id, at(14, 14), at(14, 15), p.dev]);
  const b = await p.run(at(15, 8, 5));
  assert.equal(b.wish, undefined);
  assert.ok(b.target > 60);
});

test("the route: checks, only your own, keeps the words, and says why not", async () => {
  const { c, user } = await signUp(srv.base);
  await c.put("/api/settings", { timezone: middayZone(), active_hours_start: 0, active_hours_end: 24, brain_enabled: true });
  const tag = (await c.post("/api/tags", { name: "Dev" })).body.id;
  const other = await signUp(srv.base);
  const theirs = (await other.c.post("/api/tags", { name: "Theirs" })).body.id;
  const bad = [{}, { text: "" }, { text: "x".repeat(301) }, { wish: {} }, { wish: [] }, { wish: { minutes: 5 } }, { wish: { minutes: "60" } }, { wish: { from: "soon" } }, { wish: { out: [{ start: iso(5), end: iso(4) }] } }, { wish: { focus: { type: "user", id: "1" } } }];
  for (const b of bad) assert.equal((await c.post("/api/brain/tell", b)).status, 400, JSON.stringify(b).slice(0, 60));
  assert.equal((await c.post("/api/brain/tell", { wish: { focus: { type: "tag", id: theirs } } })).status, 409);
  const r = await c.post("/api/brain/tell", { text: "only 1 hour, dev first", wish: { minutes: 60, focus: { type: "tag", id: tag, name: "<b>x</b>" } } });
  assert.equal(r.status, 200);
  assert.equal(r.body.today.target, 60);
  assert.deepEqual(r.body.today.wish, { minutes: 60, focus: { type: "tag", id: tag, name: "Dev" } });
  assert.equal((await c.post("/api/brain/tell", { text: "my cousin is visiting" })).status, 200);
  const said = (await c.get("/api/account/export")).body.brain_events.filter((e) => e.kind === "said").map((e) => [e.data.text, e.data.understood]);
  assert.deepEqual(said, [["only 1 hour, dev first", true], ["my cousin is visiting", false]]);
  assert.equal((await c.post("/api/brain/tell", { clear: true })).body.today.wish, null);
  await c.put("/api/brain/today", { paused: true });
  const no = await c.post("/api/brain/tell", { wish: { easy: true } });
  assert.deepEqual([no.status, no.body.error], [409, "You're planning today yourself."]);
  await other.c.put("/api/settings", { brain_enabled: false });
  assert.equal((await other.c.post("/api/brain/tell", { wish: { easy: true } })).status, 409);
  assert.ok(user.id);
});
