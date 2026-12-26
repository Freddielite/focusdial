// Adaptive learning, end to end against real Postgres: model refits after
// session changes, the reactions API, corrections, the learned nudge
// timing, reset and export. The pure maths is covered by
// frontend/test/learning.test.js.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { startServer, signUp, pool } from "./helpers.js";
import { flushRetrains } from "../src/lib/modelTraining.js";
import { settlePredictions } from "../src/lib/predictions.js";
import { checkHabitNudge, checkQualityModelTraining, _setNudgeRngForTests } from "../src/routes/cron.js";

let srv;
before(async () => (srv = await startServer()));
after(async () => {
  _setNudgeRngForTests(null);
  await srv.close();
});

function lcg(seed) {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

// 30 days of a New York morning person: 9am sessions rated focused and
// finished, 9pm ones distracted and stopped early.
async function seedHistory(userId) {
  const r = lcg(3);
  for (let d = 30; d >= 1; d--) {
    for (const [hourUtc, good] of [
      [14, true], // 9am New York
      [2, false], // 9pm New York (next UTC day)
    ]) {
      const start = new Date(Date.UTC(2026, 11, 18 - d, hourUtc, Math.floor(r() * 20)));
      const minutes = good ? 50 : 15;
      await pool.query(
        `INSERT INTO sessions (user_id, started_at, ended_at, source, quality, planned_minutes) VALUES ($1, $2, $3, 'timer', $4, 50)`,
        [userId, start, new Date(start.getTime() + minutes * 60000), good ? "focused" : "distracted"]
      );
    }
  }
}

test("models refit after a session changes, in the user's time zone", async () => {
  const { c, user } = await signUp(srv.base);
  assert.equal((await c.put("/api/settings", { timezone: "America/New_York" })).status, 200);
  await seedHistory(user.id);

  let res = await c.get("/api/quality-model");
  assert.equal(res.body.model, null, "nothing trained yet");

  // Rating a session is a change the models learn from.
  const { rows } = await pool.query(`SELECT id FROM sessions WHERE user_id = $1 LIMIT 1`, [user.id]);
  assert.equal((await c.post(`/api/sessions/${rows[0].id}/quality`, { quality: "focused" })).status, 200);
  await flushRetrains();

  res = await c.get("/api/quality-model");
  assert.equal(res.body.model.version, "quality-3");
  assert.equal(res.body.completionModel.version, "completion-2");
  assert.ok(res.body.model.confidence > 0 && res.body.model.confidence < 1);
  assert.ok(res.body.model.ratings >= 60);
});

test("an old-version model is hidden and replaced by the cron fallback", async () => {
  const { c, user } = await signUp(srv.base);
  await c.put("/api/settings", { timezone: "America/New_York" });
  await seedHistory(user.id);
  await pool.query(`INSERT INTO quality_models (user_id, model, trained_at) VALUES ($1, $2, now())`, [
    user.id,
    JSON.stringify({ weights: [0, 0, 0, 0, 0, 0, 0, 0, 0], mean: [], std: [], featureNames: [] }),
  ]);
  assert.equal((await c.get("/api/quality-model")).body.model, null, "a UTC-trained quality-1 model isn't served");
  assert.equal(await checkQualityModelTraining(user.id, { timezone: "America/New_York" }), true);
  assert.equal((await c.get("/api/quality-model")).body.model.version, "quality-3");
  assert.equal(await checkQualityModelTraining(user.id, { timezone: "America/New_York" }), false, "fresh and current: nothing to do");
});

const scores = (o) => ({ urgency: 0.2, effortFit: 0.5, categoryBalance: 0.5, staleness: 0.2, energyFit: 0.5, predictedQuality: 0.5, peakFit: 0.5, ...o });

test("Next up reactions update this person's weights", async () => {
  const { c } = await signUp(srv.base);
  let res = await c.get("/api/learning");
  assert.equal(res.status, 200);
  assert.equal(res.body.nextup.picks, 0);

  for (let i = 0; i < 6; i++) {
    res = await c.post("/api/learning/events", {
      kind: "nextup_pick",
      chosen: scores({ staleness: 1 }),
      others: [scores({ urgency: 1 }), scores({ urgency: 0.8 })],
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));
  }
  res = await c.post("/api/learning/events", { kind: "nextup_skip", skipped: scores({ urgency: 1 }), next: scores({ staleness: 0.9 }) });
  assert.equal(res.status, 200);

  res = await c.get("/api/learning");
  assert.equal(res.body.nextup.picks, 6);
  assert.equal(res.body.nextup.skips, 1);
  assert.ok(res.body.nextup.theta.staleness > 0.2, `staleness ${res.body.nextup.theta.staleness}`);
  assert.ok(res.body.nextup.theta.urgency < 0, `urgency ${res.body.nextup.theta.urgency}`);
});

test("bad reactions are refused and change nothing", async () => {
  const { c } = await signUp(srv.base);
  for (const body of [
    { kind: "nope" },
    { kind: "nextup_pick", chosen: scores(), others: [] },
    { kind: "nextup_pick", chosen: { urgency: 99 }, others: [scores()] },
    { kind: "nextup_pick", chosen: scores(), others: Array(5).fill(scores()) },
    { kind: "nextup_skip", skipped: scores() },
  ]) {
    assert.equal((await c.post("/api/learning/events", body)).status, 400, JSON.stringify(body));
  }
  assert.equal((await c.get("/api/learning")).body.nextup.picks, 0);
});

test("corrections are stored, listed and undone", async () => {
  const { c } = await signUp(srv.base);
  let res = await c.post("/api/learning/corrections", { key: "peakWindow", signature: "9-11" });
  assert.equal(res.status, 200);
  assert.equal(res.body.corrections.peakWindow.signature, "9-11");
  res = await c.post("/api/learning/corrections", { key: "sweetSpot", signature: "50" });
  assert.deepEqual(Object.keys(res.body.corrections).sort(), ["peakWindow", "sweetSpot"]);
  res = await c.del("/api/learning/corrections/peakWindow");
  assert.equal(res.status, 200);
  assert.deepEqual(Object.keys(res.body.corrections), ["sweetSpot"]);
  assert.equal((await c.post("/api/learning/corrections", { key: "dropTables" })).status, 400);
  assert.equal((await c.del("/api/learning/corrections/dropTables")).status, 404);
});

test("one user's learning never reaches another", async () => {
  const a = await signUp(srv.base);
  const b = await signUp(srv.base);
  await a.c.post("/api/learning/corrections", { key: "peakWindow", signature: "9-11" });
  await a.c.post("/api/learning/events", { kind: "nextup_pick", chosen: scores({ staleness: 1 }), others: [scores()] });
  const res = await b.c.get("/api/learning");
  assert.deepEqual(res.body.corrections, {});
  assert.equal(res.body.nextup.picks, 0);
});

test("reset of sessions forgets what was learned; export includes it", async () => {
  const { c, user } = await signUp(srv.base);
  await c.put("/api/settings", { timezone: "America/New_York" });
  await seedHistory(user.id);
  await checkQualityModelTraining(user.id, { timezone: "America/New_York" });
  await c.post("/api/learning/corrections", { key: "sweetSpot", signature: "50" });

  const exp = await c.get("/api/account/export");
  assert.equal(exp.status, 200);
  assert.equal(exp.body.learned_models.model.version, "quality-3");
  assert.ok(exp.body.learned_preferences.corrections.sweetSpot);
  assert.equal(exp.body.learning_events[0].kind, "correction");

  assert.equal((await c.post("/api/data/reset", { categories: ["sessions"] })).status, 200);
  assert.equal((await c.get("/api/quality-model")).body.model, null);
  assert.deepEqual((await c.get("/api/learning")).body.corrections, {});
});

// ---- predictions that get checked ----------------------------------------
test("a prediction is saved as a session starts, never changed, and scored by what happens", async () => {
  const { c, user } = await signUp(srv.base);
  await c.put("/api/settings", { timezone: "America/New_York" });
  await seedHistory(user.id);
  await checkQualityModelTraining(user.id, { timezone: "America/New_York" });

  let res = await c.get("/api/quality-model");
  assert.notEqual(res.body.model.kind, "usual", "mornings really are better here");
  assert.ok(res.body.model.check.right > res.body.model.check.usualRight);
  assert.deepEqual([res.body.score.focus.n, res.body.score.finish.n], [0, 0], "nothing predicted yet");

  const start = await c.post("/api/sessions/start", { planned_minutes: 50 });
  assert.equal(start.status, 201);
  await settlePredictions();
  const saved = async () => (await pool.query(`SELECT * FROM session_predictions WHERE session_id = $1`, [start.body.id])).rows[0];
  const before = await saved();
  assert.ok(before.p_focus > 0 && before.p_focus < 1);
  assert.ok(before.p_finish > 0 && before.p_finish < 1);
  assert.equal(before.planned_minutes, 50);
  assert.equal((await c.get("/api/quality-model")).body.score.focus.n, 0, "a running session has no result");

  await pool.query(`UPDATE sessions SET started_at = started_at - interval '10 minutes' WHERE id = $1`, [start.body.id]);
  await c.post(`/api/sessions/${start.body.id}/stop`);
  res = await c.get("/api/quality-model");
  assert.equal(res.body.score.focus.n, 0, "unrated: nobody can say");
  assert.equal(res.body.score.finish.n, 1);
  assert.equal(res.body.score.finish.calls[0].happened, false, "stopped long before 50 minutes");

  await c.post(`/api/sessions/${start.body.id}/quality`, { quality: "focused" });
  await flushRetrains();
  const first = (await c.get("/api/quality-model")).body.score.focus;
  await c.post(`/api/sessions/${start.body.id}/quality`, { quality: "distracted" });
  await flushRetrains();
  const second = (await c.get("/api/quality-model")).body.score.focus;
  assert.equal(first.n, 1);
  assert.equal(first.right + second.right, 1, "changing the rating changes the score");
  assert.deepEqual(await saved(), before, "but not the prediction");

  const exp = await c.get("/api/account/export");
  assert.equal(exp.body.session_predictions.length, 1);
  await c.del(`/api/sessions/${start.body.id}`);
  assert.equal(await saved(), undefined, "goes with its session");
});

test("a paused session counts neither way, and other people's predictions stay theirs", async () => {
  const a = await signUp(srv.base);
  const b = await signUp(srv.base);
  await seedHistory(a.user.id);
  await checkQualityModelTraining(a.user.id, { timezone: "UTC" });
  const start = await a.c.post("/api/sessions/start", { planned_minutes: 25 });
  await settlePredictions();
  await pool.query(`UPDATE sessions SET started_at = started_at - interval '10 minutes' WHERE id = $1`, [start.body.id]);
  await a.c.post(`/api/sessions/${start.body.id}/pause`);
  assert.equal((await a.c.get("/api/quality-model")).body.score.finish.n, 0);
  await pool.query(`UPDATE sessions SET quality = 'focused' WHERE id = $1`, [start.body.id]);
  assert.equal((await a.c.get("/api/quality-model")).body.score.focus.n, 1);
  assert.equal((await b.c.get("/api/quality-model")).body.score.focus.n, 0);
});

test("with no model yet, starting a session works and predicts nothing", async () => {
  const { c, user } = await signUp(srv.base);
  assert.equal((await c.post("/api/sessions/start", { planned_minutes: 25 })).status, 201);
  await settlePredictions();
  assert.equal((await pool.query(`SELECT 1 FROM session_predictions WHERE user_id = $1`, [user.id])).rowCount, 0);
});

test("the account export survives a part it can't read, and names it", async () => {
  const { c, user } = await signUp(srv.base);
  await seedHistory(user.id);
  assert.equal((await c.get("/api/account/export")).body.not_included, undefined);
  await pool.query(`ALTER TABLE learning_events RENAME TO learning_events_away`);
  try {
    const exp = await c.get("/api/account/export");
    assert.equal(exp.status, 200);
    assert.equal(exp.body.sessions.length, 60);
    assert.deepEqual(exp.body.not_included, [{ part: "learning_events", code: "42P01" }]);
  } finally {
    await pool.query(`ALTER TABLE learning_events_away RENAME TO learning_events`);
  }
});

// ---- learned nudge timing ----------------------------------------------
const UTC = { timezone: "UTC", offsetMinutes: 0 };
const TUESDAY = new Date("2026-12-15T19:05:00Z");
const PAST_TUESDAYS = ["2026-12-08", "2026-12-01", "2026-11-24", "2026-11-17"];
// Eight earlier Tuesdays: the model only starts holding nudges back once
// six have a known outcome (nudgeBandit.js EXPLORE_UNTIL).
const OLDER_TUESDAYS = ["2026-11-10", "2026-11-03", "2026-10-27", "2026-10-20", "2026-10-13", "2026-10-06", "2026-09-29", "2026-09-22"];

async function nudgeUser({ answeredBefore }) {
  const { c, user } = await signUp(srv.base);
  await c.put("/api/settings", { timezone: "UTC", active_hours_start: 0, active_hours_end: 24, automation_idle_nudge: false });
  // The usual time: Tuesdays at 19:00.
  for (const d of PAST_TUESDAYS) {
    const s = new Date(`${d}T19:10:00Z`);
    await pool.query(`INSERT INTO sessions (user_id, started_at, ended_at, source) VALUES ($1, $2, $3, 'manual')`, [user.id, s, new Date(s.getTime() + 25 * 60000)]);
  }
  // Earlier start nudges in that slot, delivered, answered or not.
  for (const d of OLDER_TUESDAYS) {
    const sent = new Date(`${d}T19:00:00Z`);
    await pool.query(`INSERT INTO habit_nudges (user_id, kind, local_date, local_hour, sent_at, delivered_to) VALUES ($1, 'start', $2, 19, $3, 1)`, [
      user.id,
      d,
      sent,
    ]);
    if (answeredBefore) {
      const s = new Date(sent.getTime() + 20 * 60000);
      await pool.query(`INSERT INTO sessions (user_id, started_at, ended_at, source) VALUES ($1, $2, $3, 'manual')`, [user.id, s, new Date(s.getTime() + 25 * 60000)]);
    }
  }
  const { rows } = await pool.query(`SELECT s.*, u.display_name FROM settings s JOIN users u ON u.id = s.user_id WHERE s.user_id = $1`, [user.id]);
  return { c, user, settings: rows[0] };
}

test("a slot whose nudges keep getting ignored is held back, and the decision sticks for the hour", async () => {
  _setNudgeRngForTests(lcg(42));
  const { user, settings } = await nudgeUser({ answeredBefore: false });
  assert.equal(await checkHabitNudge(user.id, UTC, settings, TUESDAY), false);
  const { rows } = await pool.query(`SELECT skipped, delivered_to FROM habit_nudges WHERE user_id = $1 AND local_date = '2026-12-15'`, [user.id]);
  assert.deepEqual(rows, [{ skipped: true, delivered_to: 0 }]);
  // A later tick in the same hour doesn't re-roll.
  _setNudgeRngForTests(() => 0.5);
  assert.equal(await checkHabitNudge(user.id, UTC, settings, new Date(TUESDAY.getTime() + 10 * 60000)), false);
  // A held-back nudge doesn't count as "a nudge just went out".
  const quiet = await pool.query(`SELECT 1 FROM habit_nudges WHERE user_id = $1 AND sent_at > $2 AND NOT skipped`, [user.id, new Date(TUESDAY.getTime() - 60000)]);
  assert.equal(quiet.rowCount, 0);
});

test("with only a few nudges judged, it never holds one back", async () => {
  // The old back-off rule's case: 1 of 3 answered must still send.
  _setNudgeRngForTests(() => 0.001);
  const { c, user } = await signUp(srv.base);
  await c.put("/api/settings", { timezone: "UTC", active_hours_start: 0, active_hours_end: 24, automation_idle_nudge: false });
  for (const d of PAST_TUESDAYS) {
    const s = new Date(`${d}T19:10:00Z`);
    await pool.query(`INSERT INTO sessions (user_id, started_at, ended_at, source) VALUES ($1, $2, $3, 'manual')`, [user.id, s, new Date(s.getTime() + 25 * 60000)]);
  }
  for (const d of ["2026-11-10", "2026-11-03", "2026-10-27"]) {
    await pool.query(`INSERT INTO habit_nudges (user_id, kind, local_date, local_hour, sent_at, delivered_to) VALUES ($1, 'start', $2, 19, $3, 1)`, [user.id, d, new Date(`${d}T19:00:00Z`)]);
  }
  const { rows } = await pool.query(`SELECT s.*, u.display_name FROM settings s JOIN users u ON u.id = s.user_id WHERE s.user_id = $1`, [user.id]);
  assert.equal(await checkHabitNudge(user.id, UTC, rows[0], TUESDAY), true);
});

test("a slot whose nudges get answered keeps being sent", async () => {
  _setNudgeRngForTests(lcg(42));
  const { c, user, settings } = await nudgeUser({ answeredBefore: true });
  assert.equal(await checkHabitNudge(user.id, UTC, settings, TUESDAY), true);
  const res = await c.get("/api/habit/peaks?all=1");
  assert.equal(res.status, 200);
  assert.ok(res.body.nudgesJudged >= 8);
  const tue = res.body.days.find((d) => d.weekday === 2);
  assert.ok(tue.hours[0].responseRate > 0.5, `response rate ${tue.hours[0].responseRate}`);
});
