// Asking why: the check-in, the fourth rating, tasks put off, the app that pulled
// you away, and the reason for a missed session (migration 028).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { startServer, signUp, pool } from "./helpers.js";
import { _setBrainRngForTests, step, undo, brainState } from "../src/lib/brain.js";
import { qualityLabel } from "../src/lib/qualityModel.js";
import { down, up } from "../src/migrations/028_why.js";

let srv;
before(async () => {
  srv = await startServer();
});
after(() => srv.close());
const isoDay = (n = 0) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

test("check-in: one a day, filled in bit by bit, yours only", async () => {
  const { c } = await signUp(srv.base);
  const url = `/api/checkins/${isoDay()}`;
  assert.deepEqual((await c.put(url, { sleep: 3 })).body, { day: isoDay(), sleep: 3, energy: null });
  assert.deepEqual((await c.put(url, { energy: 1 })).body, { day: isoDay(), sleep: 3, energy: 1 });
  for (const bad of [{}, { sleep: 4 }, { sleep: "2" }, { energy: 1.5 }]) assert.equal((await c.put(url, bad)).status, 400);
  assert.equal((await c.put(`/api/checkins/${isoDay(-9)}`, { sleep: 1 })).status, 400);
  assert.equal((await c.put("/api/checkins/soon", { sleep: 1 })).status, 400);
  assert.equal((await c.get("/api/checkins")).body.length, 1);
  assert.deepEqual((await (await signUp(srv.base)).c.get("/api/checkins")).body, []);
  assert.equal((await c.get("/api/account/export")).body.day_checkins.length, 1);
  assert.equal((await c.put("/api/settings", { checkin_enabled: false })).body.checkin_enabled, false);
});

test("great is a rating like the others, and teaches the model as focused does", async () => {
  const { c } = await signUp(srv.base);
  const id = (await c.post("/api/sessions/start", {})).body.id;
  assert.equal((await c.post(`/api/sessions/${id}/stop`, { quality: "great" })).status, 200);
  assert.equal((await c.get("/api/sessions/history")).body[0].quality, "great");
  assert.equal((await c.post(`/api/sessions/${id}/quality`, { quality: "superb" })).status, 400);
  assert.deepEqual(qualityLabel({ quality: "great" }), qualityLabel({ quality: "focused" }));
});

test("the app that pulled you away is kept; older APKs still count", async () => {
  const { c } = await signUp(srv.base);
  const id = (await c.post("/api/sessions/start", { device_name: "Chrome on Android" })).body.id;
  for (const body of [{ app: " Instagram " }, {}, { app: 7 }, { app: "x".repeat(200) }]) assert.equal((await c.post(`/api/sessions/${id}/pulled-away`, body)).status, 200);
  await c.post(`/api/sessions/${id}/stop`, {});
  const [s] = (await c.get("/api/sessions/history")).body;
  assert.equal(s.pulled_away, 4);
  assert.deepEqual(s.pulled_apps, ["Instagram", "x".repeat(60)]);
  assert.equal(s.device_name, "Chrome on Android");
});

test("a task put off counts up; sooner, first dates and edits don't; keeping it starts over", async () => {
  const { c } = await signUp(srv.base);
  const { id } = (await c.post("/api/tasks", { title: "Tax", due_date: isoDay(1) })).body;
  const patch = async (b) => (await c.patch(`/api/tasks/${id}`, b)).body.moved_count;
  assert.equal(await patch({ due_date: isoDay(3) }), 1);
  assert.equal(await patch({ due_date: isoDay(3), title: "Taxes" }), 1);
  assert.equal(await patch({ due_date: isoDay(2) }), 1);
  assert.equal(await patch({ due_date: null }), 1);
  assert.equal(await patch({ due_date: isoDay(5) }), 1);
  assert.equal(await patch({ due_date: isoDay(6) }), 2);
  assert.equal(await patch({ moved_count: 50 }), 2);
  assert.equal(await patch({ moved_count: 0 }), 0);
});

test("the brain's moves count, undo takes one off, and a missed session gets its reason", async () => {
  _setBrainRngForTests(() => 0.9);
  const { c, user } = await signUp(srv.base);
  await c.put("/api/settings", { timezone: "Africa/Lagos", active_hours_start: 8, active_hours_end: 21, brain_enabled: true });
  const at = (d, h, m = 0) => new Date(Date.UTC(2026, 11, d, h - 1, m));
  for (let d = 1; d <= 30; d++) for (const h of [10, 15]) await pool.query(`INSERT INTO sessions (user_id, started_at, ended_at, source) VALUES ($1, $2, $3, 'timer')`, [user.id, at(14 - d, h), at(14 - d, h + 1)]);
  const task = (await c.post("/api/tasks", { title: "Report", due_date: "2026-12-14", estimate_minutes: 50 })).body.id;
  const settings = (await pool.query(`SELECT s.*, u.display_name FROM settings s JOIN users u ON u.id = s.user_id WHERE s.user_id = $1`, [user.id])).rows[0];
  const run = (t) => step(user.id, settings, { now: t });
  const first = (await run(at(14, 9))).brain.blocks[0];
  for (let m = 20; m <= 600; m += 20) await run(new Date(at(14, 9).getTime() + m * 60000));
  await run(at(14, 21, 5));
  const moved = async () => (await pool.query(`SELECT moved_count AS n FROM tasks WHERE id = $1`, [task])).rows[0].n;
  assert.equal(await moved(), 1);
  const { id } = (await pool.query(`SELECT id FROM brain_log WHERE user_id = $1 AND kind = 'move'`, [user.id])).rows[0];
  assert.equal(await undo(user.id, id), true);
  assert.equal(await moved(), 0);

  assert.equal((await c.post("/api/brain/reason", { start: first.start, reason: "lazy" })).status, 400);
  assert.equal((await c.post("/api/brain/reason", { start: at(1, 1).toISOString(), reason: "tired" })).status, 409);
  const r = await c.post("/api/brain/reason", { start: first.start, reason: "tired" });
  assert.equal(r.status, 200);
  // As of that evening: the route itself looks back from the real today.
  const { reasons } = await brainState(user.id, settings, { now: at(14, 21, 10) });
  assert.deepEqual(reasons.map((x) => [x.reason, x.day]), [["tired", "2026-12-14"]]);
  assert.equal((await (await signUp(srv.base)).c.post("/api/brain/reason", { start: first.start, reason: "busy" })).status, 409, "somebody else's");
  _setBrainRngForTests(null);
});

test("the migration: old moves are counted, and it can be taken back", async () => {
  const { c, user } = await signUp(srv.base);
  const { id } = (await c.post("/api/tasks", { title: "Old", due_date: isoDay(1) })).body;
  for (const undone of [null, null, new Date()]) await pool.query(`INSERT INTO brain_log (user_id, day, kind, text, undo, undone_at) VALUES ($1, now(), 'move', 'x', $2, $3)`, [user.id, JSON.stringify({ type: "task_due", task_id: id }), undone]);
  const s = (await c.post("/api/sessions/start", {})).body.id;
  await c.post(`/api/sessions/${s}/stop`, { quality: "great" });
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await down(client);
    assert.equal((await client.query(`SELECT quality FROM sessions WHERE id = $1`, [s])).rows[0].quality, "focused");
    await up(client);
    await up(client);
    assert.equal((await client.query(`SELECT moved_count FROM tasks WHERE id = $1`, [id])).rows[0].moved_count, 2);
  } finally {
    await client.query("ROLLBACK");
    client.release();
  }
});
