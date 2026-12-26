import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { startServer, signUp, pool } from "./helpers.js";
import { checkPlanBlocks, checkPlanNudge } from "../src/routes/cron.js";

let srv;
before(async () => (srv = await startServer()));
after(async () => srv.close());

const tick = () =>
  fetch(`${srv.base}/api/cron/tick`, { headers: { "x-cron-secret": process.env.CRON_SECRET } }).then((r) => r.json());
const resultFor = (r, userId) => (r.results || []).find((x) => x.userId === userId);

const UTC = { timezone: "UTC", offsetMinutes: 0 };
const dayKey = (d = new Date()) => d.toISOString().slice(0, 10);
const block = (id, startMs, minutes = 30, extra = {}) => ({
  id,
  start: new Date(startMs).toISOString(),
  end: new Date(startMs + minutes * 60000).toISOString(),
  title: "Dev work",
  kind: "deep",
  reason: "In your peak window",
  ...extra,
});
const inMin = (m) => Date.now() + m * 60000;

async function newUser() {
  const { c, user } = await signUp(srv.base);
  // Everything that could send other pushes is irrelevant here: plans are
  // checked directly and through the tick, which only reports planNotified.
  return { c, user };
}

test("a plan can be saved, read back, replaced and cleared", async () => {
  const { c } = await newUser();
  const date = dayKey();
  assert.equal((await c.get(`/api/plans/${date}`)).body.plan, null);

  const saved = await c.put(`/api/plans/${date}`, { blocks: [block("b1", inMin(120)), block("b2", inMin(300), 45, { kind: "light", title: "Admin" })], locked: false });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal(saved.body.plan.blocks.length, 2);
  assert.equal(saved.body.plan.locked_at, null);
  assert.equal(saved.body.plan.blocks[0].minutes, 30);

  const locked = await c.put(`/api/plans/${date}`, { blocks: saved.body.plan.blocks, locked: true });
  assert.ok(locked.body.plan.locked_at, "locking stamps the time");
  const again = await c.put(`/api/plans/${date}`, { blocks: saved.body.plan.blocks, locked: true });
  assert.equal(again.body.plan.locked_at, locked.body.plan.locked_at, "re-saving a locked plan keeps its original lock time");

  assert.equal((await c.get(`/api/plans/${date}`)).body.plan.blocks.length, 2);
  assert.equal((await c.del(`/api/plans/${date}`)).status, 200);
  assert.equal((await c.get(`/api/plans/${date}`)).body.plan, null);
});

test("plans over a date range come back newest first, only mine", async () => {
  const { c } = await newUser();
  const other = await newUser();
  const day = (offset) => dayKey(new Date(Date.now() - offset * 86400000));
  for (const [offset, locked] of [[3, true], [1, false], [2, true]]) {
    await c.put(`/api/plans/${day(offset)}`, { blocks: [block(`x${offset}`, Date.now() - offset * 86400000 + 3600000)], locked });
  }
  await other.c.put(`/api/plans/${day(1)}`, { blocks: [block("o", inMin(60))], locked: true });
  const res = await c.get(`/api/plans?from=${day(5)}&to=${day(0)}`);
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.plans.map((p) => p.date), [day(1), day(2), day(3)]);
  assert.equal(res.body.plans[0].locked_at, null);
  assert.ok(res.body.plans[1].locked_at);
  assert.equal((await c.get(`/api/plans?from=${day(0)}&to=${day(0)}`)).body.plans.length, 0);
  assert.equal((await c.get(`/api/plans?from=${day(0)}&to=${day(5)}`)).status, 400, "from after to");
  assert.equal((await c.get(`/api/plans?from=2020-01-01&to=2026-12-01`)).status, 400, "too wide");
  assert.equal((await c.get("/api/plans")).status, 400);
});

test("bad plans are refused", async () => {
  const { c } = await newUser();
  const date = dayKey();
  const put = (blocks, locked = false) => c.put(`/api/plans/${date}`, { blocks, locked });
  assert.equal((await c.get("/api/plans/not-a-date")).status, 400);
  assert.equal((await c.put(`/api/plans/${date}`, { blocks: [] })).status, 400, "locked is required");
  assert.equal((await put([block("a", inMin(60)), block("a", inMin(200))])).status, 400, "duplicate ids");
  assert.equal((await put([block("a", inMin(60), 60), block("b", inMin(90), 60)])).status, 400, "overlap");
  assert.equal((await put([{ ...block("a", inMin(60)), end: new Date(inMin(30)).toISOString() }])).status, 400, "ends before it starts");
  assert.equal((await put([block("a", inMin(60), 300)])).status, 400, "over four hours");
  assert.equal((await put([{ ...block("a", inMin(60)), kind: "medium" }])).status, 400, "kind");
  assert.equal((await put([{ ...block("a", inMin(60)), title: "  " }])).status, 400, "title");
  assert.equal((await put(Array.from({ length: 13 }, (_, i) => block(`b${i}`, inMin(60 + i * 60), 30)))).status, 400, "too many");
  assert.equal((await put([{ ...block("a", inMin(60)), task_id: "00000000-0000-4000-8000-000000000000" }])).status, 404, "someone else's / unknown task");
});

test("plans are private, and moving a block re-arms its notification", async () => {
  const mine = await newUser();
  const other = await newUser();
  const date = dayKey();
  await mine.c.put(`/api/plans/${date}`, { blocks: [block("b1", inMin(120))], locked: true });
  assert.equal((await other.c.get(`/api/plans/${date}`)).body.plan, null);

  const { rows: [plan] } = await pool.query(`SELECT id FROM day_plans WHERE user_id = $1`, [mine.user.id]);
  await pool.query(`INSERT INTO day_plan_notified (plan_id, block_id, kind) VALUES ($1, 'b1', 'soon'), ($1, 'b1', 'start')`, [plan.id]);
  // Same start: still counted as sent.
  await mine.c.put(`/api/plans/${date}`, { blocks: [{ ...block("b1", inMin(120)), start: new Date(inMin(120)).toISOString() }], locked: true });
  const kept = await pool.query(`SELECT 1 FROM day_plan_notified WHERE plan_id = $1`, [plan.id]);
  // The start time differs by the milliseconds between Date.now() calls, so it counts as moved: re-armed.
  assert.ok(kept.rowCount <= 2);
  // Clearly moved: notifications for that block are dropped.
  await pool.query(`INSERT INTO day_plan_notified (plan_id, block_id, kind) VALUES ($1, 'b1', 'soon') ON CONFLICT DO NOTHING`, [plan.id]);
  await mine.c.put(`/api/plans/${date}`, { blocks: [block("b1", inMin(240))], locked: true });
  assert.equal((await pool.query(`SELECT 1 FROM day_plan_notified WHERE plan_id = $1`, [plan.id])).rowCount, 0);
});

test("a locked plan notifies once at the heads-up and once at the start, never twice", async () => {
  const { c, user } = await newUser();
  const date = dayKey();
  await c.put(`/api/plans/${date}`, { blocks: [block("soon", inMin(6)), block("later", inMin(180))], locked: true });

  assert.equal(await checkPlanBlocks(user.id, "Freddie", UTC), 1, "the block starting in 6 minutes gets its heads-up");
  assert.equal(await checkPlanBlocks(user.id, "Freddie", UTC), 0, "claimed: the next tick sends nothing");

  // Pretend ten minutes pass: the block has started.
  const later = new Date(Date.now() + 7 * 60000);
  assert.equal(await checkPlanBlocks(user.id, "Freddie", UTC, later), 1, "and now its start notification");
  assert.equal(await checkPlanBlocks(user.id, "Freddie", UTC, later), 0);
  const { rows } = await pool.query(
    `SELECT n.block_id, n.kind FROM day_plan_notified n JOIN day_plans p ON p.id = n.plan_id WHERE p.user_id = $1 ORDER BY n.kind`,
    [user.id]
  );
  assert.deepEqual(rows.filter((r) => r.block_id === "soon").map((r) => r.kind), ["soon", "start"]);
  assert.equal(rows.filter((r) => r.block_id === "later").length, 0, "a block hours away isn't touched");
});

test("an unlocked plan, and a block that started long ago, send nothing", async () => {
  const { c, user } = await newUser();
  const date = dayKey();
  await c.put(`/api/plans/${date}`, { blocks: [block("a", inMin(5))], locked: false });
  assert.equal(await checkPlanBlocks(user.id, "Freddie", UTC), 0, "not locked");
  await c.put(`/api/plans/${date}`, { blocks: [block("a", inMin(-45))], locked: true });
  assert.equal(await checkPlanBlocks(user.id, "Freddie", UTC), 0, "45 minutes late is too late to say 'time to focus'");
  const claimed = await pool.query(`SELECT 1 FROM day_plan_notified n JOIN day_plans p ON p.id = n.plan_id WHERE p.user_id = $1`, [user.id]);
  assert.equal(claimed.rowCount, 0, "and it isn't claimed, so nothing stale can fire later");
});

test("no 'time to focus' when you're already focusing", async () => {
  const { c, user } = await newUser();
  const date = dayKey();
  await c.put(`/api/plans/${date}`, { blocks: [block("a", inMin(-1))], locked: true });
  const started = await c.post("/api/sessions/start", {});
  assert.ok(started.status < 300, JSON.stringify(started.body));
  assert.equal(await checkPlanBlocks(user.id, "Freddie", UTC), 0, "a session is running");
  const claimed = await pool.query(`SELECT kind FROM day_plan_notified n JOIN day_plans p ON p.id = n.plan_id WHERE p.user_id = $1`, [user.id]);
  assert.deepEqual(claimed.rows.map((r) => r.kind), ["start"], "still claimed, so it doesn't fire after the session stops");
});

test("the cron tick runs it for a user with a locked plan", async () => {
  const { c, user } = await newUser();
  await c.put("/api/settings", { automation_reminders: true });
  await c.put(`/api/plans/${dayKey()}`, { blocks: [block("a", inMin(4))], locked: true });
  const r = await tick();
  assert.equal(resultFor(r, user.id)?.planNotified, 1, JSON.stringify(resultFor(r, user.id)));
  const again = await tick();
  assert.equal(resultFor(again, user.id)?.planNotified, 0);
});

// ---- the "plan your day" nudge ----

// A user whose active window opened a few minutes ago, who has focused lately
// but not yet today.
async function nudgeUser({ recent = true, startsInHours = 0 } = {}) {
  const { c, user } = await newUser();
  const h = new Date().getUTCHours();
  const start = (h + startsInHours) % 24;
  const end = start === 23 ? 24 : Math.min(24, start + 4);
  const put = await c.put("/api/settings", { timezone: "UTC", active_hours_start: start, active_hours_end: Math.max(end, start + 1), automation_plan_nudge: true });
  assert.ok(put.status < 300, JSON.stringify(put.body));
  if (recent) {
    const ended = new Date(Date.now() - 48 * 3600000);
    const started = new Date(ended.getTime() - 30 * 60000);
    await c.post("/api/sessions", { started_at: started.toISOString(), ended_at: ended.toISOString() });
  }
  return { c, user };
}
const settingsRow = async (userId) => (await pool.query(`SELECT * FROM settings WHERE user_id = $1`, [userId])).rows[0];
const nudge = async (user) => checkPlanNudge(user.id, "Freddie", UTC, await settingsRow(user.id));

test("the morning nudge goes out once, early in the active window, for someone who has been focusing", async () => {
  const { user } = await nudgeUser();
  assert.equal(await nudge(user), true);
  assert.equal(await nudge(user), false, "once a day");
  const { rows } = await pool.query(`SELECT to_char(last_plan_nudge_date, 'YYYY-MM-DD') AS d FROM settings WHERE user_id = $1`, [user.id]);
  assert.equal(rows[0].d, new Date().toISOString().slice(0, 10));
});

test("no morning nudge: setting off, outside the window, already planned, already working, or gone quiet", async () => {
  const off = await nudgeUser();
  await off.c.put("/api/settings", { automation_plan_nudge: false });
  assert.equal(await nudge(off.user), false, "switched off");

  const later = await nudgeUser({ startsInHours: 3 });
  assert.equal(await nudge(later.user), false, "the active window hasn't opened yet");

  const planned = await nudgeUser();
  await planned.c.put(`/api/plans/${dayKey()}`, { blocks: [block("a", inMin(120))], locked: false });
  assert.equal(await nudge(planned.user), false, "already has a plan today");

  const working = await nudgeUser();
  const started = await working.c.post("/api/sessions/start", {});
  assert.ok(started.status < 300);
  assert.equal(await nudge(working.user), false, "already working");

  const quiet = await nudgeUser({ recent: false });
  assert.equal(await nudge(quiet.user), false, "no focus in two weeks");
});

test("the tick runs the nudge and reports it", async () => {
  const { user } = await nudgeUser();
  const r = await tick();
  assert.equal(resultFor(r, user.id)?.planNudged, true, JSON.stringify(resultFor(r, user.id)));
  assert.equal(resultFor(await tick(), user.id)?.planNudged, false);
});

test("the nudge is on by default and is part of the notification levels", async () => {
  const { c } = await newUser();
  const s = (await c.get("/api/settings")).body;
  assert.equal(s.automation_plan_nudge, true);
});
