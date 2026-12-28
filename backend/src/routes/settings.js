import { asyncRouter } from "../lib/asyncRouter.js";
import { pool } from "../db.js";
import { sendRemindersToPhone } from "../lib/push.js";

export const settingsRouter = asyncRouter();

// Columns the client is allowed to update, with a validator each. Keeping
// this as an explicit allowlist (rather than trusting req.body keys)
// means a typo or a malicious extra field can't touch anything it
// shouldn't, and adding a new preference is a one-line change here.
const BOOLEAN_FIELDS = [
  "push_enabled",
  "automation_reminders",
  "automation_deadline_pace",
  "automation_streak",
  "automation_runaway_timer",
  "automation_weekly_digest",
  "automation_google_sync",
  "automation_category_nudge",
  "automation_risk_reminders",
  "automation_idle_nudge",
  "automation_habit_nudge",
  "automation_comeback_nudge",
  "notify_session_completed",
  "notify_deadline_completed",
  "notify_budget_reached",
  "streak_recovery_grace_enabled",
  "skip_breaks",
  "brain_enabled",
  "checkin_enabled",
];

settingsRouter.get("/settings", async (req, res) => {
  try {
    // Get-or-create: a settings row is normally created alongside the
    // user account itself (see routes/auth.js), but this stays
    // defensive regardless - INSERT ... ON CONFLICT DO NOTHING RETURNING
    // * only returns a row if it actually inserted one, so an empty
    // result here means the row already existed and just needs a plain
    // SELECT.
    const inserted = await pool.query(
      `INSERT INTO settings (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING RETURNING *`,
      [req.userId]
    );
    if (inserted.rows.length > 0) return res.json(inserted.rows[0]);
    const { rows } = await pool.query(`SELECT * FROM settings WHERE user_id = $1`, [req.userId]);
    res.json(rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "failed to load settings" });
  }
});

// Partial update: only the keys actually present in the body are
// changed, so the same endpoint serves both the once-per-load timezone
// sync the app does automatically (see App.jsx) and the individual
// toggles flipped on the Settings tab, without either clobbering the
// other's columns.
//
// timezone_offset_minutes note: the frontend sends
// `-new Date().getTimezoneOffset()` (the sign is flipped - JS's
// getTimezoneOffset() is backwards from the usual "UTC+1" convention)
// so the cron job can approximate the user's local day/hour without a
// full IANA timezone database. See routes/cron.js for why it's an
// approximation and where that matters.
settingsRouter.put("/settings", async (req, res) => {
  const updates = [];
  const values = [req.userId];
  let i = 2;

  if ("timezone_offset_minutes" in req.body) {
    if (typeof req.body.timezone_offset_minutes !== "number") {
      return res.status(400).json({ error: "timezone_offset_minutes must be a number" });
    }
    updates.push(`timezone_offset_minutes = $${i++}`);
    values.push(req.body.timezone_offset_minutes);
  }

  // Real IANA zone name (e.g. "Africa/Lagos"), registered alongside the
  // offset above -- cron.js prefers this when present (see db.js's
  // comment on the column for why). No format validation beyond "it's a
  // non-empty string": an invalid/unrecognized zone name just fails
  // gracefully at the point cron.js tries to use it (falls back to the
  // offset), rather than needing a bundled list of valid IANA names here
  // to validate against.
  if ("timezone" in req.body) {
    if (req.body.timezone !== null && typeof req.body.timezone !== "string") {
      return res.status(400).json({ error: "timezone must be a string or null" });
    }
    updates.push(`timezone = $${i++}`);
    values.push(req.body.timezone || null);
  }

  if ("rest_day_of_week" in req.body) {
    const v = req.body.rest_day_of_week;
    if (v !== null && (typeof v !== "number" || v < 0 || v > 6 || !Number.isInteger(v))) {
      return res.status(400).json({ error: "rest_day_of_week must be an integer 0-6, or null" });
    }
    updates.push(`rest_day_of_week = $${i++}`);
    values.push(v);
  }

  // NULL turns the daily goal off entirely (see the db.js column
  // comment) -- 0 is a different, valid state (a goal of zero, already
  // "met"), so this only rejects genuinely invalid input, not falsy
  // values.
  if ("daily_focus_goal_seconds" in req.body) {
    const v = req.body.daily_focus_goal_seconds;
    if (v !== null && (typeof v !== "number" || v < 0 || !Number.isFinite(v))) {
      return res.status(400).json({ error: "daily_focus_goal_seconds must be a non-negative number, or null" });
    }
    updates.push(`daily_focus_goal_seconds = $${i++}`);
    values.push(v === null ? null : Math.round(v));
  }

  // How often the frontend re-shows the due-reminder/deadline toast
  // (see the db.js column comment). Not nullable: there's no meaningful
  // "off" state here - turning the toasts off entirely is what
  // automation_reminders is for - so this only rejects genuinely
  // invalid input. Capped at one week so a fat-fingered extra zero
  // can't silently mean "never remind me again" for practical purposes.
  if ("due_toast_interval_minutes" in req.body) {
    const v = req.body.due_toast_interval_minutes;
    if (typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > 10080) {
      return res.status(400).json({ error: "due_toast_interval_minutes must be an integer between 1 and 10080" });
    }
    updates.push(`due_toast_interval_minutes = $${i++}`);
    values.push(v);
  }

  if ("weekly_digest_day_of_week" in req.body) {
    const v = req.body.weekly_digest_day_of_week;
    if (typeof v !== "number" || v < 0 || v > 6 || !Number.isInteger(v)) {
      return res.status(400).json({ error: "weekly_digest_day_of_week must be an integer 0-6" });
    }
    updates.push(`weekly_digest_day_of_week = $${i++}`);
    values.push(v);
  }

  if ("weekly_digest_hour" in req.body) {
    const v = req.body.weekly_digest_hour;
    if (typeof v !== "number" || v < 0 || v > 23 || !Number.isInteger(v)) {
      return res.status(400).json({ error: "weekly_digest_hour must be an integer 0-23" });
    }
    updates.push(`weekly_digest_hour = $${i++}`);
    values.push(v);
  }

  if ("idle_nudge_minutes" in req.body) {
    const v = req.body.idle_nudge_minutes;
    if (typeof v !== "number" || !Number.isInteger(v) || v < 30 || v > 720) {
      return res.status(400).json({ error: "idle_nudge_minutes must be an integer between 30 and 720" });
    }
    updates.push(`idle_nudge_minutes = $${i++}`);
    values.push(v);
  }

  // Active hours are sent as a pair so the start < end rule can be
  // checked here (and by the table's CHECK constraint) in one place.
  if ("active_hours_start" in req.body || "active_hours_end" in req.body) {
    const start = req.body.active_hours_start;
    const end = req.body.active_hours_end;
    const okStart = Number.isInteger(start) && start >= 0 && start <= 23;
    const okEnd = Number.isInteger(end) && end >= 1 && end <= 24;
    if (!okStart || !okEnd || start >= end) {
      return res.status(400).json({ error: "active_hours_start (0-23) and active_hours_end (1-24) are required together, with start before end" });
    }
    updates.push(`active_hours_start = $${i++}`, `active_hours_end = $${i++}`);
    values.push(start, end);
  }

  // Which tag the "your usual times" nudges learn from (null = all
  // sessions). Format and ownership are checked by requireOwnedReferences
  // before this handler runs, so a tag from another account never gets here.
  if ("habit_nudge_tag_id" in req.body) {
    const v = req.body.habit_nudge_tag_id;
    updates.push(`habit_nudge_tag_id = $${i++}`);
    values.push(v === undefined || v === null || v === "" ? null : v);
  }

  for (const field of BOOLEAN_FIELDS) {
    if (field in req.body) {
      if (typeof req.body[field] !== "boolean") {
        return res.status(400).json({ error: `${field} must be a boolean` });
      }
      updates.push(`${field} = $${i++}`);
      values.push(req.body[field]);
    }
  }

  if (updates.length === 0) {
    return res.status(400).json({ error: "no updatable fields provided" });
  }

  try {
    // Row should already exist (created at signup, or by the GET
    // handler's get-or-create above) - ON CONFLICT here is just a safety
    // net so a PUT before any GET still works rather than silently
    // updating zero rows.
    await pool.query(`INSERT INTO settings (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING`, [req.userId]);
    const { rows } = await pool.query(
      `UPDATE settings SET ${updates.join(", ")}, updated_at = now() WHERE user_id = $1 RETURNING *`,
      values
    );
    res.json(rows[0]);
    // The phone may have today's reminders set already.
    if (req.body.brain_enabled === false || req.body.push_enabled === false) sendRemindersToPhone(req.userId, []);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "failed to update settings" });
  }
});
