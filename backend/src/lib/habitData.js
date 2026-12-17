import { pool } from "../db.js";
import { LOOKBACK_WEEKS } from "./habitModel.js";

// The sessions the habit model learns from: finished sessions inside the
// look-back window, optionally only those with one tag (e.g. "Dev").
// Shared by the cron check and the Settings "what has it learned" view.
export async function fetchHabitHistory(userId, tagId, now = new Date()) {
  const params = [userId, new Date(now.getTime() - LOOKBACK_WEEKS * 7 * 24 * 60 * 60 * 1000)];
  let tagFilter = "";
  if (tagId) {
    params.push(tagId);
    tagFilter = "AND tag_id = $3";
  }
  const { rows } = await pool.query(
    `SELECT started_at FROM sessions WHERE user_id = $1 AND ended_at IS NOT NULL AND started_at >= $2 ${tagFilter}`,
    params
  );
  return rows;
}
