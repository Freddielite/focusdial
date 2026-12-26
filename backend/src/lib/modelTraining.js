// Runs the per-user model fits (lib/qualityModel.js) and stores them.
//
// Since "Adaptive learning" the models are refit shortly after anything
// that changes what they learn from (a session stopped, rated, added,
// edited or deleted), not once a week: a fit on a person's newest 2,000
// sessions takes a few milliseconds, and an app that only notices you
// once a week doesn't feel like it is paying attention. The cron job
// (routes/cron.js checkQualityModelTraining) is now the fallback that
// catches anything missed, e.g. a restart between a change and its fit.
import { pool } from "../db.js";
import { log } from "./log.js";
import { lengthIsTarget, trainQualityModel, trainCompletionModel, QUALITY_MODEL_VERSION, COMPLETION_MODEL_VERSION } from "./qualityModel.js";

// Newest sessions a fit looks at. With a 30-day recency half-life, older
// sessions carry almost no weight anyway.
export const TRAIN_WINDOW_SESSIONS = 2000;
// Coalesces a burst of edits (rate, then add a note, then fix the end
// time) into one fit.
export const RETRAIN_DEBOUNCE_MS = 4000;

export async function loadUserTz(userId) {
  const { rows } = await pool.query(`SELECT timezone, timezone_offset_minutes FROM settings WHERE user_id = $1`, [userId]);
  return rows[0] ? { timezone: rows[0].timezone, offsetMinutes: rows[0].timezone_offset_minutes } : null;
}

// Fits both models and stores whatever trained. A model that can't train
// yet (too little data) is stored as null, which the frontend treats as
// "no prediction" - except that a fit which fails its gates never
// replaces a stored model of the current version: a person who deletes a
// few sessions shouldn't lose what was already learned.
export async function retrainUserModels(userId, { tz, now = new Date() } = {}) {
  const zone = tz === undefined ? await loadUserTz(userId) : tz;
  const { rows: sessions } = await pool.query(
    `SELECT id, tag_id, task_id, started_at, ended_at, quality, source,
            -- What was planned at the start: minutes added with "+10 min" don't
            -- turn a finished block into an unfinished one.
            planned_minutes - extended_minutes AS planned_minutes, pulled_away FROM sessions
     WHERE user_id = $1 AND ended_at IS NOT NULL
     ORDER BY started_at DESC LIMIT ${TRAIN_WINDOW_SESSIONS}`,
    [userId]
  );
  const { rows: existing } = await pool.query(`SELECT model, completion_model FROM quality_models WHERE user_id = $1`, [userId]);
  // The kind in use now stays while it's still ahead (lib/modelContest.js).
  const quality = trainQualityModel(sessions, { tz: zone, now, previousKind: existing[0]?.model?.kind });
  const completion = trainCompletionModel(sessions, { tz: zone, now, previousKind: existing[0]?.completion_model?.kind });

  const keep = (fresh, old, version) => fresh || (old?.version === version ? old : null);
  const nextQuality = keep(quality, existing[0]?.model, QUALITY_MODEL_VERSION);
  // An old "will you finish?" model goes once the length turns out not to be a target.
  const nextCompletion = lengthIsTarget(sessions) ? keep(completion, existing[0]?.completion_model, COMPLETION_MODEL_VERSION) : null;

  await pool.query(
    `INSERT INTO quality_models (user_id, model, completion_model, trained_at) VALUES ($1, $2, $3, now())
     ON CONFLICT (user_id) DO UPDATE SET model = $2, completion_model = $3, trained_at = now()`,
    [userId, nextQuality ? JSON.stringify(nextQuality) : null, nextCompletion ? JSON.stringify(nextCompletion) : null]
  );
  return { quality: Boolean(quality), completion: Boolean(completion) };
}

const pending = new Map(); // userId -> { timer, promise, resolve }

// Fire-and-forget retrain after a data change. Never throws into the
// request that triggered it.
export function scheduleRetrain(userId) {
  if (!userId) return;
  const existing = pending.get(userId);
  if (existing) clearTimeout(existing.timer);
  const entry = existing || {};
  if (!entry.promise) entry.promise = new Promise((resolve) => (entry.resolve = resolve));
  entry.timer = setTimeout(async () => {
    pending.delete(userId);
    try {
      await retrainUserModels(userId);
    } catch (err) {
      log.warn("model retrain failed", { userId, message: err.message });
    }
    entry.resolve();
  }, RETRAIN_DEBOUNCE_MS);
  entry.timer.unref?.();
  pending.set(userId, entry);
}

// Tests: run any scheduled retrains now and wait for them.
export async function flushRetrains() {
  const entries = [...pending.entries()];
  pending.clear();
  for (const [userId, entry] of entries) {
    clearTimeout(entry.timer);
    try {
      await retrainUserModels(userId);
    } catch (err) {
      log.warn("model retrain failed", { userId, message: err.message });
    }
    entry.resolve();
  }
}
