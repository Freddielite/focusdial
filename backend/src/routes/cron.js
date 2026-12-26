import { asyncRouter } from "../lib/asyncRouter.js";
import { pool } from "../db.js";
import { sendPushToUser } from "../lib/push.js";
import { googleConfigured, getAuthedClient, getCalendarClient, fetchSyncTokenBaseline } from "../lib/google.js";
import { QUALITY_MODEL_VERSION, COMPLETION_MODEL_VERSION } from "../lib/qualityModel.js";
import { retrainUserModels } from "../lib/modelTraining.js";
import { decideNudge } from "../lib/nudgeBandit.js";

// Randomness for the learned nudge timing; tests pin it.
let nudgeRng = Math.random;
export function _setNudgeRngForTests(fn) {
  nudgeRng = fn || Math.random;
}
import { shiftToLocal, localToUtc, localDateISO, localHour, localWeekKey, nextOccurrenceLocal } from "../lib/time.js";
import { computePeakHours } from "../lib/habitModel.js";
import { fetchHabitHistory } from "../lib/habitData.js";
import { activeDaySet, activeHistoryDayKeys, yesterdayKey } from "../lib/breaks.js";
import { safeEqual } from "../lib/crypto.js";
import { log } from "../lib/log.js";
import { computeCapacityPace, computeWeekdayCapacity } from "../lib/capacity.js";

export const cronRouter = asyncRouter();

// Prefixes a push body with the person's name when they've set one -
// "Wyntek — you haven't logged a session today" reads as written for
// them, not a generic broadcast blast. An em-dash prefix rather than
// grammatically merging into the sentence (e.g. lowercasing the first
// word) since these bodies are built in several different places with
// different casing conventions - a prefix works uniformly regardless.
// Falls back to the body completely unchanged for anyone who hasn't
// set a name yet (see /auth/me's PATCH and the frontend's first-run
// prompt) - no guessing a name from their email here, a wrong-feeling
// guess in a push notification is worse than staying generic.
// Reduces a stored display name to just its first word before it goes
// into a push body - same reasoning, and the same plain space-split,
// as firstName() in the frontend's format.js (duplicated rather than
// imported: this is a separate Node project from the frontend bundle,
// with no shared-package boundary between them, same trade-off already
// made for checkDeadlinePaceChanges' deliberate duplication of its
// frontend counterpart - see the handover notes). "Freddie Elite - you
// haven't logged a session today" should read like a name, not a
// name-plus-title getting stapled onto every notification.
function firstNameOf(displayName) {
  if (!displayName) return displayName;
  const trimmed = displayName.trim();
  if (!trimmed) return trimmed;
  return trimmed.split(/\s+/)[0];
}

function greet(displayName, body) {
  const name = firstNameOf(displayName);
  return name ? `${name} — ${body}` : body;
}

async function checkDueReminders(userId, displayName, tz) {
  const { rows: due } = await pool.query(
    `SELECT * FROM reminders
     WHERE user_id = $1 AND status = 'pending' AND remind_at <= now()
       AND (last_fired_at IS NULL OR last_fired_at < remind_at)`,
    [userId]
  );
  let fired = 0;
  for (const r of due) {
    // Claim first, send second. The UPDATE is conditional on remind_at
    // still being the value just read, so if two ticks overlap only one
    // of them wins the row and sends - the other's UPDATE matches nothing.
    // (Before, both could read the row, both push, then both update.)
    let next = null;
    if (r.recurrence !== "none") {
      // Stepped in the user's local calendar (stays at 9am across DST),
      // and skipped forward past now() so a cron outage doesn't release a
      // burst of catch-up notifications on the next tick.
      next = nextOccurrenceLocal(new Date(r.remind_at), r.recurrence, tz);
      let guard = 0;
      while (next <= new Date() && guard++ < 1000) next = nextOccurrenceLocal(next, r.recurrence, tz);
    }
    const { rowCount } = await pool.query(
      `UPDATE reminders SET last_fired_at = remind_at, remind_at = COALESCE($3, remind_at), updated_at = now()
       WHERE id = $1 AND remind_at = $2 AND status = 'pending'`,
      [r.id, r.remind_at, next ? next.toISOString() : null]
    );
    if (rowCount === 0) continue;
    await sendPushToUser(userId, {
      title: "Reminder",
      body: greet(displayName, r.title),
      tag: `reminder-${r.id}`,
      url: "/",
    });
    fired += 1;
  }
  return fired;
}

// --- Game Plan notifications ------------------------------------------
// A locked plan (routes/plans.js) notifies at each focus block, with the app
// closed: a heads-up PLAN_SOON_MINUTES before ("soon") and one when it
// starts ("start"). Each (plan, block, kind) is claimed by inserting into
// day_plan_notified BEFORE sending, so overlapping ticks can't send twice,
// and a block is never notified late: a "start" is only sent within
// PLAN_START_GRACE_MINUTES of the start (a cron outage doesn't release a
// burst of stale notifications), a "soon" only while the block is still ahead.
// The start notification is skipped (but still claimed) when the person is
// already focusing: a session running, or one started since just before the block.
const PLAN_SOON_MINUTES = 10;
const PLAN_START_GRACE_MINUTES = 20;

function clockText(date, tz) {
  const local = shiftToLocal(date, tz);
  const h = local.getUTCHours();
  const m = local.getUTCMinutes();
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h >= 12 ? "PM" : "AM"}`;
}

export async function checkPlanBlocks(userId, displayName, tz, now = new Date()) {
  const todayKey = localDateISO(shiftToLocal(now, tz));
  const yesterdayKeyLocal = localDateISO(shiftToLocal(new Date(now.getTime() - 24 * 3600000), tz));
  const { rows: plans } = await pool.query(
    `SELECT id, blocks FROM day_plans
     WHERE user_id = $1 AND locked_at IS NOT NULL AND plan_date IN ($2::date, $3::date)`,
    [userId, todayKey, yesterdayKeyLocal]
  );
  if (plans.length === 0) return 0;

  let sent = 0;
  for (const plan of plans) {
    for (const block of plan.blocks || []) {
      const startMs = new Date(block.start).getTime();
      const untilStart = (startMs - now.getTime()) / 60000;
      let kind = null;
      if (untilStart > 0 && untilStart <= PLAN_SOON_MINUTES) kind = "soon";
      else if (untilStart <= 0 && untilStart > -PLAN_START_GRACE_MINUTES) kind = "start";
      if (!kind) continue;

      const { rowCount } = await pool.query(
        `INSERT INTO day_plan_notified (plan_id, block_id, kind) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
        [plan.id, block.id, kind]
      );
      if (rowCount === 0) continue; // another tick already took it

      if (kind === "start") {
        // Already on it? Then "time to focus" is just noise.
        const { rows: busy } = await pool.query(
          `SELECT 1 FROM sessions WHERE user_id = $1 AND (ended_at IS NULL OR started_at >= $2) LIMIT 1`,
          [userId, new Date(startMs - 10 * 60000).toISOString()]
        );
        if (busy.length > 0) continue;
      }

      const when = clockText(new Date(block.start), tz);
      const why = block.reason ? ` ${block.reason}.` : "";
      await sendPushToUser(userId, {
        title: kind === "soon" ? `Up next at ${when}` : "Time to focus",
        body: greet(
          displayName,
          kind === "soon"
            ? `${block.title} (${block.minutes} min). Wrap up what you're on.`
            : `${block.title} - ${block.minutes} min, ${when} to ${clockText(new Date(block.end), tz)}.${why}`
        ),
        tag: `plan-${plan.id}-${block.id}-${kind}`,
        url: "/?tab=today&plan=1",
      });
      sent += 1;
    }
  }
  return sent;
}

// --- "Plan your day" nudge --------------------------------------------
// One push at the start of the person's active hours: "Plan today?", opening
// the Game Plan builder. Only for someone who has been using the app lately,
// only on a day they haven't planned yet, haven't started working yet, and
// only once (claimed in settings.last_plan_nudge_date before sending).
const PLAN_NUDGE_WINDOW_MINUTES = 90;
const PLAN_NUDGE_ACTIVE_DAYS = 14;

export async function checkPlanNudge(userId, displayName, tz, settings, now = new Date()) {
  if (!settings.automation_plan_nudge) return false;
  const local = shiftToLocal(now, tz);
  const start = settings.active_hours_start ?? 9;
  const intoWindow = (local.getUTCHours() - start) * 60 + local.getUTCMinutes();
  if (intoWindow < 0 || intoWindow >= PLAN_NUDGE_WINDOW_MINUTES) return false;

  const dateKey = localDateISO(local);
  const { rows: planned } = await pool.query(`SELECT 1 FROM day_plans WHERE user_id = $1 AND plan_date = $2::date`, [userId, dateKey]);
  if (planned.length > 0) return false;

  // Already working today (or right now)? A "plan your day" is too late.
  const midnight = localToUtc(new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate())), tz);
  const { rows: today } = await pool.query(`SELECT 1 FROM sessions WHERE user_id = $1 AND (ended_at IS NULL OR started_at >= $2) LIMIT 1`, [userId, midnight.toISOString()]);
  if (today.length > 0) return false;
  // Someone who hasn't focused in two weeks isn't nudged to plan.
  const { rows: recent } = await pool.query(
    `SELECT 1 FROM sessions WHERE user_id = $1 AND started_at >= $2 LIMIT 1`,
    [userId, new Date(now.getTime() - PLAN_NUDGE_ACTIVE_DAYS * 86400000).toISOString()]
  );
  if (recent.length === 0) return false;

  const { rowCount } = await pool.query(
    `UPDATE settings SET last_plan_nudge_date = $2::date WHERE user_id = $1 AND last_plan_nudge_date IS DISTINCT FROM $2::date`,
    [userId, dateKey]
  );
  if (rowCount === 0) return false; // already nudged today

  await sendPushToUser(userId, {
    title: "Plan your day",
    body: greet(displayName, "Build today's Game Plan in one tap: your best hours, around your calendar."),
    tag: "plan-nudge",
    url: "/?tab=today&plan=1",
  });
  return true;
}

// Duplicates a slimmed-down version of the frontend's deadline pace
// calculation (see frontend/src/analytics.js:computeDeadlineProgress) - // intentionally, not accidentally. The frontend uses the browser's real
// local timezone; this uses the fixed offset from settings instead (see
// the module comment above). Keeping them as separate implementations
// means the frontend's calculation doesn't need to compromise its
// accuracy to stay identical to this approximation, and vice versa.
async function checkDeadlinePaceChanges(userId, tz, displayName, skipBreaks = true, restDayOfWeek = null) {
  const { rows: deadlines } = await pool.query(`SELECT * FROM deadlines WHERE user_id = $1 AND status = 'active'`, [
    userId,
  ]);
  if (deadlines.length === 0) return 0;

  // Only the sessions this check can use: the last 31 days (for the
  // average) or anything since the oldest active deadline was created (for
  // tag-linked progress). It used to load the user's entire history on
  // every tick.
  const oldestCreated = deadlines.reduce((min, d) => (new Date(d.created_at) < min ? new Date(d.created_at) : min), new Date());
  const since = new Date(Math.min(oldestCreated.getTime(), Date.now() - 31 * 24 * 60 * 60 * 1000));
  const { rows: sessions } = await pool.query(
    `SELECT tag_id, started_at, ended_at FROM sessions WHERE user_id = $1 AND ended_at IS NOT NULL AND started_at >= $2`,
    [userId, since]
  );

  const nowLocal = shiftToLocal(new Date(), tz);

  // Average daily focus over the last 30 days of *active history*, same
  // rule as the frontend: zero-session days count, but a 7+ day break
  // (lib/breaks.js) is stepped over, so a deadline doesn't suddenly look
  // hopeless the day someone comes back from weeks away.
  const { rows: yearSessions } = await pool.query(
    `SELECT started_at, ended_at FROM sessions WHERE user_id = $1 AND ended_at IS NOT NULL AND started_at >= $2`,
    [userId, new Date(Date.now() - 365 * 24 * 60 * 60 * 1000)]
  );
  const avgDays = new Set(activeHistoryDayKeys(activeDaySet(yearSessions, tz), yesterdayKey(new Date(), tz), 30, { skipBreaks }));
  const recentSeconds = yearSessions
    .filter((s) => avgDays.has(localDateISO(shiftToLocal(new Date(s.started_at), tz))))
    .reduce((sum, s) => sum + (new Date(s.ended_at) - new Date(s.started_at)) / 1000, 0);
  const avgDailyFocusHours = avgDays.size ? recentSeconds / avgDays.size / 3600 : 0;

  // First pass: progress and the exact due moment for each deadline.
  const computed = deadlines.map((d) => {
    let completedHours;
    if (d.tag_id) {
      const createdAt = new Date(d.created_at);
      const seconds = sessions
        .filter((s) => s.tag_id === d.tag_id && new Date(s.started_at) >= createdAt)
        .reduce((sum, s) => sum + (new Date(s.ended_at) - new Date(s.started_at)) / 1000, 0);
      completedHours = seconds / 3600;
    } else {
      completedHours = Number(d.manual_hours_logged) || 0;
    }
    const remainingHours = Math.max(0, Number(d.estimated_hours) - completedHours);

    // Same fix as computeDeadlineProgress on the frontend: derive
    // days/hours left from the exact due moment (date + optional
    // time-of-day), not a whole-calendar-day count -- the old version
    // ignored due_time entirely, so it could mark a deadline "overdue"
    // (and push a notification saying so) first thing in the morning on
    // its due date, many hours before it was actually due.
    const [dY, dM, dD] = String(d.due_date).slice(0, 10).split("-").map(Number);
    const dueAtLocal = d.due_time
      ? new Date(Date.UTC(dY, dM - 1, dD, ...String(d.due_time).split(":").map(Number)))
      : new Date(Date.UTC(dY, dM - 1, dD, 23, 59, 59, 999));
    return { d, remainingHours, dueAtLocal };
  });

  // Second pass: one shared-capacity read across all of them (see
  // lib/capacity.js - the same file the app uses), so a deadline that
  // only fits if nothing else is due first is no longer "on track".
  // Both clocks here are shifted to local time, so the local weekday is
  // the UTC weekday of the shifted value.
  // Usual hours per weekday over the last 8 weeks of active history, the
  // same estimate the app's profile makes (computeWeekdayCapacity in
  // lib/capacity.js), so a deadline due after a quiet weekend is judged
  // by what weekends really look like. Needs two weeks of history.
  const weekKeys = activeHistoryDayKeys(activeDaySet(yearSessions, tz), yesterdayKey(new Date(), tz), 56, { skipBreaks });
  const secondsByDay = new Map();
  for (const s of yearSessions) {
    const key = localDateISO(shiftToLocal(new Date(s.started_at), tz));
    secondsByDay.set(key, (secondsByDay.get(key) || 0) + (new Date(s.ended_at) - new Date(s.started_at)) / 1000);
  }
  const weekdayHours =
    weekKeys.length >= 14
      ? computeWeekdayCapacity(
          weekKeys.map((key) => ({ weekday: new Date(`${key}T00:00:00Z`).getUTCDay(), hours: (secondsByDay.get(key) || 0) / 3600 })),
          avgDailyFocusHours
        )
      : null;

  const pace = computeCapacityPace(
    computed.map(({ d, remainingHours, dueAtLocal }) => ({ id: d.id, remainingHours, dueMs: dueAtLocal.getTime() })),
    avgDailyFocusHours,
    { nowMs: nowLocal.getTime(), restDayOfWeek, weekdayOf: (ms) => new Date(ms).getUTCDay(), weekdayHours }
  );

  let changed = 0;
  for (const { d, remainingHours, dueAtLocal } of computed) {
    const p = pace.get(d.id);
    const hoursLeft = (dueAtLocal.getTime() - nowLocal.getTime()) / 3_600_000;
    const hoursPerDayNeeded = p.sharedHoursPerDay;
    const status = p.status;

    // Only push for the statuses someone would actually want to act on - // a shift into "ahead" or "onTrack" isn't worth interrupting someone
    // for, but "tight"/"behind"/"overdue" are.
    const worthNotifying = ["tight", "behind", "overdue"].includes(status);
    if (status !== d.last_notified_status && worthNotifying) {
      // Same fix as the frontend's deadline card: a "per day" rate
      // stops meaning anything once less than a day is left (it can
      // work out to something like "157h/day"), so below a day left
      // this states remaining work vs. remaining time directly instead.
      const formatHoursShort = (hrs) => {
        const totalMinutes = Math.round(Math.max(0, hrs) * 60);
        const h = Math.floor(totalMinutes / 60);
        const m = totalMinutes % 60;
        if (h === 0 && m === 0) return "0m";
        if (h === 0) return `${m}m`;
        return `${h}h ${m}m`;
      };
      const paceText =
        hoursLeft > 0 && hoursLeft < 24
          ? `you need ${formatHoursShort(remainingHours)}, with only ${formatHoursShort(hoursLeft)} left`
          : p.sharedWith > 0
            ? `with what's due before it, you need ${formatHoursShort(hoursPerDayNeeded)}/day`
            : `you need ${formatHoursShort(hoursPerDayNeeded)}/day`;
      await sendPushToUser(userId, {
        title: `Deadline update: ${d.title}`,
        body: greet(
          displayName,
          status === "overdue"
            ? "This deadline is now overdue."
            : `${paceText[0].toUpperCase()}${paceText.slice(1)} to finish in time, that's ${status === "tight" ? "tight" : "behind"} your usual pace.`
        ),
        tag: `deadline-${d.id}`,
        url: "/",
      });
      changed += 1;
    }
    if (status !== d.last_notified_status) {
      await pool.query(`UPDATE deadlines SET last_notified_status = $2 WHERE id = $1`, [d.id, status]);
    }
  }
  return changed;
}

async function checkStreakAtRisk(userId, tz, settings) {
  const nowLocal = shiftToLocal(new Date(), tz);
  if (localHour(nowLocal) < 19) return false; // not evening yet, locally

  // A configured rest day never breaks the streak, so there's nothing at
  // risk to warn about - same rule the frontend's streak walk applies
  // (see analytics.js's computeSummary), just checked here too since
  // this runs independently while the app is closed.
  if (settings.rest_day_of_week !== null && nowLocal.getUTCDay() === settings.rest_day_of_week) return false;

  const todayKey = localDateISO(nowLocal);
  if (settings.last_streak_nudge_date === todayKey) return false; // already nudged today

  // Pulls a full 9 days back (this week plus a short buffer), not just
  // yesterday - the recovery-grace check below needs to walk the rest
  // of this week to know whether its one protected miss is still
  // available.
  const { rows: sessions } = await pool.query(
    `SELECT started_at FROM sessions WHERE user_id = $1 AND ended_at IS NOT NULL AND started_at >= now() - interval '9 days'`,
    [userId]
  );
  const loggedDays = new Set(sessions.map((s) => localDateISO(shiftToLocal(new Date(s.started_at), tz))));

  if (loggedDays.has(todayKey)) return false; // already logged today, nothing at risk

  const yesterdayLocal = new Date(nowLocal.getTime() - 24 * 60 * 60 * 1000);
  const hasYesterday = loggedDays.has(localDateISO(yesterdayLocal));

  // Deliberate duplicate of analytics.js's grace walk (see
  // computeSummary), same "good enough for this one check" trade-off
  // already used elsewhere in this file (checkDeadlinePaceChanges vs.
  // the frontend's computeDeadlineProgress) - only walks back to this
  // week's Monday rather than the whole streak, so a streak with an
  // uncovered gap further back than that could still be misjudged as
  // healthy. Fine for "should I nudge tonight," which is all this
  // decides.
  let graceAvailable = false;
  if (settings.streak_recovery_grace_enabled) {
    let missesThisWeek = 0;
    const thisWeekKey = localWeekKey(nowLocal);
    for (
      let cursor = new Date(yesterdayLocal);
      localWeekKey(cursor) === thisWeekKey;
      cursor = new Date(cursor.getTime() - 24 * 60 * 60 * 1000)
    ) {
      const isRestDay = settings.rest_day_of_week !== null && cursor.getUTCDay() === settings.rest_day_of_week;
      if (!loggedDays.has(localDateISO(cursor)) && !isRestDay) missesThisWeek += 1;
    }
    // At most one miss so far this week (yesterday's, if any) means the
    // week's one grace hasn't been spent yet - a miss tonight would
    // still be covered.
    graceAvailable = missesThisWeek <= 1;
  }

  if (graceAvailable) return false; // tonight's potential miss would be covered by grace - nothing urgent
  if (!hasYesterday) return false; // no live streak to protect

  await sendPushToUser(userId, {
    title: "Your streak is at risk",
    body: greet(settings.display_name, "You haven't logged a session today. Log one before midnight to keep your streak alive."),
    tag: "streak-risk",
    url: "/",
  });
  await pool.query(`UPDATE settings SET last_streak_nudge_date = $1, updated_at = now() WHERE user_id = $2`, [
    todayKey,
    userId,
  ]);
  return true;
}

// "Time to refocus": nudges when nothing has been logged for
// idle_nudge_minutes inside the person's active hours (local time). An
// idle stretch starts at whichever is later - the end of their last
// session, or the start of today's active window - so the first nudge of
// a day comes idle_nudge_minutes after the window opens if nothing has
// been logged yet. last_idle_nudge_at limits it to one nudge per stretch:
// logging a session (or one still running) resets it. Skipped on the
// configured rest day, and for accounts with no sessions in the last two
// weeks, so a dormant account isn't nagged daily.
export async function checkIdleNudge(userId, tz, settings, now = new Date()) {
  const nowLocal = shiftToLocal(now, tz);
  const hour = localHour(nowLocal);
  const start = settings.active_hours_start ?? 9;
  const end = settings.active_hours_end ?? 21;
  if (hour < start || hour >= end) return false;
  if (settings.rest_day_of_week !== null && settings.rest_day_of_week !== undefined && nowLocal.getUTCDay() === settings.rest_day_of_week) {
    return false;
  }

  const { rows: running } = await pool.query(`SELECT 1 FROM sessions WHERE user_id = $1 AND ended_at IS NULL LIMIT 1`, [userId]);
  if (running.length > 0) return false;

  // A "your usual time" nudge just went out: don't stack a second,
  // generic one on top of it.
  const { rows: habitRecent } = await pool.query(`SELECT 1 FROM habit_nudges WHERE user_id = $1 AND sent_at > $2 AND NOT skipped LIMIT 1`, [
    userId,
    new Date(now.getTime() - HABIT_QUIET_MINUTES * 60000),
  ]);
  if (habitRecent.length > 0) return false;

  const { rows: recent } = await pool.query(
    `SELECT started_at, ended_at FROM sessions
     WHERE user_id = $1 AND ended_at IS NOT NULL AND ended_at > now() - interval '14 days'
     ORDER BY ended_at DESC`,
    [userId]
  );
  if (recent.length === 0) return false;

  const minutesIntoWindow = (hour - start) * 60 + nowLocal.getUTCMinutes();
  const windowStart = new Date(now.getTime() - minutesIntoWindow * 60000);
  const lastEnded = new Date(recent[0].ended_at);
  const idleSince = lastEnded > windowStart ? lastEnded : windowStart;
  const idleMinutes = (now.getTime() - idleSince.getTime()) / 60000;
  const threshold = settings.idle_nudge_minutes ?? 180;
  if (idleMinutes < threshold) return false;
  if (settings.last_idle_nudge_at && new Date(settings.last_idle_nudge_at) >= idleSince) return false;

  const todayKey = localDateISO(nowLocal);
  const todaySeconds = recent
    .filter((s) => localDateISO(shiftToLocal(new Date(s.started_at), tz)) === todayKey)
    .reduce((sum, s) => sum + (new Date(s.ended_at) - new Date(s.started_at)) / 1000, 0);

  const hoursIdle = Math.floor(idleMinutes / 60);
  const idleText = hoursIdle >= 1 ? `${hoursIdle}h` : `${Math.round(idleMinutes)}m`;
  const body =
    todaySeconds > 0
      ? `It's been ${idleText} since your last session. You're at ${formatDurationShort(todaySeconds)} today - one more block?`
      : "Nothing logged yet today. Even a 25-minute session keeps the day moving.";

  await sendPushToUser(userId, {
    title: "Time to refocus",
    body: greet(settings.display_name, body),
    tag: "idle-nudge",
    url: "/?tab=today",
  });
  await pool.query(`UPDATE settings SET last_idle_nudge_at = $1, updated_at = now() WHERE user_id = $2`, [now, userId]);
  return true;
}

// --- "Your usual times" ---------------------------------------------
// Nudges at the hours this person normally starts working (learned from
// their own session history - see lib/habitModel.js), because the
// problem it solves is forgetting the app exists, not a lack of
// willpower. Two kinds, both once per window:
//   start    in the hour they usually start, if nothing is running or
//            logged yet: "start the timer?"
//   catchup  two hours later, if there's still nothing: "did you work?
//            log it now" - opens the manual-entry form with the usual
//            start time filled in.
// Guard rails so it stays welcome: only inside active hours, never on the
// rest day, at most HABIT_MAX_PER_DAY a day, nothing within 90 minutes
// of the previous one, not for accounts with no session in 28 days, and
// three delivered start-nudges in a row that were never answered (no
// session within three hours of them) pause it for three days.
const HABIT_MAX_PER_DAY = 2;
const HABIT_CATCHUP_AFTER_HOURS = 2;
const HABIT_QUIET_MINUTES = 90;
const HABIT_DORMANT_DAYS = 28;
const HABIT_BACKOFF_DAYS = 3;
const WEEKDAY_PLURAL = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"];

function hourLabel(hour) {
  return `${hour % 12 || 12} ${hour >= 12 ? "PM" : "AM"}`;
}

export async function checkHabitNudge(userId, tz, settings, now = new Date()) {
  const nowLocal = shiftToLocal(now, tz);
  const hour = localHour(nowLocal);
  const activeStart = settings.active_hours_start ?? 9;
  const activeEnd = settings.active_hours_end ?? 21;
  if (hour < activeStart || hour >= activeEnd) return false;
  const weekday = nowLocal.getUTCDay();
  if (settings.rest_day_of_week !== null && settings.rest_day_of_week !== undefined && weekday === settings.rest_day_of_week) {
    return false;
  }

  const history = await fetchHabitHistory(userId, settings.habit_nudge_tag_id, now, { tz, skipBreaks: settings.skip_breaks !== false });
  const peaks = computePeakHours(history.sessions, tz, now, { days: history.days })[weekday];
  if (peaks.length === 0) return false;

  // A start nudge beats a catch-up when both are due in the same hour.
  const startPeak = peaks.find((p) => p.hour === hour);
  const catchupPeak = peaks.find((p) => p.hour + HABIT_CATCHUP_AFTER_HOURS === hour);
  const due = startPeak ? { kind: "start", peakHour: startPeak.hour } : catchupPeak ? { kind: "catchup", peakHour: catchupPeak.hour } : null;
  if (!due) return false;

  const windowStart = localToUtc(
    new Date(Date.UTC(nowLocal.getUTCFullYear(), nowLocal.getUTCMonth(), nowLocal.getUTCDate(), due.peakHour)),
    tz
  );

  // Already working or already logged since the usual start -> nothing to
  // remind about. No session at all lately -> a dormant account.
  const { rows: activity } = await pool.query(
    `SELECT
       EXISTS (SELECT 1 FROM sessions WHERE user_id = $1 AND (ended_at IS NULL OR ended_at >= $2)) AS logged_since,
       EXISTS (SELECT 1 FROM sessions WHERE user_id = $1 AND started_at >= $3) AS recent`,
    [userId, windowStart, new Date(now.getTime() - HABIT_DORMANT_DAYS * 24 * 60 * 60 * 1000)]
  );
  if (activity[0].logged_since || !activity[0].recent) return false;

  const todayKey = localDateISO(nowLocal);
  const { rows: sent } = await pool.query(`SELECT sent_at, local_date FROM habit_nudges WHERE user_id = $1 AND sent_at >= $2 AND NOT skipped`, [
    userId,
    new Date(now.getTime() - 24 * 60 * 60 * 1000),
  ]);
  if (sent.filter((r) => r.local_date === todayKey).length >= HABIT_MAX_PER_DAY) return false;
  if (due.kind === "start" && sent.some((r) => now.getTime() - new Date(r.sent_at).getTime() < HABIT_QUIET_MINUTES * 60000)) return false;

  const { rows: lastStarts } = await pool.query(
    `SELECT n.sent_at,
            EXISTS (SELECT 1 FROM sessions s
                    WHERE s.user_id = n.user_id
                      AND s.started_at BETWEEN n.sent_at - interval '30 minutes' AND n.sent_at + interval '3 hours') AS answered
     FROM habit_nudges n
     WHERE n.user_id = $1 AND n.kind = 'start' AND n.delivered_to > 0 AND NOT n.skipped
     ORDER BY n.sent_at DESC LIMIT 3`,
    [userId]
  );
  if (
    lastStarts.length === 3 &&
    lastStarts.every((r) => !r.answered) &&
    now.getTime() - new Date(lastStarts[0].sent_at).getTime() < HABIT_BACKOFF_DAYS * 24 * 60 * 60 * 1000
  ) {
    return false;
  }

  // Learned timing (lib/nudgeBandit.js): has a start nudge in this slot
  // tended to get a session going? Slots that get ignored are sent less
  // often. A "don't send" is still claimed, marked skipped, so later
  // ticks in the same hour don't re-roll the decision.
  if (due.kind === "start") {
    const { rows: outcomes } = await pool.query(
      `SELECT n.sent_at, n.local_date::text AS local_date, n.local_hour,
              EXISTS (SELECT 1 FROM sessions s
                      WHERE s.user_id = n.user_id
                        AND s.started_at BETWEEN n.sent_at - interval '30 minutes' AND n.sent_at + interval '3 hours') AS answered
       FROM habit_nudges n
       WHERE n.user_id = $1 AND n.kind = 'start' AND n.delivered_to > 0 AND NOT n.skipped
         AND n.sent_at < $2::timestamptz - interval '3 hours' AND n.sent_at > $2::timestamptz - interval '180 days'`,
      [userId, now]
    );
    const decision = decideNudge(outcomes, { weekday, hour: due.peakHour }, now, nudgeRng);
    if (!decision.send) {
      await pool.query(
        `INSERT INTO habit_nudges (user_id, kind, local_date, local_hour, sent_at, skipped) VALUES ($1, 'start', $2, $3, $4, true)
         ON CONFLICT (user_id, kind, local_date, local_hour) DO NOTHING`,
        [userId, todayKey, due.peakHour, now]
      );
      return false;
    }
  }

  // Claim first, send second: the unique key means only one of two
  // overlapping ticks gets to send this window's nudge.
  const claim = await pool.query(
    `INSERT INTO habit_nudges (user_id, kind, local_date, local_hour, sent_at) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (user_id, kind, local_date, local_hour) DO NOTHING RETURNING id`,
    [userId, due.kind, todayKey, due.peakHour, now]
  );
  if (claim.rowCount === 0) return false;

  let tagName = null;
  if (settings.habit_nudge_tag_id) {
    const { rows } = await pool.query(`SELECT name FROM tags WHERE id = $1 AND user_id = $2`, [settings.habit_nudge_tag_id, userId]);
    tagName = rows[0]?.name || null;
  }
  const when = hourLabel(due.peakHour);
  const what = tagName ? `${tagName} session` : "session";
  const payload =
    due.kind === "start"
      ? {
          title: "Your usual focus time",
          body: greet(settings.display_name, `You usually start a ${what} around ${when} on ${WEEKDAY_PLURAL[weekday]}. Start the timer?`),
          tag: `habit-start-${todayKey}-${due.peakHour}`,
          url: "/?tab=today",
        }
      : {
          title: "Forgot to log?",
          body: greet(settings.display_name, `Nothing's logged since your usual ${when} start. If you worked, add it now before you forget.`),
          tag: `habit-catchup-${todayKey}-${due.peakHour}`,
          url: `/?tab=today&log=1&logStart=${encodeURIComponent(windowStart.toISOString())}`,
        };
  const result = await sendPushToUser(userId, payload);
  await pool.query(`UPDATE habit_nudges SET delivered_to = $2 WHERE id = $1`, [claim.rows[0].id, result.sent || 0]);
  return true;
}

function formatDurationShort(totalSeconds) {
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  if (h === 0) return `${m}m`;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

// Catches a session that's still running well past any reasonable
// length - almost always means it was forgotten, not that someone's
// genuinely been heads-down for 4+ hours straight. Left running, it
// silently skews todaySeconds and the streak calculation for as long as
// it stays open. runaway_nudged_at (on the session row itself) makes
// this fire once per session rather than every cron tick until it's
// finally stopped.
async function checkRunawayTimer(userId, displayName) {
  const { rows } = await pool.query(
    `SELECT id, started_at FROM sessions
     WHERE user_id = $1 AND ended_at IS NULL AND runaway_nudged_at IS NULL
       AND started_at < now() - interval '4 hours'
     LIMIT 1`,
    [userId]
  );
  if (rows.length === 0) return false;
  const session = rows[0];
  const hours = ((Date.now() - new Date(session.started_at).getTime()) / 3600000).toFixed(1);
  await sendPushToUser(userId, {
    title: "Still running?",
    body: greet(displayName, `A session has been running for ${hours}h. Stop it if you're done, or it'll keep counting.`),
    tag: `runaway-${session.id}`,
    url: "/",
  });
  await pool.query(`UPDATE sessions SET runaway_nudged_at = now() WHERE id = $1`, [session.id]);
  return true;
}

// Monday-of-the-week key (YYYY-MM-DD, UTC-calendar fields on an
// already-shifted "local" date - same convention as localDateISO above)
// used only to dedupe the weekly digest to once per calendar week,
// mirroring last_streak_nudge_date's per-day dedupe.
function localMondayKey(localDate) {
  const day = localDate.getUTCDay(); // 0 = Sunday ... 6 = Saturday
  const diff = day === 0 ? -6 : 1 - day;
  const monday = new Date(localDate);
  monday.setUTCDate(monday.getUTCDate() + diff);
  return localDateISO(monday);
}

// Fallback refit of this user's models (lib/modelTraining.js). Since
// "Adaptive learning" the models are refit a few seconds after sessions
// change (routes/sessions.js calls scheduleRetrain), so this only has to
// catch what that missed: a server restart before a scheduled fit ran, a
// model stored by an older version (quality-1 was trained on UTC hours,
// see lib/qualityModel.js), or a model older than a day, so recency
// weighting keeps moving even for someone who isn't logging. Silent: it
// never notifies, so there is no automation_* setting for it.
export async function checkQualityModelTraining(userId, tz = undefined) {
  const { rows: existing } = await pool.query(`SELECT model, completion_model, trained_at FROM quality_models WHERE user_id = $1`, [userId]);
  const row = existing[0];
  const fresh = row && new Date(row.trained_at).getTime() > Date.now() - 24 * 60 * 60 * 1000;
  const current =
    row && (row.model == null || row.model.version === QUALITY_MODEL_VERSION) && (row.completion_model == null || row.completion_model.version === COMPLETION_MODEL_VERSION);
  if (fresh && current) return false;

  // Users with nothing trained yet are retried at most once a day,
  // instead of reloading their whole history every tick.
  if (!row) {
    const { rows: attemptRows } = await pool.query(`SELECT quality_model_attempted_at FROM settings WHERE user_id = $1`, [userId]);
    const attempted = attemptRows[0]?.quality_model_attempted_at;
    if (attempted && new Date(attempted).getTime() > Date.now() - 24 * 60 * 60 * 1000) return false;
    await pool.query(`UPDATE settings SET quality_model_attempted_at = now() WHERE user_id = $1`, [userId]);
  }

  const result = await retrainUserModels(userId, { tz });
  return result.quality || result.completion;
}

// Configurable "here's your week" push (day/hour come from Settings - // see the db.js column comments on weekly_digest_day_of_week/hour - // defaulting to Sunday evening for anyone who hasn't touched the
// setting) - reuses the same push infrastructure as the other
// automations, just on a weekly cadence instead of reacting to an event.
async function checkWeeklyDigest(userId, tz, settings) {
  const nowLocal = shiftToLocal(new Date(), tz);
  if (nowLocal.getUTCDay() !== settings.weekly_digest_day_of_week) return false;
  if (localHour(nowLocal) < settings.weekly_digest_hour) return false;

  const weekKey = localMondayKey(nowLocal);
  if (settings.last_weekly_digest_week === weekKey) return false; // already sent this week

  const { rows: sessions } = await pool.query(
    `SELECT started_at, ended_at FROM sessions
     WHERE user_id = $1 AND ended_at IS NOT NULL AND started_at >= now() - interval '7 days'`,
    [userId]
  );

  const dayTotals = new Map();
  let totalSeconds = 0;
  for (const s of sessions) {
    const key = localDateISO(shiftToLocal(new Date(s.started_at), tz));
    const secs = (new Date(s.ended_at).getTime() - new Date(s.started_at).getTime()) / 1000;
    dayTotals.set(key, (dayTotals.get(key) || 0) + secs);
    totalSeconds += secs;
  }

  let bestDayKey = null;
  let bestSeconds = 0;
  for (const [key, secs] of dayTotals) {
    if (secs > bestSeconds) {
      bestSeconds = secs;
      bestDayKey = key;
    }
  }
  const bestDayLabel = bestDayKey
    ? new Date(`${bestDayKey}T00:00:00Z`).toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" })
    : null;
  const hours = (totalSeconds / 3600).toFixed(1);

  await sendPushToUser(userId, {
    title: "Your week in focus",
    body: greet(
      settings.display_name,
      totalSeconds > 0 ? `You logged ${hours}h this week, best day was ${bestDayLabel}.` : "No focus sessions logged this week."
    ),
    tag: "weekly-digest",
    url: "/",
  });
  await pool.query(`UPDATE settings SET last_weekly_digest_week = $1, updated_at = now() WHERE user_id = $2`, [
    weekKey,
    userId,
  ]);
  return true;
}

// Pull side of the two-way sync - the push side (mirroring FocusDial's
// own creates/edits/deletes out) lives in lib/google.js and is called
// directly from routes/deadlines.js and routes/reminders.js, not from
// here. This only looks for changes made *on Google's side*, for one
// specific user's connected calendar.
//
// Conflict handling is intentionally simple: last-edit-wins, decided by
// comparing each event's `updated` timestamp against google_updated (the
// timestamp recorded the last time *this app* synced that event in
// either direction). If they don't differ, this is just an echo of
// FocusDial's own last push, not a real remote edit, and is skipped. A
// genuine known limitation: if the same item is edited in FocusDial and
// in Google within the same poll window, whichever write actually
// reaches Google's servers last wins - there's no merge, no per-field
// diff, no user-facing conflict prompt. Acceptable for personal use per
// account; would need real operational-transform-style handling for
// anything more.
//
// Also deliberate: an event Google returns that has no row in
// google_event_links is left alone. This only syncs items FocusDial
// itself created - it never imports pre-existing or manually-added
// Google Calendar events as new deadlines/reminders.
async function checkGoogleCalendarSync(userId) {
  if (!googleConfigured) return { skipped: "not_configured" };

  const { rows: accountRows } = await pool.query(`SELECT * FROM google_account WHERE user_id = $1`, [userId]);
  const account = accountRows[0];
  if (!account || !account.refresh_token) return { skipped: "not_connected" };

  const authClient = await getAuthedClient(userId);
  if (!authClient) return { skipped: "not_connected" };
  const calendar = getCalendarClient(authClient);
  const calendarId = account.calendar_id || "primary";

  // Normally set right after connecting (see routes/googleAuth.js's
  // callback) - re-established here too in case it's ever missing, so
  // this can self-heal rather than staying stuck.
  if (!account.sync_token) {
    try {
      const syncToken = await fetchSyncTokenBaseline(calendar, calendarId);
      await pool.query(`UPDATE google_account SET sync_token = $1, updated_at = now() WHERE user_id = $2`, [
        syncToken,
        userId,
      ]);
    } catch (err) {
      log.error("failed to establish google sync token baseline", { message: err.message });
      return { skipped: "baseline_failed" };
    }
    return { skipped: "baseline_established" }; // nothing to diff yet - next tick does real work
  }

  let events = [];
  let pageToken;
  let nextSyncToken = account.sync_token;
  try {
    do {
      const { data } = await calendar.events.list({ calendarId, syncToken: account.sync_token, pageToken });
      events = events.concat(data.items || []);
      pageToken = data.nextPageToken;
      if (data.nextSyncToken) nextSyncToken = data.nextSyncToken;
    } while (pageToken);
  } catch (err) {
    if (err.code === 410) {
      // Google's documented recovery for an expired/invalid sync token:
      // drop it and re-baseline. Changes made on Google's side between
      // now and the next successful poll are missed - a full historical
      // diff isn't attempted, out of scope for a periodic personal sync.
      log.warn("google sync token expired (410) - re-establishing baseline");
      try {
        const freshToken = await fetchSyncTokenBaseline(calendar, calendarId);
        await pool.query(`UPDATE google_account SET sync_token = $1, updated_at = now() WHERE user_id = $2`, [
          freshToken,
          userId,
        ]);
      } catch (err2) {
        log.error("failed to re-establish google sync token after 410", { message: err2.message });
      }
      return { skipped: "resynced_after_410" };
    }
    log.error("google calendar poll failed", { message: err.message });
    return { skipped: "poll_failed" };
  }

  let applied = 0;
  for (const event of events) {
    // No user_id filter needed here: google_event_id is already globally
    // unique, and the item_id it maps to already belongs to this user
    // (it could only have been pushed by this user's own
    // pushItemToGoogle call in the first place).
    const { rows: linkRows } = await pool.query(`SELECT * FROM google_event_links WHERE google_event_id = $1`, [
      event.id,
    ]);
    if (linkRows.length === 0) continue; // not something FocusDial created - leave it alone
    const link = linkRows[0];

    if (event.status === "cancelled") {
      // Archived, not deleted: removing the calendar event shouldn't
      // destroy the deadline's logged progress. It can be restored from
      // the Deadlines tab. Every write is scoped to this user's own rows
      // as defense in depth, in case an event id is ever linked wrongly.
      if (link.item_type === "deadline") {
        await pool.query(`UPDATE deadlines SET status = 'archived', updated_at = now() WHERE id = $1 AND user_id = $2`, [
          link.item_id,
          userId,
        ]);
      } else {
        await pool.query(`UPDATE reminders SET status = 'dismissed', updated_at = now() WHERE id = $1 AND user_id = $2`, [
          link.item_id,
          userId,
        ]);
      }
      await pool.query(`DELETE FROM google_event_links WHERE item_type = $1 AND item_id = $2`, [
        link.item_type,
        link.item_id,
      ]);
      applied += 1;
      continue;
    }

    const remoteUpdated = event.updated ? new Date(event.updated) : null;
    if (link.google_updated && remoteUpdated && remoteUpdated <= new Date(link.google_updated)) {
      continue; // echo of FocusDial's own last push, not a real remote edit
    }

    if (link.item_type === "deadline") {
      const dueDate = event.start?.date; // all-day event
      if (dueDate) {
        await pool.query(`UPDATE deadlines SET title = $2, due_date = $3, updated_at = now() WHERE id = $1 AND user_id = $4`, [
          link.item_id,
          (event.summary || "Untitled").slice(0, 200),
          dueDate,
          userId,
        ]);
      }
    } else {
      // Recurrence edits made on the Google side aren't parsed back into
      // FocusDial's daily/weekly/monthly enum - only title/note/time.
      const remindAt = event.start?.dateTime;
      if (remindAt) {
        await pool.query(
          `UPDATE reminders SET title = $2, note = $3, remind_at = $4, updated_at = now() WHERE id = $1 AND user_id = $5`,
          [link.item_id, (event.summary || "Untitled").slice(0, 200), event.description ? event.description.slice(0, 2000) : null, remindAt, userId]
        );
      }
    }
    await pool.query(`UPDATE google_event_links SET google_updated = $3 WHERE item_type = $1 AND item_id = $2`, [
      link.item_type,
      link.item_id,
      remoteUpdated,
    ]);
    applied += 1;
  }

  await pool.query(`UPDATE google_account SET sync_token = $1, updated_at = now() WHERE user_id = $2`, [
    nextSyncToken,
    userId,
  ]);
  return { synced: applied, total: events.length };
}

const CRON_LOCK_ID = 727274002;

// Housekeeping that has to happen somewhere: retention for short-lived
// security rows. Sessions are pruned by connect-pg-simple itself.
async function pruneExpired() {
  await pool.query(`DELETE FROM idempotency_keys WHERE created_at < now() - interval '24 hours'`);
  await pool.query(`DELETE FROM password_reset_tokens WHERE expires_at < now() - interval '1 day'`);
  await pool.query(`DELETE FROM audit_log WHERE created_at < now() - interval '365 days'`);
  await pool.query(`DELETE FROM habit_nudges WHERE sent_at < now() - interval '90 days'`);
}

async function handleTick(req, res) {
  // Prefer the x-cron-secret header: a secret in the query string ends up
  // in proxy and scheduler logs. The query form still works so existing
  // cron-job.org setups don't break, but logs a warning - see
  // OPERATIONS.md for switching to the header.
  const headerSecret = req.header("x-cron-secret");
  const secret = headerSecret || req.query.secret;
  if (!process.env.CRON_SECRET || !safeEqual(secret, process.env.CRON_SECRET)) {
    return res.status(401).json({ error: "unauthorized" });
  }
  if (!headerSecret) log.warn("cron tick authenticated via ?secret= query param - switch to the x-cron-secret header");

  // One tick at a time across every instance. A slow tick that's still
  // running when the scheduler fires again used to run in parallel with
  // it and double-send reminders.
  const lockClient = await pool.connect();
  let locked = false;
  try {
    ({ rows: [{ locked }] } = await lockClient.query("SELECT pg_try_advisory_lock($1) AS locked", [CRON_LOCK_ID]));
    if (!locked) {
      return res.status(202).json({ ok: true, skipped: "previous tick still running" });
    }
    await runTick(res);
  } finally {
    if (locked) await lockClient.query("SELECT pg_advisory_unlock($1)", [CRON_LOCK_ID]).catch(() => {});
    lockClient.release();
  }
}

async function runTick(res) {
  try {
    await pruneExpired().catch((err) => log.error("cron prune failed", { err }));
    // One tick now runs every user's checks in a single pass - this used
    // to read one global settings row; now it loops over every user who
    // has one (every user gets a settings row at signup, see
    // routes/auth.js), each with their own independent
    // automation flags, timezone offset, and dedupe bookkeeping.
    // display_name is joined in here (not fetched separately per user)
    // purely so every push body below can be personalized - see greet()
    // above - without an extra query per user per tick.
    const { rows: allSettings } = await pool.query(
      `SELECT s.*, u.display_name FROM settings s JOIN users u ON u.id = s.user_id WHERE s.user_id IS NOT NULL`
    );

    const perUser = [];
    for (const settings of allSettings) {
      const userId = settings.user_id;
      const tz = { timezone: settings.timezone, offsetMinutes: settings.timezone_offset_minutes };

      // Each user's checks run in their own try/catch so one person's
      // bad data (a malformed timezone, an unexpected Google API error
      // not already handled inside checkGoogleCalendarSync, etc.)
      // can't take down the whole tick. Before this, the entire loop
      // shared one try/catch around the whole function - one user
      // throwing meant every user after them in allSettings that tick
      // silently got skipped, with no reminders/nudges/digests sent to
      // any of them, and the only trace was a single generic 500 with
      // no indication which user or which check caused it.
      try {
        // Each automation can be turned off independently from the
        // Settings tab. A disabled check is skipped entirely here rather
        // than relying on the push master switch downstream, so no work
        // (or state mutation like last_notified_status) happens for
        // something the user has opted out of. `push_enabled` is still
        // enforced separately in lib/push.js as the catch-all master mute.
        const remindersFired = settings.automation_reminders
          ? await checkDueReminders(userId, settings.display_name, tz)
          : 0;
        // Game Plan block notifications (a plan only notifies once locked;
        // this switch is the same one as for reminders).
        const planNotified = settings.automation_reminders
          ? await checkPlanBlocks(userId, settings.display_name, tz)
          : 0;
        const planNudged = await checkPlanNudge(userId, settings.display_name, tz, settings);
        const paceChanges = settings.automation_deadline_pace
          ? await checkDeadlinePaceChanges(userId, tz, settings.display_name, settings.skip_breaks !== false, settings.rest_day_of_week ?? null)
          : 0;
        const streakNudged = settings.automation_streak
          ? await checkStreakAtRisk(userId, tz, settings)
          : false;
        const runawayNudged = settings.automation_runaway_timer
          ? await checkRunawayTimer(userId, settings.display_name)
          : false;
        // Runs before the generic idle nudge, which stays quiet for 90
        // minutes after a "your usual time" nudge so they never stack.
        const habitNudged = settings.automation_habit_nudge
          ? await checkHabitNudge(userId, tz, settings)
          : false;
        const idleNudged = settings.automation_idle_nudge
          ? await checkIdleNudge(userId, tz, settings)
          : false;
        const digestSent = settings.automation_weekly_digest
          ? await checkWeeklyDigest(userId, tz, settings)
          : false;
        const googleSync = settings.automation_google_sync
          ? await checkGoogleCalendarSync(userId)
          : { skipped: "disabled" };
        // Always runs, no settings gate - see checkQualityModelTraining's
        // own comment for why (nothing to opt out of; it never notifies).
        const qualityModelRetrained = await checkQualityModelTraining(userId, tz);

        perUser.push({
          userId,
          remindersFired,
          planNotified,
          planNudged,
          paceChanges,
          streakNudged,
          runawayNudged,
          habitNudged,
          idleNudged,
          digestSent,
          googleSync,
          qualityModelRetrained,
        });
      } catch (err) {
        log.error("cron tick failed for user", { userId, err });
        perUser.push({ userId, error: err.message || "unknown error" });
      }
    }

    res.json({ ok: true, usersChecked: perUser.length, results: perUser });
  } catch (err) {
    log.error("cron tick failed", { err });
    res.status(500).json({ error: "cron tick failed" });
  }
}

cronRouter.get("/cron/tick", handleTick);
cronRouter.post("/cron/tick", handleTick);
