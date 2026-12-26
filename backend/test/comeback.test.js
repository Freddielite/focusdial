// The come-back reminder: after quiet days, ever less often, then never
// (lib/comeback.js, routes/cron.js checkComeback).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { startServer, signUp, pool } from "./helpers.js";
import { checkComeback } from "../src/routes/cron.js";
import { COMEBACK_DAYS, comebackDue, comebackHour, quietDays } from "../src/lib/comeback.js";
import { _setFcmSenderForTests } from "../src/lib/fcm.js";

let srv;
const sent = [];
before(async () => {
  srv = await startServer();
  _setFcmSenderForTests(async (m) => {
    sent.push(m);
    return { successCount: m.tokens.length, responses: m.tokens.map(() => ({ success: true })) };
  });
});
after(async () => {
  _setFcmSenderForTests(null);
  await srv.close();
});

const LAGOS = { timezone: "Africa/Lagos", offsetMinutes: 60 };
// Last session: Tuesday 1 Dec 2026, 10:00-11:00 in Lagos; ten more before it.
const LAST = Date.UTC(2026, 11, 1, 9);
const DAY = 86400000;
const lagos = (day, hour, minute = 5) => new Date(Date.UTC(2026, 11, day, hour - 1, minute));

async function person(extra = {}) {
  const { c, user } = await signUp(srv.base);
  await c.put("/api/settings", { timezone: "Africa/Lagos", ...extra });
  for (let i = 0; i < 11; i++) {
    const s = new Date(LAST - i * DAY);
    await pool.query(`INSERT INTO sessions (user_id, started_at, ended_at, source) VALUES ($1, $2, $3, 'timer')`, [user.id, s, new Date(s.getTime() + 3600000)]);
  }
  await pool.query(`INSERT INTO native_push_tokens (user_id, token) VALUES ($1, $2)`, [user.id, `tok-${user.id}`]);
  const settings = async () => (await pool.query(`SELECT s.*, u.display_name FROM settings s JOIN users u ON u.id = s.user_id WHERE s.user_id = $1`, [user.id])).rows[0];
  return { c, user, run: async (now) => checkComeback(user.id, LAGOS, await settings(), now) };
}

test("quiet days are whole local days, and the rest day isn't one", () => {
  assert.equal(quietDays(LAST, lagos(1, 20), LAGOS), 0);
  assert.equal(quietDays(LAST, lagos(2, 20), LAGOS), 0);
  assert.equal(quietDays(LAST, lagos(4, 9), LAGOS), 2);
  assert.equal(quietDays(LAST, lagos(8, 9), LAGOS, 6), 5, "Saturday 5 Dec left out");
});

test("the hour: where sessions started on the most days, inside the allowed hours", () => {
  const at = (d, h) => ({ started_at: lagos(d, h).toISOString() });
  const s = [at(1, 6), at(2, 6), at(3, 6), at(1, 19), at(2, 19), at(3, 11), at(3, 11), at(3, 11)];
  assert.equal(comebackHour(s, LAGOS, 9, 21), 19);
  assert.equal(comebackHour(s, LAGOS, 5, 23), 6);
  assert.equal(comebackHour([], LAGOS, 9, 21), 18);
  assert.equal(comebackHour([], LAGOS, 5, 12), 11);
});

test("the schedule: in order, spaced out, and it ends", () => {
  const now = lagos(20, 10);
  assert.equal(comebackDue(1, [], now), null);
  assert.equal(comebackDue(2, [], now), 0);
  assert.equal(comebackDue(200, [], now), null, "gone long before this existed");
  assert.equal(comebackDue(5, [new Date(now - DAY)], now), null, "not a day after the last one");
  assert.equal(comebackDue(5, [new Date(now - 3 * DAY)], now), 1);
  assert.equal(comebackDue(300, COMEBACK_DAYS.map((d) => new Date(now - (60 - d) * DAY)), now), null);
});

test("a whole quiet stretch, tick by tick", async () => {
  const { user, run } = await person();
  sent.length = 0;
  const days = [];
  for (let d = 0; d <= 60; d++) {
    for (const hour of [8, 9, 10, 11, 15, 20, 22]) if (await run(new Date(LAST + d * DAY + (hour - 10) * 3600000 + 300000))) days.push([d, hour]);
  }
  // Day 3 is the first with two whole quiet days behind it.
  assert.deepEqual(days, COMEBACK_DAYS.map((q) => [q + 1, 10]));
  assert.equal(sent.length, COMEBACK_DAYS.length);
  assert.equal(sent[0].notification.title, "You've been quiet for 2 days");
  assert.match(sent[0].notification.body, /Worked without the timer\?/);
  assert.equal(sent[1].notification.title, "You've been quiet for 5 days");
  assert.match(sent.at(-1).notification.body, /last reminder/);

  // A session starts it over.
  const back = new Date(LAST + 61 * DAY);
  await pool.query(`INSERT INTO sessions (user_id, started_at, ended_at, source) VALUES ($1, $2, $3, 'timer')`, [user.id, back, new Date(back.getTime() + 60000)]);
  assert.equal(await run(new Date(LAST + 62 * DAY + 3600000)), false);
  assert.equal(await run(new Date(LAST + 64 * DAY + 3600000)), true);
});

test("silent when it should be", async () => {
  const running = await person();
  await pool.query(`INSERT INTO sessions (user_id, started_at, source) VALUES ($1, $2, 'timer')`, [running.user.id, lagos(4, 9)]);
  assert.equal(await running.run(lagos(4, 10)), false, "a session is running");

  const resting = await person({ rest_day_of_week: 5 });
  assert.equal(await resting.run(lagos(4, 10)), false, "Friday is the rest day");
  assert.equal(await resting.run(lagos(5, 10)), true, "the day after, with Wednesday and Thursday quiet, is due");

  const nudged = await person();
  await pool.query(`INSERT INTO habit_nudges (user_id, kind, local_date, local_hour, sent_at) VALUES ($1, 'start', '2026-12-04', 10, $2)`, [nudged.user.id, lagos(4, 10, 0)]);
  assert.equal(await nudged.run(lagos(4, 10, 30)), false, "another nudge just went out");
  assert.equal(await nudged.run(lagos(4, 12)), true, "later the same day is fine");

  const { user } = await signUp(srv.base);
  const s = (await pool.query(`SELECT * FROM settings WHERE user_id = $1`, [user.id])).rows[0];
  assert.equal(await checkComeback(user.id, LAGOS, s, lagos(4, 10)), false, "never logged anything");
});

test("the switch is saved, and the score counts who came back", async () => {
  const { c, user } = await person();
  assert.equal((await c.get("/api/settings")).body.automation_comeback_nudge, true);
  assert.equal((await c.put("/api/settings", { automation_comeback_nudge: false })).status, 200);
  assert.equal((await c.get("/api/settings")).body.automation_comeback_nudge, false);
  const ago = (d) => new Date(Date.now() - d * DAY);
  for (const [d, key] of [[10, "2026-11-01"], [5, "2026-11-02"], [0.1, "2026-11-03"]])
    await pool.query(`INSERT INTO habit_nudges (user_id, kind, local_date, local_hour, sent_at, delivered_to) VALUES ($1, 'comeback', $2, 0, $3, 1)`, [user.id, key, ago(d)]);
  await pool.query(`INSERT INTO sessions (user_id, started_at, ended_at, source) VALUES ($1, $2, $3, 'timer')`, [user.id, ago(9.5), ago(9.4)]);
  assert.deepEqual((await c.get("/api/habit/peaks?all=1")).body.comeback, { sent: 2, returned: 1 });
});
