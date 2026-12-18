import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { startServer, signUp, pool } from "./helpers.js";
import { nextOccurrenceLocal, shiftToLocal } from "../src/lib/time.js";

let srv;
before(async () => (srv = await startServer()));
after(async () => srv.close());

const tick = () => fetch(`${srv.base}/api/cron/tick`, { headers: { "x-cron-secret": process.env.CRON_SECRET } }).then((r) => r.json());

test("cron rejects a wrong secret", async () => {
  const res = await fetch(`${srv.base}/api/cron/tick`, { headers: { "x-cron-secret": "nope" } });
  assert.equal(res.status, 401);
});

test("an overdue deadline is classified overdue (was: 'unknown' forever)", async () => {
  const { c } = await signUp(srv.base);
  const d = (await c.post("/api/deadlines", { title: "Long overdue", due_date: "2026-01-01", estimated_hours: 10 })).body;
  await tick();
  const { rows } = await pool.query(`SELECT last_notified_status FROM deadlines WHERE id = $1`, [d.id]);
  assert.equal(rows[0].last_notified_status, "overdue");
});

test("overlapping ticks fire a due reminder once", async () => {
  const { c, user } = await signUp(srv.base);
  await c.post("/api/reminders", { title: "Once only", remind_at: new Date(Date.now() - 60_000).toISOString() });
  const results = await Promise.all([tick(), tick(), tick()]);
  const fired = results
    .flatMap((r) => r.results || [])
    .filter((r) => r.userId === user.id)
    .reduce((n, r) => n + (r.remindersFired || 0), 0);
  assert.equal(fired, 1);
});

test("a recurring reminder catches up past now() instead of bursting", async () => {
  const { c } = await signUp(srv.base);
  const r = (await c.post("/api/reminders", { title: "Daily", remind_at: new Date(Date.now() - 5 * 86400_000).toISOString(), recurrence: "daily" })).body;
  await tick();
  const { rows } = await pool.query(`SELECT remind_at FROM reminders WHERE id = $1`, [r.id]);
  assert.ok(new Date(rows[0].remind_at) > new Date());
  const second = await tick();
  assert.ok(second.ok);
});

test("a daily 9am reminder stays at 9am local across a DST change", () => {
  const tz = { timezone: "America/New_York" };
  let d = new Date("2026-10-30T13:00:00Z"); // 9:00 EDT
  for (let i = 0; i < 4; i++) {
    d = nextOccurrenceLocal(d, "daily", tz);
    assert.equal(shiftToLocal(d, tz).getUTCHours(), 9, d.toISOString());
  }
  const lagos = { timezone: "Africa/Lagos" };
  const m = nextOccurrenceLocal(new Date("2026-01-31T08:00:00Z"), "monthly", lagos);
  assert.equal(shiftToLocal(m, lagos).getUTCHours(), 9);
});

test("planned_minutes is stored on start, validated, and editable", async () => {
  const { c } = await signUp(srv.base);
  const bad = await c.post("/api/sessions/start", { planned_minutes: 0 });
  assert.equal(bad.status, 400);
  const started = await c.post("/api/sessions/start", { planned_minutes: 50 });
  assert.equal(started.status, 201, JSON.stringify(started.body));
  assert.equal(started.body.planned_minutes, 50);
  const patched = await c.patch(`/api/sessions/${started.body.id}`, { planned_minutes: 90 });
  assert.equal(patched.body.planned_minutes, 90);
  const cleared = await c.patch(`/api/sessions/${started.body.id}`, { planned_minutes: null });
  assert.equal(cleared.body.planned_minutes, null);
});

test("deadline pace is judged against shared capacity across deadlines", async () => {
  const { c } = await signUp(srv.base);
  // ~2h/day of history over the last 30 days.
  for (let d = 1; d <= 30; d++) {
    const start = new Date(Date.now() - d * 24 * 3600 * 1000);
    start.setUTCHours(9, 0, 0, 0);
    await c.post("/api/sessions", { started_at: start.toISOString(), ended_at: new Date(start.getTime() + 2 * 3600 * 1000).toISOString() });
  }
  const iso = (days) => new Date(Date.now() + days * 24 * 3600 * 1000).toISOString().slice(0, 10);
  // Each alone is ~1.4-1.6h/day (on track); together the second needs ~3h/day.
  await c.post("/api/deadlines", { title: "First", due_date: iso(5), estimated_hours: 8 });
  const second = (await c.post("/api/deadlines", { title: "Second", due_date: iso(10), estimated_hours: 16 })).body;
  await tick();
  const { rows } = await pool.query("SELECT last_notified_status FROM deadlines WHERE id = $1", [second.id]);
  assert.ok(["tight", "behind"].includes(rows[0].last_notified_status), rows[0].last_notified_status);
});
