import { asyncRouter } from "../lib/asyncRouter.js";
import { pool } from "../db.js";
import { computePeakHours, LOOKBACK_WEEKS, MIN_HITS } from "../lib/habitModel.js";
import { fetchHabitHistory } from "../lib/habitData.js";

export const habitRouter = asyncRouter();

// What the "usual times" nudges have learned so far, so Settings can show
// it (and so "why didn't it nudge me?" has an answer). Read-only; uses the
// same model the cron job does.
habitRouter.get("/habit/peaks", async (req, res) => {
  const { rows } = await pool.query(
    `SELECT timezone, timezone_offset_minutes, habit_nudge_tag_id, skip_breaks FROM settings WHERE user_id = $1`,
    [req.userId]
  );
  const s = rows[0] || {};
  const tz = { timezone: s.timezone, offsetMinutes: s.timezone_offset_minutes };

  // The Settings screen passes the tag it is currently showing (?tag_id=,
  // or ?all=1 for every session) so the answer matches the dropdown even
  // while a change is still being saved. Without either, the saved
  // setting decides - which is what the cron job uses. The tag_id format
  // is already validated by validateInput; ownership is checked here.
  let tagId = s.habit_nudge_tag_id || null;
  if (req.query.all === "1") {
    tagId = null;
  } else if (req.query.tag_id) {
    const owned = await pool.query(`SELECT 1 FROM tags WHERE id = $1 AND user_id = $2`, [req.query.tag_id, req.userId]);
    if (owned.rowCount === 0) return res.status(404).json({ error: "tag not found" });
    tagId = req.query.tag_id;
  }
  const history = await fetchHabitHistory(req.userId, tagId, new Date(), { tz, skipBreaks: s.skip_breaks !== false });
  const peaks = computePeakHours(history.sessions, tz, new Date(), { days: history.days });
  res.json({
    lookbackWeeks: LOOKBACK_WEEKS,
    minHits: MIN_HITS,
    days: Object.entries(peaks)
      .map(([weekday, hours]) => ({ weekday: Number(weekday), hours }))
      .filter((d) => d.hours.length > 0),
  });
});
