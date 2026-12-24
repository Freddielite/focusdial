import { asyncRouter } from "../lib/asyncRouter.js";
import { pool } from "../db.js";
import { isValidDate } from "../lib/validate.js";

// Game Plan: the day's focus blocks. The plan is built in the app (frontend
// gamePlan.js); this stores it and, once locked, the cron tick notifies the
// person at each block (routes/cron.js checkPlanBlocks).
export const plansRouter = asyncRouter();

export const MAX_BLOCKS = 12;
const MAX_BLOCK_MS = 4 * 60 * 60 * 1000;
const ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Validates and normalises the blocks from the request. Returns
// { blocks } or { error }.
export function cleanBlocks(raw) {
  if (!Array.isArray(raw)) return { error: "blocks must be a list" };
  if (raw.length > MAX_BLOCKS) return { error: `at most ${MAX_BLOCKS} blocks` };
  const blocks = [];
  const ids = new Set();
  for (const b of raw) {
    if (!b || typeof b !== "object") return { error: "each block must be an object" };
    if (typeof b.id !== "string" || !ID_RE.test(b.id) || ids.has(b.id)) return { error: "each block needs a unique id" };
    ids.add(b.id);
    const start = new Date(b.start);
    const end = new Date(b.end);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return { error: "block start and end must be times" };
    if (end <= start || end - start > MAX_BLOCK_MS) return { error: "a block must end after it starts and last at most 4 hours" };
    const title = typeof b.title === "string" ? b.title.trim() : "";
    if (!title || title.length > 120) return { error: "each block needs a title of up to 120 characters" };
    if (b.kind !== "deep" && b.kind !== "light") return { error: "kind must be deep or light" };
    for (const key of ["task_id", "tag_id"]) {
      if (b[key] != null && !(typeof b[key] === "string" && UUID_RE.test(b[key]))) return { error: `${key} must be an id` };
    }
    const reason = typeof b.reason === "string" ? b.reason.trim().slice(0, 160) : "";
    blocks.push({
      id: b.id,
      start: start.toISOString(),
      end: end.toISOString(),
      minutes: Math.round((end - start) / 60000),
      title,
      kind: b.kind,
      task_id: b.task_id ?? null,
      tag_id: b.tag_id ?? null,
      reason,
    });
  }
  blocks.sort((a, b) => new Date(a.start) - new Date(b.start));
  for (let i = 1; i < blocks.length; i++) {
    if (new Date(blocks[i].start) < new Date(blocks[i - 1].end)) return { error: "blocks can't overlap" };
  }
  return { blocks };
}

function present(row) {
  return { id: row.id, date: String(row.plan_date).slice(0, 10), blocks: row.blocks, locked_at: row.locked_at };
}

// Date keys come back from pg as Date objects; format them without a time
// zone shift (the column is a plain DATE).

// The plans between two dates (inclusive), newest first: what the app reads
// to learn how much of a plan the person really follows through on.
const MAX_RANGE_DAYS = 62;
plansRouter.get("/plans", async (req, res) => {
  const { from, to } = req.query;
  if (!isValidDate(from) || !isValidDate(to)) return res.status(400).json({ error: "from and to must be YYYY-MM-DD" });
  const days = (new Date(`${to}T00:00:00Z`) - new Date(`${from}T00:00:00Z`)) / 86400000;
  if (!(days >= 0) || days > MAX_RANGE_DAYS) return res.status(400).json({ error: `from must not be after to, and at most ${MAX_RANGE_DAYS} days apart` });
  const { rows } = await pool.query(
    `SELECT id, to_char(plan_date, 'YYYY-MM-DD') AS plan_date, blocks, locked_at
     FROM day_plans WHERE user_id = $1 AND plan_date BETWEEN $2::date AND $3::date
     ORDER BY plan_date DESC`,
    [req.userId, from, to]
  );
  res.json({ plans: rows.map(present) });
});

plansRouter.get("/plans/:date", async (req, res) => {
  if (!isValidDate(req.params.date)) return res.status(400).json({ error: "date must be YYYY-MM-DD" });
  const { rows } = await pool.query(
    `SELECT id, to_char(plan_date, 'YYYY-MM-DD') AS plan_date, blocks, locked_at FROM day_plans WHERE user_id = $1 AND plan_date = $2::date`,
    [req.userId, req.params.date]
  );
  res.json({ plan: rows[0] ? present(rows[0]) : null });
});

// Create or replace the day's plan. `locked: true` turns notifications on.
plansRouter.put("/plans/:date", async (req, res) => {
  if (!isValidDate(req.params.date)) return res.status(400).json({ error: "date must be YYYY-MM-DD" });
  const { blocks, error } = cleanBlocks(req.body?.blocks);
  if (error) return res.status(400).json({ error });
  if (typeof req.body?.locked !== "boolean") return res.status(400).json({ error: "locked must be true or false" });

  // Tasks and tags a block points at must be this person's.
  for (const [col, table] of [["task_id", "tasks"], ["tag_id", "tags"]]) {
    const ids = [...new Set(blocks.map((b) => b[col]).filter(Boolean))];
    if (ids.length === 0) continue;
    const { rows } = await pool.query(`SELECT id FROM ${table} WHERE user_id = $1 AND id = ANY($2::uuid[])`, [req.userId, ids]);
    if (rows.length !== ids.length) return res.status(404).json({ error: `${col} not found` });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows: before } = await client.query(
      `SELECT id, blocks FROM day_plans WHERE user_id = $1 AND plan_date = $2::date FOR UPDATE`,
      [req.userId, req.params.date]
    );
    const { rows } = await client.query(
      `INSERT INTO day_plans (user_id, plan_date, blocks, locked_at)
       VALUES ($1, $2::date, $3::jsonb, CASE WHEN $4 THEN now() ELSE NULL END)
       ON CONFLICT (user_id, plan_date) DO UPDATE
         SET blocks = EXCLUDED.blocks,
             locked_at = CASE WHEN $4 THEN COALESCE(day_plans.locked_at, now()) ELSE NULL END,
             updated_at = now()
       RETURNING id, to_char(plan_date, 'YYYY-MM-DD') AS plan_date, blocks, locked_at`,
      [req.userId, req.params.date, JSON.stringify(blocks), req.body.locked]
    );
    // A block that was removed or moved gets its notifications re-armed
    // (or dropped), so changing the plan never leaves a stale "already sent".
    if (before[0]) {
      const kept = new Map(blocks.map((b) => [b.id, b.start]));
      const stale = (before[0].blocks || []).filter((b) => kept.get(b.id) !== b.start).map((b) => b.id);
      if (stale.length) {
        await client.query(`DELETE FROM day_plan_notified WHERE plan_id = $1 AND block_id = ANY($2::text[])`, [rows[0].id, stale]);
      }
    }
    await client.query("COMMIT");
    res.json({ plan: present(rows[0]) });
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
});

plansRouter.delete("/plans/:date", async (req, res) => {
  if (!isValidDate(req.params.date)) return res.status(400).json({ error: "date must be YYYY-MM-DD" });
  await pool.query(`DELETE FROM day_plans WHERE user_id = $1 AND plan_date = $2::date`, [req.userId, req.params.date]);
  res.json({ ok: true });
});
