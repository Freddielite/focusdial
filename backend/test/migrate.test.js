import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { signUp, startServer } from "./helpers.js";
import { findPending, migrateUp, migrateDown, pendingMigrations } from "../src/migrate.js";
import { pool } from "../src/db.js";

let srv;
before(async () => (srv = await startServer()));
after(async () => srv.close());

const m = (version, name) => ({ version, file: `${version}_${name}.js`, mod: { name } });

test("a number used by another change no longer hides a migration", () => {
  const all = [m("013", "day_plans"), m("021", "pulled_minutes"), m("022", "next")];
  const seen = [];
  const p = findPending(all, [{ version: "013", name: "something_else" }, { version: "021", name: "other" }], (x) => seen.push(x.file));
  assert.deepEqual(p.map((x) => x.key), ["021_pulled_minutes", "022"]);
  assert.deepEqual(seen, ["013_day_plans.js", "021_pulled_minutes.js"]);
  assert.deepEqual(findPending(all, [{ version: "013", name: "x" }, { version: "021", name: "other" }, { version: "021_pulled_minutes", name: "pulled_minutes" }, { version: "022", name: "next" }]), []);
});

test("on a real database: runs it, records it, and only once", async () => {
  assert.deepEqual(await pendingMigrations(), []);
  await pool.query("ALTER TABLE sessions DROP COLUMN pulled_minutes");
  await pool.query("UPDATE schema_migrations SET name = 'taken' WHERE version = '021'");
  assert.deepEqual(await migrateUp(), ["021_pulled_minutes.js"]);
  const { rows } = await pool.query("SELECT 1 FROM information_schema.columns WHERE table_name = 'sessions' AND column_name = 'pulled_minutes'");
  assert.equal(rows.length, 1);
  assert.deepEqual(await migrateUp(), []);
  assert.equal(await migrateDown(), "032_brain_rules.js");
  assert.equal(await migrateDown(), "031_said.js");
  assert.equal(await migrateDown(), "030_reminder_answers.js");
  assert.equal(await migrateDown(), "029_phone_actions.js");
  assert.equal(await migrateDown(), "028_why.js");
  assert.equal(await migrateDown(), "027_brain_week.js");
  assert.equal(await migrateDown(), "026_brain_events.js");
  assert.equal(await migrateDown(), "025_brain.js");
  assert.equal(await migrateDown(), "024_comeback_nudge.js");
  assert.equal(await migrateDown(), "023_day_plans_rebuild.js");
  assert.equal(await migrateDown(), "022_session_predictions.js");
  assert.equal(await migrateDown(), "021_pulled_minutes.js");
  await pool.query("DELETE FROM schema_migrations WHERE version = '021'");
  await migrateUp();
  assert.deepEqual(await pendingMigrations(), []);
});

test("a day_plans table from another change is set aside, not lost, and plans work again", async () => {
  await pool.query("ALTER TABLE day_plans RENAME TO day_plans_real");
  await pool.query("CREATE TABLE day_plans (id SERIAL PRIMARY KEY, user_id UUID, plan_date DATE NOT NULL, items JSONB)");
  await pool.query("INSERT INTO day_plans (plan_date, items) VALUES ('2026-12-01', '[1]')");
  const { c } = await signUp(srv.base);
  assert.equal((await c.get("/api/day-plans")).status, 500, "the live failure");

  // 025 adds a column to the table, so it follows, as on the live database.
  await pool.query("DELETE FROM schema_migrations WHERE version IN ('023', '025')");
  assert.deepEqual(await migrateUp(), ["023_day_plans_rebuild.js", "025_brain.js"]);
  const today = new Date().toISOString().slice(0, 10);
  const block = { title: "Write", start: new Date().toISOString(), minutes: 25 };
  assert.equal((await c.put(`/api/day-plans/${today}`, { blocks: [block] })).status, 200);
  assert.equal((await c.get("/api/day-plans")).body.length, 1);
  assert.equal((await c.get("/api/account/export")).body.not_included, undefined);
  assert.equal((await pool.query("SELECT 1 FROM day_plans_before_023")).rowCount, 1, "old rows kept");

  // On a healthy database it changes nothing.
  await pool.query("DELETE FROM schema_migrations WHERE version = '023'");
  await migrateUp();
  assert.equal((await c.get("/api/day-plans")).body.length, 1);
  await pool.query("DROP TABLE day_plans_before_023, day_plans_real");
});
