import { asyncRouter } from "../lib/asyncRouter.js";
import { pool } from "../db.js";
import { computePeakHours, LOOKBACK_WEEKS, MIN_HITS } from "../lib/habitModel.js";
import { fetchHabitHistory } from "../lib/habitData.js";
import { COMEBACK_ANSWER_HOURS } from "../lib/comeback.js";
import { slotPosterior, EXPLORE_UNTIL } from "../lib/nudgeBandit.js";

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
  // How often a nudge at each of these times has actually got a session
  // going (lib/nudgeBandit.js): shown once there's enough history to say.
  const { rows: outcomes } = await pool.query(
    `SELECT n.sent_at, n.local_date::text AS local_date, n.local_hour,
            EXISTS (SELECT 1 FROM sessions s
                    WHERE s.user_id = n.user_id
                      AND s.started_at BETWEEN n.sent_at - interval '30 minutes' AND n.sent_at + interval '3 hours') AS answered
     FROM habit_nudges n
     WHERE n.user_id = $1 AND n.kind = 'start' AND n.delivered_to > 0 AND NOT n.skipped
       AND n.sent_at < now() - interval '3 hours' AND n.sent_at > now() - interval '180 days'`,
    [req.userId]
  );
  const { rows: skippedRows } = await pool.query(
    `SELECT count(*)::int AS n FROM habit_nudges WHERE user_id = $1 AND skipped AND sent_at > now() - interval '30 days'`,
    [req.userId]
  );
  // Come-back reminders that reached a device and have had their day.
  const { rows: back } = await pool.query(
    `SELECT count(*)::int AS sent, count(*) FILTER (WHERE EXISTS (
              SELECT 1 FROM sessions s WHERE s.user_id = n.user_id
                AND s.started_at BETWEEN n.sent_at AND n.sent_at + make_interval(hours => $2)))::int AS returned
     FROM habit_nudges n
     WHERE n.user_id = $1 AND n.kind = 'comeback' AND n.delivered_to > 0 AND n.sent_at < now() - make_interval(hours => $2)`,
    [req.userId, COMEBACK_ANSWER_HOURS]
  );
  const now = new Date();
  res.json({
    comeback: back[0],
    lookbackWeeks: LOOKBACK_WEEKS,
    minHits: MIN_HITS,
    nudgesJudged: outcomes.length,
    skippedLast30Days: skippedRows[0].n,
    days: Object.entries(peaks)
      .map(([weekday, hours]) => ({
        weekday: Number(weekday),
        hours: hours.map((h) => ({
          ...h,
          responseRate: outcomes.length >= EXPLORE_UNTIL ? slotPosterior(outcomes, { weekday: Number(weekday), hour: h.hour }, now).mean : null,
        })),
      }))
      .filter((d) => d.hours.length > 0),
  });
});
