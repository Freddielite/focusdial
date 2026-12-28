import { asyncRouter } from "../lib/asyncRouter.js";
import { pool } from "../db.js";
import { isValidDate } from "../lib/validate.js";

// The morning check-in (migration 028): how you slept and your energy, 1 (bad,
// low) to 3 (good, high), either one optional.
//
//   GET /checkins        the last 120 days
//   PUT /checkins/:day   { sleep?, energy? } what isn't sent stays as it was
export const checkinsRouter = asyncRouter();

const COLUMNS = `to_char(day, 'YYYY-MM-DD') AS day, sleep, energy`;

checkinsRouter.get("/checkins", async (req, res) => {
  const { rows } = await pool.query(`SELECT ${COLUMNS} FROM day_checkins WHERE user_id = $1 AND day > (now() - interval '120 days')::date ORDER BY day`, [req.userId]);
  res.json(rows);
});

checkinsRouter.put("/checkins/:day", async (req, res) => {
  const { day } = req.params;
  // Any local "today" is within a day of UTC's.
  if (!isValidDate(day) || Math.abs(Date.parse(`${day}T12:00:00Z`) - Date.now()) > 2 * 86400000) return res.status(400).json({ error: "day must be today's date, YYYY-MM-DD" });
  const { sleep = null, energy = null } = req.body || {};
  const ok = (v) => v === null || (Number.isInteger(v) && v >= 1 && v <= 3);
  if (!ok(sleep) || !ok(energy) || (sleep === null && energy === null)) return res.status(400).json({ error: "sleep and energy must be 1, 2 or 3" });
  const { rows } = await pool.query(
    `INSERT INTO day_checkins (user_id, day, sleep, energy) VALUES ($1, $2, $3, $4)
     ON CONFLICT (user_id, day) DO UPDATE SET sleep = COALESCE(EXCLUDED.sleep, day_checkins.sleep), energy = COALESCE(EXCLUDED.energy, day_checkins.energy), at = now()
     RETURNING ${COLUMNS}`,
    [req.userId, day, sleep, energy]
  );
  res.json(rows[0]);
});
