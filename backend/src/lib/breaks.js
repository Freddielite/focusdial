// Breaks: stretches when someone simply wasn't using the app.
//
// Any run of BREAK_MIN_DAYS or more days in a row with nothing logged is a
// break, not a run of zero-focus days. Look-back windows ("your average
// over the last 30 days", "usual times over the last 6 weeks") skip breaks
// and reach further back instead, so coming back after seven weeks away
// doesn't make every average collapse towards zero. Nothing is deleted.
// Shorter gaps (1-6 empty days) still count as zeros: those are real days
// off inside a period of using the app.
//
// The frontend has the same rule in src/analytics.js (activeHistoryDays);
// keep the two in step. Settings → skip_breaks turns it off.
import { shiftToLocal, localDateISO } from "./time.js";

export const BREAK_MIN_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

function keyToDate(key) {
  return new Date(`${key}T00:00:00Z`);
}
function addDays(key, n) {
  return keyToDate(key).getTime() + n * DAY_MS;
}
function dateKeyFromMs(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

// activeDays: Set of local "YYYY-MM-DD" dates that have at least one
// session. Returns up to `count` local dates, most recent first, walking
// back from `endKey` (inclusive, normally yesterday) and never past the
// earliest active day. With skipBreaks, runs of >= BREAK_MIN_DAYS empty
// days are left out, including a run leading up to endKey (someone who is
// away right now sees their stats from before they left).
export function activeHistoryDayKeys(activeDays, endKey, count, { skipBreaks = true, minBreakDays = BREAK_MIN_DAYS } = {}) {
  if (activeDays.size === 0 || count <= 0) return [];
  let earliest = null;
  for (const k of activeDays) if (earliest === null || k < earliest) earliest = k;
  if (endKey < earliest) return [];

  const result = [];
  let pending = []; // empty days since the last active day, most recent first
  for (let ms = keyToDate(endKey).getTime(); result.length < count; ms -= DAY_MS) {
    const key = dateKeyFromMs(ms);
    if (key < earliest) break;
    if (activeDays.has(key)) {
      if (!skipBreaks || pending.length < minBreakDays) result.push(...pending);
      pending = [];
      result.push(key);
    } else {
      pending.push(key);
    }
  }
  return result.slice(0, count);
}

// Local date keys with at least one session.
export function activeDaySet(sessions, tz) {
  const set = new Set();
  for (const s of sessions) {
    const started = new Date(s.started_at);
    if (!Number.isNaN(started.getTime())) set.add(localDateISO(shiftToLocal(started, tz)));
  }
  return set;
}

export function yesterdayKey(now, tz) {
  const todayKey = localDateISO(shiftToLocal(now, tz));
  return dateKeyFromMs(addDays(todayKey, -1));
}
