import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { startServer, signUp, client, pool, middayZone } from "./helpers.js";
import { computePeakHours } from "../src/lib/habitModel.js";
import { checkHabitNudge } from "../src/routes/cron.js";

let srv;
before(async () => (srv = await startServer()));
after(async () => srv.close());

const UTC = { timezone: "UTC", offsetMinutes: 0 };
const tick = () => fetch(`${srv.base}/api/cron/tick`, { headers: { "x-cron-secret": process.env.CRON_SECRET } }).then((r) => r.json());
const resultFor = (r, userId) => (r.results || []).find((x) => x.userId === userId);

// 2026-12-15 is a Tuesday. These are the previous four Tuesdays.
const TUESDAY = new Date("2026-12-15T19:05:00Z");
const PAST_TUESDAYS = ["2026-12-08", "2026-12-01", "2026-11-24", "2026-11-17"];

async function addSession(userId, startIso, minutes = 25, tagId = null) {
  const started = new Date(startIso);
  await pool.query(`INSERT INTO sessions (user_id, tag_id, started_at, ended_at, source) VALUES ($1, $2, $3, $4, 'manual')`, [
    userId,
    tagId,
    started,
    new Date(started.getTime() + minutes * 60000),
  ]);
}

async function habitUser({ tuesdayHourUtc = 19, dates = PAST_TUESDAYS } = {}) {
  const { c, user } = await signUp(srv.base);
  const put = await c.put("/api/settings", { timezone: "UTC", active_hours_start: 0, active_hours_end: 24, automation_idle_nudge: false });
  assert.equal(put.status, 200, JSON.stringify(put.body));
  for (const d of dates) await addSession(user.id, `${d}T${String(tuesdayHourUtc).padStart(2, "0")}:10:00Z`);
  return { c, user };
}

async function settingsOf(userId) {
  const { rows } = await pool.query(`SELECT s.*, u.display_name FROM settings s JOIN users u ON u.id = s.user_id WHERE s.user_id = $1`, [userId]);
  return rows[0];
}

const nudgeRows = async (userId) =>
  (await pool.query(`SELECT kind, local_hour FROM habit_nudges WHERE user_id = $1 ORDER BY sent_at`, [userId])).rows;

// ---- the model ---------------------------------------------------------

test("peak hours need repeat days, ignore today, and skip touching hours", () => {
  const sessions = [
    ...PAST_TUESDAYS.map((d) => ({ started_at: `${d}T19:10:00Z` })), // 4 hits at 19
    ...PAST_TUESDAYS.slice(0, 3).map((d) => ({ started_at: `${d}T20:10:00Z` })), // 3 hits at 20, touches 19
    ...PAST_TUESDAYS.slice(0, 3).map((d) => ({ started_at: `${d}T09:10:00Z` })), // 3 hits at 9
    ...PAST_TUESDAYS.slice(0, 2).map((d) => ({ started_at: `${d}T14:00:00Z` })), // only 2 hits: not a habit
    { started_at: "2026-12-15T07:00:00Z" }, // today: ignored
    { started_at: "2026-12-15T08:00:00Z" },
    { started_at: "2026-12-15T08:30:00Z" },
  ];
  const peaks = computePeakHours(sessions, UTC, TUESDAY);
  assert.deepEqual(peaks[2], [
    { hour: 9, hits: 3 },
    { hour: 19, hits: 4 },
  ]);
  assert.deepEqual(peaks[3], [], "a different weekday has nothing");
});

test("several sessions on one day are one hit, and old history ages out", () => {
  const evening = ["19:05", "19:35", "19:50"].map((t) => ({ started_at: `2026-12-08T${t}:00Z` }));
  assert.deepEqual(computePeakHours(evening, UTC, TUESDAY)[2], []);
  const old = ["2026-09-01", "2026-09-08", "2026-09-15"].map((d) => ({ started_at: `${d}T19:10:00Z` }));
  assert.deepEqual(computePeakHours(old, UTC, TUESDAY)[2], []);
});

test("peaks are worked out in the person's timezone", () => {
  // 18:10 UTC is 19:10 in Lagos (UTC+1, no DST)
  const lagos = { timezone: "Africa/Lagos" };
  const sessions = PAST_TUESDAYS.map((d) => ({ started_at: `${d}T18:10:00Z` }));
  assert.deepEqual(computePeakHours(sessions, lagos, TUESDAY)[2], [{ hour: 19, hits: 4 }]);
});

// ---- the nudge ---------------------------------------------------------

test("start nudge fires in the usual hour, once", async () => {
  const { user } = await habitUser();
  const settings = await settingsOf(user.id);
  assert.equal(await checkHabitNudge(user.id, UTC, settings, TUESDAY), true);
  assert.equal(await checkHabitNudge(user.id, UTC, settings, new Date(TUESDAY.getTime() + 10 * 60000)), false, "same window, already sent");
  assert.deepEqual(await nudgeRows(user.id), [{ kind: "start", local_hour: 19 }]);
});

test("no nudge outside a usual hour, on another weekday, or with too little history", async () => {
  const { user } = await habitUser();
  const settings = await settingsOf(user.id);
  assert.equal(await checkHabitNudge(user.id, UTC, settings, new Date("2026-12-15T15:05:00Z")), false, "wrong hour");
  assert.equal(await checkHabitNudge(user.id, UTC, settings, new Date("2026-12-16T19:05:00Z")), false, "Wednesday");
  const thin = await habitUser({ dates: PAST_TUESDAYS.slice(0, 2) });
  assert.equal(await checkHabitNudge(thin.user.id, UTC, await settingsOf(thin.user.id), TUESDAY), false);
});

test("stays quiet when a session is running or already logged since the usual start", async () => {
  const a = await habitUser();
  await addSession(a.user.id, "2026-12-15T19:01:00Z", 3); // logged at 19:01-19:04
  assert.equal(await checkHabitNudge(a.user.id, UTC, await settingsOf(a.user.id), TUESDAY), false);

  const b = await habitUser();
  await pool.query(`INSERT INTO sessions (user_id, started_at, source) VALUES ($1, $2, 'timer')`, [b.user.id, new Date("2026-12-15T18:30:00Z")]);
  assert.equal(await checkHabitNudge(b.user.id, UTC, await settingsOf(b.user.id), TUESDAY), false, "timer running");
});

test("catch-up fires two hours after the usual start, and links to the form with that start time", async () => {
  const { user } = await habitUser();
  const settings = await settingsOf(user.id);
  const late = new Date("2026-12-15T21:10:00Z");
  assert.equal(await checkHabitNudge(user.id, UTC, settings, late), true);
  assert.equal(await checkHabitNudge(user.id, UTC, settings, new Date(late.getTime() + 15 * 60000)), false);
  assert.deepEqual(await nudgeRows(user.id), [{ kind: "catchup", local_hour: 19 }]);
});

test("respects active hours, the rest day, and dormant accounts", async () => {
  const a = await habitUser();
  await pool.query(`UPDATE settings SET active_hours_start = 8, active_hours_end = 18 WHERE user_id = $1`, [a.user.id]);
  assert.equal(await checkHabitNudge(a.user.id, UTC, await settingsOf(a.user.id), TUESDAY), false, "19:00 is outside 8-18");

  const b = await habitUser();
  await pool.query(`UPDATE settings SET rest_day_of_week = 2 WHERE user_id = $1`, [b.user.id]);
  assert.equal(await checkHabitNudge(b.user.id, UTC, await settingsOf(b.user.id), TUESDAY), false, "Tuesday is the rest day");

  const c = await habitUser();
  assert.equal(await checkHabitNudge(c.user.id, UTC, await settingsOf(c.user.id), new Date("2027-02-16T19:05:00Z")), false, "nothing logged for months");
});

test("at most two a day, and nothing within 90 minutes of the last one", async () => {
  const a = await habitUser();
  for (const [kind, hour] of [["start", 9], ["catchup", 9]]) {
    await pool.query(`INSERT INTO habit_nudges (user_id, kind, local_date, local_hour, sent_at) VALUES ($1, $2, '2026-12-15', $3, $4)`, [
      a.user.id, kind, hour, new Date("2026-12-15T09:05:00Z"),
    ]);
  }
  assert.equal(await checkHabitNudge(a.user.id, UTC, await settingsOf(a.user.id), TUESDAY), false, "daily cap");

  const b = await habitUser();
  await pool.query(`INSERT INTO habit_nudges (user_id, kind, local_date, local_hour, sent_at) VALUES ($1, 'start', '2026-12-15', 9, $2)`, [
    b.user.id, new Date("2026-12-15T18:00:00Z"),
  ]);
  assert.equal(await checkHabitNudge(b.user.id, UTC, await settingsOf(b.user.id), TUESDAY), false, "too soon after the last one");
});

test("three unanswered start nudges pause it; one answered keeps it going", async () => {
  const a = await habitUser();
  const days = ["2026-12-12", "2026-12-13", "2026-12-14"];
  for (const d of days) {
    await pool.query(
      `INSERT INTO habit_nudges (user_id, kind, local_date, local_hour, sent_at, delivered_to) VALUES ($1, 'start', $2, 19, $3, 1)`,
      [a.user.id, d, new Date(`${d}T19:05:00Z`)]
    );
  }
  assert.equal(await checkHabitNudge(a.user.id, UTC, await settingsOf(a.user.id), TUESDAY), false, "paused");

  await addSession(a.user.id, "2026-12-13T19:30:00Z"); // one of them was answered
  assert.equal(await checkHabitNudge(a.user.id, UTC, await settingsOf(a.user.id), TUESDAY), true, "resumes");
});

test("only the chosen tag's sessions teach it when a tag is set", async () => {
  const { c, user } = await habitUser(); // evening habit, untagged
  const tag = (await c.post("/api/tags", { name: "Dev" })).body;
  assert.ok(tag.id, "tag created");
  const put = await c.put("/api/settings", { habit_nudge_tag_id: tag.id });
  assert.equal(put.status, 200, JSON.stringify(put.body));
  assert.equal(await checkHabitNudge(user.id, UTC, await settingsOf(user.id), TUESDAY), false, "evening sessions aren't Dev");

  for (const d of PAST_TUESDAYS) await addSession(user.id, `${d}T19:20:00Z`, 25, tag.id);
  assert.equal(await checkHabitNudge(user.id, UTC, await settingsOf(user.id), TUESDAY), true);
});

// ---- settings, peaks route, interaction with the idle nudge -------------

test("settings: toggle, set and clear the tag, and never use someone else's tag", async () => {
  const { c } = await signUp(srv.base);
  const other = await signUp(srv.base);
  const mine = (await c.post("/api/tags", { name: "Mine" })).body;
  const theirs = (await other.c.post("/api/tags", { name: "Theirs" })).body;

  assert.equal((await c.get("/api/settings")).body.automation_habit_nudge, true, "on by default");
  assert.equal((await c.put("/api/settings", { automation_habit_nudge: false })).body.automation_habit_nudge, false);
  assert.equal((await c.put("/api/settings", { automation_habit_nudge: "yes" })).status, 400);

  assert.equal((await c.put("/api/settings", { habit_nudge_tag_id: mine.id })).body.habit_nudge_tag_id, mine.id);
  assert.equal((await c.put("/api/settings", { habit_nudge_tag_id: theirs.id })).status, 404);
  assert.equal((await c.put("/api/settings", { habit_nudge_tag_id: "not-a-uuid" })).status, 400);
  assert.equal((await c.put("/api/settings", { habit_nudge_tag_id: null })).body.habit_nudge_tag_id, null);
});

test("GET /api/habit/peaks needs sign-in, reports what was learned, and honours the tag shown", async () => {
  assert.equal((await client(srv.base).get("/api/habit/peaks")).status, 401);

  // Four sessions on the same weekday-hour, in the last few weeks of real time.
  const { c, user } = await signUp(srv.base);
  await c.put("/api/settings", { timezone: "UTC" });
  const tag = (await c.post("/api/tags", { name: "Dev" })).body;
  const base = new Date();
  base.setUTCHours(19, 10, 0, 0);
  for (const weeksAgo of [1, 2, 3, 4]) {
    await addSession(user.id, new Date(base.getTime() - weeksAgo * 7 * 86400000).toISOString(), 25, tag.id);
  }
  const all = await c.get("/api/habit/peaks");
  assert.equal(all.status, 200, JSON.stringify(all.body));
  assert.equal(all.body.minHits, 3);
  assert.equal(all.body.days.length, 1);
  assert.equal(all.body.days[0].hours[0].hour, 19);
  assert.equal(all.body.days[0].hours[0].hits, 4);

  const other = (await c.post("/api/tags", { name: "Other" })).body;
  assert.equal((await c.get(`/api/habit/peaks?tag_id=${tag.id}`)).body.days.length, 1);
  assert.equal((await c.get(`/api/habit/peaks?tag_id=${other.id}`)).body.days.length, 0, "no sessions with that tag");
  await c.put("/api/settings", { habit_nudge_tag_id: other.id });
  assert.equal((await c.get("/api/habit/peaks")).body.days.length, 0, "falls back to the saved setting");
  assert.equal((await c.get("/api/habit/peaks?all=1")).body.days.length, 1, "?all=1 overrides it");

  const stranger = await signUp(srv.base);
  const theirs = (await stranger.c.post("/api/tags", { name: "Theirs" })).body;
  assert.equal((await c.get(`/api/habit/peaks?tag_id=${theirs.id}`)).status, 404, "someone else's tag");
  assert.equal((await c.get("/api/habit/peaks?tag_id=nope")).status, 400);
});

test("the generic idle nudge stays quiet right after a usual-time nudge", async () => {
  const { c, user } = await signUp(srv.base);
  // A zone where it's about midday: the idle clock starts when the active
  // window opens, so UTC midnight would make "2 hours idle" look like 20 minutes.
  await c.put("/api/settings", { timezone: middayZone(), automation_idle_nudge: true, idle_nudge_minutes: 30, active_hours_start: 0, active_hours_end: 24, automation_habit_nudge: false });
  const ended = new Date(Date.now() - 120 * 60000);
  await pool.query(`INSERT INTO sessions (user_id, started_at, ended_at, source) VALUES ($1, $2, $3, 'manual')`, [user.id, new Date(ended.getTime() - 25 * 60000), ended]);
  await pool.query(`INSERT INTO habit_nudges (user_id, kind, local_date, local_hour, sent_at) VALUES ($1, 'start', current_date, 3, now() - interval '20 minutes')`, [user.id]);
  assert.equal(resultFor(await tick(), user.id).idleNudged, false, "suppressed");
  await pool.query(`UPDATE habit_nudges SET sent_at = now() - interval '3 hours' WHERE user_id = $1`, [user.id]);
  assert.equal(resultFor(await tick(), user.id).idleNudged, true, "back to normal once it's been a while");
});

test("reset of preferences restores the habit nudge defaults", async () => {
  const { c } = await signUp(srv.base);
  const tag = (await c.post("/api/tags", { name: "Dev" })).body;
  await c.put("/api/settings", { automation_habit_nudge: false, habit_nudge_tag_id: tag.id });
  assert.equal((await c.post("/api/data/reset", { categories: ["preferences"] })).status, 200);
  const s = (await c.get("/api/settings")).body;
  assert.equal(s.automation_habit_nudge, true);
  assert.equal(s.habit_nudge_tag_id, null);
});
