// The Week map's server side: a week of calendar, and "plan fewer sessions then".
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { startServer, signUp, pool } from "./helpers.js";
import { fetchBusyBlocks } from "../src/lib/google.js";
import { step } from "../src/lib/brain.js";

let srv;
before(async () => {
  srv = await startServer();
});
after(() => srv.close());

test("a week of calendar: only sensible stretches, and calm without a calendar", async () => {
  const { c } = await signUp(srv.base);
  const url = (from, to) => `/api/calendar/week-busy?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;
  const day = (n) => new Date(Date.now() + n * 86400000).toISOString();
  const ok = await c.get(url(day(-3), day(4)));
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.body, { connected: false, blocks: [] });
  for (const bad of [url(day(0), day(-1)), url(day(0), day(9)), url(day(-300), day(-293)), url("x", day(1)), "/api/calendar/week-busy"]) assert.equal((await c.get(bad)).status, 400, bad);
  assert.equal((await fetch(srv.base + url(day(-3), day(4)))).status, 401);
});

test("events: all-day, cancelled and the app's own are left out", async () => {
  const { user } = await signUp(srv.base);
  await pool.query(`INSERT INTO google_account (user_id, calendar_id) VALUES ($1, 'work')`, [user.id]);
  let asked;
  const t = { dateTime: "2026-12-15T09:00:00Z" };
  const items = [
    { id: "a", summary: "Call", start: t, end: { dateTime: "2026-12-15T10:00:00Z" } },
    { id: "b", start: t, end: t },
    { id: "c", summary: "Holiday", start: { date: "2026-12-15" }, end: { date: "2026-12-16" } },
    { id: "d", summary: "Off", status: "cancelled", start: t, end: t },
  ];
  const client = { request: async (o) => ((asked = o), { data: { items } }) };
  const got = await fetchBusyBlocks(user.id, client, new Date("2026-12-14T00:00:00Z"), new Date("2026-12-21T00:00:00Z"));
  assert.deepEqual(got.map((e) => e.title), ["Call", "Busy"]);
  assert.match(String(asked.url), /calendars\/work\/events/);
  assert.equal(asked.params.timeMin, "2026-12-14T00:00:00.000Z");
  assert.equal(asked.params.timeMax, "2026-12-21T00:00:00.000Z");
});

test("plan fewer afternoon sessions: the brain does, until it's undone", async () => {
  const { c, user } = await signUp(srv.base);
  await c.put("/api/settings", { timezone: "Africa/Lagos", active_hours_start: 8, active_hours_end: 21, daily_focus_goal_seconds: 14400, brain_enabled: true });
  const at = (d, h) => new Date(Date.UTC(2026, 11, d, h - 1));
  for (let d = 1; d <= 30; d++)
    for (const h of [10, 15]) await pool.query(`INSERT INTO sessions (user_id, started_at, ended_at, source) VALUES ($1, $2, $3, 'timer')`, [user.id, at(14 - d, h), at(14 - d, h + 1)]);
  const afternoon = async () => {
    await pool.query(`DELETE FROM day_plans WHERE user_id = $1`, [user.id]);
    const settings = (await pool.query(`SELECT s.*, u.display_name FROM settings s JOIN users u ON u.id = s.user_id WHERE s.user_id = $1`, [user.id])).rows[0];
    const { brain } = await step(user.id, settings, { now: at(14, 9), source: "app" });
    assert.ok(brain.blocks.length >= 2);
    return brain.blocks.map((b) => new Date(b.start).getUTCHours() + 1).filter((h) => h >= 12 && h < 17).length;
  };
  assert.ok((await afternoon()) > 0);
  for (const signature of [null, "x", "12-99", "12"]) assert.equal((await c.post("/api/learning/corrections", { key: "avoidHours", signature })).status, 400);
  assert.equal((await c.post("/api/learning/corrections", { key: "avoidHours", signature: "12-17" })).status, 200);
  assert.equal(await afternoon(), 0);
  assert.equal((await c.del("/api/learning/corrections/avoidHours")).status, 200);
  assert.ok((await afternoon()) > 0);
});
