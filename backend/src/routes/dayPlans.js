import { asyncRouter } from "../lib/asyncRouter.js";
import { pool } from "../db.js";
import { isValidDate } from "../lib/validate.js";

// Each day's plan, kept so the app can look back at it (migration 013):
//
//   GET /day-plans?days=42        recent days and the coming week
//   PUT /day-plans/:day           { blocks, replace? } save the day's plan.
//                                 Without replace the first plan of the day
//                                 stands, so a second device or a reload can't
//                                 overwrite what the day started with.
//   PUT /day-plans/:day/pins      { pins } work moved by hand to/from this day
export const dayPlansRouter = asyncRouter();

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const UUID_RE = new RegExp(`^${UUID}$`, "i");
const PIN_RE = new RegExp(`^(deadline|budget):${UUID}$`, "i");
const MAX_BLOCKS = 12;
const MAX_PINS = 60;
const DAY_MS = 86400000;

// Any local "today" is within a day of UTC's; plans are only saved for about
// now, pins for the days the week view shows.
function dayOffset(day) {
  return Math.round((Date.parse(`${day}T12:00:00Z`) - Date.now()) / DAY_MS);
}

function cleanBlock(b) {
  if (!b || typeof b !== "object") return null;
  const title = typeof b.title === "string" ? b.title.trim().slice(0, 200) : "";
  const start = Date.parse(b.start);
  const minutes = b.minutes;
  if (!title || Number.isNaN(start) || !Number.isInteger(minutes) || minutes < 1 || minutes > 600) return null;
  const id = (v) => (typeof v === "string" && UUID_RE.test(v) ? v : null);
  return {
    title,
    kind: b.kind === "deadline" ? "deadline" : "task",
    task_id: id(b.task_id),
    tag_id: id(b.tag_id),
    start: new Date(start).toISOString(),
    minutes,
  };
}

const COLUMNS = `to_char(day, 'YYYY-MM-DD') AS day, blocks, planned_at, pins`;

dayPlansRouter.get("/day-plans", async (req, res) => {
  const days = Math.min(120, Math.max(1, Number.parseInt(req.query.days, 10) || 42));
  const { rows } = await pool.query(
    `SELECT ${COLUMNS} FROM day_plans WHERE user_id = $1 AND day > (now() - make_interval(days => $2))::date ORDER BY day`,
    [req.userId, days]
  );
  res.json(rows);
});

dayPlansRouter.put("/day-plans/:day", async (req, res) => {
  const { day } = req.params;
  if (!isValidDate(day) || Math.abs(dayOffset(day)) > 2) return res.status(400).json({ error: "day must be today's date, YYYY-MM-DD" });
  const { blocks, replace } = req.body || {};
  if (!Array.isArray(blocks) || blocks.length === 0 || blocks.length > MAX_BLOCKS) {
    return res.status(400).json({ error: `blocks must be a list of 1 to ${MAX_BLOCKS}` });
  }
  const clean = blocks.map(cleanBlock);
  if (clean.some((b) => !b)) return res.status(400).json({ error: "each block needs a title, a start time and whole minutes" });
  const { rows } = await pool.query(
    `INSERT INTO day_plans (user_id, day, blocks, planned_at) VALUES ($1, $2, $3, now())
     ON CONFLICT (user_id, day) DO UPDATE SET
       blocks = CASE WHEN $4 OR day_plans.planned_at IS NULL THEN EXCLUDED.blocks ELSE day_plans.blocks END,
       planned_at = CASE WHEN $4 OR day_plans.planned_at IS NULL THEN now() ELSE day_plans.planned_at END,
       updated_at = now()
     RETURNING ${COLUMNS}`,
    [req.userId, day, JSON.stringify(clean), replace === true]
  );
  // A plan someone confirms by hand is the plan: the brain carries on from it.
  if (replace === true) {
    const { rowCount } = await pool.query(
      `UPDATE day_plans SET brain = brain || jsonb_build_object('blocks', $3::jsonb, 'rev', (brain->>'rev')::int + 1)
       WHERE user_id = $1 AND day = $2 AND brain IS NOT NULL AND NOT brain ? 'closed'`,
      [req.userId, day, JSON.stringify(clean)]
    );
    if (rowCount) await pool.query(`INSERT INTO brain_log (user_id, day, kind, text) VALUES ($1, $2, 'you', 'You changed the plan. I''ll follow yours.')`, [req.userId, day]);
  }
  res.json(rows[0]);
});

dayPlansRouter.put("/day-plans/:day/pins", async (req, res) => {
  const { day } = req.params;
  const offset = isValidDate(day) ? dayOffset(day) : NaN;
  if (!(offset >= -2 && offset <= 9)) return res.status(400).json({ error: "day must be within the coming week, YYYY-MM-DD" });
  const pins = req.body?.pins;
  if (!pins || typeof pins !== "object" || Array.isArray(pins) || Object.keys(pins).length > MAX_PINS) {
    return res.status(400).json({ error: "pins must be an object" });
  }
  for (const [key, minutes] of Object.entries(pins)) {
    if (!PIN_RE.test(key) || !Number.isInteger(minutes) || minutes < 0 || minutes > 1440) {
      return res.status(400).json({ error: "each pin must be deadline:<id> or budget:<id> with 0 to 1440 whole minutes" });
    }
  }
  const { rows } = await pool.query(
    `INSERT INTO day_plans (user_id, day, pins) VALUES ($1, $2, $3)
     ON CONFLICT (user_id, day) DO UPDATE SET pins = EXCLUDED.pins, updated_at = now()
     RETURNING ${COLUMNS}`,
    [req.userId, day, JSON.stringify(pins)]
  );
  res.json(rows[0]);
});
