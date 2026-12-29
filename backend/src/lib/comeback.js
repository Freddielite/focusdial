// When to bring someone back who has stopped using the app (HANDOVER "Coming
// back"). Pure; the cron job (routes/cron.js checkComeback) does the sending.
//
// Every other nudge gives up on a quiet account (14 days, 28 days) so as not
// to nag people who have left. That also means silence for someone who simply
// forgot, so this one runs exactly then: soon at first, then rarely, then not.
import { localDateISO, localHour, shiftToLocal } from "./time.js";

const DAY_MS = 24 * 60 * 60 * 1000;

// Whole days with nothing logged before each reminder. After the last one:
// silence until there's a session again.
export const COMEBACK_DAYS = [2, 5, 12, 19, 26, 33, 40];
// Never two within this, even if several were missed (server down, phone off).
export const COMEBACK_GAP_DAYS = 3;
// Away longer than this when the first would be sent: they left before this
// existed, or turned it on again. Leave them be.
export const COMEBACK_LATEST_DAYS = 45;
// A reminder worked if a session was started within this.
export const COMEBACK_ANSWER_HOURS = 24;
const FALLBACK_HOUR = 18;

const dayNumber = (date, tz) => Date.parse(`${localDateISO(shiftToLocal(date, tz))}T00:00:00Z`) / DAY_MS;

/** Whole local days without a session between the last one and today (today
 *  itself isn't over, so it doesn't count). The weekly rest day isn't quiet, nor
 *  is a day they said they'd be off (off: "2026-12-30", its weekday). */
export function quietDays(lastSessionEnd, now, tz, restDay = null, off = () => false) {
  const from = dayNumber(new Date(lastSessionEnd), tz) + 1;
  const today = dayNumber(now, tz);
  let n = 0;
  for (let d = from; d < today; d++) {
    const at = new Date(d * DAY_MS);
    if (at.getUTCDay() !== restDay && !off(at.toISOString().slice(0, 10), at.getUTCDay())) n += 1;
  }
  return n;
}

/** The hour to send at: the hour within the allowed ones in which this person
 *  has started sessions on the most different days. */
export function comebackHour(sessions, tz, start, end) {
  const days = new Map();
  for (const s of sessions) {
    const local = shiftToLocal(new Date(s.started_at), tz);
    const h = localHour(local);
    if (h < start || h >= end) continue;
    if (!days.has(h)) days.set(h, new Set());
    days.get(h).add(localDateISO(local));
  }
  let best = null;
  for (const [h, set] of days) if (!best || set.size > best.n || (set.size === best.n && h < best.h)) best = { h, n: set.size };
  return best ? best.h : Math.max(start, Math.min(end - 1, FALLBACK_HOUR));
}

/** Which reminder is due, as an index into COMEBACK_DAYS, or null. sent: when
 *  the ones of this quiet stretch went out. */
export function comebackDue(quiet, sent, now) {
  const next = sent.length;
  if (next >= COMEBACK_DAYS.length || quiet < COMEBACK_DAYS[next]) return null;
  if (next === 0 && quiet > COMEBACK_LATEST_DAYS) return null;
  const last = Math.max(0, ...sent.map((d) => new Date(d).getTime()));
  // Half a day of slack: "three days later" may be a few hours earlier in the day.
  if (last && now.getTime() - last < (COMEBACK_GAP_DAYS - 0.5) * DAY_MS) return null;
  return next;
}

export function comebackMessage(stage, quiet) {
  const title = `You've been quiet for ${quiet} days`;
  if (stage === 0) return { title, body: "Worked without the timer? Add it in a few taps, or start a short session now." };
  if (stage === COMEBACK_DAYS.length - 1) return { title, body: "This is the last reminder. The app will be here when you want it." };
  if (stage === 1) return { title, body: "One short session is enough to pick it back up. You can also add what you did without the timer." };
  return { title, body: "Your plans and odds pick up where you left off. Start with one short session." };
}
