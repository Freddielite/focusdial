import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { startServer, signUp, pool } from "./helpers.js";

let srv;
before(async () => (srv = await startServer()));
after(async () => srv.close());

const today = () => new Date().toISOString().slice(0, 10);
const block = (title) => ({ title, start: new Date().toISOString(), minutes: 50, kind: "task" });

test("the first plan of the day stands until it's replaced on purpose", async () => {
  const { c } = await signUp(srv.base);
  assert.equal((await c.put(`/api/day-plans/${today()}`, { blocks: [block("A")] })).body.blocks[0].title, "A");
  assert.equal((await c.put(`/api/day-plans/${today()}`, { blocks: [block("B")] })).body.blocks[0].title, "A");
  assert.equal((await c.put(`/api/day-plans/${today()}`, { blocks: [block("C")], replace: true })).body.blocks[0].title, "C");
  const list = (await c.get("/api/day-plans")).body;
  assert.equal(list.length, 1);
  assert.equal(list[0].day, today());
});

test("pins and the plan don't overwrite each other, and are private", async () => {
  const { c } = await signUp(srv.base);
  const pins = { "deadline:00000000-0000-4000-8000-000000000001": 90 };
  assert.deepEqual((await c.put(`/api/day-plans/${today()}/pins`, { pins })).body.pins, pins);
  const r = (await c.put(`/api/day-plans/${today()}`, { blocks: [block("A")] })).body;
  assert.deepEqual([r.blocks[0].title, r.pins], ["A", pins]);
  const other = await signUp(srv.base);
  assert.deepEqual((await other.c.get("/api/day-plans")).body, []);
});

test("bad plans and pins are refused", async () => {
  const { c } = await signUp(srv.base);
  for (const [path, body] of [
    [`/api/day-plans/2020-01-01`, { blocks: [block("A")] }],
    [`/api/day-plans/${today()}`, { blocks: [] }],
    [`/api/day-plans/${today()}`, { blocks: [{ title: "A", start: "x", minutes: 5 }] }],
    [`/api/day-plans/${today()}/pins`, { pins: { nope: 5 } }],
    [`/api/day-plans/${today()}/pins`, { pins: { "deadline:00000000-0000-4000-8000-000000000001": -5 } }],
  ]) assert.equal((await c.put(path, body)).status, 400, path + JSON.stringify(body));
});

test("+10 min: added to the plan, or counted from now once past it", async () => {
  const { c } = await signUp(srv.base);
  const s = (await c.post("/api/sessions/start", { planned_minutes: 25 })).body;
  let r = (await c.post(`/api/sessions/${s.id}/extend`, { minutes: 10 })).body;
  assert.deepEqual([r.planned_minutes, r.extended_minutes], [35, 10]);
  await pool.query(`UPDATE sessions SET started_at = now() - interval '59 minutes 30 seconds' WHERE id = $1`, [s.id]);
  r = (await c.post(`/api/sessions/${s.id}/extend`, {})).body;
  assert.deepEqual([r.planned_minutes, r.extended_minutes], [70, 45]);
  assert.equal((await (await signUp(srv.base)).c.post(`/api/sessions/${s.id}/extend`, {})).status, 404);
});

test("pause ends the session and remembers what was left; unpause forgets it", async () => {
  const { c } = await signUp(srv.base);
  const s = (await c.post("/api/sessions/start", { planned_minutes: 50 })).body;
  await pool.query(`UPDATE sessions SET started_at = now() - interval '20 minutes 5 seconds' WHERE id = $1`, [s.id]);
  const p = (await c.post(`/api/sessions/${s.id}/pause`, {})).body;
  assert.ok(p.ended_at && p.paused_at);
  assert.deepEqual([p.paused_left, p.planned_minutes], [30, null]);
  assert.equal((await c.get("/api/sessions/running")).body, null);
  assert.equal((await c.post(`/api/sessions/${s.id}/pause`, {})).status, 404, "already ended");
  const h = (await c.get("/api/sessions/history")).body[0];
  assert.equal(h.paused_left, 30);
  assert.equal((await c.post(`/api/sessions/${s.id}/unpause`)).body.paused_at, null);
});

test("history says which task each session was for", async () => {
  const { c } = await signUp(srv.base);
  const task = (await c.post("/api/tasks", { title: "T" })).body;
  const s = (await c.post("/api/sessions/start", { task_id: task.id })).body;
  await c.post(`/api/sessions/${s.id}/stop`, {});
  assert.equal((await c.get("/api/sessions/history")).body[0].task_id, task.id);
});

test("reset and export include plans", async () => {
  const { c } = await signUp(srv.base);
  await c.put(`/api/day-plans/${today()}`, { blocks: [block("A")] });
  assert.equal((await c.get("/api/account/export")).body.day_plans.length, 1);
  await c.post("/api/data/reset", { categories: ["sessions"] });
  assert.deepEqual((await c.get("/api/day-plans")).body, []);
});
