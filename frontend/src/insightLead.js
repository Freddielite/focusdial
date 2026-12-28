// Insights opens with one finding and one thing to do about it, instead of
// fourteen cards of equal weight. Candidates in order of how much acting on
// them is worth; the first one the data supports wins. Pure.
// Tests: test/insight-lead.test.js.

import { splitSessionByLocalHour } from "./analytics.js";
import { isFocused } from "./quality.js";

const DAY_MS = 86400000;
const MIN_WEEK_SECONDS = 3 * 3600;
const MIN_RATED = 4;

function hourIn(peak, h) {
  return peak.endHour > peak.startHour ? h >= peak.startHour && h < peak.endHour : h >= peak.startHour || h < peak.endHour;
}

/** Share (0..1) of these sessions' time that falls inside the window. */
export function shareInWindow(sessions, peak) {
  let inside = 0;
  let total = 0;
  for (const s of sessions) {
    for (const part of splitSessionByLocalHour(s)) {
      total += part.seconds;
      if (hourIn(peak, part.hour)) inside += part.seconds;
    }
  }
  return { share: total > 0 ? inside / total : 0, totalSeconds: total };
}

/** Focus rate for sessions started inside the window and outside it, last 90
 *  days. Null until both sides have a few ratings. */
export function qualityByWindow(sessions, peak, now = new Date()) {
  if (!peak) return null;
  const since = now.getTime() - 90 * DAY_MS;
  const side = { in: { n: 0, good: 0 }, out: { n: 0, good: 0 } };
  for (const s of sessions) {
    if (!s.quality || new Date(s.started_at).getTime() < since) continue;
    const b = side[hourIn(peak, new Date(s.started_at).getHours()) ? "in" : "out"];
    b.n += 1;
    if (isFocused(s.quality)) b.good += 1;
  }
  if (side.in.n < MIN_RATED || side.out.n < MIN_RATED) return null;
  return { inPct: (side.in.good / side.in.n) * 100, outPct: (side.out.good / side.out.n) * 100 };
}

export const WINDOW_REMINDER = "Focus window:";

/** The pending reminder for this window opening, if one was already set (here
 *  or from the forecast), so the button doesn't come back and set another. */
export function reminderFor(reminders = [], when) {
  if (!when) return null;
  return (
    reminders.find(
      (r) => r.status === "pending" && /^(Focus window|Your best hours|Protect your peak):/.test(r.title) && Math.abs(new Date(r.remind_at) - when) < 60000
    ) || null
  );
}

/** The next time the window opens, at least 15 minutes from now. */
export function nextWindowStart(peak, now = new Date()) {
  const d = new Date(now);
  d.setHours(peak.startHour, 0, 0, 0);
  if (d.getTime() - now.getTime() < 15 * 60000) d.setDate(d.getDate() + 1);
  return d;
}

/**
 * @returns { kind, ...numbers } or null. The view turns it into words:
 *   deadline: a deadline that's overdue or behind   -> open Deadlines
 *   peak-missed: this week's focus avoided your best hours -> reminder
 *   length: one session length clearly goes best   -> use that length
 *   peak: your best hours                           -> reminder
 */
export function pickInsightLead({ history = [], deadlines = [], peakWindow = null, sweetSpot = null, lengthInUse = null, now = new Date() }) {
  const risky = deadlines
    .filter((d) => d.status === "overdue" || d.status === "behind")
    .sort((a, b) => (a.status === b.status ? a.dueAt - b.dueAt : a.status === "overdue" ? -1 : 1))[0];
  if (risky) return { kind: "deadline", deadline: risky, others: deadlines.filter((d) => d !== risky && (d.status === "overdue" || d.status === "behind")).length };

  // Only when those hours really go better; missing merely busy ones is fine.
  if (peakWindow?.best) {
    const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7));
    const week = shareInWindow(history.filter((s) => new Date(s.started_at) >= monday), peakWindow);
    if (week.totalSeconds >= MIN_WEEK_SECONDS && week.share < peakWindow.share * 0.6 && peakWindow.share - week.share >= 0.08) {
      return { kind: "peak-missed", peak: peakWindow, weekShare: week.share, usualShare: peakWindow.share };
    }
  }
  if (sweetSpot?.basis === "ratings" && sweetSpot.focusedRate >= 0.6 && lengthInUse && Math.abs(lengthInUse - sweetSpot.minutes) >= 15) {
    return { kind: "length", minutes: sweetSpot.minutes, ratePct: sweetSpot.focusedRate * 100, inUse: lengthInUse };
  }
  if (peakWindow) return { kind: "peak", peak: peakWindow, quality: qualityByWindow(history, peakWindow, now) };
  return null;
}
