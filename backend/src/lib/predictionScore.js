// Scoring saved predictions against what happened. Pure, so the frontend tests
// can import it; loading and saving is in predictions.js.
import { FINISHED_FRACTION, REAL_SESSION_MINUTES } from "./qualityModel.js";

// How many of the newest checked predictions the score covers.
export const SCORE_WINDOW = 20;

// What really happened, or null when nobody can say: a session that wasn't
// rated, had no set length, or was paused (pausing clears its length).
// A false start (qualityModel.js REAL_SESSION_MINUTES) counts neither way.
const real = (row) => (new Date(row.ended_at) - new Date(row.started_at)) / 60000 >= REAL_SESSION_MINUTES;
export function focusOutcome(row) {
  if (!real(row)) return null;
  return row.quality ? row.quality === "focused" || row.quality === "great" : null;
}
export function finishOutcome(row) {
  if (!row.predicted_minutes || !row.planned_minutes || !real(row)) return null;
  return (new Date(row.ended_at) - new Date(row.started_at)) / 60000 >= row.predicted_minutes * FINISHED_FRACTION;
}

// rows: finished sessions with their prediction, newest first.
export function scorePredictions(rows, window = SCORE_WINDOW) {
  const score = (pKey, usualKey, kindKey, outcome) => {
    const calls = [];
    for (const r of rows) {
      const happened = r[pKey] == null ? null : outcome(r);
      if (happened == null) continue;
      calls.push({
        sessionId: r.session_id,
        startedAt: r.started_at,
        tag: r.tag_name || null,
        expected: r[pKey] >= 0.5,
        happened,
        right: r[pKey] >= 0.5 === happened,
        usualRight: r[usualKey] >= 0.5 === happened,
        kind: r[kindKey],
      });
      if (calls.length === window) break;
    }
    return { n: calls.length, right: calls.filter((c) => c.right).length, usualRight: calls.filter((c) => c.usualRight).length, calls };
  };
  return {
    focus: score("p_focus", "usual_focus", "focus_kind", focusOutcome),
    finish: score("p_finish", "usual_finish", "finish_kind", finishOutcome),
  };
}
