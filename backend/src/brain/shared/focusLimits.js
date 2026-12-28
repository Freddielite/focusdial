// COPY of frontend/src - do not edit here. See backend/scripts/sync-brain.mjs.
// Two limits worth knowing: after how many sessions in a day your focus
// drops, and what pulls you away and when. Both need a clear pattern in your
// own ratings and counts, or they stay silent. Pure.
// Tests: test/focus-limits.test.js.

import { localDayKey } from "./learning.js";
import { isFocused } from "./quality.js";

const DAY_MS = 86400000;
const WINDOW_DAYS = 90;
const MIN_RATED_SIDE = 8;
const MIN_DAYS_AFTER = 4;
const MIN_DROP = 0.2;

/**
 * { after, beforePct, afterPct, rated }: sessions beyond the `after`-th of a
 * day are rated Focused clearly less often than the ones up to it. Null when
 * there's no such point.
 */
export function learnStopPoint(history = [], now = new Date()) {
  const since = now.getTime() - WINDOW_DAYS * DAY_MS;
  const byDay = new Map();
  for (const s of history) {
    if (!s.ended_at || new Date(s.started_at).getTime() < since) continue;
    if (new Date(s.ended_at) - new Date(s.started_at) < 5 * 60000) continue; // a false start isn't a session
    const k = localDayKey(new Date(s.started_at));
    byDay.set(k, [...(byDay.get(k) || []), s]);
  }
  const rated = [];
  for (const [day, list] of byDay) {
    list.sort((a, b) => new Date(a.started_at) - new Date(b.started_at));
    list.forEach((s, i) => s.quality && rated.push({ day, nth: i + 1, good: isFocused(s.quality) ? 1 : 0 }));
  }
  let best = null;
  for (let k = 1; k <= 8; k++) {
    const a = rated.filter((r) => r.nth <= k);
    const b = rated.filter((r) => r.nth > k);
    if (a.length < MIN_RATED_SIDE || b.length < MIN_RATED_SIDE || new Set(b.map((r) => r.day)).size < MIN_DAYS_AFTER) continue;
    const pa = a.reduce((x, r) => x + r.good, 0) / a.length;
    const pb = b.reduce((x, r) => x + r.good, 0) / b.length;
    // Bigger than chance: at least two standard errors as well as 20 points.
    const se = Math.sqrt((pa * (1 - pa)) / a.length + (pb * (1 - pb)) / b.length);
    const drop = pa - pb;
    if (drop < MIN_DROP || drop < 2 * se) continue;
    if (!best || drop > best.drop) best = { after: k, beforePct: pa * 100, afterPct: pb * 100, rated: rated.length, drop };
  }
  return best;
}

const MIN_PULLED = 5;

/**
 * What the Android app's distraction card saw (sessions.pulled_away, and the
 * minutes it happened at since Dec 26 2026):
 *   tag:    { name, share, otherShare } one tag loses you clearly more often
 *   minute: { at, suggest, sessions }   when it first happens, and a length
 *                                       that ends before it
 */
export function learnDistractions(history = [], tags = [], now = new Date()) {
  const since = now.getTime() - WINDOW_DAYS * DAY_MS;
  const recent = history.filter((s) => s.ended_at && s.source === "timer" && new Date(s.started_at).getTime() >= since);
  const pulled = recent.filter((s) => s.pulled_away > 0);
  if (pulled.length < MIN_PULLED) return null;

  let tag = null;
  // Only since the card has been in use, so older sessions don't count as calm.
  const first = Math.min(...pulled.map((s) => new Date(s.started_at).getTime()));
  const watched = recent.filter((s) => new Date(s.started_at).getTime() >= first);
  for (const id of new Set(pulled.map((s) => s.tag_id).filter(Boolean))) {
    const mine = watched.filter((s) => s.tag_id === id);
    const others = watched.filter((s) => s.tag_id !== id);
    if (mine.length < 5 || others.length < 5) continue;
    const rate = (l) => l.filter((s) => s.pulled_away > 0).length / l.length;
    const [share, otherShare] = [rate(mine), rate(others)];
    if (share - otherShare < 0.2 || (tag && share <= tag.share)) continue;
    tag = { id, name: tags.find((t) => t.id === id)?.name || mine[0].tag_name || "One tag", share, otherShare };
  }

  let minute = null;
  const firsts = pulled
    .map((s) => (Array.isArray(s.pulled_minutes) && s.pulled_minutes.length ? Math.min(...s.pulled_minutes) : null))
    .filter((m) => m != null)
    .sort((a, b) => a - b);
  if (firsts.length >= MIN_PULLED) {
    const at = firsts[Math.floor(firsts.length / 2)];
    minute = { at, suggest: at >= 17 ? Math.floor((at - 2) / 5) * 5 : null, sessions: firsts.length };
  }
  return tag || minute ? { tag, minute, sessions: pulled.length } : null;
}

// Sessions that count towards "your focus dips after the third", plus the
// running one.
export const MIN_COUNTED_SECONDS = 5 * 60;
export function countSessions(sessions, running) {
  return sessions.filter((s) => s.id !== running?.id && (new Date(s.ended_at) - new Date(s.started_at)) / 1000 >= MIN_COUNTED_SECONDS).length + (running ? 1 : 0);
}
