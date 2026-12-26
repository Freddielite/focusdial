import { asyncRouter } from "../lib/asyncRouter.js";
import { pool } from "../db.js";
import { brainState, step, undo } from "../lib/brain.js";
import { log } from "../lib/log.js";

// The brain that runs the day (lib/brain.js):
//
//   GET  /brain            look at the day now, act if needed, and say how it stands
//   PUT  /brain/today      { paused } step back for today, or take over again
//   POST /brain/undo/:id   put one of its changes back
export const brainRouter = asyncRouter();

const settingsOf = async (userId) =>
  (await pool.query(`SELECT s.*, u.display_name FROM settings s JOIN users u ON u.id = s.user_id WHERE s.user_id = $1`, [userId])).rows[0] || {};

async function current(userId) {
  const settings = await settingsOf(userId);
  let result = { brain: null, resting: false };
  try {
    result = await step(userId, settings, { source: "app" });
  } catch (err) {
    // The app works without it; its own plan takes over.
    log.error("brain step failed", { userId, message: err.message, stack: err.stack });
  }
  return brainState(userId, settings, result);
}

brainRouter.get("/brain", async (req, res) => res.json(await current(req.userId)));

brainRouter.put("/brain/today", async (req, res) => {
  const { paused } = req.body || {};
  if (typeof paused !== "boolean") return res.status(400).json({ error: "paused must be true or false" });
  const state = await current(req.userId);
  if (!state.today) return res.status(404).json({ error: "there's no plan for today" });
  await pool.query(
    `UPDATE day_plans SET brain = jsonb_set(jsonb_set(brain, '{paused}', to_jsonb($3::boolean)), '{rev}', to_jsonb((brain->>'rev')::int + 1)), updated_at = now()
     WHERE user_id = $1 AND day = $2 AND brain IS NOT NULL`,
    [req.userId, state.day, paused]
  );
  await pool.query(`INSERT INTO brain_log (user_id, day, kind, text) VALUES ($1, $2, 'you', $3)`, [
    req.userId,
    state.day,
    paused ? "You took over for today." : "You handed today back to me.",
  ]);
  res.json(await current(req.userId));
});

brainRouter.post("/brain/undo/:id", async (req, res) => {
  if (!(await undo(req.userId, req.params.id))) return res.status(409).json({ error: "that can't be undone any more" });
  res.json(await current(req.userId));
});
