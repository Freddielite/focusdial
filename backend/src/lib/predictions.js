// The app's own predictions, and how they turned out ("A brain that checks
// itself", see HANDOVER). One row per timer session, saved as it starts.
import { pool } from "../db.js";
import { log } from "./log.js";
import { scorePredictions } from "./predictionScore.js";
import {
  COMPLETION_MODEL_VERSION,
  DEEP_WORK_MIN_MEDIAN_MINUTES,
  QUALITY_MODEL_VERSION,
  completionVector,
  expectedMinutes,
  localParts,
  predict,
  qualityVector,
} from "./qualityModel.js";

// session: a sessions row that has just started. Everything here is what was
// known at that moment: only sessions that ended before it are looked at.
export async function recordPrediction(userId, session) {
  const { rows: models } = await pool.query(`SELECT model, completion_model FROM quality_models WHERE user_id = $1`, [userId]);
  const quality = models[0]?.model?.version === QUALITY_MODEL_VERSION ? models[0].model : null;
  const completion = models[0]?.completion_model?.version === COMPLETION_MODEL_VERSION ? models[0].completion_model : null;
  if (!quality && !completion) return null;

  const startedAt = new Date(session.started_at);
  const [{ rows: zone }, { rows: recent }, { rows: medians }] = await Promise.all([
    pool.query(`SELECT timezone, timezone_offset_minutes FROM settings WHERE user_id = $1`, [userId]),
    pool.query(
      `SELECT started_at, ended_at FROM sessions
       WHERE user_id = $1 AND id <> $2 AND ended_at IS NOT NULL AND started_at < $3 AND ended_at > $3::timestamptz - interval '48 hours'`,
      [userId, session.id, startedAt]
    ),
    pool.query(
      `SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM ended_at - started_at) / 60) AS overall,
              percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM ended_at - started_at) / 60) FILTER (WHERE tag_id = $2) AS tag
       FROM sessions WHERE user_id = $1 AND ended_at >= started_at + interval '5 minutes' AND started_at < $3`,
      [userId, session.tag_id, startedAt]
    ),
  ]);
  const tz = zone[0] ? { timezone: zone[0].timezone, offsetMinutes: zone[0].timezone_offset_minutes } : null;
  const { hour, weekday, dayKey } = localParts(startedAt, tz);

  let minutesLoggedTodayBefore = 0;
  let lastEnd = null;
  for (const s of recent) {
    const ended = new Date(s.ended_at);
    if (localParts(s.started_at, tz).dayKey === dayKey) minutesLoggedTodayBefore += (ended - new Date(s.started_at)) / 60000;
    if (!lastEnd || ended > lastEnd) lastEnd = ended;
  }
  const ctx = { minutesLoggedTodayBefore, hoursSinceLastSession: lastEnd ? Math.max(0, (startedAt - lastEnd) / 3600000) : 24 };
  const tagMedian = medians[0]?.tag == null ? null : Number(medians[0].tag);
  const overallMedian = medians[0]?.overall == null ? null : Number(medians[0].overall);
  const planned = session.planned_minutes || null;
  const about = { hour, weekday, hasTask: Boolean(session.task_id), ctx, deepWork: tagMedian != null && tagMedian >= DEEP_WORK_MIN_MEDIAN_MINUTES };

  const pFocus = quality && predict(quality, qualityVector({ ...about, sessionMinutes: expectedMinutes({ plannedMinutes: planned, tagMedian, overallMedian }) }), session.tag_id);
  const pFinish = completion && planned ? predict(completion, completionVector({ ...about, plannedMinutes: planned }), session.tag_id) : null;
  if (pFocus == null && pFinish == null) return null;

  // First write wins: a prediction is never revised.
  const { rows } = await pool.query(
    `INSERT INTO session_predictions (session_id, user_id, planned_minutes, p_focus, usual_focus, focus_kind, p_finish, usual_finish, finish_kind)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) ON CONFLICT (session_id) DO NOTHING RETURNING *`,
    [
      session.id,
      userId,
      planned,
      pFocus,
      pFocus == null ? null : quality.baseRate,
      pFocus == null ? null : quality.kind,
      pFinish,
      pFinish == null ? null : completion.baseRate,
      pFinish == null ? null : completion.kind,
    ]
  );
  return rows[0] || null;
}

const inFlight = new Set();

// After the response is sent: a prediction may never slow down or fail the
// start of a session.
export function schedulePrediction(userId, session) {
  const job = recordPrediction(userId, session)
    .catch((err) => log.warn("prediction not saved", { userId, message: err.message }))
    .finally(() => inFlight.delete(job));
  inFlight.add(job);
}

// Tests: wait for the ones still being written.
export async function settlePredictions() {
  await Promise.all([...inFlight]);
}

export async function loadScore(userId) {
  // More than the window: not every session can be checked for both.
  const { rows } = await pool.query(
    `SELECT p.session_id, p.p_focus, p.usual_focus, p.focus_kind, p.p_finish, p.usual_finish, p.finish_kind,
            p.planned_minutes AS predicted_minutes, s.planned_minutes, s.started_at, s.ended_at, s.quality, t.name AS tag_name
     FROM session_predictions p JOIN sessions s ON s.id = p.session_id LEFT JOIN tags t ON t.id = s.tag_id
     WHERE p.user_id = $1 AND s.ended_at IS NOT NULL ORDER BY s.started_at DESC LIMIT 200`,
    [userId]
  );
  return scorePredictions(rows);
}
