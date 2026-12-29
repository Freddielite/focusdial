// What they told the brain about other days, kept in brain_rules (migration 032).
// Reading the sentence and working out what holds on a day is shared with the app
// (brain/shared/tellBrain.js); this stores it. lib/brain.js uses it.
import { pool } from "../db.js";
import { MAX_DAY, MIN_DAY, dayWish, mergeRule } from "../brain/shared/tellBrain.js";
import { isValidDate } from "./validate.js";

export const MAX_RULES = 40;
// Old dates stay for the export, but are no use to the brain. A few are kept, so
// a day off last week doesn't look like a quiet day.
const COLUMNS = `id, to_char(day, 'YYYY-MM-DD') AS day, weekdays, wish`;

export async function loadRules(userId, now = new Date()) {
  const { rows } = await pool.query(`SELECT ${COLUMNS} FROM brain_rules WHERE user_id = $1 AND (day IS NULL OR day > $2::timestamptz - interval '60 days') ORDER BY day NULLS LAST, updated_at`, [userId, now]);
  return rows;
}

/** For quietDays(): off("2026-12-30", weekday). A date said to be a working day
 *  counts over the weekday it falls on, as everywhere. */
export function daysOff(rules) {
  if (!rules.some((r) => r.wish.off)) return () => false;
  return (key) => {
    const [y, m, d] = key.split("-").map(Number);
    return Boolean(dayWish(rules, new Date(y, m - 1, d))?.off);
  };
}

const minute = (v) => Number.isInteger(v) && v >= 0 && v <= 24 * 60;
/** Only what a rule may hold, or null when something in it isn't right. */
export function cleanRule(w) {
  if (!w || typeof w !== "object" || Array.isArray(w)) return null;
  if (w.off) return { off: true };
  const out = {};
  if (w.minutes != null) {
    if (!Number.isInteger(w.minutes) || w.minutes < MIN_DAY || w.minutes > MAX_DAY) return null;
    out.minutes = w.minutes;
  }
  if (w.easy) out.easy = true;
  for (const k of ["from", "to"])
    if (w[k] != null) {
      if (!minute(w[k])) return null;
      out[k] = w[k];
    }
  if (out.from != null && out.to != null && out.from >= out.to) return null;
  if (w.out != null) {
    if (!Array.isArray(w.out) || !w.out.length || w.out.length > 6 || !w.out.every((o) => minute(o?.start) && minute(o?.end) && o.end > o.start)) return null;
    out.out = w.out.map((o) => ({ start: o.start, end: o.end }));
  }
  if (w.focus != null) {
    if (!["tag", "task"].includes(w.focus.type) || typeof w.focus.id !== "string") return null;
    out.focus = { type: w.focus.type, id: w.focus.id };
  }
  return Object.keys(out).length ? out : null;
}

/** { dates } or { weekdays } as the reader gives it, or null. `today`: its key. */
export function cleanWhen(when, today) {
  if (Array.isArray(when?.weekdays)) {
    const w = [...new Set(when.weekdays)].sort();
    return w.length && w.every((d) => Number.isInteger(d) && d >= 0 && d <= 6) ? { weekdays: w } : null;
  }
  if (!Array.isArray(when?.dates) || !when.dates.length || when.dates.length > 7) return null;
  const last = new Date(Date.parse(`${today}T00:00:00Z`) + 400 * 86400000).toISOString().slice(0, 10);
  return when.dates.every((d) => typeof d === "string" && isValidDate(d) && d >= today && d <= last) ? { dates: [...new Set(when.dates)].sort() } : null;
}

const same = `user_id = $1 AND day IS NOT DISTINCT FROM $2::date AND weekdays IS NOT DISTINCT FROM $3::int[]`;
const targets = (when) => (when.dates ? when.dates.map((d) => [d, null]) : [[null, when.weekdays]]);

/** Adds a rule to what's kept for those days; rule null: forgets them. Returns
 *  what was there before, for undo: [{ day, weekdays, before, after }], or null
 *  when there are too many. */
export async function keepRule(userId, when, rule, now = new Date()) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // One at a time per person, so two at once can't lose each other's half.
    await client.query(`SELECT 1 FROM users WHERE id = $1 FOR NO KEY UPDATE`, [userId]);
    const changes = [];
    for (const [day, weekdays] of targets(when)) {
      const { rows } = await client.query(`SELECT wish FROM brain_rules WHERE ${same}`, [userId, day, weekdays]);
      const before = rows[0]?.wish || null;
      const after = rule ? mergeRule(before, rule) : null;
      if (before || after) changes.push({ day, weekdays, before, after });
      await put(client, userId, day, weekdays, after);
    }
    const { rows: n } = await client.query(`SELECT count(*)::int AS n FROM brain_rules WHERE user_id = $1 AND (day IS NULL OR day >= $2::timestamptz - interval '1 day')`, [userId, now]);
    const full = rule && n[0].n > MAX_RULES;
    await client.query(full ? "ROLLBACK" : "COMMIT");
    return full ? null : changes;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

async function put(db, userId, day, weekdays, wish) {
  if (!wish) return db.query(`DELETE FROM brain_rules WHERE ${same}`, [userId, day, weekdays]);
  const { rowCount } = await db.query(`UPDATE brain_rules SET wish = $4, updated_at = now() WHERE ${same}`, [userId, day, weekdays, JSON.stringify(wish)]);
  return rowCount || db.query(`INSERT INTO brain_rules (user_id, day, weekdays, wish) VALUES ($1, $2, $3, $4)`, [userId, day, weekdays, JSON.stringify(wish)]);
}

/** Puts back what keepRule changed, only if nothing was said about those days
 *  since. db: inside the caller's transaction. */
export async function restoreRules(db, userId, changes) {
  for (const { day, weekdays, before, after } of changes) {
    const { rows } = await db.query(`SELECT 1 FROM brain_rules WHERE ${same} AND wish = $4::jsonb`, [userId, day, weekdays, JSON.stringify(after)]);
    const { rows: any } = after ? { rows } : await db.query(`SELECT 1 FROM brain_rules WHERE ${same}`, [userId, day, weekdays]);
    if (after ? !rows[0] : any[0]) return false;
    await put(db, userId, day, weekdays, before);
  }
  return true;
}
