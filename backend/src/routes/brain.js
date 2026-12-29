import { asyncRouter } from "../lib/asyncRouter.js";
import { pool } from "../db.js";
import { REASONS, answer, brainState, cleanWish, explain, messageKey, recordAnswer, recordSaid, setLater, setToday, shrink, skip, snooze, step, undo } from "../lib/brain.js";
import { cleanRule, cleanWhen, loadRules } from "../lib/brainRules.js";
import { say } from "../lib/say.js";
import { log } from "../lib/log.js";
import { localDateISO, shiftToLocal } from "../lib/time.js";
import { scheduleRetrain } from "../lib/modelTraining.js";

// The brain that runs the day (lib/brain.js):
//
//   GET  /brain            look at the day now, act if needed, and say how it stands
//   PUT  /brain/today      { paused } step back for today, or take over again
//   POST /brain/answer     { start, yes, via } "did you do it without the timer?"; via "app" from Today
//   POST /brain/snooze     { start, to } "In 15 min" on a reminder
//   POST /brain/skip       { start } "Can't now" on a reminder
//   POST /brain/reason     { start, reason } why it didn't happen, after a no
//   POST /brain/next       { session_id, choice, offered, reached } tapped at "What next?"
//   POST /brain/tell       { text, wish } what they said about today; wish null: not understood;
//                          { clear: true } takes it back
//                          { when, rule } about other days instead; { when, clear } forgets them
//                          { text, asked } a question the app answered itself, only kept
//   POST /brain/say        { text, about } the same, typed in a notification: read and answered here
//   POST /brain/shrink     { smaller, via } "still this much today, or smaller?"
//   DELETE /brain/rules/:id  forget one thing said about other days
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
    paused ? "You chose to plan today yourself." : "You let me plan today again.",
  ]);
  res.json(await current(req.userId));
});

brainRouter.post("/brain/answer", async (req, res) => {
  const { start, yes, via } = req.body || {};
  if (typeof start !== "string" || Number.isNaN(Date.parse(start)) || typeof yes !== "boolean") return res.status(400).json({ error: "start and yes are required" });
  const settings = await settingsOf(req.userId);
  await recordAnswer(req.userId, settings, messageKey("ask", start), { answer: yes ? "yes" : "no", via: via === "app" ? "app" : "phone" });
  if (!(await answer(req.userId, settings, start, yes))) return res.status(409).json({ error: "that time is already logged" });
  if (yes) scheduleRetrain(req.userId);
  res.json(await current(req.userId));
});

const isTime = (v) => typeof v === "string" && !Number.isNaN(Date.parse(v));
brainRouter.post("/brain/snooze", async (req, res) => {
  const { start, to } = req.body || {};
  const ahead = isTime(to) ? (Date.parse(to) - Date.now()) / 60000 : NaN;
  if (!isTime(start) || !(ahead > -10 && ahead <= 120)) return res.status(400).json({ error: "start and to are required, to within two hours" });
  const settings = await settingsOf(req.userId);
  await recordAnswer(req.userId, settings, messageKey("block", start), { answer: "later", to: new Date(to).toISOString() });
  if (!(await snooze(req.userId, settings, start, to))) return res.status(409).json({ error: "that session isn't planned any more" });
  res.json(await current(req.userId));
});
brainRouter.post("/brain/skip", async (req, res) => {
  const { start } = req.body || {};
  if (!isTime(start)) return res.status(400).json({ error: "start is required" });
  const settings = await settingsOf(req.userId);
  await recordAnswer(req.userId, settings, messageKey("block", start), { answer: "cant" });
  if (!(await skip(req.userId, settings, start))) return res.status(409).json({ error: "that session isn't planned any more" });
  res.json(await current(req.userId));
});

brainRouter.post("/brain/reason", async (req, res) => {
  const { start, reason } = req.body || {};
  if (typeof start !== "string" || Number.isNaN(Date.parse(start)) || !REASONS.includes(reason)) return res.status(400).json({ error: `start and one of ${REASONS.join(", ")} are required` });
  if (!(await explain(req.userId, start, reason))) return res.status(409).json({ error: "that session isn't there any more" });
  res.json(await current(req.userId));
});

const MOVES = ["go", "break", "stop"];
brainRouter.post("/brain/next", async (req, res) => {
  const { session_id: id, choice, offered, reached } = req.body || {};
  if (typeof id !== "string" || !id || id.length > 80 || !MOVES.includes(choice) || !MOVES.includes(offered) || typeof reached !== "boolean")
    return res.status(400).json({ error: "session_id, choice, offered and reached are required" });
  const { timezone, timezone_offset_minutes: offsetMinutes } = await settingsOf(req.userId);
  await pool.query(
    `INSERT INTO brain_events (user_id, day, kind, key, data) VALUES ($1, $2, 'next', $3, $4)
     ON CONFLICT (user_id, kind, key) DO UPDATE SET data = EXCLUDED.data, at = now()`,
    [req.userId, localDateISO(shiftToLocal(new Date(), { timezone, offsetMinutes })), id, JSON.stringify({ choice, offered, reached })]
  );
  res.status(204).end();
});

brainRouter.post("/brain/tell", async (req, res) => {
  const { text, wish, clear, when, rule, asked } = req.body || {};
  if (text !== undefined && (typeof text !== "string" || text.length > 300)) return res.status(400).json({ error: "text must be at most 300 characters" });
  const settings = await settingsOf(req.userId);
  const now = new Date();
  const today = localDateISO(shiftToLocal(now, { timezone: settings.timezone, offsetMinutes: settings.timezone_offset_minutes }));
  const days = when == null ? null : cleanWhen(when, today);
  const clean = when != null ? (rule == null ? null : cleanRule(rule)) : wish == null ? null : cleanWish(wish);
  const empty = when != null ? rule == null && clear !== true : wish == null && clear !== true && !text?.trim();
  if ((when != null && !days) || ((when != null ? rule : wish) != null && !clean) || empty) return res.status(400).json({ error: "that isn't something the brain can use" });
  if (text?.trim()) await recordSaid(req.userId, settings, text.trim(), Boolean(clean || clear || asked === true), now, asked === true ? { asked: true } : {});
  if (!clean && clear !== true) return res.json(await current(req.userId)); // kept, so it can be learned
  await current(req.userId); // makes today's plan if there isn't one yet
  const { problem } = days ? await setLater(req.userId, settings, days, clean) : await setToday(req.userId, settings, clean);
  if (problem) return res.status(409).json({ error: problem });
  res.json(await current(req.userId));
});

brainRouter.post("/brain/say", async (req, res) => {
  const { text, about } = req.body || {};
  if (typeof text !== "string" || !text.trim() || text.length > 300) return res.status(400).json({ error: "text is required, at most 300 characters" });
  if (about != null && !isTime(about)) return res.status(400).json({ error: "about must be a time" });
  res.json(await say(req.userId, await settingsOf(req.userId), text.trim(), about || null));
});

brainRouter.post("/brain/shrink", async (req, res) => {
  const { smaller, via } = req.body || {};
  if (typeof smaller !== "boolean") return res.status(400).json({ error: "smaller must be true or false" });
  if (!(await shrink(req.userId, await settingsOf(req.userId), smaller, via === "app" ? "app" : "phone"))) return res.status(409).json({ error: "that question isn't open any more" });
  res.json(await current(req.userId));
});

brainRouter.delete("/brain/rules/:id", async (req, res) => {
  const rule = (await loadRules(req.userId)).find((r) => r.id === req.params.id);
  if (!rule) return res.status(404).json({ error: "that isn't kept any more" });
  await setLater(req.userId, await settingsOf(req.userId), rule.day ? { dates: [rule.day] } : { weekdays: rule.weekdays }, null);
  res.json(await current(req.userId));
});

brainRouter.post("/brain/undo/:id", async (req, res) => {
  if (!(await undo(req.userId, req.params.id, await settingsOf(req.userId)))) return res.status(409).json({ error: "that can't be undone any more" });
  res.json(await current(req.userId));
});
