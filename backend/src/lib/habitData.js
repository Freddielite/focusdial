import { pool } from "../db.js";
import { LOOKBACK_WEEKS } from "./habitModel.js";
import { activeDaySet, activeHistoryDayKeys, yesterdayKey } from "./breaks.js";

// How far back to fetch so the look-back can reach past a long break.
const FETCH_DAYS = 365;

// The sessions the habit model learns from, optionally only those with one
// tag (e.g. "Dev"), plus the local dates it may learn from: the last
// LOOKBACK_WEEKS * 7 days of *active history*. With skipBreaks (Settings,
// on by default) a 7+ day break is stepped over, so after weeks away the
// model still knows your usual times from before. Break detection uses
// every session, not just the chosen tag's: a break means the app wasn't
// used at all.
// Shared by the cron check and the Settings "what has it learned" view.
export async function fetchHabitHistory(userId, tagId, now = new Date(), { tz = null, skipBreaks = true } = {}) {
  const { rows } = await pool.query(
    `SELECT started_at, tag_id FROM sessions WHERE user_id = $1 AND ended_at IS NOT NULL AND started_at >= $2`,
    [userId, new Date(now.getTime() - FETCH_DAYS * 24 * 60 * 60 * 1000)]
  );
  const days = new Set(activeHistoryDayKeys(activeDaySet(rows, tz), yesterdayKey(now, tz), LOOKBACK_WEEKS * 7, { skipBreaks }));
  const sessions = tagId ? rows.filter((r) => r.tag_id === tagId) : rows;
  return { sessions, days };
}
