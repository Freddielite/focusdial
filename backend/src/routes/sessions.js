import { pool } from "../db.js";
import { asyncRouter } from "../lib/asyncRouter.js";
import { scheduleRetrain } from "../lib/modelTraining.js";
import { schedulePrediction } from "../lib/predictions.js";
import { recordAnswer } from "../lib/brain.js";

export const sessionsRouter = asyncRouter();

// Any successful change to sessions (stop, rate, add, edit, delete) is
// new evidence for the per-user models, so schedule a refit a few
// seconds later (lib/modelTraining.js coalesces bursts). Starting a
// session changes nothing they learn from.
sessionsRouter.use((req, res, next) => {
  if (req.method !== "GET" && req.path.startsWith("/sessions") && !req.path.endsWith("/start") && req.userId) {
    res.on("finish", () => {
      if (res.statusCode < 300) scheduleRetrain(req.userId);
    });
  }
  next();
});

// Persisting the running session to the database (rather than only
// holding it in frontend memory/localStorage) means a page refresh or
// browser crash mid-session doesn't lose the fact that a timer was
// running - the frontend can recover it via GET /sessions/running.
sessionsRouter.get("/sessions/running", async (req, res) => {
  try {
    res.json(await fetchRunningSessionRow(req.userId));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "failed to check running session" });
  }
});

// Fetches the currently-running session (joined, same shape as
// GET /sessions/running) so a 409 conflict response can tell the caller
// *what's* running and where, not just that something is -- this is the
// piece that turns "silently fails" or a bare error string into
// something the frontend can actually show as "already running on
// another device: <tag>, started X ago" per the multi-device conflict
// handling this exists for.
// null/undefined/"" -> null (open-ended); a whole number 1-600 -> that
// number; anything else -> undefined, which callers turn into a 400.
function parsePlannedMinutes(value) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 600) return undefined;
  return n;
}

async function fetchRunningSessionRow(userId) {
  const { rows } = await pool.query(
    `SELECT s.*, t.name AS tag_name, t.color AS tag_color, tk.title AS task_title
     FROM sessions s LEFT JOIN tags t ON t.id = s.tag_id LEFT JOIN tasks tk ON tk.id = s.task_id
     WHERE s.user_id = $1 AND s.ended_at IS NULL ORDER BY s.started_at DESC LIMIT 1`,
    [userId]
  );
  return rows[0] || null;
}

// Offline replay (frontend offline.js): a session started with no
// connection is sent later with the time it really started. Allowed up to
// OFFLINE_REPLAY_HOURS back and a minute ahead (phone clocks drift);
// anything else is refused rather than quietly logging a wrong time.
const OFFLINE_REPLAY_HOURS = 24;
const CLOCK_SKEW_MS = 60 * 1000;
function parseReplayTime(value) {
  if (value === undefined || value === null || value === "") return null;
  const t = new Date(value);
  if (Number.isNaN(t.getTime())) return undefined;
  const now = Date.now();
  if (t.getTime() > now + CLOCK_SKEW_MS || t.getTime() < now - OFFLINE_REPLAY_HOURS * 3600 * 1000) return undefined;
  return new Date(Math.min(t.getTime(), now));
}

sessionsRouter.post("/sessions/start", async (req, res) => {
  const { tag_id, note, task_id, device_name, planned_minutes, started_at, reminder } = req.body || {};
  const planned = parsePlannedMinutes(planned_minutes);
  if (planned === undefined) return res.status(400).json({ error: "planned_minutes must be a whole number from 1 to 600, or null" });
  const startedAt = parseReplayTime(started_at);
  if (startedAt === undefined) return res.status(400).json({ error: `started_at must be within the last ${OFFLINE_REPLAY_HOURS} hours` });
  try {
    const { rows: existing } = await pool.query(
      `SELECT id FROM sessions WHERE user_id = $1 AND ended_at IS NULL LIMIT 1`,
      [req.userId]
    );
    if (existing.length > 0) {
      // Includes the full running session (not just an error string) so
      // the frontend can show *what's* running and where - this is the
      // common case: another device (or another tab) started a session
      // first, this request just lost the race by more than a moment.
      const running = await fetchRunningSessionRow(req.userId);
      return res.status(409).json({ error: "a session is already running", running });
    }
    // A plain `INSERT ... RETURNING *` can only return columns from
    // `sessions` itself, not a joined tag/task name - which is exactly
    // what left the running-session notification (see frontend's
    // push.js) always showing "Untitled session" even when a tag was
    // set, since it had nothing else to go on. Wrapping the insert in a
    // CTE and joining against it is the standard way to get both in one
    // round trip rather than a bare insert followed by a second lookup.
    const { rows } = await pool.query(
      `WITH inserted AS (
         INSERT INTO sessions (tag_id, started_at, note, source, task_id, device_name, user_id, planned_minutes)
         VALUES ($1, COALESCE($7::timestamptz, now()), $2, 'timer', $3, $4, $5, $6) RETURNING *
       )
       SELECT inserted.*, t.name AS tag_name, t.color AS tag_color, tk.title AS task_title
       FROM inserted
       LEFT JOIN tags t ON t.id = inserted.tag_id
       LEFT JOIN tasks tk ON tk.id = inserted.task_id`,
      [tag_id || null, note || null, task_id || null, device_name || null, req.userId, planned, startedAt]
    );
    // Starting a session against a task counts as "touching" it for the
    // priority engine's staleness clock (Feature 3) - same reasoning as
    // the PATCH /tasks/:id handler always bumping last_touched_at on any
    // edit. Fire-and-forget in spirit but still awaited so a failure here
    // surfaces in the catch below rather than silently vanishing; it just
    // isn't allowed to affect the session response either way, since a
    // session starting successfully shouldn't ever hinge on this
    // secondary bookkeeping update.
    if (task_id) {
      await pool.query(`UPDATE tasks SET last_touched_at = now() WHERE id = $1 AND user_id = $2`, [
        task_id,
        req.userId,
      ]);
    }
    res.status(201).json(rows[0]);
    // What the app expects of this session, checked against how it goes.
    schedulePrediction(req.userId, rows[0]);
    // Start on a reminder: the phone says which one.
    if (typeof reminder === "string" && /^(block|more):\d{4}-\d\d-\d\dT[\d:.]{8,12}Z$/.test(reminder)) {
      pool
        .query(`SELECT timezone, timezone_offset_minutes FROM settings WHERE user_id = $1`, [req.userId])
        .then(({ rows: s }) => recordAnswer(req.userId, s[0] || {}, reminder, { answer: "start", session_id: rows[0].id }))
        .catch((err) => console.error("reminder answer not recorded", err.message));
    }
  } catch (err) {
    // The SELECT-then-INSERT above has a race window: two requests from
    // two devices, milliseconds apart, can both pass the "existing"
    // check before either INSERT commits. `idx_sessions_one_running_per_user`
    // (db.js) is what actually closes that window - the loser's INSERT
    // fails with a unique-violation here rather than silently creating a
    // second running session. Without this catch, that rare case
    // surfaced as a generic "failed to start session" 500 instead of the
    // same friendly, informative 409 the common (non-race) case gets
    // above - same conflict, worse error message, purely because of
    // timing.
    if (err.code === "23505" && err.constraint === "idx_sessions_one_running_per_user") {
      try {
        const running = await fetchRunningSessionRow(req.userId);
        return res.status(409).json({ error: "a session is already running", running });
      } catch (innerErr) {
        console.error(innerErr);
      }
    }
    console.error(err);
    res.status(500).json({ error: "failed to start session" });
  }
});

const QUALITY_VALUES = ["great", "focused", "neutral", "distracted"];
// ~10 years of heavy daily use; payload stays a few MB.
const HISTORY_LIMIT = 20000;

// A minute of slack for ordinary client/server clock drift -- generous
// enough to absorb that, not so generous it defeats the point of the
// check. Manual backfill and session-edit are the only two places a
// timestamp comes from client input rather than the server's own now(),
// so this only needs to guard those two routes.
const FUTURE_TOLERANCE_MS = 60 * 1000;

function isFuture(isoString) {
  return new Date(isoString).getTime() > Date.now() + FUTURE_TOLERANCE_MS;
}

sessionsRouter.post("/sessions/:id/stop", async (req, res) => {
  const { note, quality, ended_at } = req.body || {};
  if (quality && !QUALITY_VALUES.includes(quality)) {
    return res.status(400).json({ error: "quality must be great, focused, neutral, or distracted" });
  }
  // Offline replay: stopped with no connection, sent later with the real
  // stop time. Never before the session started (GREATEST below).
  const endedAt = parseReplayTime(ended_at);
  if (endedAt === undefined) return res.status(400).json({ error: `ended_at must be within the last ${OFFLINE_REPLAY_HOURS} hours` });
  try {
    const { rows } = await pool.query(
      `WITH updated AS (
         UPDATE sessions SET ended_at = GREATEST(started_at + interval '1 second', COALESCE($5::timestamptz, now())),
                             note = COALESCE($3, note), quality = COALESCE($4, quality), updated_at = now()
         WHERE id = $1 AND user_id = $2 AND ended_at IS NULL RETURNING *
       )
       SELECT updated.*, t.name AS tag_name, t.color AS tag_color, tk.title AS task_title
       FROM updated
       LEFT JOIN tags t ON t.id = updated.tag_id
       LEFT JOIN tasks tk ON tk.id = updated.task_id`,
      [req.params.id, req.userId, note || null, quality || null, endedAt]
    );
    if (rows.length === 0) {
      return res.status(404).json({ error: "no running session with that id" });
    }
    res.json(rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "failed to stop session" });
  }
});

// Sets (or clears, with null) how focused a session felt. Same effect as
// PATCH /sessions/:id {quality}, but as a POST: the Android app's "How
// focused were you?" notification buttons call it from native code, and
// Android's built-in HTTP client can't send PATCH.
sessionsRouter.post("/sessions/:id/quality", async (req, res) => {
  const quality = req.body?.quality ?? null;
  if (quality !== null && !QUALITY_VALUES.includes(quality)) {
    return res.status(400).json({ error: "quality must be great, focused, neutral, distracted, or null" });
  }
  const { rows } = await pool.query(
    `UPDATE sessions SET quality = $3, updated_at = now() WHERE id = $1 AND user_id = $2
     RETURNING id, quality, started_at, ended_at`,
    [req.params.id, req.userId, quality]
  );
  if (rows.length === 0) return res.status(404).json({ error: "session not found" });
  res.json(rows[0]);
});

// One more "pulled away" for a session: the Android app's gentle distraction
// card just brought the person back to work. A POST that adds one (rather
// than a PATCH that sets a number) so two devices or a retry can't overwrite
// each other, and so native code - which can't send PATCH - can call it.
// Allowed on a session that has just ended too: the card can fire in the
// seconds around Stop. Capped by the column's CHECK (1000).
sessionsRouter.post("/sessions/:id/pulled-away", async (req, res) => {
  // Which app it was, one the person picked for this; older APKs don't say.
  const app = typeof req.body?.app === "string" ? req.body.app.trim().slice(0, 60) : "";
  const { rows } = await pool.query(
    // pulled_minutes: how far into the session it was, for the first 50.
    `UPDATE sessions SET pulled_away = LEAST(pulled_away + 1, 1000), updated_at = now(),
            pulled_minutes = CASE WHEN cardinality(pulled_minutes) < 50
              THEN pulled_minutes || LEAST(1440, GREATEST(0, floor(EXTRACT(EPOCH FROM LEAST(now(), COALESCE(ended_at, now())) - started_at) / 60)))::smallint
              ELSE pulled_minutes END,
            pulled_apps = CASE WHEN $3::text <> '' AND cardinality(pulled_apps) < 50 THEN pulled_apps || $3::text ELSE pulled_apps END
     WHERE id = $1 AND user_id = $2
     RETURNING id, pulled_away, pulled_minutes, pulled_apps`,
    [req.params.id, req.userId, app]
  );
  if (rows.length === 0) return res.status(404).json({ error: "session not found" });
  res.json(rows[0]);
});

const WITH_NAMES = `SELECT updated.*, t.name AS tag_name, t.color AS tag_color, tk.title AS task_title
       FROM updated
       LEFT JOIN tags t ON t.id = updated.tag_id
       LEFT JOIN tasks tk ON tk.id = updated.task_id`;

// "+10 min": more time for the running session. Past the planned end, the
// minutes count from now, so ten more really is ten more. An open-ended
// session gets a planned end that many minutes from now. POST (not PATCH)
// because the Android notification button calls it from native code.
sessionsRouter.post("/sessions/:id/extend", async (req, res) => {
  const minutes = req.body?.minutes ?? 10;
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 120) {
    return res.status(400).json({ error: "minutes must be a whole number from 1 to 120" });
  }
  const { rows } = await pool.query(
    `WITH next AS (
       SELECT id, LEAST(600, GREATEST(COALESCE(planned_minutes, 0), CEIL(EXTRACT(EPOCH FROM now() - started_at) / 60))::int + $3::int) AS planned
       FROM sessions WHERE id = $1 AND user_id = $2 AND ended_at IS NULL
     ), updated AS (
       UPDATE sessions s SET
         extended_minutes = CASE WHEN s.planned_minutes IS NULL THEN 0 ELSE s.extended_minutes + next.planned - s.planned_minutes END,
         planned_minutes = next.planned, updated_at = now()
       FROM next WHERE s.id = next.id RETURNING s.*
     ) ${WITH_NAMES}`,
    [req.params.id, req.userId, minutes]
  );
  if (rows.length === 0) return res.status(404).json({ error: "no running session with that id" });
  res.json(rows[0]);
});

// Pause ends the session where it is, so time away is never counted, and
// remembers how much of the plan was left. Resuming starts a new session for
// that long (the app does it with /sessions/start). The part before the pause
// loses its planned length: stopping there was a pause, not giving up.
sessionsRouter.post("/sessions/:id/pause", async (req, res) => {
  const { note, quality } = req.body || {};
  const { rows } = await pool.query(
    `WITH updated AS (
       UPDATE sessions SET
         ended_at = GREATEST(started_at + interval '1 second', now()),
         paused_at = now(),
         paused_left = CASE WHEN planned_minutes IS NULL THEN NULL
                            ELSE GREATEST(5, planned_minutes - FLOOR(EXTRACT(EPOCH FROM now() - started_at) / 60)::int) END,
         planned_minutes = NULL, extended_minutes = 0,
         note = COALESCE($3, note), quality = COALESCE($4, quality), updated_at = now()
       WHERE id = $1 AND user_id = $2 AND ended_at IS NULL RETURNING *
     ) ${WITH_NAMES}`,
    [req.params.id, req.userId, note || null, quality || null]
  );
  if (rows.length === 0) return res.status(404).json({ error: "no running session with that id" });
  res.json(rows[0]);
});

// "I'm done": forget that this session can be resumed.
sessionsRouter.post("/sessions/:id/unpause", async (req, res) => {
  const { rows } = await pool.query(
    `WITH updated AS (
       UPDATE sessions SET paused_at = NULL, paused_left = NULL, updated_at = now() WHERE id = $1 AND user_id = $2 RETURNING *
     ) ${WITH_NAMES}`,
    [req.params.id, req.userId]
  );
  if (rows.length === 0) return res.status(404).json({ error: "session not found" });
  res.json(rows[0]);
});

// Manual backfill entry - a fully-formed session with both timestamps
// already known, as opposed to the start/stop pair above which only
// knows the end time once you call /stop.
sessionsRouter.post("/sessions", async (req, res) => {
  const { tag_id, started_at, ended_at, note, quality, task_id, planned_minutes, source } = req.body || {};
  // A timer session run entirely offline is replayed through here with its
  // real start and end, and stays a timer session (it counts toward the
  // sweet spot and the learned models like any other).
  if (source !== undefined && source !== "timer" && source !== "manual") {
    return res.status(400).json({ error: "source must be timer or manual" });
  }
  const planned = parsePlannedMinutes(planned_minutes);
  if (planned === undefined) return res.status(400).json({ error: "planned_minutes must be a whole number from 1 to 600, or null" });
  if (!started_at || !ended_at) {
    return res.status(400).json({ error: "started_at and ended_at are required" });
  }
  if (isFuture(started_at)) {
    return res.status(400).json({ error: "started_at cannot be in the future" });
  }
  if (isFuture(ended_at)) {
    return res.status(400).json({ error: "ended_at cannot be in the future" });
  }
  if (new Date(ended_at) <= new Date(started_at)) {
    return res.status(400).json({ error: "ended_at must be after started_at" });
  }
  if (quality && !QUALITY_VALUES.includes(quality)) {
    return res.status(400).json({ error: "quality must be great, focused, neutral, or distracted" });
  }
  try {
    const { rows } = await pool.query(
      `WITH inserted AS (
         INSERT INTO sessions (tag_id, started_at, ended_at, note, quality, source, task_id, user_id, planned_minutes)
         VALUES ($1, $2, $3, $4, $5, $8, $6, $7, $9) RETURNING *
       )
       SELECT inserted.*, t.name AS tag_name, t.color AS tag_color, tk.title AS task_title
       FROM inserted
       LEFT JOIN tags t ON t.id = inserted.tag_id
       LEFT JOIN tasks tk ON tk.id = inserted.task_id`,
      [tag_id || null, started_at, ended_at, note || null, quality || null, task_id || null, req.userId, source || "manual", planned]
    );
    // Same staleness-clock touch as /sessions/start above - a manually
    // backfilled session against a task is still real evidence the task
    // was worked on, not just a live timer starting.
    if (task_id) {
      await pool.query(`UPDATE tasks SET last_touched_at = now() WHERE id = $1 AND user_id = $2`, [
        task_id,
        req.userId,
      ]);
    }
    res.status(201).json(rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "failed to create session" });
  }
});

// Returns the full session history (capped generously) for the frontend
// to compute analytics from - streaks, best hour of day, tag breakdowns,
// etc. Deliberately done client-side rather than as a server aggregate:
// "today" and "this week" are timezone-sensitive, and the browser knows
// the user's actual local timezone, while the server would otherwise have
// to guess or assume UTC and get day boundaries subtly wrong.
//
// `note`/`task_title` were added on top of the original leaner shape
// (see CalendarHeatmap's day-detail modal, which explicitly worked
// around their absence) specifically so the frontend can build the
// quick-start tag vocabulary - see buildTagVocabulary in analytics.js -
// from what this person has actually typed against each tag in the
// past, not a fixed guess at what words "should" mean what.
sessionsRouter.get("/sessions/history", async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT s.id, s.tag_id, s.task_id, s.started_at, s.ended_at, s.source, s.quality, s.note, s.planned_minutes, s.extended_minutes, s.pulled_away, s.pulled_minutes, s.pulled_apps, s.device_name,
              s.paused_at, s.paused_left,
              t.name AS tag_name, t.color AS tag_color, tk.title AS task_title
       FROM sessions s LEFT JOIN tags t ON t.id = s.tag_id LEFT JOIN tasks tk ON tk.id = s.task_id
       WHERE s.user_id = $1 AND s.ended_at IS NOT NULL
       ORDER BY s.started_at DESC
       LIMIT $2`,
      [req.userId, HISTORY_LIMIT + 1]
    );
    // Capped, but on the *newest* sessions. This used to be
    // ORDER BY started_at ASC LIMIT 5000 - past 5,000 sessions it
    // returned the oldest ones and silently dropped today's, so the
    // streak, today/this-week totals and every insight went wrong.
    // Callers still get the list oldest-first, as before.
    const truncated = rows.length > HISTORY_LIMIT;
    if (truncated) rows.pop();
    rows.reverse();
    res.set("X-History-Truncated", truncated ? "true" : "false");
    res.json(rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "failed to load session history" });
  }
});

// Guards against CSV formula injection: a leading =/+/-/@ in a cell is
// how a spreadsheet app decides to evaluate it as a formula rather than
// display it as text, which matters here since `note` is free text the
// user controls. Prefixing with a single quote is the standard fix - // Excel/Sheets both render it as literal text, quote stripped.
function csvCell(value) {
  if (value === null || value === undefined) return "";
  let str = String(value);
  if (/^[=+\-@\t\r]/.test(str) && !/^-?\d+(\.\d+)?$/.test(str)) str = `'${str}`;
  if (/[",\n\r]/.test(str)) return `"${str.replace(/"/g, '""')}"`;
  return str;
}

// Settings -> Export. Streamed in keyset-paginated batches rather than
// built in memory: the old version held every row and the whole CSV
// string at once (2M rows -> a 379 MB response and ~1 GB of RAM, past a
// 512 MB instance's limit). Timestamps are ISO 8601 UTC so spreadsheets
// parse them; they used to be JS Date.toString() output like
// "Wed Oct 28 2026 09:00:00 GMT+0000 (Coordinated Universal Time)".
const EXPORT_BATCH = 2000;

async function* exportRows(userId) {
  let cursor = null;
  for (;;) {
    const { rows } = await pool.query(
      // started_exact: the cursor must keep the microseconds a JS Date drops,
      // or the last row counts as "after itself" and is sent forever.
      `SELECT s.id, s.started_at, s.started_at::text AS started_exact, s.ended_at, s.note, s.source, s.quality, t.name AS tag_name
       FROM sessions s LEFT JOIN tags t ON t.id = s.tag_id
       WHERE s.user_id = $1 AND s.ended_at IS NOT NULL
         AND ($2::timestamptz IS NULL OR (s.started_at, s.id) > ($2::timestamptz, $3::uuid))
       ORDER BY s.started_at ASC, s.id ASC
       LIMIT $4`,
      [userId, cursor?.started_exact || null, cursor?.id || null, EXPORT_BATCH]
    );
    if (!rows.length) return;
    yield rows;
    if (rows.length < EXPORT_BATCH) return;
    cursor = rows[rows.length - 1];
  }
}

function exportRecord(r) {
  return {
    id: r.id,
    tag: r.tag_name || null,
    started_at: new Date(r.started_at).toISOString(),
    ended_at: new Date(r.ended_at).toISOString(),
    duration_seconds: Math.round((new Date(r.ended_at).getTime() - new Date(r.started_at).getTime()) / 1000),
    note: r.note || null,
    quality: r.quality || null,
    source: r.source,
  };
}

sessionsRouter.get("/sessions/export", async (req, res) => {
  const format = req.query.format === "json" ? "json" : "csv";
  const stamp = new Date().toISOString().slice(0, 10);
  res.setHeader("Content-Type", format === "json" ? "application/json; charset=utf-8" : "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="focusdial-sessions-${stamp}.${format}"`);

  let first = true;
  if (format === "csv") res.write("\ufeffid,tag,started_at,ended_at,duration_seconds,note,quality,source\n"); // BOM: Excel reads UTF-8 (emoji, accents) correctly
  else res.write("[\n");
  try {
    for await (const batch of exportRows(req.userId)) {
      let chunk = "";
      for (const r of batch) {
        const rec = exportRecord(r);
        if (format === "csv") {
          chunk += [rec.id, rec.tag, rec.started_at, rec.ended_at, String(rec.duration_seconds), rec.note, rec.quality, rec.source].map(csvCell).join(",") + "\n";
        } else {
          chunk += (first ? "" : ",\n") + JSON.stringify(rec);
          first = false;
        }
      }
      if (res.destroyed) return; // the download was cancelled
      if (!res.write(chunk)) {
        await new Promise((resolve) => {
          const done = () => {
            res.off("drain", done);
            res.off("close", done);
            resolve();
          };
          res.on("drain", done);
          res.on("close", done);
        });
      }
    }
    res.end(format === "json" ? "\n]\n" : "");
  } catch (err) {
    // Headers are already sent; the best that can be done is to cut the
    // stream so the download visibly fails rather than looking complete.
    res.destroy(err);
  }
});

// Shared WHERE-clause builder for GET /sessions and its two period-stats
// side queries below -- all three need to agree on exactly which rows
// count as "in view" (same filters, same joins), so the alternative
// (three hand-copied WHERE clauses) is what actually risks the stats
// silently drifting from the list they're supposed to summarize.
function buildSessionFilters(req) {
  const { tag_id, quality, from, to } = req.query;
  const search = (req.query.q || "").trim();

  const params = [req.userId];
  const conditions = ["s.user_id = $1", "s.ended_at IS NOT NULL"];

  if (tag_id) {
    params.push(tag_id);
    conditions.push(`s.tag_id = $${params.length}`);
  }
  if (quality) {
    params.push(quality);
    conditions.push(`s.quality = $${params.length}`);
  }
  if (from) {
    params.push(from);
    conditions.push(`s.started_at >= $${params.length}`);
  }
  if (to) {
    params.push(to);
    conditions.push(`s.started_at <= $${params.length}`);
  }
  // Matches the note text, the linked tag's name, or the linked task's
  // title -- same three fields the earlier "should search also match
  // tag names and linked task titles" decision landed on. All three need
  // the joins below, which is why this lives in the shared builder
  // rather than being bolted onto just the rows query.
  if (search) {
    params.push(`%${search}%`);
    const i = params.length;
    conditions.push(`(s.note ILIKE $${i} OR t.name ILIKE $${i} OR tk.title ILIKE $${i})`);
  }

  return { where: conditions.join(" AND "), params, hasDateFilter: Boolean(from || to) };
}

const SESSIONS_JOIN = `FROM sessions s LEFT JOIN tags t ON t.id = s.tag_id LEFT JOIN tasks tk ON tk.id = s.task_id`;

sessionsRouter.get("/sessions", async (req, res) => {
  const limit = Math.min(Math.max(Number(req.query.limit) || 10, 1), 200);
  const offset = Math.max(Number(req.query.offset) || 0, 0);
  // The COUNT(*) is a full scan of this user's completed sessions --
  // cheap at hobby-app scale, but there's no reason to redo it on every
  // plain Prev/Next click, since paging alone can never change the
  // total. Callers pass count=0 for that case and reuse the total they
  // already have; count=1 (the default) is for the initial load and
  // after anything that could actually change the row count (create,
  // delete, or a filter change).
  const includeTotal = req.query.count !== "0";

  if (req.query.quality && !QUALITY_VALUES.includes(req.query.quality)) {
    return res.status(400).json({ error: "quality must be great, focused, neutral, or distracted" });
  }

  const { where, params, hasDateFilter } = buildSessionFilters(req);

  try {
    // Ordered by ended_at, not started_at -- "Recent Sessions" means
    // "what did I most recently finish," and those disagree for any
    // session long enough to span a boundary another session's start
    // falls inside. Concretely: backfill a long session that started
    // before an existing entry's start time but (having run for hours)
    // ends after it -- sorting by started_at would rank the newly
    // logged, more-recently-completed session below the older one, so
    // it silently misses page 1 of a list that's supposed to lead with
    // whatever just happened. ended_at is also never null here (the
    // WHERE clause already requires it), so this can't push a running
    // session to the top the way it would on an in-progress row.
    const rowsPromise = pool.query(
      `SELECT s.*, t.name AS tag_name, t.color AS tag_color, tk.title AS task_title
       ${SESSIONS_JOIN}
       WHERE ${where}
       ORDER BY s.ended_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offset]
    );
    const countPromise = includeTotal
      ? pool.query(`SELECT COUNT(*) ${SESSIONS_JOIN} WHERE ${where}`, params)
      : Promise.resolve(null);
    // Period-insights summary: only worth computing once a date range is
    // active. Without one, "the insights for what's currently in view"
    // is just the all-time Insights tab, which already exists elsewhere
    // -- so this stays null instead of duplicating that. Scoped to
    // whatever else is filtered too (search/tag/quality), and to every
    // matching row rather than just the current page, since a "total for
    // this period" that changed depending which page you were on would
    // be more confusing than not showing one.
    const statsPromise = hasDateFilter
      ? pool.query(
          `SELECT
             COALESCE(SUM(EXTRACT(EPOCH FROM (s.ended_at - s.started_at))), 0) AS total_seconds,
             COUNT(*) AS session_count,
             COUNT(*) FILTER (WHERE s.quality IN ('great', 'focused')) AS focused_count,
             COUNT(*) FILTER (WHERE s.quality IS NOT NULL) AS rated_count
           ${SESSIONS_JOIN}
           WHERE ${where}`,
          params
        )
      : Promise.resolve(null);
    const topTagPromise = hasDateFilter
      ? pool.query(
          `SELECT t.id, t.name, t.color, SUM(EXTRACT(EPOCH FROM (s.ended_at - s.started_at))) AS total_seconds
           ${SESSIONS_JOIN}
           WHERE ${where} AND s.tag_id IS NOT NULL
           GROUP BY t.id, t.name, t.color
           ORDER BY total_seconds DESC LIMIT 1`,
          params
        )
      : Promise.resolve(null);

    const [{ rows }, countResult, statsResult, topTagResult] = await Promise.all([
      rowsPromise,
      countPromise,
      statsPromise,
      topTagPromise,
    ]);

    // total: null tells the frontend "unchanged, keep what you already
    // have" rather than something it needs to react to.
    let periodStats = null;
    if (statsResult) {
      const s = statsResult.rows[0];
      const rated = Number(s.rated_count);
      const focused = Number(s.focused_count);
      const top = topTagResult.rows[0];
      periodStats = {
        totalSeconds: Number(s.total_seconds),
        sessionCount: Number(s.session_count),
        topTag: top ? { name: top.name, color: top.color, totalSeconds: Number(top.total_seconds) } : null,
        // ratePct null (not 0) when nothing in the period is rated, same
        // "no data yet" vs "0% focused" distinction the frontend's own
        // qualityRate() already draws for the all-time Insights tab.
        quality: { focused, rated, ratePct: rated > 0 ? (focused / rated) * 100 : null },
      };
    }

    res.json({ sessions: rows, total: countResult ? Number(countResult.rows[0].count) : null, periodStats });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "failed to list sessions" });
  }
});

sessionsRouter.patch("/sessions/:id", async (req, res) => {
  const { tag_id, started_at, ended_at, note, quality, task_id, planned_minutes } = req.body || {};
  const hasPlannedField = Object.prototype.hasOwnProperty.call(req.body || {}, "planned_minutes");
  const planned = hasPlannedField ? parsePlannedMinutes(planned_minutes) : null;
  if (planned === undefined) return res.status(400).json({ error: "planned_minutes must be a whole number from 1 to 600, or null" });
  // COALESCE-against-null looks right for started_at/ended_at (you'd
  // never intentionally PATCH a timestamp to null), but tag_id and note
  // are legitimately clearable - "remove the tag", "clear the note" - // and COALESCE can't tell "field omitted" from "field explicitly set
  // to null", so it silently no-ops those clears. hasOwnProperty checks
  // (same pattern as routes/deadlines.js's tag_id handling) fix that.
  const hasTagField = Object.prototype.hasOwnProperty.call(req.body, "tag_id");
  const hasNoteField = Object.prototype.hasOwnProperty.call(req.body, "note");
  const hasQualityField = Object.prototype.hasOwnProperty.call(req.body, "quality");
  const hasTaskField = Object.prototype.hasOwnProperty.call(req.body, "task_id");
  if (started_at && isFuture(started_at)) {
    return res.status(400).json({ error: "started_at cannot be in the future" });
  }
  if (ended_at && isFuture(ended_at)) {
    return res.status(400).json({ error: "ended_at cannot be in the future" });
  }
  if (hasQualityField && quality && !QUALITY_VALUES.includes(quality)) {
    return res.status(400).json({ error: "quality must be great, focused, neutral, distracted, or null" });
  }
  // Check the *resulting* pair, not just the fields that were sent:
  // sending only ended_at (or only started_at) used to skip the check
  // entirely and could store a session that ends before it starts.
  const { rows: existing } = await pool.query(`SELECT started_at, ended_at FROM sessions WHERE id = $1 AND user_id = $2`, [
    req.params.id,
    req.userId,
  ]);
  if (existing.length === 0) return res.status(404).json({ error: "session not found" });
  const nextStart = new Date(started_at || existing[0].started_at);
  const nextEnd = ended_at ? new Date(ended_at) : existing[0].ended_at ? new Date(existing[0].ended_at) : null;
  if (nextEnd && nextEnd <= nextStart) {
    return res.status(400).json({ error: "ended_at must be after started_at" });
  }
  try {
    const { rows } = await pool.query(
      `WITH updated AS (
         UPDATE sessions SET
           tag_id = CASE WHEN $7 THEN $3 ELSE tag_id END,
           started_at = COALESCE($4, started_at),
           ended_at = COALESCE($5, ended_at),
           note = CASE WHEN $8 THEN $6 ELSE note END,
           quality = CASE WHEN $9 THEN $10 ELSE quality END,
           task_id = CASE WHEN $11 THEN $12 ELSE task_id END,
           planned_minutes = CASE WHEN $13 THEN $14::int ELSE planned_minutes END,
           updated_at = now()
         WHERE id = $1 AND user_id = $2 RETURNING *
       )
       SELECT updated.*, t.name AS tag_name, t.color AS tag_color, tk.title AS task_title
       FROM updated
       LEFT JOIN tags t ON t.id = updated.tag_id
       LEFT JOIN tasks tk ON tk.id = updated.task_id`,
      [
        req.params.id,
        req.userId,
        hasTagField ? tag_id : null,
        started_at,
        ended_at,
        hasNoteField ? note : null,
        hasTagField,
        hasNoteField,
        hasQualityField,
        hasQualityField ? quality : null,
        hasTaskField,
        hasTaskField ? task_id : null,
        hasPlannedField,
        planned,
      ]
    );
    if (rows.length === 0) {
      return res.status(404).json({ error: "session not found" });
    }
    res.json(rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "failed to update session" });
  }
});

sessionsRouter.delete("/sessions/:id", async (req, res) => {
  try {
    await pool.query(`DELETE FROM sessions WHERE id = $1 AND user_id = $2`, [req.params.id, req.userId]);
    res.status(204).end();
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "failed to delete session" });
  }
});
