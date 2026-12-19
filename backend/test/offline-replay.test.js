// Replaying actions taken with no connection (frontend src/offline.js):
// a start or stop sent later carries the time it really happened.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { startServer, signUp, pool } from "./helpers.js";

let srv;
before(async () => (srv = await startServer()));
after(async () => srv.close());

const ago = (min) => new Date(Date.now() - min * 60000).toISOString();
const near = (a, b, ms = 2000) => Math.abs(new Date(a).getTime() - new Date(b).getTime()) <= ms;

test("a session started offline keeps its real start and stop times", async () => {
  const { c } = await signUp(srv.base);
  const startedAt = ago(95);
  const start = await c.post("/api/sessions/start", { started_at: startedAt, planned_minutes: 50 });
  assert.equal(start.status, 201, JSON.stringify(start.body));
  assert.ok(near(start.body.started_at, startedAt));
  assert.equal(start.body.source, "timer");

  const endedAt = ago(40);
  const stop = await c.post(`/api/sessions/${start.body.id}/stop`, { ended_at: endedAt, quality: "focused" });
  assert.equal(stop.status, 200, JSON.stringify(stop.body));
  assert.ok(near(stop.body.ended_at, endedAt));
});

test("a normal start and stop still use the server's clock", async () => {
  const { c } = await signUp(srv.base);
  const start = await c.post("/api/sessions/start", {});
  assert.ok(near(start.body.started_at, new Date()));
  const stop = await c.post(`/api/sessions/${start.body.id}/stop`, {});
  assert.ok(near(stop.body.ended_at, new Date()));
});

test("replay times outside the window are refused", async () => {
  const { c } = await signUp(srv.base);
  assert.equal((await c.post("/api/sessions/start", { started_at: ago(60 * 30) })).status, 400, "30 hours back");
  assert.equal((await c.post("/api/sessions/start", { started_at: ago(-10) })).status, 400, "10 minutes ahead");
  assert.equal((await c.post("/api/sessions/start", { started_at: "not a date" })).status, 400);
  const start = await c.post("/api/sessions/start", {});
  assert.equal((await c.post(`/api/sessions/${start.body.id}/stop`, { ended_at: ago(-10) })).status, 400);
});

test("a stop time before the start is clamped to just after it", async () => {
  const { c } = await signUp(srv.base);
  const start = await c.post("/api/sessions/start", { started_at: ago(10) });
  const stop = await c.post(`/api/sessions/${start.body.id}/stop`, { ended_at: ago(30) });
  assert.equal(stop.status, 200);
  assert.ok(new Date(stop.body.ended_at) > new Date(stop.body.started_at));
});

test("a timer session run entirely offline is saved as a timer session", async () => {
  const { c, user } = await signUp(srv.base);
  const res = await c.post("/api/sessions", { started_at: ago(80), ended_at: ago(30), source: "timer", planned_minutes: 50, quality: "focused" });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  const { rows } = await pool.query(`SELECT source, planned_minutes FROM sessions WHERE user_id = $1`, [user.id]);
  assert.deepEqual(rows, [{ source: "timer", planned_minutes: 50 }]);
  assert.equal((await c.post("/api/sessions", { started_at: ago(80), ended_at: ago(30), source: "robot" })).status, 400);
  const plain = await c.post("/api/sessions", { started_at: ago(200), ended_at: ago(150) });
  assert.equal(plain.body.source, "manual", "still manual by default");
});
