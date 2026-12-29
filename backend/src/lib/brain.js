// The brain runs the day (HANDOVER "The brain runs the day"): it makes the
// morning plan, changes it when the day changes, and closes the evening. It
// acts by itself on the plan, block times, its own messages and unfinished
// tasks' dates. It never touches a deadline, the daily goal, a weekly budget or
// a repeating task, and it never deletes anything.
//
// step() is called by the scheduler (routes/cron.js) every few minutes and by
// the app when it opens or something changed (routes/brain.js). It's safe to
// call at any time, by both at once: the day's row is only written if it still
// is what this call read (`rev`), and the loser does nothing.
//
// The thinking is in brain/shared, a copy of the app's own planning code.
import { pool } from "../db.js";
import { log } from "./log.js";
import { sendPushToUser, sendRemindersToPhone } from "./push.js";
import { localDateISO, localHour, shiftToLocal } from "./time.js";
import { quietDays } from "./comeback.js";
import { fetchTodaysBusyBlocks, getAuthedClient, googleConfigured } from "./google.js";
import { QUALITY_MODEL_VERSION } from "./qualityModel.js";
import { MISSES_BEFORE_ASKING, aimRecord, askable, backOff, chooseAim, dayWithRoom, findSlump, hourWeights, planBlocks, routineChange, samePlan, smallerTarget, splitBlocks, usualSession, wakeHour, whyReplan } from "../brain/shared/brainPlan.js";
import { REMIND_AT, SUGGEST_AFTER, avoidHours, blockResults, chooseOption, hourWorth, messageResults, whatLearned } from "../brain/shared/brainLearn.js";
import { REVIEW_MIN_DAYS, dateKey, mondayOf, planWeek, reviewWeek, weekSlips } from "../brain/shared/brainWeek.js";
import { prepareDays, todayOdds } from "../brain/shared/dayOdds.js";
import { computeDeadlineProgress, computeAvgDailyFocusSeconds } from "../brain/shared/analytics.js";
import { computePriorityRanking } from "../brain/shared/priorityEngine.js";
import { computeProfile, computeWeekdayProfile } from "../brain/shared/profile.js";
import { effectiveWeights, isCorrected, signatureFor } from "../brain/shared/learning.js";
import { learnPlanHabits } from "../brain/shared/dayReview.js";
import { MAX_DAY, MIN_DAY, dayWish, mergeWish, ruleWords, whenWords, wishWords } from "../brain/shared/tellBrain.js";
import { MAX_RULES, daysOff, keepRule, loadRules, restoreRules } from "./brainRules.js";
import { countSessions, learnStopPoint } from "../brain/shared/focusLimits.js";
import { buildWorkLog, guessMinutes } from "../brain/shared/taskGuess.js";

const MIN = 60000;
const HISTORY = 2000;
// Before this hour it's still last night, not a new day.
const NEW_DAY_HOUR = 4;
// The last hour the day can be closed in with a message.
const LATEST_CLOSE_HOUR = 23;
const MAX_BLOCK_MESSAGES = 2;
// Two while the day runs, the morning plan included; the evening may add one, and
// only if it has something to say.
const DAY_MESSAGES = 2;
// Everything they said that holds today: `rules`, kept from before for days like
// this, with what was said today (`wish`) on top.
const told = (brain) => mergeWish(brain?.rules || null, brain?.wish || null);
// A day they asked to take easy: one reminder.
const blockMessages = (brain) => (told(brain)?.easy ? 1 : MAX_BLOCK_MESSAGES);
const hasRoom = (brain) => (brain.sent || 0) < DAY_MESSAGES;
const MESSAGE_GAP_MINUTES = 45;
let rng = Math.random;
export function _setBrainRngForTests(fn) {
  rng = fn || Math.random;
}
// A slump is news once, not every morning.
const SLUMP_NEWS_DAYS = 14;
const CALENDAR_CACHE_MS = 10 * MIN;
const REST_WAKE_MINUTES = 10;

// The shared code reads the clock with getHours() and friends, as in a browser.
// Here it has to be the person's own time zone, not the server's. Setting TZ
// takes effect at once in Node, and nothing else can run in between, because fn
// must be synchronous.
const SERVER_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;
export function inZone(tz, fn) {
  let zone = tz?.timezone;
  if (zone) {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: zone });
    } catch {
      zone = null;
    }
  }
  if (!zone) {
    const h = Math.round((tz?.offsetMinutes ?? 0) / 60);
    zone = h === 0 ? "UTC" : `Etc/GMT${h > 0 ? "-" : "+"}${Math.abs(h)}`; // the sign is reversed there
  }
  process.env.TZ = zone;
  try {
    return fn();
  } finally {
    process.env.TZ = SERVER_ZONE;
  }
}

const dur = (m) => {
  const r = Math.max(0, Math.round(m));
  const h = Math.floor(r / 60);
  return h === 0 ? `${r}m` : r % 60 ? `${h}h ${r % 60}m` : `${h}h`;
};
// "10:15 AM" in the zone that is set.
const clock = (iso) => new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
const nameDay = (key, now) => {
  const [y, m, d] = key.split("-").map(Number);
  const date = new Date(y, m - 1, d);
  const days = Math.round((date - new Date(now.getFullYear(), now.getMonth(), now.getDate())) / 86400000);
  return days === 1 ? "tomorrow" : date.toLocaleDateString("en-US", { weekday: "long" });
};
const greet = (name, text) => (name ? `${name.split(" ")[0]}, ${text[0].toLowerCase()}${text.slice(1)}` : text);

const busyCache = new Map(); // userId -> { at, blocks }
let busyForTests = null;
export function _setBrainCalendarForTests(fn) {
  busyForTests = fn;
  busyCache.clear();
}
async function calendarToday(userId, endHour, now) {
  if (busyForTests) return busyForTests(userId);
  if (!googleConfigured) return [];
  const hit = busyCache.get(userId);
  if (hit && now.getTime() - hit.at < CALENDAR_CACHE_MS) return hit.blocks;
  let blocks = hit?.blocks || [];
  try {
    const client = await getAuthedClient(userId);
    blocks = client ? await fetchTodaysBusyBlocks(userId, client, Math.min(24, endHour)) : [];
  } catch (err) {
    log.warn("brain: calendar unavailable", { userId, message: err.message });
  }
  if (busyCache.size > 1000) busyCache.clear();
  busyCache.set(userId, { at: now.getTime(), blocks });
  return blocks;
}

// The shared code expects what the browser gets: ISO strings, not Dates.
const plain = (rows) => JSON.parse(JSON.stringify(rows));

// now: the caller's, never the database's own clock, or tests with fixed dates
// stop finding their plans after some weeks.
export async function load(userId, now) {
  const q = (sql, ...more) => pool.query(sql, [userId, ...more]).then((r) => plain(r.rows));
  const [sessions, tasks, completed, tags, deadlines, plans, models, learned, slumps, events, budgets, news, phones, rules] = await Promise.all([
    q(
      `SELECT * FROM (
         SELECT s.id, s.tag_id, s.task_id, s.started_at, s.ended_at, s.source, s.quality, s.note, s.planned_minutes, s.extended_minutes,
                s.pulled_away, s.pulled_minutes, t.name AS tag_name, t.color AS tag_color, tk.title AS task_title
         FROM sessions s LEFT JOIN tags t ON t.id = s.tag_id LEFT JOIN tasks tk ON tk.id = s.task_id
         WHERE s.user_id = $1 ORDER BY s.started_at DESC LIMIT $2) x ORDER BY started_at`,
      HISTORY
    ),
    q(`SELECT t.*, tg.name AS tag_name, tg.color AS tag_color FROM tasks t LEFT JOIN tags tg ON tg.id = t.tag_id WHERE t.user_id = $1 AND t.status = 'open'`),
    q(`SELECT * FROM tasks WHERE user_id = $1 AND status = 'done' AND tag_id IS NOT NULL AND estimate_minutes IS NOT NULL ORDER BY updated_at DESC LIMIT 200`),
    q(`SELECT * FROM tags WHERE user_id = $1`),
    q(`SELECT * FROM deadlines WHERE user_id = $1 AND status = 'active'`),
    q(`SELECT to_char(day, 'YYYY-MM-DD') AS day, blocks, planned_at, brain FROM day_plans WHERE user_id = $1 AND day > $2::timestamptz - interval '45 days' ORDER BY day`, now),
    q(`SELECT model FROM quality_models WHERE user_id = $1`),
    q(`SELECT nextup, corrections FROM user_models WHERE user_id = $1`),
    q(`SELECT max(at) AS at FROM brain_log WHERE user_id = $1 AND kind = 'slump'`),
    q(`SELECT to_char(day, 'YYYY-MM-DD') AS day, at, kind, key, data FROM brain_events WHERE user_id = $1 AND kind NOT IN ('answer', 'said') AND at > $2::timestamptz - interval '240 days' ORDER BY at`, now),
    q(`SELECT * FROM budgets WHERE user_id = $1`),
    q(`SELECT kind, to_char(day, 'YYYY-MM-DD') AS day, data->>'week' AS week FROM brain_log WHERE user_id = $1 AND kind IN ('week', 'review') AND at > $2::timestamptz - interval '30 days'`, now),
    q(`SELECT 1 FROM native_push_tokens WHERE user_id = $1 AND actions LIMIT 1`),
    loadRules(userId, now),
  ]);
  return { sessions, tasks, completed, tags, deadlines, plans, model: models[0]?.model || null, learned: learned[0] || {}, slumpToldAt: slumps[0]?.at || null, events, budgets, told: news, phone: phones.length > 0, rules };
}

/** What's kept for a day, or null. A tag or task that's gone is left out. Runs
 *  inside inZone. */
function rulesFor({ rules, tags, tasks }, date) {
  const w = dayWish(rules, date);
  if (w?.focus) {
    const hit = w.focus.type === "tag" ? tags.find((t) => t.id === w.focus.id && !t.archived) : tasks.find((t) => t.id === w.focus.id);
    if (hit) w.focus = { ...w.focus, name: hit.name || hit.title };
    else delete w.focus;
  }
  return w && Object.keys(w).length ? w : null;
}

/** The hours the whole app calls their best, unless they said it's wrong. */
export function bestHours(data, settings, now) {
  const peak = computeProfile({ sessions: data.sessions.filter((s) => s.ended_at), now, skipBreaks: settings.skip_breaks !== false }).peakWindow;
  return peak && !isCorrected(data.learned.corrections || {}, "peakWindow", signatureFor.peakWindow(peak), now) ? peak : null;
}

// Everything the plan is made from. Runs inside inZone.
function think({ data, settings, busy, now, dayKey, wish = null }) {
  const history = data.sessions.filter((s) => s.ended_at);
  const running = data.sessions.find((s) => !s.ended_at) || null;
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const live = running ? [...history, { ...running, ended_at: now.toISOString() }] : history;
  const skipBreaks = settings.skip_breaks !== false;
  const { days, today, minute } = prepareDays(live, now, { skipBreaks });
  const todaySessions = live.filter((s) => new Date(s.started_at) >= midnight);
  const start = settings.active_hours_start ?? 9;
  const end = settings.active_hours_end ?? 21;
  const goalMinutes = settings.daily_focus_goal_seconds ? settings.daily_focus_goal_seconds / 60 : null;

  const corrections = data.learned.corrections || {};
  const kept = (key, v) => (v && !isCorrected(corrections, key, signatureFor[key](v), now) ? v : null);
  const peakWindow = bestHours(data, settings, now);
  const model = data.model?.version === QUALITY_MODEL_VERSION ? data.model : null;
  const rank = computePriorityRanking(data.tasks, history, data.completed, data.tags, now, model, peakWindow, effectiveWeights(data.learned.nextup?.theta));
  const workLog = buildWorkLog(history, data.tasks);
  const guessByTask = new Map();
  for (const t of data.tasks) {
    const g = t.estimate_minutes ? null : guessMinutes(t.title, t.tag_id, workLog);
    if (g) guessByTask.set(t.id, g.minutes);
  }
  const loggedByTask = new Map();
  for (const s of history) if (s.task_id) loggedByTask.set(s.task_id, (loggedByTask.get(s.task_id) || 0) + (new Date(s.ended_at) - new Date(s.started_at)) / 1000);
  const loggedTodayByTag = new Map();
  for (const s of todaySessions) if (s.tag_id) loggedTodayByTag.set(s.tag_id, (loggedTodayByTag.get(s.tag_id) || 0) + (new Date(s.ended_at) - new Date(s.started_at)) / 1000);
  const habits = learnPlanHabits(data.plans, history, now);
  const stop = kept("stopPoint", learnStopPoint(history, now));
  const deadlines = computeDeadlineProgress(data.deadlines, live, computeAvgDailyFocusSeconds(history, now, { skipBreaks }), {
    restDayOfWeek: settings.rest_day_of_week ?? null,
    weekdayHours: computeWeekdayProfile(history, now, { skipBreaks })?.hours || null,
    now,
  });
  const inputs = {
    deadlines,
    tags: data.tags,
    tagTypicalSeconds: rank.tagTypicalSeconds,
    tagEstimateStats: rank.tagEstimateStats,
    loggedByTask,
    guessByTask,
    loggedTodayByTag,
    busyBlocks: busy,
    now,
    dayStartHour: start,
    dayEndHour: end,
    maxBlocks: wish?.minutes ? null : kept("planLoad", habits.load)?.max ?? null,
    longDay: Boolean(wish?.minutes),
    lateHour: null, // the hours it picks are the person's own, late ones included
    sessionsBeforeDip: stop && !wish?.minutes ? Math.max(0, stop.after - countSessions(todaySessions, running)) : null,
    peakWindow,
  };
  const closed = data.plans.filter((p) => p.day < dayKey && p.brain?.closed).map((p) => p.brain.closed).reverse();
  // Learned from its own results so far; "That's not right" sets aside what
  // came before it.
  const usualHours = hourWeights(days);
  // A new routine: what blocks did before it says nothing about it.
  const changed = routineChange(days);
  const movedOn = changed ? days.filter((d) => d.total >= 20)[changed - 1].date : null;
  const results = blockResults(data.events, corrections.blockOdds?.at, live).filter((r) => !movedOn || new Date(r.at) >= movedOn);
  const reminders = messageResults(data.events, live, "block", now, corrections.reminderTiming?.at);
  const more = messageResults(data.events, live, "more", now, corrections.oneMoreTiming?.at);
  const weekday = now.getDay();
  const week = planWeek({ sessions: live, budgets: data.budgets, tags: data.tags, now, restDay: settings.rest_day_of_week ?? null, off: (d) => dayWish(data.rules, d)?.off, skipBreaks });
  const usual = usualSession(history);
  // Focus time without a task goes to a budget that still needs it.
  if (week?.tagId && !week.openTags.includes(usual.tagId)) usual.tagId = week.tagId;
  return {
    history,
    running,
    days,
    minute,
    done: today.total,
    todaySessions,
    midnight,
    start,
    end,
    goalMinutes,
    ranked: rank.ranked,
    inputs,
    weights: avoidHours(hourWorth({ results, usualHours, weekday, now }), isCorrected(corrections, "avoidHours", null, now) ? corrections.avoidHours.signature : null),
    reminders,
    more,
    learned: { ...whatLearned({ results, usualHours, now, reminders, more, startHour: start, endHour: end }), movedOn: movedOn?.toISOString() || null },
    usual,
    week,
    live,
    record: aimRecord(closed),
    slump: findSlump(days, now),
    dueToday: data.tasks.filter((t) => t.due_date && String(t.due_date).slice(0, 10) <= dayKey && t.recurrence === "none"),
    sessionMark: `${todaySessions.length}:${running ? "r" : todaySessions.at(-1)?.ended_at || ""}`,
  };
}

const AIM_WHY = {
  rest: "It's your rest day, so I kept it small. No reminders today.",
  week: "A bit more than usual, to stay on track this week.",
  start: "I'm still getting to know your days, so I'm starting small.",
  goal: "Your recent days show you can reach your full goal.",
  likely: "A little more than you usually do.",
  slump: "You've done less lately, so I kept today small.",
  easier: "You missed most of the last targets, so this one is easier.",
  harder: "You've reached most targets lately, so this one is higher.",
  told: "I planned it around what you told me.",
};
const REPLAN_WHY = {
  said: () => "You told me about your day.",
  late: (r) => (r.count > 1 ? `${r.count} planned sessions didn't start.` : `“${r.title}” didn't start on time.`),
  busy: (r) => `“${r.title}” clashed with your calendar.`,
  done: () => "You finished a task.",
  new: (r) => `“${r.title}” is due today.`,
  ahead: () => "You've done more than planned.",
  short: () => "Your last session was shorter than planned.",
  skip: (r) => `You couldn't do “${r.title}” then.`,
};

async function writeLog(userId, day, now, { kind, text, why = null, undo = null }) {
  const { rows } = await pool.query(`INSERT INTO brain_log (user_id, day, at, kind, text, why, undo) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`, [userId, day, now, kind, text, why, undo ? JSON.stringify(undo) : null]);
  return rows[0].id;
}

// Writes the day only if nobody else has since it was read. firstBlocks: the
// plan as made, kept for the evening review unless there already is one.
async function save(userId, day, before, next, firstBlocks = null) {
  const brain = { ...next, rev: (before?.rev || 0) + 1 };
  if (!before) {
    const { rowCount } = await pool.query(
      `INSERT INTO day_plans (user_id, day, blocks, planned_at, brain) VALUES ($1, $2, $3, now(), $4)
       ON CONFLICT (user_id, day) DO UPDATE SET brain = $4, updated_at = now(),
         blocks = CASE WHEN day_plans.planned_at IS NULL THEN EXCLUDED.blocks ELSE day_plans.blocks END,
         planned_at = COALESCE(day_plans.planned_at, now())
       WHERE day_plans.brain IS NULL`,
      [userId, day, JSON.stringify(firstBlocks || []), JSON.stringify(brain)]
    );
    return rowCount === 1 ? brain : null;
  }
  const { rowCount } = await pool.query(`UPDATE day_plans SET brain = $3, updated_at = now() WHERE user_id = $1 AND day = $2 AND (brain->>'rev')::int = $4`, [
    userId,
    day,
    JSON.stringify(brain),
    before.rev,
  ]);
  return rowCount === 1 ? brain : null;
}

// act: what its buttons do, on phones that can show them (PlanNotifier.java).
async function tell(userId, settings, { title, body, tag, act }) {
  return sendPushToUser(userId, { title, body: greet(settings.display_name, body), tag, url: "/?tab=today", ...(act ? { act } : {}) });
}

// One row per block or message; a block's result may still improve ("yes, I did
// that"), a message is never rewritten.
async function record(userId, day, now, kind, key, data) {
  await pool
    .query(
      `INSERT INTO brain_events (user_id, day, at, kind, key, data) VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (user_id, kind, key) DO UPDATE SET data = brain_events.data || EXCLUDED.data, at = EXCLUDED.at WHERE brain_events.kind = 'block'`,
      [userId, day, now, kind, key, JSON.stringify(data)]
    )
    .catch((err) => log.warn("brain: event not recorded", { userId, message: err.message }));
}

/** What was tapped on a reminder, kept beside it (same key; the first answer
 *  counts). Only stored for now, so there's something to learn from later: a
 *  message with `buttons` and no answer was ignored. */
export const messageKey = (kind, start) => `${kind}:${new Date(start).toISOString()}`;
export async function recordAnswer(userId, settings, key, data, now = new Date()) {
  const day = localDateISO(shiftToLocal(now, { timezone: settings.timezone, offsetMinutes: settings.timezone_offset_minutes }));
  await record(userId, day, now, "answer", key, data);
}

const localTime = (iso) => ({ hour: new Date(iso).getHours() + new Date(iso).getMinutes() / 60, weekday: new Date(iso).getDay() });
function recordBlocks(userId, day, now, tz, rows, all) {
  const facts = inZone(tz, () =>
    rows.map((r) => ({
      key: new Date(r.block.start).toISOString(),
      data: { ...localTime(r.block.start), minutes: r.block.minutes, kind: r.block.kind, tag_id: r.block.tag_id, place: all.indexOf(r.block), status: r.status, logged: Math.round(r.logged / 60) },
    }))
  );
  return Promise.all(facts.map((f) => record(userId, day, now, "block", f.key, f.data)));
}

// ---- Morning ---------------------------------------------------------
async function makePlan({ userId, day, settings, data, mind, now, tz, quietly, light = false, rules = null }) {
  const plan = inZone(tz, () => {
    const own = chooseAim({ days: mind.days, minute: mind.minute, done: mind.done, goalMinutes: mind.goalMinutes, record: mind.record, slump: mind.slump, week: mind.week, light });
    const minutes = targetFor(own.minutes, rules);
    const aim = minutes === own.minutes ? own : { ...own, minutes, why: "told" };
    const blocks = planBlocks({ ranked: mind.ranked, inputs: mind.inputs, aim: aim.minutes, done: mind.done, weights: mind.weights, usual: mind.usual, first: rules?.focus || null });
    const fits = mind.done + blocks.reduce((a, b) => a + b.minutes, 0);
    // No room for all of it: aim for what fits rather than promise the rest.
    const target = Math.min(aim.minutes, Math.max(Math.round(fits / 10) * 10, 10));
    const first = blocks[0];
    return {
      aim: { ...aim, minutes: target },
      base: own.minutes,
      blocks,
      summary: first ? `Today's target: ${dur(target)}. Start with ${first.title} at ${clock(first.start)}.` : `Today's target: ${dur(target)}.`,
      why: `${target < aim.minutes ? "That's what still fits today." : AIM_WHY[aim.why]}${blocks.length ? ` ${blocks.length} ${blocks.length === 1 ? "session" : "sessions"} planned, at times that suit you.` : ""}`,
    };
  });
  if (plan.blocks.length === 0) return null; // nothing fits any more today
  const slips = !light && inZone(tz, () => weekSlips(mind.week, now) && !data.told.some((t) => t.kind === "week" && new Date(`${t.day}T00:00:00`) >= mondayOf(now)));
  const loud = !quietly && mind.todaySessions.length === 0;
  const news = mind.slump && (!data.slumpToldAt || now - new Date(data.slumpToldAt) > SLUMP_NEWS_DAYS * 86400000);
  const brain = await save(
    userId,
    day,
    null,
    { ...(mind.slump ? { slump: { recent: Math.round(mind.slump.recent), usual: Math.round(mind.slump.usual) } } : {}), ...(light ? { light: true } : {}), ...(rules ? { rules, base: plan.base } : {}), target: plan.aim.minutes, why: plan.why, blocks: plan.blocks, due: mind.dueToday.map((t) => t.id), mark: mind.sessionMark, messages: [], sent: loud ? 1 : 0, messagedAt: loud ? now.toISOString() : null, madeAt: now.toISOString() },
    plan.blocks
  );
  if (!brain) return null;
  const slowed = news ? `You did about ${dur(mind.slump.recent)} a day last week, down from ${dur(mind.slump.usual)}.` : null;
  if (slowed) await writeLog(userId, day, now, { kind: "slump", text: slowed, why: "I'll keep your days small until you're back on track." });
  const w = mind.week;
  const slipping = slips ? `You've done ${dur(w.done)} of ${dur(w.target)} for ${w.name}, with ${w.daysLeft} days left.` : null;
  if (slips)
    await writeLog(userId, day, now, {
      kind: "week",
      text: `${slipping} At your usual pace, you'll probably miss it.`,
      why: w.lost ? "It's too much to catch up now, so I'm planning normal days." : `You'd need ${dur(w.perDay)} a day.${w.perDay > plan.aim.minutes + 15 ? ` That's a lot, so I'm planning ${dur(plan.aim.minutes)} today.` : ""}`,
    });
  await writeLog(userId, day, now, { kind: "plan", text: plan.summary, why: plan.why });
  if (loud) {
    // The morning message can ask how you slept, so that's no message more.
    const { rows: asked } = await pool.query(`SELECT 1 FROM day_checkins WHERE user_id = $1 AND day = $2 AND sleep IS NOT NULL`, [userId, day]);
    const act = settings.checkin_enabled === false || asked.length ? { kind: "plan", id: `plan:${day}`, day } : { kind: "morning", id: `morning:${day}`, day };
    await tell(userId, settings, slowed ? { title: "An easier day today", body: `${slowed} ${plan.summary}`, tag: "brain-plan", act } : slips ? { title: "You're behind this week", body: `${slipping} ${plan.summary}`, tag: "brain-plan", act } : { title: "Your day is planned", body: plan.summary, tag: "brain-plan", act });
    await record(userId, day, now, "message", `plan:${day}`, { type: slowed ? "slump" : "plan", ...inZone(tz, () => localTime(now)) });
  }
  return brain;
}

// ---- During the day --------------------------------------------------
async function adjust({ userId, day, brain, data, mind, busy, now, tz }) {
  if (mind.running) return brain; // never while someone is working
  const sessionChanged = brain.mark !== mind.sessionMark;
  const wish = told(brain);
  // The goal was lowered since: the aim comes down with it.
  if (mind.goalMinutes && brain.target > mind.goalMinutes && !wish?.minutes) {
    const lower = await save(userId, day, brain, { ...brain, target: mind.goalMinutes });
    if (!lower) return brain;
    brain = lower;
  }
  // Reached, and then a session was deleted or an added one undone.
  if (brain.reached && mind.done < brain.target * 0.95) {
    const again = await save(userId, day, brain, { ...brain, reached: false });
    if (!again) return brain;
    brain = again;
  }
  if (mind.done >= brain.target * 0.95) {
    if (brain.reached) return brain;
    const next = await save(userId, day, brain, { ...brain, reached: true, heard: false, mark: mind.sessionMark, blocks: brain.blocks });
    if (!next) return brain;
    const odds = inZone(tz, () => todayOdds(mind.days, { minute: mind.minute, done: mind.done, goalMinutes: mind.goalMinutes }));
    const goalLeft = mind.goalMinutes && mind.done < mind.goalMinutes && odds?.chance != null;
    await writeLog(userId, day, now, {
      kind: "reached",
      text: `Target reached: ${dur(mind.done)}. Anything more is a bonus.`,
      why: goalLeft ? `Your full goal of ${dur(mind.goalMinutes)} is ${odds.chance >= 0.7 ? "likely today" : odds.chance >= 0.3 ? "still possible today" : "a long way off today"}.` : null,
    });
    return next;
  }
  const result = inZone(tz, () => {
    const why = brain.heard ? { kind: "said" } : brain.skipped ? { kind: "skip", title: brain.skipped } : whyReplan({ blocks: brain.blocks, aim: brain.target, done: mind.done, sessions: mind.todaySessions, openTasks: data.tasks, busy, dueToday: mind.dueToday, seenDue: brain.due, sessionChanged, now });
    if (!why) return null;
    const { pending, behind, done } = splitBlocks(brain.blocks, mind.todaySessions, data.tasks, now);
    // Changes in a row with nothing logged in between.
    const misses = why.kind !== "late" ? 0 : brain.missed?.mark === mind.sessionMark ? brain.missed.n + 1 : 1;
    const lates = (brain.lates || 0) + (why.kind === "late" ? 1 : 0); // today
    const fresh = planBlocks({ notBefore: now.getTime() + (why.kind === "skip" ? SKIP_WAIT_MINUTES : backOff(misses, misses ? lates : 0)) * MIN, ranked: mind.ranked, inputs: mind.inputs, aim: brain.target, done: mind.done, weights: mind.weights, usual: mind.usual, blocksBehind: done, first: wish?.focus || null });
    const fits = mind.done + fresh.reduce((a, b) => a + b.minutes, 0);
    const target = fits < brain.target - 15 ? Math.max(10, Math.round(fits / 10) * 10) : brain.target;
    const old = pending.map((p) => p.block);
    const changed = !samePlan(old, fresh) || target !== brain.target;
    const next = fresh[0];
    const text = next
      ? `${target !== brain.target ? `New target: ${dur(target)}. ` : ""}Next: ${next.title} at ${clock(next.start)}.`
      : target !== brain.target || why.kind === "late"
        ? `There's no time left for more today. You did ${dur(mind.done)}.`
        : "Nothing more to do today.";
    // `dropped`: missed, or finished before its time, and dealt with.
    // Missed in silence: perhaps it was done without the timer (ask(), below).
    const missed = [...pending.filter((p) => p.logged < 60 && new Date(p.block.start) <= now), ...behind.filter((p) => p.status === "missed" && !p.block.dropped)];
    return { misses, lates, missed, resolved: [...behind.filter((p) => !p.block.dropped && new Date(p.block.start) <= now), ...missed.filter((m) => !behind.includes(m)).map((m) => ({ ...m, status: "missed" }))], why, changed, text, target: next || why.kind !== "late" ? target : brain.target, blocks: [...behind.map((p) => ({ ...p.block, ...(p.status === "missed" || new Date(p.block.start) > now ? { dropped: true } : {}) })), ...fresh] };
  });
  if (!result) return sessionChanged ? (await save(userId, day, brain, { ...brain, mark: mind.sessionMark })) || brain : brain;
  const waiting = [...(brain.silent || []), ...result.missed.map((m) => m.block)].slice(-3);
  // Missed today, in silence or by "Can't now". From the second on, once a day:
  // still this much, or smaller? The plan goes on meanwhile (HANDOVER "It asks
  // before giving up on the day").
  const slips = (brain.slips || 0) + result.missed.length + (result.why.kind === "skip" ? 1 : 0);
  const moreToCome = result.blocks.some((b) => !b.dropped && new Date(b.start) > now);
  const to = slips > (brain.slips || 0) && slips >= MISSES_BEFORE_ASKING && !brain.offered && moreToCome && !wish?.easy && !brain.light ? smallerTarget(result.target, mind.done) : null;
  const offer = to ? { offered: true, offer: { from: result.target, to: Math.round(to), at: now.toISOString() } } : {};
  const next = await save(userId, day, brain, { ...brain, slips, ...offer, target: result.target, blocks: result.blocks, mark: mind.sessionMark, heard: false, ...(result.why.kind === "said" && mind.done >= result.target * 0.95 ? { reached: true } : {}), skipped: null, silent: waiting, due: mind.dueToday.map((t) => t.id), missed: result.misses ? { n: result.misses, mark: mind.sessionMark } : null, lates: result.lates });
  if (!next) return brain;
  await recordBlocks(userId, day, now, tz, result.resolved, brain.blocks);
  if (result.changed) await writeLog(userId, day, now, { kind: "replan", text: result.text, why: REPLAN_WHY[result.why.kind](result.why) });
  return next;
}

// What the phone needs to show a reminder and start the session from it.
const reminderFor = (block) => ({ id: `block:${new Date(block.start).toISOString()}`, start: new Date(block.start).toISOString(), title: block.title, minutes: block.minutes, tag_id: block.tag_id ?? null, task_id: block.task_id ?? null });

const key = (list) => list.map((r) => [r.id, r.at, r.title, r.minutes, r.tag_id, r.task_id].join("|")).join("\n");

/**
 * Tells the phone which reminders to give, so that they come on time while this
 * server sleeps or the phone is offline. remind() still sends its own message;
 * the phone shows whichever comes first and drops the other (same id). When to
 * remind is chosen ahead here (`pre`) by the same rules, and remind() uses that
 * choice and records it once it's time, so what's learned stays fair.
 */
async function syncPhone({ userId, day, settings, brain, data, mind, now, tz }) {
  if (!data.phone) return brain;
  const pre = {};
  const list = [];
  if (settings.push_enabled !== false && !brain.paused && !brain.closed && !brain.reached && !brain.light && !mind.running) {
    const pending = inZone(tz, () => splitBlocks(brain.blocks, mind.todaySessions, data.tasks, now).pending)
      .filter((p) => p.logged < 60 && !p.block.dropped && !brain.messages.includes(p.block.start))
      .sort((a, b) => new Date(a.block.start) - new Date(b.block.start));
    let room = DAY_MESSAGES - (brain.sent || 0);
    let chosen = Object.keys(brain.arms || {}).length;
    let last = brain.messagedAt ? new Date(brain.messagedAt).getTime() : 0;
    for (const { block } of pending) {
      let option = brain.arms?.[block.start];
      const isNew = option === undefined;
      if (isNew) {
        if (room <= 0 || chosen >= blockMessages(brain)) break;
        option = brain.pre?.[block.start] ?? chooseOption(mind.reminders, REMIND_AT, rng);
        pre[block.start] = option;
        chosen += 1;
      }
      if (option === "held") continue;
      const at = new Date(block.start).getTime() + option * MIN;
      if (isNew && at - last < MESSAGE_GAP_MINUTES * MIN) continue;
      if (isNew) room -= 1;
      last = at;
      if (at > now.getTime()) list.push({ at: new Date(at).toISOString(), ...reminderFor(block) });
    }
  }
  // Not JSON.stringify of the whole: the database gives fields back in its own order.
  const told = key(brain.phone || []) === key(list);
  if (told && Object.keys(pre).length === Object.keys(brain.pre || {}).length && Object.entries(pre).every(([k, v]) => brain.pre[k] === v)) return brain;
  const saved = await save(userId, day, brain, { ...brain, pre, phone: list });
  if (!saved) return brain;
  if (!told) await sendRemindersToPhone(userId, list);
  return saved;
}

// "In 15 min" and "Can't now" on a reminder. The day's plan and the block, or null.
const SKIP_WAIT_MINUTES = 60;
async function openBlock(userId, start) {
  const { rows } = await pool.query(`SELECT to_char(day, 'YYYY-MM-DD') AS day, brain FROM day_plans WHERE user_id = $1 AND brain IS NOT NULL ORDER BY day DESC LIMIT 1`, [userId]);
  const brain = rows[0]?.brain;
  if (!brain || brain.closed) return null;
  const t = new Date(start).getTime();
  const block = brain.blocks.find((b) => new Date(b.start).getTime() === t && !b.dropped);
  return block ? { day: rows[0].day, brain, block } : null;
}

/** Moves a block to `to`, and the ones after it out of its way. */
export async function snooze(userId, settings, start, to, now = new Date()) {
  const found = await openBlock(userId, start);
  if (!found) return false;
  const { day, brain, block } = found;
  const at = new Date(to);
  let free = at.getTime() + (block.minutes + 5) * MIN;
  const blocks = brain.blocks
    .map((b) => (b === block ? { ...b, start: at.toISOString() } : b))
    .sort((a, b) => new Date(a.start) - new Date(b.start))
    .map((b) => {
      const s = new Date(b.start).getTime();
      if (b.dropped || s < now.getTime() || s === at.getTime() || s >= free) return b;
      const next = Math.ceil(free / (5 * MIN)) * 5 * MIN;
      free = next + (b.minutes + 5) * MIN;
      return { ...b, start: new Date(next).toISOString() };
    });
  // Asked for, so it's on time, isn't held back and takes no room from others.
  const saved = await save(userId, day, brain, { ...brain, blocks, arms: { ...(brain.arms || {}), [at.toISOString()]: 0 } });
  if (!saved) return false;
  const tz = { timezone: settings.timezone, offsetMinutes: settings.timezone_offset_minutes };
  await writeLog(userId, day, now, { kind: "you", text: `You moved ${block.title} to ${inZone(tz, () => clock(at))}.` });
  return true;
}

/** "Can't now": the block counts as missed, and the plan is made again without
 *  it at the next look (adjust), an hour from now at the earliest. */
export async function skip(userId, settings, start, now = new Date()) {
  const found = await openBlock(userId, start);
  if (!found) return false;
  const { day, brain, block } = found;
  const saved = await save(userId, day, brain, { ...brain, blocks: brain.blocks.filter((b) => b !== block), skipped: block.title });
  if (!saved) return false;
  await recordBlocks(userId, day, now, { timezone: settings.timezone, offsetMinutes: settings.timezone_offset_minutes }, [{ block, status: "missed", logged: 0 }], brain.blocks);
  return true;
}

const spoke = (brain, now, minutes) => brain.messagedAt && now - new Date(brain.messagedAt) < minutes * MIN;

// One message about a block, before, at or after its start: which is learned
// (brainLearn.js), and one time in five it's none, to compare with. The choice is
// recorded when it's made. At most two blocks a day.
async function remind({ userId, day, settings, brain, data, mind, now, tz }) {
  if (mind.running || brain.reached) return brain;
  const p = inZone(tz, () => splitBlocks(brain.blocks, mind.todaySessions, data.tasks, now).pending[0]);
  if (!p || p.logged >= 60) return brain;
  const { block } = p;
  const since = (now - new Date(block.start)) / MIN; // negative: still to come
  const arms = brain.arms || {};
  let option = arms[block.start];
  if (option === undefined) {
    if (!hasRoom(brain) || since < -12 || since > 5 || Object.keys(arms).length >= blockMessages(brain) || spoke(brain, now, MESSAGE_GAP_MINUTES)) return brain;
    option = brain.pre?.[block.start] ?? chooseOption(mind.reminders, REMIND_AT, rng); // `pre`: already told to the phone
    const chosen = await save(userId, day, brain, { ...brain, arms: { ...arms, [block.start]: option }, sent: (brain.sent || 0) + (option === "held" ? 0 : 1) });
    if (!chosen) return brain;
    brain = chosen;
    const held = option === "held";
    await record(userId, day, now, "message", `block:${new Date(block.start).toISOString()}`, { type: "block", buttons: data.phone, held, offset: held ? null : option, ...inZone(tz, () => localTime(block.start)), minutes: block.minutes, kind: block.kind, done: Math.round(mind.done), target: brain.target });
  }
  if (option === "held" || brain.messages.includes(block.start) || since < option || since >= option + 15) return brain;
  const saved = await save(userId, day, brain, { ...brain, messages: [...brain.messages, block.start], messagedAt: now.toISOString() });
  if (!saved) return brain;
  const what = `${block.title}, ${dur(block.minutes)}`;
  const soon = Math.round(-since);
  const title = soon >= 3 ? `In ${soon} minutes: ${what}` : since < 8 ? `Now: ${what}` : `Still time for ${what}`;
  await tell(userId, settings, { title, body: `${mind.done >= 1 ? `You've done ${dur(mind.done)} of ${dur(brain.target)} today.` : `Today's target is ${dur(brain.target)}.`} Tap to start.`, tag: "brain-block", act: { kind: "block", ...reminderFor(block) } });
  await writeLog(userId, day, now, { kind: "message", text: `Reminded you: ${what} at ${inZone(tz, () => clock(block.start))}.` });
  return saved;
}

// "One more?" once a day, some minutes after a session, when the aim isn't
// reached and the next block is far off. More sessions, not longer ones, make
// the big days. How long after is learned the same way.
async function suggest({ userId, day, settings, brain, data, mind, now, tz }) {
  if (mind.running || brain.reached || told(brain)?.easy) return brain;
  const last = mind.todaySessions.at(-1);
  if (!last || !last.ended_at) return brain;
  const ended = new Date(last.ended_at);
  const since = (now - ended) / MIN;
  if (!brain.more) {
    if (!hasRoom(brain) || since > 14 || ended - new Date(last.started_at) < 15 * MIN) return brain;
    const next = inZone(tz, () => splitBlocks(brain.blocks, mind.todaySessions, data.tasks, now).pending[0]);
    if (next && new Date(next.block.start) - ended < 60 * MIN) return brain; // the plan has it covered
    const option = chooseOption(mind.more, SUGGEST_AFTER, rng);
    const chosen = await save(userId, day, brain, { ...brain, more: { end: last.ended_at, option }, sent: (brain.sent || 0) + (option === "held" ? 0 : 1) });
    if (!chosen) return brain;
    brain = chosen;
    const held = option === "held";
    await record(userId, day, now, "message", `more:${ended.toISOString()}`, { type: "more", buttons: data.phone, held, offset: held ? null : option, ...inZone(tz, () => localTime(ended)), done: Math.round(mind.done), target: brain.target });
  }
  const { end, option, said } = brain.more;
  if (said || option === "held" || end !== last.ended_at || since < option || since >= option + 15 || spoke(brain, now, 20)) return brain;
  const saved = await save(userId, day, brain, { ...brain, more: { ...brain.more, said: true }, messagedAt: now.toISOString() });
  if (!saved) return brain;
  const left = brain.target - mind.done;
  const minutes = Math.min(mind.usual.minutes, Math.max(15, Math.ceil(left / 5) * 5));
  const body = minutes >= left ? `Do ${dur(minutes)} now to reach today's target.` : `You've done ${dur(mind.done)} of ${dur(brain.target)} today. Do another ${dur(minutes)}?`;
  await tell(userId, settings, { title: "One more?", body, tag: "brain-more", act: { kind: "more", id: `more:${new Date(end).toISOString()}`, title: "One more", minutes, tag_id: mind.usual.tagId ?? null, task_id: null } });
  await writeLog(userId, day, now, { kind: "message", text: `Suggested one more session, ${dur(minutes)}.` });
  return saved;
}

// "Still want 3h today, or should I make it smaller?" (adjust sets `offer`). It
// waits on Today, and is said aloud if the day has a message left. Gone as soon as
// it no longer fits what's done or planned.
async function offerSmaller({ userId, day, settings, brain, data, mind, now, tz }, speak) {
  const { offer } = brain;
  if (!offer || mind.running) return brain;
  const open = splitBlocks(brain.blocks, mind.todaySessions, data.tasks, now).pending.some((p) => !p.block.dropped);
  if (brain.reached || brain.target !== offer.from || mind.done + 10 > offer.to || !open) return (await save(userId, day, brain, { ...brain, offer: null })) || brain;
  // "Did you do it?" goes first: a yes there may be all that was missing.
  const askFirst = !brain.asked && (brain.silent || []).some((b) => now - new Date(b.start) < 6 * 60 * MIN);
  if (!speak || offer.told || askFirst || !hasRoom(brain) || spoke(brain, now, MESSAGE_GAP_MINUTES)) return brain;
  const saved = await save(userId, day, brain, { ...brain, offer: { ...offer, told: true }, sent: (brain.sent || 0) + 1, messagedAt: now.toISOString() });
  if (!saved) return brain;
  await tell(userId, settings, {
    title: `Still want ${dur(offer.from)} today?`,
    body: `${mind.done >= 1 ? `You've done ${dur(mind.done)}. ` : ""}I can make it ${dur(offer.to)} instead.`,
    tag: "brain-shrink",
    act: { kind: "shrink", id: `shrink:${day}`, from: dur(offer.from), to: dur(offer.to) },
  });
  await writeLog(userId, day, now, { kind: "message", text: `Asked if you still want ${dur(offer.from)} today.` });
  await record(userId, day, now, "message", `shrink:${day}`, { type: "shrink", buttons: data.phone, ...inZone(tz, () => localTime(now)), done: Math.round(mind.done), target: offer.from, to: offer.to });
  return saved;
}

/** The answer to it. Returns false when there's no such question any more. */
export async function shrink(userId, settings, smaller, via, now = new Date()) {
  const tz = { timezone: settings.timezone, offsetMinutes: settings.timezone_offset_minutes };
  const day = localDateISO(shiftToLocal(now, tz));
  const { rows } = await pool.query(`SELECT brain FROM day_plans WHERE user_id = $1 AND day = $2 AND brain IS NOT NULL`, [userId, day]);
  const brain = rows[0]?.brain;
  if (!brain?.offer || brain.closed || brain.paused) return false;
  const { from, to } = brain.offer;
  if (smaller) {
    if ((await setToday(userId, settings, { minutes: to }, now, { shrunk: true })).problem) return false;
  } else {
    if (!(await save(userId, day, brain, { ...brain, offer: null }))) return false;
    await writeLog(userId, day, now, { kind: "you", text: `You kept today's target: ${dur(from)}.` });
  }
  await record(userId, day, now, "answer", `shrink:${day}`, { answer: smaller ? "smaller" : "keep", from, to, via });
  return true;
}

// "Did you do Dev, 2:00 to 2:50 PM?" about the newest block that passed in
// silence. One message a day; the question also waits on Today.
async function ask({ userId, day, settings, brain, data, mind, now, tz }, speak) {
  if (mind.running) return brain;
  const silent = brain.silent || [];
  const block = [...silent].reverse().find((b) => askable(b, mind.todaySessions, now));
  if (!block) {
    // The question on screen no longer holds: something was logged since.
    return brain.ask && !askable(brain.ask, mind.todaySessions, now) ? (await save(userId, day, brain, { ...brain, ask: null })) || brain : brain;
  }
  if (brain.ask?.start === block.start) return brain;
  const aloud = speak && !brain.asked && hasRoom(brain) && (!brain.messagedAt || now - new Date(brain.messagedAt) >= MESSAGE_GAP_MINUTES * MIN);
  const saved = await save(userId, day, brain, { ...brain, ask: block, ...(aloud ? { asked: true, sent: (brain.sent || 0) + 1, messagedAt: now.toISOString() } : {}) });
  if (!saved || !aloud) return saved || brain;
  const when = inZone(tz, () => `${clock(block.start)} to ${clock(new Date(new Date(block.start).getTime() + block.minutes * MIN))}`);
  await tell(userId, settings, { title: `Did you do ${block.title}?`, body: `It was planned for ${when}. If you did it, tap to add it.`, tag: "brain-ask", act: { kind: "ask", id: `ask:${new Date(block.start).toISOString()}`, start: new Date(block.start).toISOString(), title: block.title } });
  await writeLog(userId, day, now, { kind: "message", text: `Asked if you did ${block.title}, ${when}.` });
  await record(userId, day, now, "message", `ask:${new Date(block.start).toISOString()}`, { type: "ask", buttons: data.phone, ...inZone(tz, () => localTime(now)) });
  return saved;
}

/** The answer to it. yes: log the block as a session. Returns false when there's
 *  no such question any more, or that time has been logged since. */
export async function answer(userId, settings, start, yes, now = new Date()) {
  const tz = { timezone: settings.timezone, offsetMinutes: settings.timezone_offset_minutes };
  const { rows } = await pool.query(`SELECT to_char(day, 'YYYY-MM-DD') AS day, brain FROM day_plans WHERE user_id = $1 AND brain->'ask'->>'start' = $2 ORDER BY day DESC LIMIT 1`, [userId, start]);
  if (!rows[0]) return false;
  const { day, brain } = rows[0];
  const block = brain.ask;
  const saved = await save(userId, day, brain, { ...brain, ask: null, silent: (brain.silent || []).filter((b) => b.start !== block.start) });
  if (!saved) return false;
  if (!yes) return true;
  const from = new Date(block.start);
  const to = new Date(from.getTime() + block.minutes * MIN);
  // The tag or task may be gone by now: log the time without them.
  const { rows: added } = await pool.query(
    `INSERT INTO sessions (user_id, tag_id, task_id, started_at, ended_at, source)
     SELECT $1, (SELECT id FROM tags WHERE id = $2 AND user_id = $1), (SELECT id FROM tasks WHERE id = $3 AND user_id = $1), $4, $5, 'manual'
     WHERE NOT EXISTS (SELECT 1 FROM sessions WHERE user_id = $1 AND started_at < $5 AND COALESCE(ended_at, now()) > $4)
     RETURNING id`,
    [userId, block.tag_id, block.task_id, from, to]
  );
  if (!added[0]) return false;
  await writeLog(userId, day, now, { kind: "added", text: `Added ${block.title}, ${dur(block.minutes)} from ${inZone(tz, () => clock(from))}.`, why: "You said you did it without the timer.", undo: { type: "session_added", session_id: added[0].id, from, to } });
  await record(userId, day, now, "block", from.toISOString(), { status: "done", logged: block.minutes, byHand: true });
  return true;
}

/** Why a planned session didn't happen, after "No". Kept with what became of it. */
export const REASONS = ["busy", "tired", "forgot", "mood"];
export async function explain(userId, start, reason) {
  const { rowCount } = await pool.query(`UPDATE brain_events SET data = data || jsonb_build_object('reason', $3::text) WHERE user_id = $1 AND kind = 'block' AND key = $2 AND data->>'status' <> 'done'`, [
    userId,
    new Date(start).toISOString(),
    reason,
  ]);
  return rowCount === 1;
}

// ---- What they tell it (frontend src/tellBrain.js) --------------------
// The times they said no to, as if they were in the calendar.
function wishBusy(w, now) {
  const at = (h) => new Date(now.getFullYear(), now.getMonth(), now.getDate(), h).toISOString();
  return [...(w.from ? [{ start: at(0), end: w.from }] : []), ...(w.to ? [{ start: w.to, end: at(24) }] : []), ...(w.out || [])].map((b) => ({ ...b, title: "Away" }));
}

const isTime = (v) => typeof v === "string" && v.length <= 30 && !Number.isNaN(Date.parse(v));
/** Only what a wish may hold, or null when something in it isn't right. */
export function cleanWish(w) {
  if (!w || typeof w !== "object" || Array.isArray(w)) return null;
  const out = {};
  if (w.minutes != null) {
    if (!Number.isInteger(w.minutes) || w.minutes < MIN_DAY || w.minutes > 24 * 60) return null;
    out.minutes = w.minutes;
    if (w.more != null) {
      if (!Number.isInteger(w.more) || w.more < MIN_DAY || w.more > MAX_DAY) return null;
      out.more = w.more;
    }
  }
  if (w.easy) out.easy = true;
  for (const k of ["from", "to"])
    if (w[k] != null) {
      if (!isTime(w[k])) return null;
      out[k] = new Date(w[k]).toISOString();
    }
  if (w.out != null) {
    if (!Array.isArray(w.out) || !w.out.length || w.out.length > 6 || !w.out.every((o) => isTime(o?.start) && isTime(o?.end) && Date.parse(o.end) > Date.parse(o.start))) return null;
    out.out = w.out.map((o) => ({ start: new Date(o.start).toISOString(), end: new Date(o.end).toISOString() }));
  }
  if (w.focus != null) {
    if (!["tag", "task"].includes(w.focus.type) || typeof w.focus.id !== "string") return null;
    out.focus = { type: w.focus.type, id: w.focus.id };
  }
  return Object.keys(out).length ? out : null;
}

const EASY_SHARE = 0.6;
const targetFor = (base, w) => w?.minutes || (w?.easy ? Math.max(30, Math.round((base * EASY_SHARE) / 10) * 10) : base);

async function nameOf(userId, { type, id }) {
  const { rows } = await pool.query(type === "tag" ? `SELECT name FROM tags WHERE id::text = $1 AND user_id = $2` : `SELECT title AS name FROM tasks WHERE id::text = $1 AND user_id = $2 AND status = 'open'`, [id, userId]);
  return rows[0]?.name || null;
}
const GONE = "That tag or task isn't there any more.";
const BUSY = "Something changed at the same moment. Try again.";

/** Keeps what they said about today and has the plan made again (adjust) at the
 *  next look. wish: null takes it all back. shrunk: it's the smaller target the
 *  brain offered itself. Returns { problem } or { id } (of its line in the log,
 *  which can be undone). */
export async function setToday(userId, settings, wish, now = new Date(), { shrunk = false } = {}) {
  const tz = { timezone: settings.timezone, offsetMinutes: settings.timezone_offset_minutes };
  const day = localDateISO(shiftToLocal(now, tz));
  if (wish?.focus) {
    const name = await nameOf(userId, wish.focus);
    if (!name) return { problem: GONE };
    wish = { ...wish, focus: { ...wish.focus, name } };
  }
  if (localHour(shiftToLocal(now, tz)) >= Math.min(settings.active_hours_end ?? 21, LATEST_CLOSE_HOUR)) return { problem: "Your day is over. Tell me tomorrow." };
  for (let tries = 0; tries < 3; tries++) {
    const { rows } = await pool.query(`SELECT brain FROM day_plans WHERE user_id = $1 AND day = $2 AND brain IS NOT NULL`, [userId, day]);
    const brain = rows[0]?.brain;
    if (!brain) return { problem: "There's no plan for today to change." };
    if (brain.closed) return { problem: "Today is already finished." };
    if (brain.paused) return { problem: "You're planning today yourself." };
    if (!wish && !brain.wish) return { id: null };
    const next = wish ? mergeWish(brain.wish, wish) : null;
    const base = brain.base ?? brain.target;
    const before = told(brain);
    // What it asked for before it offered less (aimRecord). Theirs, if they set one.
    const sizes = wish ? wish.minutes || wish.easy : true;
    const eased = shrunk ? (before?.minutes || before?.easy ? null : base) : sizes ? null : brain.eased || null;
    const saved = await save(userId, day, brain, { ...brain, wish: next, base, eased, target: targetFor(base, told({ ...brain, wish: next })), offer: null, reached: false, heard: true });
    if (!saved) continue; // someone else wrote it meanwhile: read it again
    const id = await writeLog(userId, day, now, {
      kind: "you",
      text: shrunk ? `You made today smaller: ${dur(wish.minutes)}.` : next ? `You said: ${inZone(tz, () => wishWords(next)).join(", ")}.` : "You took back what you said about today.",
      undo: { type: "wish", day, before: brain.wish || null, after: next, eased: brain.eased || null },
    });
    return { id };
  }
  return { problem: BUSY };
}
/** Why it can't be, or null. */
export const tellDay = async (...args) => (await setToday(...args)).problem || null;

/** What's kept changed: today's plan follows, if it has to. A day off is for
 *  the next time: today is already planned. */
async function followRules(userId, settings, now) {
  const tz = { timezone: settings.timezone, offsetMinutes: settings.timezone_offset_minutes };
  const day = localDateISO(shiftToLocal(now, tz));
  const [rules, { rows: tags }, { rows: tasks }] = await Promise.all([
    loadRules(userId, now),
    pool.query(`SELECT id, name, archived FROM tags WHERE user_id = $1`, [userId]),
    pool.query(`SELECT id, title FROM tasks WHERE user_id = $1 AND status = 'open'`, [userId]),
  ]);
  const holds = inZone(tz, () => rulesFor({ rules, tags, tasks }, now));
  if (holds?.off) return;
  const words = (w) => inZone(tz, () => wishWords(w, false).join("|"));
  for (let tries = 0; tries < 3; tries++) {
    const { rows } = await pool.query(`SELECT brain FROM day_plans WHERE user_id = $1 AND day = $2 AND brain IS NOT NULL`, [userId, day]);
    const brain = rows[0]?.brain;
    if (!brain || brain.closed || brain.paused || words(brain.rules) === words(holds)) return;
    const base = brain.base ?? brain.target;
    if (await save(userId, day, brain, { ...brain, rules: holds, base, target: targetFor(base, told({ ...brain, rules: holds })), offer: null, reached: false, heard: true })) return;
  }
}

/** Keeps what they said about other days. when: { dates } or { weekdays }; rule:
 *  as cleanRule gives it, or null to forget those days. Returns { problem } or
 *  { id }, like setToday. */
export async function setLater(userId, settings, when, rule, now = new Date()) {
  const tz = { timezone: settings.timezone, offsetMinutes: settings.timezone_offset_minutes };
  const day = localDateISO(shiftToLocal(now, tz));
  if (rule?.focus) {
    const name = await nameOf(userId, rule.focus);
    if (!name) return { problem: GONE };
    rule = { ...rule, focus: { ...rule.focus, name } };
  }
  const changes = await keepRule(userId, when, rule, now);
  if (!changes) return { problem: `That's more than ${MAX_RULES} things to remember. Remove one first.` };
  const about = inZone(tz, () => whenWords(when, now));
  if (!changes.length) return { problem: `There's nothing kept for ${lower(about)}.` };
  const id = await writeLog(userId, day, now, {
    kind: "you",
    text: rule ? `You said: ${about}: ${inZone(tz, () => ruleWords(changes[0].after, now)).join(", ")}.` : `You took back what you said about ${lower(about)}.`,
    undo: { type: "rule", changes },
  });
  await followRules(userId, settings, now);
  return { id };
}
// "Tomorrow" in the middle of a sentence; "Mondays" stays as it is.
export const lower = (t) => (/^(?:Today|Tomorrow|Every|Week)/.test(t) ? t[0].toLowerCase() + t.slice(1) : t);

/** The words themselves, understood or not: what it should learn to understand. */
export async function recordSaid(userId, settings, text, understood, now = new Date(), more = {}) {
  const day = localDateISO(shiftToLocal(now, { timezone: settings.timezone, offsetMinutes: settings.timezone_offset_minutes }));
  await record(userId, day, now, "said", now.toISOString(), { text, understood, ...more });
}

// ---- Evening ---------------------------------------------------------
async function closeDay({ userId, day, settings, brain, data, mind, now, tz, late, resting = false }) {
  const facts = inZone(tz, () => {
    const dayStart = new Date(`${day}T00:00:00`);
    const dayEnd = new Date(dayStart.getFullYear(), dayStart.getMonth(), dayStart.getDate() + 1);
    const sessions = mind.history.filter((s) => new Date(s.started_at) >= dayStart && new Date(s.started_at) < dayEnd);
    const past = mind.days.find((d) => d.date.getTime() === dayStart.getTime());
    const done = late ? past?.total || 0 : mind.done;
    // Against the plan as first made: moving a block doesn't make it kept.
    const planned = data.plans.find((p) => p.day === day)?.blocks || [];
    // Whatever is still on the plan now has its result.
    const last = splitBlocks(brain.blocks, sessions, data.tasks, late ? dayEnd : now);
    const resolved = [...last.behind, ...last.pending].filter((p) => !p.block.dropped && (late || new Date(p.block.start) <= now)).map((p) => (p.status === "ahead" ? { ...p, status: p.logged >= 60 ? "part" : "missed" } : p));
    const { done: blocksDone } = splitBlocks(planned, sessions, data.tasks, late ? dayEnd : now);

    // Unfinished tasks due by today: each to the first day with room.
    const usualDay = Math.max(60, Math.min(240, mind.days.filter((d) => d.total > 0).slice(0, 30).reduce((a, d, _, all) => a + d.total / all.length, 0)));
    const load = new Map();
    const size = (t) => Number(t.estimate_minutes) || mind.inputs.guessByTask.get(t.id) || 45;
    for (const t of data.tasks) if (t.due_date) load.set(String(t.due_date).slice(0, 10), (load.get(String(t.due_date).slice(0, 10)) || 0) + size(t));
    const tomorrow = late ? new Date(now.getFullYear(), now.getMonth(), now.getDate()) : new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    const moves = data.tasks
      .filter((t) => t.due_date && String(t.due_date).slice(0, 10) <= day && t.recurrence === "none" && !t.deadline_id)
      .sort((a, b) => mind.ranked.findIndex((e) => e.task.id === a.id) - mind.ranked.findIndex((e) => e.task.id === b.id))
      .map((t) => {
        const to = dayWithRoom({ tomorrow, minutes: size(t), load, usualDay, restDay: settings.rest_day_of_week ?? null, off: (d) => dayWish(data.rules, d)?.off });
        load.set(to, (load.get(to) || 0) + size(t));
        return { id: t.id, title: t.title, from: String(t.due_date).slice(0, 10), to, name: nameDay(to, now) };
      });
    const reached = done >= brain.target * 0.95;
    const first = moves[0];
    const text = `${reached ? `Target reached: ${dur(done)} of ${dur(brain.target)}.` : done > 0 ? `You did ${dur(done)} of ${dur(brain.target)}.` : "Nothing logged."}${done > 0 && planned.length ? ` ${blocksDone} of ${planned.length} planned sessions done.` : ""}`;
    const moved = first ? ` ${moves.length === 1 ? `“${first.title}” moved to ${first.name}` : `${moves.length} unfinished tasks moved to other days`}.` : "";
    return { done, blocksDone, blocks: planned.length, resolved, moves, text, moved };
  });
  const saved = await save(userId, day, brain, { ...brain, closed: { target: brain.target, done: Math.round(facts.done), blocksDone: facts.blocksDone, blocks: facts.blocks, at: now.toISOString(), ...(brain.eased ? { asked: brain.eased } : told(brain)?.minutes || told(brain)?.easy ? { own: true } : {}) }, offer: null });
  if (!saved) return brain;
  await writeLog(userId, day, now, { kind: "close", text: facts.text });
  await recordBlocks(userId, day, now, tz, facts.resolved, brain.blocks);
  for (const m of facts.moves) {
    // Only if it's still open and still due when it was read.
    const { rowCount } = await pool.query(`UPDATE tasks SET due_date = $3, moved_count = moved_count + 1, updated_at = now() WHERE id = $1 AND user_id = $2 AND status = 'open' AND due_date = $4`, [m.id, userId, m.to, m.from]);
    if (rowCount)
      await writeLog(userId, day, now, { kind: "move", text: `Moved “${m.title}” to ${m.name}.`, why: "It wasn't finished, and that day has time for it.", undo: { type: "task_due", task_id: m.id, from: m.from, to: m.to } });
  }
  // Sunday's message is the week's review; a rest day has none.
  const reviewed = !late && inZone(tz, () => now.getDay() === 0) && closedThisWeek(data, now, tz) + 1 >= REVIEW_MIN_DAYS;
  // Only when there's something to know or do; the rest is in the app.
  // Sunday off: the review came this morning instead, and was this day's extra one.
  const reviewCame = data.told.some((t) => t.kind === "review" && t.day === day);
  if (!late && !brain.light && !resting && !reviewed && !reviewCame && (facts.moves.length > 0 || facts.done === 0)) {
    const body = facts.done > 0 ? `${facts.text}${facts.moved}` : `Nothing logged today. Worked without the timer? Add it now.${facts.moved}`;
    await tell(userId, settings, { title: "How today went", body, tag: "brain-close" });
  }
  return saved;
}

// ---- Sunday ----------------------------------------------------------
const weekKeys = (monday) => Array.from({ length: 7 }, (_, i) => dateKey(new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i)));
function closedThisWeek(data, now, tz) {
  const keys = inZone(tz, () => weekKeys(mondayOf(now)));
  return data.plans.filter((p) => keys.includes(p.day) && p.brain?.closed).length;
}

// How the week went, once: on Sunday when the day is closed, or on Monday or
// Tuesday if that didn't happen. Kept in brain_log as it was told.
async function review({ userId, day, settings, data, mind, now, tz, hour, source }) {
  const made = inZone(tz, () => {
    if (mind.running) return null; // told when the session is over
    const dow = now.getDay();
    const closing = hour >= Math.min(mind.end, LATEST_CLOSE_HOUR);
    if (dow === 0 ? !closing : dow > 2 || hour < mind.start) return null;
    const today = data.plans.find((p) => p.day === day)?.brain;
    if (dow === 0 && today && !today.closed && !today.paused) return null; // closed first
    const monday = mondayOf(now);
    if (dow !== 0) monday.setDate(monday.getDate() - 7);
    if (data.told.some((t) => t.kind === "review" && t.week === dateKey(monday))) return null;
    return reviewWeek({ monday, sessions: mind.history, plans: data.plans, events: data.events, budgets: data.budgets, tags: data.tags, restDay: settings.rest_day_of_week ?? null, record: mind.record });
  });
  if (!made) return;
  const { total, budget: b, aims } = made;
  const text = `You did ${b ? `${dur(b.done)} of ${dur(b.target)} for ${b.name}` : dur(total)}. You reached your target on ${aims.hit} of ${aims.days} days.`;
  // One review a week, even if the app and the scheduler get here together.
  const { rowCount } = await pool.query(
    `INSERT INTO brain_log (user_id, day, at, kind, text, data)
     VALUES ($1, $2, $3, 'review', $4, $5)
     ON CONFLICT (user_id, (data->>'week')) WHERE kind = 'review' DO NOTHING`,
    [userId, day, now, text, JSON.stringify(made)]
  );
  if (rowCount && source === "cron") await tell(userId, settings, { title: "Your week", body: `${text}${made.next[0] ? " Tap to see next week." : ""}`, tag: "brain-close" });
}

/**
 * One look at the day. source "app" is a person with the app open: it plans at
 * once if there's no plan yet, and sends no messages.
 * @returns { acted, brain, resting } (brain: today's, or null)
 */
export async function step(userId, settings, { now = new Date(), source = "cron" } = {}) {
  const seen = {};
  const result = await look(userId, settings, { now, source }, seen);
  if (!result.brain || !seen.common) return result;
  return { ...result, brain: await syncPhone({ ...seen.common, brain: result.brain }) };
}

async function look(userId, settings, { now, source }, seen) {
  const tz = { timezone: settings.timezone, offsetMinutes: settings.timezone_offset_minutes };
  const nowLocal = shiftToLocal(now, tz);
  const hour = localHour(nowLocal);
  const day = localDateISO(nowLocal);
  let none = { acted: false, brain: null, resting: false, learned: null, week: null };
  if (!settings.brain_enabled) return none;

  const data = await load(userId, now);
  const todayBefore = data.plans.find((p) => p.day === day)?.brain || null;
  const rules = todayBefore ? todayBefore.rules || null : inZone(tz, () => rulesFor(data, now));
  // The weekly rest day, unless they said they'd work this once, and days off
  // they told it about.
  const working = data.rules.some((r) => r.day === day && (r.wish.minutes || r.wish.focus));
  const resting = Boolean(rules?.off) || (settings.rest_day_of_week != null && nowLocal.getUTCDay() === settings.rest_day_of_week && !working);
  const newDay = hour >= NEW_DAY_HOUR;
  const needsCalendar = newDay && !todayBefore?.closed && !todayBefore?.paused;
  const end = settings.active_hours_end ?? 21;
  const wish = todayBefore ? told(todayBefore) : rules?.off ? null : rules;
  const busy = [...(needsCalendar ? await calendarToday(userId, end, now) : []), ...(wish ? inZone(tz, () => wishBusy(wish, now)) : [])];
  const mind = inZone(tz, () => think({ data, settings, busy, now, dayKey: day, wish }));
  const learned = mind.learned;
  const week = mind.week;
  none = { ...none, learned, week };
  const common = { userId, settings, data, mind, busy, now, tz };
  seen.common = { ...common, day };

  // Gone quiet: leave the days empty and the tasks alone. The come-back
  // reminder (lib/comeback.js) has it from here, until there's a session or the
  // app is opened.
  const lastEnd = mind.history.at(-1)?.ended_at;
  if (source === "cron" && !mind.running && mind.todaySessions.length === 0 && (!lastEnd || quietDays(lastEnd, now, tz, settings.rest_day_of_week ?? null, daysOff(data.rules)) >= 2)) return { ...none, resting };

  // Last night's day, if nothing closed it (the server slept, or work ran late).
  if (newDay || !mind.running) {
    const open = data.plans.find((p) => p.day < day && p.brain && !p.brain.closed && !p.brain.paused && now - new Date(`${p.day}T00:00:00Z`) < 3 * 86400000);
    if (open && newDay) await closeDay({ ...common, day: open.day, brain: open.brain, late: true });
  }
  if (newDay && !resting) await review({ ...common, day, hour, source });
  // A rest day is left alone until there's a session on it. Then it gets a small
  // plan, in the app only.
  const awake = resting && !mind.running && mind.history.some((s) => new Date(s.started_at) >= mind.midnight && new Date(s.ended_at) - new Date(s.started_at) >= REST_WAKE_MINUTES * MIN);
  if (!newDay || (resting && !awake && !todayBefore)) return { acted: false, brain: todayBefore, resting, learned, week };

  let brain = todayBefore;
  if (brain?.paused || brain?.closed) return { acted: false, brain, resting, learned, week };
  if (!brain) {
    const ready = source === "app" || mind.todaySessions.length > 0 || hour >= inZone(tz, () => wakeHour(mind.days, mind.start, mind.end));
    if (!ready || hour >= Math.min(end, LATEST_CLOSE_HOUR)) return { ...none, resting };
    brain = await makePlan({ ...common, day, quietly: source === "app", light: resting, rules: rules?.off ? null : rules });
    return { acted: Boolean(brain), brain, resting, learned, week };
  }
  const rev = brain.rev;
  if (hour >= Math.min(end, LATEST_CLOSE_HOUR)) {
    if (source === "cron" && !mind.running) brain = await closeDay({ ...common, day, brain, late: false, resting });
  } else {
    brain = await adjust({ ...common, day, brain });
    if (source === "cron" && !brain.light && !resting && hour >= mind.start) {
      brain = await remind({ ...common, day, brain });
      brain = await suggest({ ...common, day, brain });
    }
    const speak = source === "cron" && !brain.light && !resting && hour >= mind.start;
    brain = await offerSmaller({ ...common, day, brain }, speak);
    brain = await ask({ ...common, day, brain }, speak);
  }
  return { acted: brain.rev !== rev, brain, resting, learned, week };
}

/** What the app shows. */
export async function brainState(userId, settings, { now = new Date(), brain = null, resting = false, learned = null, week = null } = {}) {
  const tz = { timezone: settings.timezone, offsetMinutes: settings.timezone_offset_minutes };
  const day = localDateISO(shiftToLocal(now, tz));
  const [{ rows: entries }, { rows: closed }, { rows: reviews }, { rows: taps }, { rows: reasons }, rules] = await Promise.all([
    pool.query(`SELECT id, to_char(day, 'YYYY-MM-DD') AS day, at, kind, text, why, undo IS NOT NULL AS can_undo, undone_at FROM brain_log WHERE user_id = $1 ORDER BY at DESC, id LIMIT 60`, [userId]),
    pool.query(`SELECT brain->'closed' AS c FROM day_plans WHERE user_id = $1 AND brain ? 'closed' AND day > $2::timestamptz - interval '30 days' ORDER BY day DESC LIMIT 14`, [userId, now]),
    pool.query(`SELECT at, data FROM brain_log WHERE user_id = $1 AND kind = 'review' ORDER BY at DESC LIMIT 1`, [userId]),
    pool.query(`SELECT data->>'choice' AS choice, (data->>'reached')::boolean AS reached FROM brain_events WHERE user_id = $1 AND kind = 'next' ORDER BY at DESC LIMIT 40`, [userId]),
    pool.query(`SELECT data->>'reason' AS reason, to_char(day, 'YYYY-MM-DD') AS day FROM brain_events WHERE user_id = $1 AND kind = 'block' AND data ? 'reason' AND at > $2::timestamptz - interval '60 days' ORDER BY at DESC LIMIT 100`, [userId, now]),
    loadRules(userId, now),
  ]);
  const days = closed.map((r) => r.c);
  return {
    on: Boolean(settings.brain_enabled),
    day,
    resting,
    today: brain && { target: brain.target, why: brain.why, blocks: brain.blocks, light: Boolean(brain.light), paused: Boolean(brain.paused), reached: Boolean(brain.reached), closed: brain.closed || null, slump: brain.slump || null, ask: brain.closed ? null : brain.ask || null, wish: brain.wish || null, rules: brain.rules || null, offer: brain.closed || brain.paused || !brain.offer ? null : { from: brain.offer.from, to: brain.offer.to } },
    // What was said about other days, for the list in "Tell the brain".
    kept: rules.filter((r) => !r.day || r.day >= day),
    record: { ...aimRecord(days), blocksDone: days.reduce((a, d) => a + (d.blocksDone || 0), 0), blocks: days.reduce((a, d) => a + (d.blocks || 0), 0) },
    learned,
    week: week && { ...week, openTags: undefined },
    review: reviews[0] ? { at: reviews[0].at, ...reviews[0].data } : null,
    taps,
    // Null: leave the phone's reminders as they are (no plan made yet).
    phone: !settings.brain_enabled ? [] : brain ? brain.phone || [] : null,
    reasons,
    log: entries,
  };
}

/** Puts one thing back. Returns null when it can't be (already done, or changed since). */
export async function undo(userId, id, settings = null, now = new Date()) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query(`SELECT * FROM brain_log WHERE id = $1 AND user_id = $2 AND undo IS NOT NULL AND undone_at IS NULL FOR UPDATE`, [id, userId]);
    const u = rows[0]?.undo;
    let ok = false;
    if (u?.type === "task_due") {
      const r = await client.query(`UPDATE tasks SET due_date = $3, moved_count = GREATEST(0, moved_count - 1), updated_at = now() WHERE id = $1 AND user_id = $2 AND due_date = $4 AND status = 'open'`, [u.task_id, userId, u.from, u.to]);
      ok = r.rowCount === 1;
    }
    if (u?.type === "session_added") {
      // Its own entry, and only while it's as it was added.
      const r = await client.query(`DELETE FROM sessions WHERE id = $1 AND user_id = $2 AND source = 'manual' AND started_at = $3 AND ended_at = $4 AND note IS NULL AND quality IS NULL`, [u.session_id, userId, u.from, u.to]);
      ok = r.rowCount === 1;
    }
    if (u?.type === "wish") {
      // Only while it's the last thing said about that day, and the day isn't over.
      const { rows: r } = await client.query(`SELECT brain, COALESCE(brain->'wish', 'null'::jsonb) = $3::jsonb AS same FROM day_plans WHERE user_id = $1 AND day = $2 AND brain IS NOT NULL FOR UPDATE`, [userId, u.day, JSON.stringify(u.after)]);
      const b = r[0]?.brain;
      ok = Boolean(b && r[0].same && !b.closed && !b.paused);
      if (ok) {
        const back = { ...b, wish: u.before, eased: u.eased };
        await client.query(`UPDATE day_plans SET brain = $3, updated_at = now() WHERE user_id = $1 AND day = $2`, [userId, u.day, JSON.stringify({ ...back, target: targetFor(b.base ?? b.target, told(back)), reached: false, heard: true, rev: b.rev + 1 })]);
      }
    }
    if (u?.type === "rule") ok = await restoreRules(client, userId, u.changes);
    if (ok) await client.query(`UPDATE brain_log SET undone_at = now() WHERE id = $1`, [id]);
    await client.query("COMMIT");
    if (ok && u.type === "rule" && settings) await followRules(userId, settings, now);
    return ok;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
