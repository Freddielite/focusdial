import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { startServer, signUp, pool, middayZone, hourIn } from "./helpers.js";

let srv;
before(async () => (srv = await startServer()));
after(async () => srv.close());

const tick = () =>
  fetch(`${srv.base}/api/cron/tick`, { headers: { "x-cron-secret": process.env.CRON_SECRET } }).then((r) => r.json());
const resultFor = (r, userId) => (r.results || []).find((x) => x.userId === userId);

// Active all day, in a zone where it's about midday right now (see
// middayZone: the idle clock starts when the active window opens, so UTC
// midnight made these fail in the first 30 minutes of the UTC day), with a
// short threshold; every other automation that could interfere is switched off.
const TZ = middayZone();
async function idleUser() {
  const { c, user } = await signUp(srv.base);
  const put = await c.put("/api/settings", {
    timezone: TZ,
    automation_idle_nudge: true,
    idle_nudge_minutes: 30,
    active_hours_start: 0,
    active_hours_end: 24,
  });
  assert.equal(put.status, 200, JSON.stringify(put.body));
  return { c, user };
}

async function logSession(c, minutesAgoEnded, lengthMinutes = 25) {
  const ended = new Date(Date.now() - minutesAgoEnded * 60000);
  const started = new Date(ended.getTime() - lengthMinutes * 60000);
  const res = await c.post("/api/sessions", { started_at: started.toISOString(), ended_at: ended.toISOString() });
  assert.ok(res.status < 300, JSON.stringify(res.body));
}

test("idle nudge fires once per idle stretch, and again after new activity", async () => {
  const { c, user } = await idleUser();
  await logSession(c, 120);
  assert.equal(resultFor(await tick(), user.id).idleNudged, true);
  assert.equal(resultFor(await tick(), user.id).idleNudged, false, "second tick in the same stretch stays quiet");

  await pool.query(`UPDATE settings SET last_idle_nudge_at = now() - interval '2 hours' WHERE user_id = $1`, [user.id]);
  await logSession(c, 45); // a newer session ended after that nudge -> a new stretch
  assert.equal(resultFor(await tick(), user.id).idleNudged, true);
});

test("idle nudge stays quiet while a session is running, or below the threshold", async () => {
  const { c, user } = await idleUser();
  await logSession(c, 10);
  assert.equal(resultFor(await tick(), user.id).idleNudged, false, "only 10m idle");

  await c.post("/api/sessions/start", { tag_id: null });
  await pool.query(`UPDATE sessions SET ended_at = ended_at - interval '3 hours', started_at = started_at - interval '3 hours' WHERE user_id = $1 AND ended_at IS NOT NULL`, [user.id]);
  assert.equal(resultFor(await tick(), user.id).idleNudged, false, "timer running");
});

test("idle nudge respects active hours and the off switch", async () => {
  const { c, user } = await idleUser();
  await logSession(c, 240);
  const hourNow = hourIn(TZ);
  // A one-hour window that doesn't contain the current local hour.
  const start = (hourNow + 2) % 23;
  await c.put("/api/settings", { active_hours_start: start, active_hours_end: start + 1 });
  assert.equal(resultFor(await tick(), user.id).idleNudged, false, "outside active hours");

  await c.put("/api/settings", { active_hours_start: 0, active_hours_end: 24, automation_idle_nudge: false });
  assert.equal(resultFor(await tick(), user.id).idleNudged, false, "turned off");
});

test("idle nudge settings are validated", async () => {
  const { c } = await signUp(srv.base);
  assert.equal((await c.put("/api/settings", { idle_nudge_minutes: 5 })).status, 400);
  assert.equal((await c.put("/api/settings", { idle_nudge_minutes: 90.5 })).status, 400);
  assert.equal((await c.put("/api/settings", { active_hours_start: 10 })).status, 400, "pair required");
  assert.equal((await c.put("/api/settings", { active_hours_start: 18, active_hours_end: 9 })).status, 400);
  const ok = await c.put("/api/settings", { idle_nudge_minutes: 120, active_hours_start: 8, active_hours_end: 22 });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.idle_nudge_minutes, 120);
  assert.equal(ok.body.active_hours_end, 22);
});

test("auto risk reminders are deduped while pending and for a cooldown after", async () => {
  const { c, user } = await signUp(srv.base);
  const budget = (await c.post("/api/budgets", { name: "Deep work", weekly_target_hours: 10 })).body;
  const payload = {
    title: '"Deep work" budget is behind this week',
    remind_at: new Date().toISOString(),
    auto_source_type: "budget_risk",
    auto_source_id: budget.id,
  };
  const first = await c.post("/api/reminders", payload);
  assert.equal(first.status, 201);
  const again = await c.post("/api/reminders", payload);
  assert.equal(again.status, 200);
  assert.equal(again.body.deduped, true);

  await c.post(`/api/reminders/${first.body.id}/dismiss`);
  const afterDismiss = await c.post("/api/reminders", payload);
  assert.equal(afterDismiss.body.deduped, true, "dismissed one still counts for the week");

  await pool.query(`UPDATE reminders SET created_at = now() - interval '7 days' WHERE user_id = $1`, [user.id]);
  const nextWeek = await c.post("/api/reminders", payload);
  assert.equal(nextWeek.status, 201);

  const plain = await c.post("/api/reminders", { title: "Call mum", remind_at: new Date().toISOString() });
  const plain2 = await c.post("/api/reminders", { title: "Call mum", remind_at: new Date().toISOString() });
  assert.equal(plain.status, 201);
  assert.equal(plain2.status, 201, "manual reminders are never deduped");
});
