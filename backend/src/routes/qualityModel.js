import { asyncRouter } from "../lib/asyncRouter.js";
import { pool } from "../db.js";
import { loadScore } from "../lib/predictions.js";
import { QUALITY_MODEL_VERSION, COMPLETION_MODEL_VERSION } from "../lib/qualityModel.js";

export const qualityModelRouter = asyncRouter();

// Read-only: the models are written by lib/modelTraining.js (a few
// seconds after sessions change, and by the cron fallback). Each model is
// null (not a 404) until there's enough data, which is the normal state
// for a new account. A model stored by an older version is also returned
// as null rather than scored against the wrong features; the cron
// fallback replaces it within a tick. `score` is how the predictions saved at
// the start of each session turned out (lib/predictions.js).
qualityModelRouter.get("/quality-model", async (req, res) => {
  const [{ rows }, score] = await Promise.all([
    pool.query(`SELECT model, completion_model, trained_at FROM quality_models WHERE user_id = $1`, [req.userId]),
    loadScore(req.userId),
  ]);
  const row = rows[0];
  const model = row?.model?.version === QUALITY_MODEL_VERSION ? row.model : null;
  const completionModel = row?.completion_model?.version === COMPLETION_MODEL_VERSION ? row.completion_model : null;
  res.json({ model, completionModel, trainedAt: row?.trained_at ?? null, score });
});
