import { shiftToLocal, localDateISO, localHour } from "./time.js";

// Learns "when does this person usually start working?" from past
// sessions. Pure functions only (no database) so the rules are easy to
// test and the Settings screen and the cron job can share them.
export const HABIT_MODEL_VERSION = "habit-nudge-1";

// How far back to look, and how many separate days an hour has to show
// up on before it counts as a habit. 3 of the last 6 same-weekdays is
// "about every other week or better" - enough that one busy Tuesday
// doesn't create a nudge, low enough that a new account learns within
// about three weeks.
export const LOOKBACK_WEEKS = 6;
export const MIN_HITS = 3;
// At most two usual times per weekday, and never two touching hours: a
// 7pm and an 8pm peak is one habit, not two reasons to buzz.
export const MAX_PEAKS_PER_DAY = 2;

// sessions: [{ started_at }]. Returns { 0: [{hour, hits}], ..., 6: [...] }
// keyed by weekday (0 = Sunday, the same numbering as Date#getUTCDay and
// the rest of the app), each list sorted by hour. Today is ignored - it
// isn't finished, and counting it would make a nudge depend on itself.
export function computePeakHours(
  sessions,
  tz,
  now = new Date(),
  { weeks = LOOKBACK_WEEKS, minHits = MIN_HITS, maxPeaks = MAX_PEAKS_PER_DAY, days = null } = {}
) {
  // days: optional Set of local dates to learn from (lib/habitData.js,
  // which steps over breaks). Without it, the plain last `weeks` weeks.
  const todayKey = localDateISO(shiftToLocal(now, tz));
  const sinceMs = days ? -Infinity : now.getTime() - weeks * 7 * 24 * 60 * 60 * 1000;

  // "weekday:hour" -> the distinct local dates a session started in it.
  // Distinct dates, so three sessions in one evening are one hit.
  const daysByWeekdayHour = new Map();
  for (const s of sessions) {
    const started = new Date(s.started_at);
    if (Number.isNaN(started.getTime()) || started.getTime() < sinceMs || started.getTime() > now.getTime()) continue;
    const local = shiftToLocal(started, tz);
    const dateKey = localDateISO(local);
    if (dateKey >= todayKey) continue;
    if (days && !days.has(dateKey)) continue;
    const key = `${local.getUTCDay()}:${localHour(local)}`;
    if (!daysByWeekdayHour.has(key)) daysByWeekdayHour.set(key, new Set());
    daysByWeekdayHour.get(key).add(dateKey);
  }

  const result = {};
  for (let weekday = 0; weekday < 7; weekday++) {
    const candidates = [];
    for (let hour = 0; hour < 24; hour++) {
      const hits = daysByWeekdayHour.get(`${weekday}:${hour}`)?.size ?? 0;
      if (hits >= minHits) candidates.push({ hour, hits });
    }
    candidates.sort((a, b) => b.hits - a.hits || a.hour - b.hour);
    const chosen = [];
    for (const c of candidates) {
      if (chosen.length >= maxPeaks) break;
      if (chosen.some((p) => Math.abs(p.hour - c.hour) <= 1)) continue;
      chosen.push(c);
    }
    result[weekday] = chosen.sort((a, b) => a.hour - b.hour);
  }
  return result;
}
