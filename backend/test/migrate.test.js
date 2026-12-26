import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { startServer } from "./helpers.js";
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
  assert.equal(await migrateDown(), "022_session_predictions.js");
  assert.equal(await migrateDown(), "021_pulled_minutes.js");
  await pool.query("DELETE FROM schema_migrations WHERE version = '021'");
  await migrateUp();
  assert.deepEqual(await pendingMigrations(), []);
});
