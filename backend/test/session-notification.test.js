import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { startServer, signUp, pool } from "./helpers.js";

// The Android app's running-session notification works without the app
// open: its Stop button calls POST /sessions/:id/stop and its rating
// buttons call POST /sessions/:id/quality, straight from native code with
// the WebView's session cookie (no Origin header, no PATCH).

let srv;
before(async () => (srv = await startServer()));
after(async () => srv.close());

async function runningSession(c) {
  const r = await c.post("/api/sessions/start", {});
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body;
}

test("notification flow: stop with an empty body, then rate it", async () => {
  const { c, user } = await signUp(srv.base);
  const s = await runningSession(c);

  const stopped = await c.post(`/api/sessions/${s.id}/stop`, {});
  assert.equal(stopped.status, 200, JSON.stringify(stopped.body));
  assert.ok(stopped.body.ended_at);
  assert.ok("tag_name" in stopped.body, "the notification shows the tag name from the stop response");

  const rated = await c.post(`/api/sessions/${s.id}/quality`, { quality: "focused" });
  assert.equal(rated.status, 200, JSON.stringify(rated.body));
  assert.equal(rated.body.quality, "focused");
  const { rows } = await pool.query(`SELECT quality FROM sessions WHERE id = $1 AND user_id = $2`, [s.id, user.id]);
  assert.equal(rows[0].quality, "focused");
});

test("rating can be changed and cleared", async () => {
  const { c } = await signUp(srv.base);
  const s = await runningSession(c);
  await c.post(`/api/sessions/${s.id}/stop`, {});
  assert.equal((await c.post(`/api/sessions/${s.id}/quality`, { quality: "neutral" })).body.quality, "neutral");
  assert.equal((await c.post(`/api/sessions/${s.id}/quality`, { quality: "distracted" })).body.quality, "distracted");
  assert.equal((await c.post(`/api/sessions/${s.id}/quality`, { quality: null })).body.quality, null);
});

test("a running session can be rated too", async () => {
  const { c } = await signUp(srv.base);
  const s = await runningSession(c);
  const r = await c.post(`/api/sessions/${s.id}/quality`, { quality: "focused" });
  assert.equal(r.status, 200);
  assert.equal(r.body.ended_at, null);
});

test("rejects bad ratings, other people's sessions and bad ids", async () => {
  const a = await signUp(srv.base);
  const b = await signUp(srv.base);
  const s = await runningSession(a.c);
  assert.equal((await a.c.post(`/api/sessions/${s.id}/quality`, { quality: "superb" })).status, 400);
  assert.equal((await b.c.post(`/api/sessions/${s.id}/quality`, { quality: "focused" })).status, 404);
  assert.equal((await a.c.post(`/api/sessions/not-a-uuid/quality`, { quality: "focused" })).status, 404);
});

test("stopping twice (e.g. already stopped on another device) answers 404", async () => {
  const { c } = await signUp(srv.base);
  const s = await runningSession(c);
  await c.post(`/api/sessions/${s.id}/stop`, {});
  assert.equal((await c.post(`/api/sessions/${s.id}/stop`, {})).status, 404);
});

test("signed-out requests are refused", async () => {
  const r = await fetch(`${srv.base}/api/sessions/00000000-0000-0000-0000-000000000000/quality`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ quality: "focused" }),
  });
  assert.equal(r.status, 401);
});
