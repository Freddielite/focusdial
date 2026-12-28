import { asyncRouter } from "../lib/asyncRouter.js";
import { pool } from "../db.js";
import { applyEvent, cleanScores, normalizeState, MAX_ALTERNATIVES } from "../lib/nextupLearning.js";

// What the app has learned from how this person reacts to it (see
// HANDOVER "Adaptive learning"):
//
//   GET    /learning                   Next up adjustments + corrections
//   POST   /learning/events            a reaction: a Next up pick or skip
//   POST   /learning/corrections       "That's not right" on a You finding
//   DELETE /learning/corrections/:key  undo one
//
// Every accepted reaction is also appended to learning_events (included
// in the account export), so what the models were updated from can
// always be seen.
export const learningRouter = asyncRouter();

// Findings on the You page that can be corrected (frontend YouView.jsx).
export const CORRECTABLE = new Set(["peakWindow", "sweetSpot", "weekday", "estimates", "followThrough", "rhythmShift", "lengthToday", "planLoad", "planLate", "stopPoint", "distractions", "dayStart", "blockOdds", "reminderTiming", "oneMoreTiming", "avoidHours", "checkins", "meetings", "device", "greatPart", "pullApps", "missReason"]);
// avoidHours isn't a correction but a wish ("plan fewer afternoon sessions"), kept
// here because it works the same way: it can be undone and wears off. Its
// signature is the hours, "12-17".
const HOURS_RE = /^([01]?\d|2[0-3])-([01]?\d|2[0-4])$/;
// Reactions per rolling hour before further ones are refused: far above
// real use, low enough that a stuck client can't skew the model.
export const EVENTS_PER_HOUR = 120;

async function loadState(userId, client = pool) {
  const { rows } = await client.query(`SELECT nextup, corrections FROM user_models WHERE user_id = $1`, [userId]);
  return { nextup: normalizeState(rows[0]?.nextup), corrections: rows[0]?.corrections || {} };
}

function publicState(state) {
  return {
    nextup: { theta: state.nextup.theta, picks: state.nextup.picks, skips: state.nextup.skips },
    corrections: state.corrections,
  };
}

learningRouter.get("/learning", async (req, res) => {
  res.json(publicState(await loadState(req.userId)));
});

function parseEvent(body) {
  if (!body || typeof body !== "object") return { error: "request body must be a JSON object" };
  if (body.kind === "nextup_pick") {
    const chosen = cleanScores(body.chosen);
    if (!chosen) return { error: "chosen must be an object of factor scores" };
    if (!Array.isArray(body.others) || body.others.length === 0 || body.others.length > MAX_ALTERNATIVES) {
      return { error: `others must be a list of 1 to ${MAX_ALTERNATIVES} factor-score objects` };
    }
    const others = body.others.map(cleanScores);
    if (others.some((o) => !o)) return { error: "others must be a list of factor-score objects" };
    return { event: { kind: "nextup_pick", chosen, others } };
  }
  if (body.kind === "nextup_skip") {
    const skipped = cleanScores(body.skipped);
    const next = cleanScores(body.next);
    if (!skipped || !next) return { error: "skipped and next must be objects of factor scores" };
    return { event: { kind: "nextup_skip", skipped, next } };
  }
  return { error: "kind must be nextup_pick or nextup_skip" };
}

learningRouter.post("/learning/events", async (req, res) => {
  const { event, error } = parseEvent(req.body);
  if (error) return res.status(400).json({ error });

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // Serialise this user's updates: two devices reacting at once must
    // both land, not overwrite each other's step.
    await client.query(
      `INSERT INTO user_models (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING`,
      [req.userId]
    );
    await client.query(`SELECT 1 FROM user_models WHERE user_id = $1 FOR UPDATE`, [req.userId]);
    const { rows: recent } = await client.query(
      `SELECT count(*)::int AS n FROM learning_events WHERE user_id = $1 AND created_at > now() - interval '1 hour'`,
      [req.userId]
    );
    if (recent[0].n >= EVENTS_PER_HOUR) {
      await client.query("ROLLBACK");
      return res.status(429).json({ error: "too many reactions in the last hour" });
    }
    const state = await loadState(req.userId, client);
    const nextup = applyEvent(state.nextup, event);
    await client.query(`UPDATE user_models SET nextup = $2, updated_at = now() WHERE user_id = $1`, [req.userId, JSON.stringify(nextup)]);
    await client.query(`INSERT INTO learning_events (user_id, kind, payload) VALUES ($1, $2, $3)`, [
      req.userId,
      event.kind,
      JSON.stringify(event),
    ]);
    await client.query("COMMIT");
    res.json(publicState({ ...state, nextup }));
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
});

learningRouter.post("/learning/corrections", async (req, res) => {
  const { key, signature } = req.body || {};
  if (typeof key !== "string" || !CORRECTABLE.has(key)) {
    return res.status(400).json({ error: `key must be one of: ${[...CORRECTABLE].join(", ")}` });
  }
  if (signature !== undefined && signature !== null && (typeof signature !== "string" || signature.length > 120)) {
    return res.status(400).json({ error: "signature must be a string of 120 characters or fewer" });
  }
  if (key === "avoidHours" && !HOURS_RE.test(signature || "")) return res.status(400).json({ error: "avoidHours needs hours like 12-17" });
  const entry = { signature: signature ?? null, at: new Date().toISOString() };
  await pool.query(
    `INSERT INTO user_models (user_id, corrections) VALUES ($1, jsonb_build_object($2::text, $3::jsonb))
     ON CONFLICT (user_id) DO UPDATE SET corrections = user_models.corrections || jsonb_build_object($2::text, $3::jsonb), updated_at = now()`,
    [req.userId, key, JSON.stringify(entry)]
  );
  await pool.query(`INSERT INTO learning_events (user_id, kind, payload) VALUES ($1, 'correction', $2)`, [
    req.userId,
    JSON.stringify({ key, signature: entry.signature }),
  ]);
  res.json(publicState(await loadState(req.userId)));
});

learningRouter.delete("/learning/corrections/:key", async (req, res) => {
  const key = req.params.key;
  if (!CORRECTABLE.has(key)) return res.status(404).json({ error: "no such correction" });
  await pool.query(`UPDATE user_models SET corrections = corrections - $2::text, updated_at = now() WHERE user_id = $1`, [req.userId, key]);
  await pool.query(`INSERT INTO learning_events (user_id, kind, payload) VALUES ($1, 'correction_undone', $2)`, [
    req.userId,
    JSON.stringify({ key }),
  ]);
  res.json(publicState(await loadState(req.userId)));
});
