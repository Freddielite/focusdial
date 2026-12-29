// Puts the brain (src/lib/brain.js) through weeks of made-up lives and checks,
// at every look, the rules it must never break. Nothing is mocked but the clock,
// the calendar and the phone: real code, real Postgres.
//
//   TEST_DATABASE_URL=postgres://…/an_empty_throwaway_db node scripts/stress-brain.mjs [part of a name]
//   BUTTONS=1   the phone has the newest app: reminders with buttons, a list it
//               keeps itself, and a person who sometimes moves or skips one
//   REPLAY=focus-sessions-only.json   also replays a real export
//
// The database must be a throwaway: it gets its own schema and a now() that
// follows the simulated clock.
import fs from "node:fs";
import pg from "pg";

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is needed (a throwaway database)");
const setup = new pg.Client(url);
await setup.connect();
await setup.query(`CREATE SCHEMA IF NOT EXISTS sim; CREATE TABLE IF NOT EXISTS sim.clock (t timestamptz); DELETE FROM sim.clock; INSERT INTO sim.clock VALUES (pg_catalog.now());
  CREATE OR REPLACE FUNCTION sim.now() RETURNS timestamptz LANGUAGE sql STABLE AS 'SELECT t FROM sim.clock'`);
await setup.end();
process.env.DATABASE_URL = `${url}${url.includes("?") ? "&" : "?"}options=${encodeURIComponent("-c search_path=sim,pg_catalog,public")}`;
process.env.SESSION_SECRET ||= "stress-session-secret-stress-session-secret";
process.env.TOKEN_ENCRYPTION_KEY ||= "a".repeat(64);
process.env.NODE_ENV = "test";
const { pool } = await import("../src/db.js");
const { migrateUp } = await import("../src/migrate.js");
const quiet = console.log;
console.log = (s, ...r) => (typeof s === "string" && s.startsWith('{"ts"') ? (/"level":"(error|warn)"/.test(s) && !/not set/.test(s) ? problems.add(s.slice(0, 300)) : null) : quiet(s, ...r));
const problems = new Set();
await migrateUp();
const { step, brainState, answer, snooze, skip, undo, tellDay, shrink, _setBrainCalendarForTests, _setBrainRngForTests } = await import("../src/lib/brain.js");
const { _setFcmSenderForTests } = await import("../src/lib/fcm.js");
const { say } = await import("../src/lib/say.js");
const { mergeWish } = await import("../src/brain/shared/tellBrain.js");
const told = (b) => mergeWish(b?.rules || null, b?.wish || null) || {};
const { seeded } = await import("../src/brain/shared/brainLearn.js");

const MIN = 60000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const only = process.argv[2] || "";
const buttons = Boolean(process.env.BUTTONS);

// ---- Time in someone's zone ------------------------------------------
const parts = (t, tz) => Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", weekday: "short", hourCycle: "h23" }).formatToParts(t).map((p) => [p.type, p.value]));
const dayKey = (t, tz) => { const p = parts(t, tz); return `${p.year}-${p.month}-${p.day}`; };
const hourOf = (t, tz) => { const p = parts(t, tz); return Number(p.hour) + Number(p.minute) / 60; };
const dow = (t, tz) => ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(parts(t, tz).weekday);
// The moment it's `hour` on day `n` after `from` (a UTC midnight), in tz.
const when = (from, n, hour, tz) => {
  const guess = from + n * DAY + hour * HOUR;
  const key = new Date(from + n * DAY + Math.floor(hour / 24) * DAY).toISOString().slice(0, 10);
  for (const off of [0, ...Array.from({ length: 29 }, (_, i) => i - 14)]) {
    const t = guess - off * HOUR;
    if (dayKey(t, tz) === key && Math.abs(hourOf(t, tz) - (hour % 24)) < 0.01) return t;
  }
  return guess;
};

const phone = [];
let clock = 0;
let calendar = [];
let held = []; // the reminders the phone was told to give by itself
_setBrainCalendarForTests(async () => calendar);
_setFcmSenderForTests(async (m) => {
  if (m.data?.fd === "plan") held = JSON.parse(m.data.reminders);
  else if (m.data?.fd === "note") phone.push({ t: clock, title: m.data.title, body: m.data.body, act: JSON.parse(m.data.act) });
  else phone.push({ t: clock, ...m.notification });
  return { successCount: m.tokens.length, responses: m.tokens.map(() => ({ success: true })) };
});
const setClock = async (t) => {
  clock = t;
  await pool.query("UPDATE sim.clock SET t = $1", [new Date(t)]);
};

let counter = 0;
async function run(sc) {
  const rand = seeded(sc.name);
  _setBrainRngForTests(seeded(`brain ${sc.name}`));
  phone.length = 0;
  held = [];
  calendar = [];
  problems.clear();
  let tz = sc.tz || "Africa/Lagos";
  const start = Date.parse(`${sc.from || "2026-11-16"}T00:00:00Z`);
  await setClock(start - 90 * DAY);
  const uid = (await pool.query(`INSERT INTO users (email, password_hash, display_name) VALUES ($1, 'x', 'Test Person') RETURNING id`, [`s${counter++}-${process.pid}@example.com`])).rows[0].id;
  const base = { brain_enabled: true, timezone: tz, active_hours_start: 7, active_hours_end: 22, daily_focus_goal_seconds: 14400, ...sc.settings };
  const cols = Object.keys(base);
  await pool.query(`INSERT INTO settings (user_id) VALUES ($1) ON CONFLICT DO NOTHING`, [uid]);
  await pool.query(`UPDATE settings SET ${cols.map((c, i) => `${c} = $${i + 2}`).join(", ")} WHERE user_id = $1`, [uid, ...cols.map((c) => base[c])]);
  await pool.query(`INSERT INTO native_push_tokens (user_id, token, actions) VALUES ($1, $2, $3)`, [uid, `t-${uid}`, buttons]);
  const tag = async (name, budget = null) => (await pool.query(`INSERT INTO tags (user_id, name, color, budget_id) VALUES ($1, $2, '#123456', $3) RETURNING id`, [uid, name, budget])).rows[0].id;
  const budget = sc.budgetHours ? (await pool.query(`INSERT INTO budgets (user_id, name, weekly_target_seconds) VALUES ($1, $2, $3) RETURNING id`, [uid, "Work", Math.round(sc.budgetHours * 3600)])).rows[0].id : null;
  const tags = [await tag("Dev", budget), await tag("Admin", null)];
  const q = async (sql, ...a) => (await pool.query(sql, [uid, ...a])).rows;
  const put = (a, b, tagId = tags[0], taskId = null) =>
    pool.query(`INSERT INTO sessions (user_id, tag_id, task_id, started_at, ended_at, source) VALUES ($1, $2, $3, $4, $5, 'timer') RETURNING id`, [uid, tagId, taskId, new Date(a), b == null ? null : new Date(b)]);
  const ctx = { uid, tags, tz, q, put, rand, start, at: (n, h) => when(start, n, h, tz), setTz: (z) => (tz = z), calendar: (v) => (calendar = v), budget, run: (now, source) => look(now, source) };

  if (sc.replay) for (const s of sc.replay.filter((s) => Date.parse(s.ended_at) < start)) await put(Date.parse(s.started_at), Date.parse(s.ended_at));
  else if (sc.history !== 0)
    for (let d = -(sc.history ?? 45); d < 0; d++) for (const [h, m] of (sc.habit || steady)(d, rand, (((d % 7) + 7) % 7 + dow(start + 12 * HOUR, tz)) % 7)) await put(ctx.at(d, h), ctx.at(d, h) + m * MIN);
  await sc.setup?.(ctx);
  const frozen = async () =>
    JSON.stringify([
      await q(`SELECT weekly_target_seconds FROM budgets WHERE user_id = $1 ORDER BY id`),
      await q(`SELECT id, due_date, due_time, estimated_hours, status FROM deadlines WHERE user_id = $1 ORDER BY id`),
      await q(`SELECT daily_focus_goal_seconds, rest_day_of_week, active_hours_start, active_hours_end FROM settings WHERE user_id = $1`),
      await q(`SELECT id, title, status FROM tasks WHERE user_id = $1 ORDER BY id`),
      await q(`SELECT id, due_date FROM tasks WHERE user_id = $1 AND (recurrence <> 'none' OR deadline_id IS NOT NULL) ORDER BY id`),
    ]);

  const broken = new Map(); // rule -> { n, first }
  const fail = (rule, detail) => {
    const b = broken.get(rule) || { n: 0, first: `${new Date(clock).toISOString().slice(0, 16)} ${detail}` };
    b.n += 1;
    broken.set(rule, b);
  };
  let slowest = 0;
  let lastBrain = null;
  const known = new Set();
  // Changed out of sight of look() (races, answers): not its doing.
  const catchUp = async () => {
    for (const p of await q(`SELECT brain FROM day_plans WHERE user_id = $1 AND brain IS NOT NULL`)) for (const x of p.brain.blocks || []) known.add(x.start);
  };
  async function look(now, source = "cron") {
    const settings = (await q(`SELECT s.*, u.display_name FROM settings s JOIN users u ON u.id = s.user_id WHERE s.user_id = $1`))[0];
    const before = await frozen();
    const count = (await q(`SELECT count(*)::int AS n FROM sessions WHERE user_id = $1`))[0].n;
    const sentBefore = phone.length;
    let r;
    const t0 = performance.now();
    try {
      r = await step(uid, settings, { now: new Date(now), source });
      if (source === "app") JSON.stringify(await brainState(uid, settings, { ...r, now: new Date(now) }));
    } catch (err) {
      fail("never crashes", `${err.message} ${err.stack?.split("\n")[1]?.trim()}`);
      return null;
    }
    slowest = Math.max(slowest, performance.now() - t0);
    if ((await frozen()) !== before) fail("never changes budgets, goals, deadlines or repeating tasks", source);
    if ((await q(`SELECT count(*)::int AS n FROM sessions WHERE user_id = $1`))[0].n !== count) fail("never adds or deletes sessions by itself", source);
    const b = r.brain;
    const h = hourOf(now, tz);
    if (b && b !== lastBrain) {
      if (!Number.isFinite(b.target) || b.target < 10 || b.target > 16 * 60) fail("aim is a sensible number", String(b.target));
      if (settings.daily_focus_goal_seconds && !told(b).minutes && !b.paused && !b.closed && !(await q(`SELECT 1 FROM sessions WHERE user_id = $1 AND ended_at IS NULL`)).length && h < settings.active_hours_end && b.target > settings.daily_focus_goal_seconds / 60 + 0.5) fail("aim never above the goal", `${b.target}`);
      
      const live = b.blocks.filter((x) => !x.dropped);
      for (const x of b.blocks) {
        const s = Date.parse(x.start);
        const e = s + x.minutes * MIN;
        if (!(x.minutes >= 10 && x.minutes <= 180)) fail("blocks have a sensible length", `${x.minutes}m ${x.title}`);
        if (known.has(x.start) || x.dropped) continue;
        if (s < now - MIN) fail("never plans in the past", `${x.start} ${x.title}`);
        if (hourOf(s, tz) < settings.active_hours_start || (dayKey(e - 1, tz) !== dayKey(now, tz) || hourOf(e - 1, tz) > settings.active_hours_end)) fail("plans inside active hours", `${hourOf(s, tz).toFixed(1)} + ${x.minutes}m`);
        const w = told(b);
        for (const o of [...(w.out || []), ...(w.from ? [{ start: 0, end: w.from }] : []), ...(w.to ? [{ start: w.to, end: 8.64e15 }] : [])]) if (s < +new Date(o.end) && e > +new Date(o.start)) fail("keeps to the times it was told", `${x.start} ${JSON.stringify(w)}`);
        for (const c of calendar) if (s < Date.parse(c.end) && e > Date.parse(c.start)) fail("never plans over the calendar", x.start);
        for (const y of live) if (y !== x && Date.parse(y.start) > now && s < Date.parse(y.start) + y.minutes * MIN && e > Date.parse(y.start) && Date.parse(y.start) + y.minutes * MIN > now) fail("blocks never overlap", `${x.start} ${y.start}`);
      }
    }
    for (const x of b?.blocks || []) known.add(x.start);
    lastBrain = b;
    for (const m of phone.slice(sentBefore)) {
      if (/NaN|undefined|null|Infinity|\[object|\b-\d/.test(`${m.title} ${m.body}`)) fail("messages read well", `${m.title}: ${m.body}`);
      if (h < settings.active_hours_start || h > Math.max(settings.active_hours_end, 1) + 1.5) fail("no messages outside active hours", `${h.toFixed(1)} ${m.title}`);
      if (source === "app") fail("no message while the app is open", m.title);
      if (dow(now, tz) === settings.rest_day_of_week) fail("no messages on a rest day", m.title);
      if ((await q(`SELECT 1 FROM sessions WHERE user_id = $1 AND ended_at IS NULL`)).length) fail("no messages during a session", m.title);
    }
    // What the phone would do on its own if the server went away now.
    // Times that have passed are ignored there (PlanReminders.arm).
    const list = held.filter((x) => Date.parse(x.at) > now);
    if (list.length && b) {
      if (b.closed || b.paused || b.reached) fail("the phone's list is empty when there's nothing to remind of", `${list.length}`);
      if (list.length > 2 + Object.keys(b.arms || {}).length) fail("the phone never holds more than the day's messages", `${list.length}`);
      for (const x of list) {
        if (!b.blocks.some((y) => !y.dropped && Date.parse(y.start) === Date.parse(x.start))) fail("the phone only holds what's in the plan", x.id);
        if (/NaN|undefined|null/.test(`${x.title} ${x.minutes}`)) fail("the phone's reminders read well", JSON.stringify(x));
      }
      if ((await q(`SELECT 1 FROM sessions WHERE user_id = $1 AND ended_at IS NULL`)).length) fail("the phone holds nothing during a session", list[0].id);
    }
    return r;
  }

  ctx.fail = fail;
  ctx.catchUp = catchUp;

  // ---- Living it ------------------------------------------------------
  const every = (sc.every || 15) * MIN;
  const days = (sc.weeks || 4) * 7;
  let running = null; // { id, end }
  const decided = new Set();
  const didIt = new Set();
  const todo = [];
  const asked = new Set(); // moved by hand: those reminders come on top
  const answers = { later: 0, cant: 0, refused: 0 };
  for (let n = 0; n < days; n++) {
    await setClock(ctx.at(n, 0) || start + n * DAY);
    await sc.day?.(ctx, n);
    const own = sc.replay
      ? sc.replay.filter((s) => dayKey(Date.parse(s.started_at), tz) === dayKey(ctx.at(n, 12), tz)).map((s) => [Date.parse(s.started_at), (Date.parse(s.ended_at) - Date.parse(s.started_at)) / MIN])
      : (sc.own ? sc.own(n, rand, dow(ctx.at(n, 12), tz)) : []).map(([h, m]) => [ctx.at(n, h), m]);
    todo.push(...own);
    for (let t = ctx.at(n, 0); t < ctx.at(n + 1, 0); t += every) {
      if (hourOf(t, tz) >= 1.5 && hourOf(t, tz) < 4) continue; // it sleeps then
      await setClock(t);
      if (running && t >= running.end) {
        await pool.query(`UPDATE sessions SET ended_at = $2 WHERE id = $1 AND ended_at IS NULL`, [running.id, new Date(running.end)]);
        running = null;
      }
      todo.sort((a, b) => a[0] - b[0]);
      while (todo.length && todo[0][0] <= t) {
        const [a, m, task, tagId = tags[0]] = todo.shift();
        if (running || t - a > 2 * HOUR) continue;
        const clash = await q(`SELECT 1 FROM sessions WHERE user_id = $1 AND started_at < $2 AND ended_at > $3`, new Date(a + m * MIN), new Date(a));
        if (clash.length) continue;
        const exists = task ? (await q(`SELECT id FROM tasks WHERE user_id = $1 AND id = $2`, task)).length : 0;
        const tagThere = tagId ? (await q(`SELECT id FROM tags WHERE user_id = $1 AND id = $2`, tagId)).length : 0;
        const id = (await put(a, null, tagThere ? tagId : null, exists ? task : null)).rows[0].id;
        running = { id, end: a + m * MIN };
        if (running.end <= t) {
          await pool.query(`UPDATE sessions SET ended_at = $2 WHERE id = $1`, [id, new Date(running.end)]);
          running = null;
        }
      }
      if (sc.down?.(n, hourOf(t, tz))) continue;
      const heard = phone.length;
      const open = rand() < (sc.opens ?? 0.05) && hourOf(t, tz) > 7;
      let r;
      if (sc.race && rand() < 0.3) {
        const settings = (await q(`SELECT s.*, u.display_name FROM settings s JOIN users u ON u.id = s.user_id WHERE s.user_id = $1`))[0];
        try {
          await Promise.all(["cron", "app", "cron"].map((source) => step(uid, settings, { now: new Date(t), source })));
        } catch (err) {
          fail("never crashes", `at once: ${err.message}`);
        }
        await catchUp();
      }
      if (open) await look(t, "app");
      r = await look(t);
      // Someone who answers their reminders: some moved, some skipped.
      const told = buttons && sc.follows ? phone.slice(heard).find((m) => m.act?.kind === "block") : null;
      if (told && rand() < 0.5) {
        const settings = (await q(`SELECT * FROM settings WHERE user_id = $1`))[0];
        try {
          const later = rand() < 0.5;
          const to = new Date(t + 15 * MIN).toISOString();
          const done = later ? await snooze(uid, settings, told.act.start, to, new Date(t)) : await skip(uid, settings, told.act.start, new Date(t));
          answers[done ? (later ? "later" : "cant") : "refused"] += 1;
          if (done) decided.add(told.act.start);
          if (done && later) asked.add(to);
        } catch (err) {
          fail("never crashes", `button: ${err.message}`);
        }
        await catchUp();
        r = await look(t);
      }
      // What the person sees, whoever made it.
      const b = r?.brain || (sc.follows ? (await q(`SELECT brain FROM day_plans WHERE user_id = $1 AND day = $2`, dayKey(t, tz)))[0]?.brain : null);
      // Twice in a row: nothing left to do the second time.
      if (b && rand() < 0.1) {
        const again = await look(t);
        if (again?.brain && again.brain.rev !== b.rev && !again.brain.messages?.length) fail("settles: looking twice changes nothing", `rev ${b.rev} -> ${again.brain.rev}`);
      }
      if (b && !b.closed && sc.follows)
        for (const x of b.blocks) {
          const s = Date.parse(x.start);
          if (x.dropped || decided.has(x.start) || s > t + every || s < t - every) continue;
          decided.add(x.start);
          const h = hourOf(s, tz);
          if (rand() < sc.follows({ hour: h, n, weekday: dow(s, tz), reminded: phone.some((m) => s - m.t < 15 * MIN && m.t - s < 20 * MIN) })) {
            const m = Math.max(5, Math.round(x.minutes * (0.8 + rand() * 0.4)));
            if (sc.finishes && x.task_id && rand() < sc.finishes) setTimeout(() => {}, 0), (ctx.finish ||= []).push([s + m * MIN, x.task_id]);
            if (rand() < (sc.forgets ?? 0)) { didIt.add(x.start); continue; } // no timer: the question comes
            todo.push([s + Math.round(rand() * 8) * MIN, m, x.task_id, x.tag_id]);
          }
        }
      for (const f of ctx.finish || []) if (f[0] <= t) await pool.query(`UPDATE tasks SET status = 'done', updated_at = now() WHERE id = $1`, [f[1]]);
      ctx.finish = (ctx.finish || []).filter((f) => f[0] > t);
      if (b?.ask && !b.closed && rand() < 0.4) {
        const settings = (await q(`SELECT * FROM settings WHERE user_id = $1`))[0];
        try {
          await answer(uid, settings, b.ask.start, didIt.has(b.ask.start), new Date(t));
        } catch (err) {
          fail("never crashes", `answer: ${err.message}`);
        }
        await catchUp();
      }
      await sc.tick?.(ctx, { n, t, hour: hourOf(t, tz), brain: b, undo: (id) => undo(uid, id) });
    }
  }

  // ---- What came of it ------------------------------------------------
  const perDay = new Map();
  for (const m of phone) if (!asked.has(m.act?.start)) perDay.set(dayKey(m.t, tz), (perDay.get(dayKey(m.t, tz)) || 0) + 1);
  const busiest = Math.max(0, ...perDay.values());
  if (busiest > 3) fail("at most 3 messages a day", `${busiest}`);
  const log = await q(`SELECT to_char(day, 'YYYY-MM-DD') AS day, kind, text, why, data FROM brain_log WHERE user_id = $1 ORDER BY at`);
  for (const e of log) if (/NaN|undefined|null\b|Infinity|\[object/.test(`${e.text} ${e.why || ""} ${JSON.stringify(e.data?.wrong || "")}${JSON.stringify(e.data?.next || "")}`)) fail("the log reads well", `${e.text} ${e.why}`);
  const replans = new Map();
  for (const e of log) if (e.kind === "replan" && e.why !== "You told me about your day.") replans.set(e.day, (replans.get(e.day) || 0) + 1);
  const mostReplans = Math.max(0, ...replans.values());
  // Being told something starts a new plan, and its patience with it.
  const spoken = (day) => log.filter((e) => e.day === day && e.kind === "you").length;
  const restless = [...replans].find(([day, n]) => n > 10 + spoken(day));
  if (restless) fail("at most 10 plan changes a day", `${restless[0]}: ${restless[1]}`);
  const weeksOf = (kind) => log.filter((e) => e.kind === kind).map((e) => (kind === "review" ? e.data.week : Math.floor((Date.parse(e.day) - Date.parse("2024-01-01")) / DAY / 7)));
  for (const k of ["review", "week"]) if (new Set(weeksOf(k)).size !== weeksOf(k).length) fail(`one ${k} a week`, "");
  const closed = (await q(`SELECT to_char(day, 'YYYY-MM-DD') AS day, brain->'closed' AS c, brain->>'target' AS target FROM day_plans WHERE user_id = $1 AND brain ? 'closed' ORDER BY day`));
  for (const c of closed) if (c.c.done > 24 * 60 || c.c.done < 0) fail("a day holds at most a day", JSON.stringify(c));
  for (const p of problems) fail("no errors logged", p);
  // Did work happen at the hours it chose? By thirds, so learning shows.
  const { workedAt } = await import("../src/brain/shared/brainLearn.js");
  const spans = (await q(`SELECT started_at, ended_at FROM sessions WHERE user_id = $1 AND ended_at IS NOT NULL`)).map((s) => [+s.started_at, +s.ended_at]);
  const chosen = (await q(`SELECT key, data FROM brain_events WHERE user_id = $1 AND kind = 'block' ORDER BY key`)).map((e) => workedAt(Date.parse(e.key), e.data.minutes, spans));
  const hits = [0, 1, 2].map((i) => chosen.slice(Math.floor((chosen.length * i) / 3), Math.floor((chosen.length * (i + 1)) / 3))).map((l) => (l.length ? Math.round((l.reduce((a, b) => a + b, 0) / l.length) * 100) : null));
  const thirds = [0, 1, 2].map((i) => closed.slice(Math.floor((closed.length * i) / 3), Math.floor((closed.length * (i + 1)) / 3)));
  const rate = (l) => { const pl = l.reduce((a, c) => a + c.c.blocks, 0); return pl ? Math.round((l.reduce((a, c) => a + c.c.blocksDone, 0) / pl) * 100) : null; };
  const avg = (l, f) => (l.length ? Math.round(l.reduce((a, c) => a + f(c), 0) / l.length) : null);
  quiet(
    `${broken.size ? "✗" : "✓"} ${sc.name.padEnd(34)} days closed ${String(closed.length).padStart(3)} | aim ${thirds.map((l) => avg(l, (c) => c.c.target)).join(">")}m, done ${thirds.map((l) => avg(l, (c) => c.c.done)).join(">")}m | aims reached ${closed.filter((c) => c.c.done >= c.c.target * 0.95).length}/${closed.length} | blocks done ${thirds.map(rate).join(">")}% | right hour ${hits.join(">")}% | messages ${(phone.length / days).toFixed(1)}/day, most ${busiest} | plan changes most ${mostReplans} ${buttons ? `| moved ${answers.later}, skipped ${answers.cant}${answers.refused ? `, refused ${answers.refused}` : ""} ` : ""}| ${Math.round(slowest)}ms`
  );
  for (const [rule, b] of broken) quiet(`    ✗ ${rule}: ${b.n}x, first ${b.first}`);
  if (process.env.SHOW) {
    for (const m of phone.slice(0, Number(process.env.SHOW))) quiet(`      ${parts(m.t, tz).weekday} ${dayKey(m.t, tz)} ${hourOf(m.t, tz).toFixed(2)}  ${m.title} | ${m.body}`);
    for (const e of log.filter((x) => ["review", "week", "slump"].includes(x.kind))) quiet(`      [${e.kind}] ${e.day} ${e.text} ${e.why || ""} ${e.data ? JSON.stringify([e.data.wrong, e.data.next]) : ""}`);
  }
  await pool.query(`DELETE FROM users WHERE id = $1`, [uid]);
  return broken.size;
}

// ---- Lives -----------------------------------------------------------
const steady = (d, r) => [[9 + r(), 60], [14 + r(), 50], ...(r() < 0.5 ? [[19, 45]] : [])];
const task = (c, title, more = {}) => {
  const m = { due_date: null, estimate_minutes: 45, recurrence: "none", deadline_id: null, ...more };
  return pool.query(`INSERT INTO tasks (user_id, title, tag_id, due_date, estimate_minutes, recurrence, deadline_id) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`, [c.uid, title, c.tags[0], m.due_date, m.estimate_minutes, m.recurrence, m.deadline_id]);
};
const iso = (c, n) => new Date(c.start + n * DAY).toISOString().slice(0, 10);
const deadline = async (c, name, day, hours) => (await pool.query(`INSERT INTO deadlines (user_id, title, tag_id, due_date, estimated_hours) VALUES ($1, $2, $3, $4, $5) RETURNING id`, [c.uid, name, c.tags[0], iso(c, day), hours])).rows[0].id;

const LIVES = [
  { name: "follows most of the plan", follows: () => 0.8, budgetHours: 15 },
  { name: "never follows, does own thing", own: (n, r) => steady(n, r), budgetHours: 15 },
  { name: "ignores everything, still opens", opens: 0.1 },
  { name: "brand new, no history", history: 0, follows: () => 0.6 },
  { name: "brand new, never logs anything", history: 0, opens: 0.02 },
  { name: "best hours not the usual ones", follows: ({ hour }) => (hour < 12 ? 0.2 : hour >= 17 ? 0.9 : 0.4), weeks: 6 },
  { name: "routine changes halfway", follows: ({ hour, n }) => ((n < 28 ? hour < 13 : hour >= 15) ? 0.85 : 0.15), weeks: 8 },
  { name: "ill for five days", follows: ({ n }) => (n >= 9 && n < 14 ? 0 : 0.8), opens: 0, own: (n) => (n === 14 ? [[15, 40]] : []) },
  { name: "quits after a week", follows: ({ n }) => (n < 7 ? 0.8 : 0), opens: 0, checkQuiet: 1 },
  { name: "night owl, past midnight", habit: (d, r) => [[21 + r(), 90], [23.5, 120]], own: (n, r) => [[21 + r(), 80], [23.5, 130]], settings: { active_hours_start: 12, active_hours_end: 24 } },
  { name: "works ten hours a day", habit: () => [[8, 170], [11.5, 170], [15.5, 170], [19.5, 90]], own: () => [[8, 170], [11.5, 170], [15.5, 170], [19.5, 90]], budgetHours: 40 },
  { name: "forgets the timer", follows: () => 0.9, forgets: 0.6 },
  { name: "forgot to stop it for 14 hours", own: (n, r) => (n % 5 === 2 ? [[9, 14 * 60]] : steady(n, r)) },
  { name: "works on every rest day", settings: { rest_day_of_week: 6 }, own: (n, r) => steady(n, r), budgetHours: 15 },
  { name: "budget of 60 hours", follows: () => 0.7, budgetHours: 60 },
  { name: "budget of one hour", follows: () => 0.7, budgetHours: 1 },
  { name: "no goal set", settings: { daily_focus_goal_seconds: null }, follows: () => 0.7 },
  { name: "goal of 15 minutes", settings: { daily_focus_goal_seconds: 900 }, follows: () => 0.7 },
  { name: "goal of 12 hours", settings: { daily_focus_goal_seconds: 43200 }, follows: () => 0.7 },
  { name: "two active hours a day", settings: { active_hours_start: 18, active_hours_end: 20 }, follows: () => 0.7 },
  { name: "active around the clock", settings: { active_hours_start: 0, active_hours_end: 24 }, follows: () => 0.7 },
  {
    name: "meetings all day, some days",
    follows: () => 0.7,
    day: (c, n) => c.calendar(n % 3 === 0 ? [{ start: new Date(c.at(n, 8)).toISOString(), end: new Date(c.at(n, 21.5)).toISOString(), title: "Offsite" }] : [{ start: new Date(c.at(n, 10)).toISOString(), end: new Date(c.at(n, 12)).toISOString(), title: "Team" }]),
    tick: (c, { hour, n }) => (n % 3 === 1 && hour === 13 ? c.calendar([{ start: new Date(c.at(n, 14)).toISOString(), end: new Date(c.at(n, 17)).toISOString(), title: "Sudden" }]) : null),
  },
  { name: "forty overdue tasks", setup: async (c) => { for (let i = 0; i < 40; i++) await task(c, `Task ${i}`, { due_date: iso(c, -1 - (i % 9)), estimate_minutes: [15, 45, 120, 600][i % 4] }); }, follows: () => 0.6, finishes: 0.5 },
  {
    name: "tasks and deadlines, repeating too",
    setup: async (c) => {
      const d = await deadline(c, "Big launch", 12, 20);
      await deadline(c, "Impossible", 2, 60);
      await deadline(c, "Long gone", -5, 5);
      await task(c, "Part of launch", { due_date: iso(c, 3), deadline_id: d });
      await task(c, "Every day", { due_date: iso(c, 0), recurrence: "daily" });
      for (let i = 0; i < 14; i++) await task(c, `Job ${i}`, { due_date: iso(c, i) });
    },
    follows: () => 0.7,
    finishes: 0.6,
    budgetHours: 15,
  },
  { name: "server asleep for hours", follows: () => 0.7, down: (n, h) => (n % 4 === 1 ? h > 9 : n % 4 === 2 ? h < 15 : n % 11 === 5) },
  { name: "everything at once (races)", follows: () => 0.7, race: true, opens: 0.2 },
  {
    name: "moves to New York, then Tokyo",
    follows: () => 0.7,
    day: async (c, n) => {
      const z = { 9: "America/New_York", 18: "Asia/Tokyo" }[n];
      if (!z) return;
      c.setTz(z);
      await pool.query(`UPDATE settings SET timezone = $2 WHERE user_id = $1`, [c.uid, z]);
    },
  },
  {
    name: "tells it about the day",
    weeks: 5,
    follows: () => 0.6,
    opens: 0.1,
    setup: async (c) => { for (let i = 0; i < 8; i++) await task(c, `Job ${i}`, { due_date: iso(c, i) }); },
    tick: async (c, { n, t, hour }) => {
      if (hour < 7 || c.rand() > 0.08) return;
      const clock = (h) => new Date(c.at(n, Math.floor(h))).toISOString();
      const h = hour + 1 + c.rand() * 6;
      const wish = [
        () => ({ minutes: 15 + Math.floor(c.rand() * 600) }),
        () => ({ from: clock(h) }),
        () => ({ to: clock(h) }),
        () => ({ out: [{ start: clock(h), end: clock(h + 1 + c.rand() * 4) }] }),
        () => ({ easy: true }),
        () => ({ focus: { type: "tag", id: c.tags[c.rand() < 0.5 ? 0 : 1] } }),
        () => ({ minutes: 120, out: [{ start: clock(h), end: clock(h + 2) }], focus: { type: "tag", id: c.tags[1] } }),
        () => null,
      ][Math.floor(c.rand() * 8)]();
      const settings = (await c.q(`SELECT * FROM settings WHERE user_id = $1`))[0];
      await tellDay(c.uid, settings, wish, new Date(t));
    },
  },
  {
    name: "rules, other days, and answers when asked",
    weeks: 6,
    follows: () => 0.45,
    opens: 0.1,
    setup: async (c) => { for (let i = 0; i < 8; i++) await task(c, `Job ${i}`, { due_date: iso(c, i) }); },
    tick: async (c, { t, hour, brain }) => {
      if (hour < 7) return;
      const settings = (await c.q(`SELECT * FROM settings WHERE user_id = $1`))[0];
      if (brain?.offer && c.rand() < 0.3) await shrink(c.uid, settings, c.rand() < 0.6, "app", new Date(t));
      if (c.rand() > 0.05) return;
      const h = 8 + Math.floor(c.rand() * 11);
      const day = ["tomorrow", "on friday", "on mondays", "on weekdays", "on weekends", "every day", "on tuesdays and thursdays", "today", "next saturday"][Math.floor(c.rand() * 9)];
      const text = [`nothing before ${h}:00 ${day}`, `nothing after ${h + 4}:00 ${day}`, `out ${day} from ${h}:00 to ${h + 2}:00`, `${1 + Math.floor(c.rand() * 6)} hours ${day}`, `go easy ${day}`, `I'm off ${day}`, `forget what I said about ${day.replace("on ", "")}`, "forget that", "how was last week?", "my cousin is visiting", "only 1 hour left"][Math.floor(c.rand() * 11)];
      const r = await say(c.uid, settings, text, null, new Date(t));
      if (!r.title || !r.text || /NaN|undefined|null|\[object/.test(`${r.title} ${r.text}`)) c.fail("replies read well", `${text}: ${r.title} ${r.text}`);
      if (r.undo && c.rand() < 0.3 && !(await undo(c.uid, r.undo, settings, new Date(t)))) c.fail("what was just said can be undone", text);
      await c.catchUp(); // planned while answering, out of look()'s sight
    },
  },
  { name: "clocks go back (New York)", tz: "America/New_York", from: "2026-10-19", follows: () => 0.7, budgetHours: 15 },
  { name: "clocks go forward (London)", tz: "Europe/London", from: "2027-03-15", follows: () => 0.7, budgetHours: 15 },
  {
    name: "chaos: deletes, edits, undoes",
    weeks: 5,
    follows: () => 0.6,
    opens: 0.2,
    race: true,
    budgetHours: 15,
    setup: async (c) => { for (let i = 0; i < 12; i++) await task(c, `Job ${i}`, { due_date: iso(c, i) }); },
    tick: async (c, { t, brain, undo: put }) => {
      if (c.rand() > 0.06) return;
      const pick = Math.floor(c.rand() * 11);
      const set = (sql, ...a) => pool.query(sql, [c.uid, ...a]);
      if (pick === 0) await set(`DELETE FROM sessions WHERE id = (SELECT id FROM sessions WHERE user_id = $1 AND ended_at IS NOT NULL ORDER BY started_at DESC LIMIT 1)`);
      if (pick === 1) await set(`DELETE FROM tasks WHERE id = (SELECT id FROM tasks WHERE user_id = $1 ORDER BY random() LIMIT 1)`);
      if (pick === 2) await set(`UPDATE settings SET active_hours_start = $2, active_hours_end = $3 WHERE user_id = $1`, 5 + Math.floor(c.rand() * 6), 18 + Math.floor(c.rand() * 7));
      if (pick === 3) await set(`UPDATE settings SET daily_focus_goal_seconds = $2 WHERE user_id = $1`, c.rand() < 0.2 ? null : 1800 + Math.floor(c.rand() * 20000));
      if (pick === 4) await set(`UPDATE settings SET rest_day_of_week = $2 WHERE user_id = $1`, c.rand() < 0.4 ? null : Math.floor(c.rand() * 7));
      if (pick === 5 && brain) await set(`UPDATE day_plans SET brain = jsonb_set(jsonb_set(brain, '{paused}', $2), '{rev}', to_jsonb((brain->>'rev')::int + 1)) WHERE user_id = $1 AND brain IS NOT NULL AND NOT brain ? 'closed'`, JSON.stringify(c.rand() < 0.4));
      if (pick === 6) for (const e of (await set(`SELECT id FROM brain_log WHERE user_id = $1 AND undo IS NOT NULL AND undone_at IS NULL`)).rows) await put(e.id);
      if (pick === 7) await set(`UPDATE budgets SET weekly_target_seconds = $2 WHERE user_id = $1`, 3600 * (1 + Math.floor(c.rand() * 50)));
      if (pick === 8) await c.put(t - 3 * HOUR, t - 2 * HOUR, null);
      if (pick === 9) await set(`UPDATE tasks SET status = CASE WHEN random() < 0.5 THEN 'done' ELSE 'open' END WHERE user_id = $1`);
      if (pick === 10) await set(`DELETE FROM tags WHERE id = (SELECT id FROM tags WHERE user_id = $1 ORDER BY random() LIMIT 1) AND (SELECT count(*) FROM tags WHERE user_id = $1) > 1`);
    },
  },
];
if (process.env.REPLAY) {
  const real = JSON.parse(fs.readFileSync(process.env.REPLAY, "utf8")).sessions.filter((s) => s.ended_at);
  const settings = { rest_day_of_week: 6, active_hours_start: 5, active_hours_end: 23 };
  LIVES.push({ name: "real: the good weeks", replay: real, from: "2026-08-24", weeks: 5, settings, budgetHours: 15 });
  LIVES.push({ name: "real: the slump, then nothing", replay: real, from: "2026-09-28", weeks: 7, settings, budgetHours: 15 });
  LIVES.push({ name: "real: coming back", replay: real, from: "2026-12-14", weeks: 2, settings, budgetHours: 15 });
}

let bad = 0;
const [part, of] = (process.env.PART || "0/1").split("/").map(Number);
const chosen = LIVES.filter((l) => l.name.includes(only)).filter((_, i) => i % of === part);
for (const life of chosen) bad += (await run(life)) ? 1 : 0;
quiet(`${chosen.length - bad} of ${chosen.length} lives passed`);
await pool.end();
process.exit(bad ? 1 : 0);
