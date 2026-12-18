import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { startServer, signUp, pool } from "./helpers.js";
import { activeHistoryDayKeys, BREAK_MIN_DAYS } from "../src/lib/breaks.js";
import { fetchHabitHistory } from "../src/lib/habitData.js";
import { computePeakHours } from "../src/lib/habitModel.js";

const set = (...keys) => new Set(keys);

// ---- the rule ------------------------------------------------------------

test("short gaps count as zero days; 7+ day gaps are skipped", () => {
  // Active Dec 1 and Dec 5 (3 empty days between) and Dec 15 (9 empty days before it).
  const days = activeHistoryDayKeys(set("2026-12-01", "2026-12-05", "2026-12-15"), "2026-12-15", 30);
  assert.deepEqual(days, ["2026-12-15", "2026-12-05", "2026-12-04", "2026-12-03", "2026-12-02", "2026-12-01"]);
});

test("exactly 6 empty days still counts; exactly 7 is a break", () => {
  assert.equal(BREAK_MIN_DAYS, 7);
  const six = activeHistoryDayKeys(set("2026-12-01", "2026-12-08"), "2026-12-08", 30);
  assert.equal(six.length, 8);
  const seven = activeHistoryDayKeys(set("2026-12-01", "2026-12-09"), "2026-12-09", 30);
  assert.deepEqual(seven, ["2026-12-09", "2026-12-01"]);
});

test("the owner's case: away Oct 30 – Dec 16, back Dec 17", () => {
  const active = new Set();
  for (let d = 1; d <= 29; d++) active.add(`2026-10-${String(d).padStart(2, "0")}`);
  active.add("2026-12-17");
  // Looking at yesterday (Dec 17) for a 30-day window: Dec 17, then October.
  const days = activeHistoryDayKeys(active, "2026-12-17", 30);
  assert.equal(days.length, 30);
  assert.equal(days[0], "2026-12-17");
  assert.equal(days[1], "2026-10-29");
  assert.ok(!days.some((k) => k.startsWith("2026-11")), "no November zeros");
  // Without skipping, the same window is almost all zeros.
  const raw = activeHistoryDayKeys(active, "2026-12-17", 30, { skipBreaks: false });
  assert.equal(raw.filter((k) => active.has(k)).length, 1);
});

test("someone away right now sees their stats from before they left", () => {
  const days = activeHistoryDayKeys(set("2026-11-01", "2026-11-02"), "2026-12-17", 30);
  assert.deepEqual(days, ["2026-11-02", "2026-11-01"]);
});

test("never reaches before the first session, and respects the count", () => {
  assert.deepEqual(activeHistoryDayKeys(set("2026-12-10"), "2026-12-12", 30), ["2026-12-12", "2026-12-11", "2026-12-10"]);
  assert.equal(activeHistoryDayKeys(set("2026-01-01", "2026-12-12"), "2026-12-12", 5, { skipBreaks: false }).length, 5);
  assert.deepEqual(activeHistoryDayKeys(new Set(), "2026-12-12", 30), []);
});

// ---- usual times after a break -------------------------------------------

let srv;
before(async () => (srv = await startServer()));
after(async () => srv.close());

const UTC = { timezone: "UTC", offsetMinutes: 0 };

test("usual-times nudges remember habits from before a long break", async () => {
  const { user } = await signUp(srv.base);
  // Four Tuesdays at 19:10 in October, then nothing until a session yesterday.
  for (const d of ["2026-10-06", "2026-10-13", "2026-10-20", "2026-10-27"]) {
    await pool.query(`INSERT INTO sessions (user_id, started_at, ended_at, source) VALUES ($1, $2, $3, 'manual')`, [
      user.id,
      `${d}T19:10:00Z`,
      `${d}T19:40:00Z`,
    ]);
  }
  await pool.query(`INSERT INTO sessions (user_id, started_at, ended_at, source) VALUES ($1, $2, $3, 'manual')`, [
    user.id,
    "2026-12-14T10:00:00Z",
    "2026-12-14T10:30:00Z",
  ]);
  const now = new Date("2026-12-15T12:00:00Z"); // a Tuesday

  const skipping = await fetchHabitHistory(user.id, null, now, { tz: UTC, skipBreaks: true });
  assert.deepEqual(computePeakHours(skipping.sessions, UTC, now, { days: skipping.days })[2], [{ hour: 19, hits: 4 }]);

  const counting = await fetchHabitHistory(user.id, null, now, { tz: UTC, skipBreaks: false });
  assert.deepEqual(computePeakHours(counting.sessions, UTC, now, { days: counting.days })[2], []);
});

test("skip_breaks is a setting, on by default", async () => {
  const { c } = await signUp(srv.base);
  assert.equal((await c.get("/api/settings")).body.skip_breaks, true);
  const r = await c.put("/api/settings", { skip_breaks: false });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal((await c.get("/api/settings")).body.skip_breaks, false);
});
