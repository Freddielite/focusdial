import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { startServer, signUp } from "./helpers.js";
import { pool } from "../src/db.js";
import { qualityLabel, PULLED_AWAY_BAD, IMPLICIT_LABEL_WEIGHT } from "../src/lib/qualityModel.js";

let srv;
before(async () => (srv = await startServer()));
after(async () => srv.close());

async function logSession(c) {
  const ended = new Date(Date.now() - 60 * 60000);
  const started = new Date(ended.getTime() - 25 * 60000);
  const res = await c.post("/api/sessions", { started_at: started.toISOString(), ended_at: ended.toISOString() });
  assert.ok(res.status < 300, JSON.stringify(res.body));
  return res.body;
}

test("each 'pulled away' adds one to that session, and shows in history", async () => {
  const { c } = await signUp(srv.base);
  const s = await logSession(c);
  const one = await c.post(`/api/sessions/${s.id}/pulled-away`);
  assert.equal(one.status, 200);
  assert.equal(one.body.pulled_away, 1);
  assert.deepEqual(one.body.pulled_minutes, [25], "after the end counts as the end");
  const two = await c.post(`/api/sessions/${s.id}/pulled-away`);
  assert.equal(two.body.pulled_away, 2);
  const hist = (await c.get("/api/sessions/history")).body;
  assert.equal(hist.find((r) => r.id === s.id).pulled_away, 2);
});

test("a session starts at zero, and nobody can add to someone else's", async () => {
  const { c } = await signUp(srv.base);
  const s = await logSession(c);
  const hist = (await c.get("/api/sessions/history")).body;
  assert.equal(hist.find((r) => r.id === s.id).pulled_away, 0);

  const stranger = await signUp(srv.base);
  assert.equal((await stranger.c.post(`/api/sessions/${s.id}/pulled-away`)).status, 404);
  const still = (await c.get("/api/sessions/history")).body;
  assert.equal(still.find((r) => r.id === s.id).pulled_away, 0, "unchanged");
  assert.equal((await c.post("/api/sessions/00000000-0000-4000-8000-000000000000/pulled-away")).status, 404);
});

test("being pulled away twice marks an unrated session as distracted; a rating still wins", () => {
  const base = { quality: null, source: "timer", planned_minutes: 25, started_at: "2026-12-01T09:00:00Z", ended_at: "2026-12-01T09:25:00Z" };
  assert.equal(qualityLabel({ ...base, pulled_away: 1 }).kind, "finished", "once is a slip");
  const pulled = qualityLabel({ ...base, pulled_away: PULLED_AWAY_BAD });
  assert.deepEqual(pulled, { y: 0, w: IMPLICIT_LABEL_WEIGHT, kind: "pulled-away" });
  assert.equal(qualityLabel({ ...base, source: "manual", planned_minutes: null, pulled_away: 3 }).y, 0, "no plan needed");
  assert.equal(qualityLabel({ ...base, quality: "focused", pulled_away: 5 }).y, 1, "the person's own rating wins");
  assert.equal(qualityLabel({ ...base, source: "manual", planned_minutes: null, pulled_away: 0 }), null, "zero says nothing");
});

test("remembers how far into the session it happened", async () => {
  const { c } = await signUp(srv.base);
  const s = (await c.post("/api/sessions/start", {})).body;
  await pool.query("UPDATE sessions SET started_at = now() - interval '17 minutes 40 seconds' WHERE id = $1", [s.id]);
  await c.post(`/api/sessions/${s.id}/pulled-away`);
  await c.post(`/api/sessions/${s.id}/stop`, {});
  const hist = (await c.get("/api/sessions/history")).body;
  assert.deepEqual(hist.find((r) => r.id === s.id).pulled_minutes, [17]);
});
