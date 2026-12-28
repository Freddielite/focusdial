// What goes with good and bad days (HANDOVER "Asking why"): sleep and energy,
// meetings, phone or computer, the apps that pull you away, why planned sessions
// are missed, and when the great ones come. Shown on You, each correctable. Pure.
// Tests: test/whys.test.js.
//
// A difference is only told when luck would almost never make one as big
// (brainLearn.js clearDifference). It says what goes together, not what causes it.
import { clearDifference } from "./brainLearn.js";
import { prepareDays } from "./dayOdds.js";
import { localDayKey } from "./learning.js";
import { QUALITY_SCORE, isFocused } from "./quality.js";
import { partOf } from "./weekMap.js";

const DAY_MS = 86400000;
const MIN = 60000;
const WINDOW_DAYS = 90;
const APP_DAYS = 60;
export const MEETING_DAYS = 56;
export const MIN_CHECKINS = 12;
export const MIN_REASONS = 6;
const MIN_DAYS = 12;
const MIN_PER_GROUP = 4;
const MEETING_HEAVY = 120; // minutes

export const REASONS = [
  { key: "busy", label: "Something came up", text: "something else came up", tip: "Put fixed things in your calendar, so the plan leaves room for them." },
  { key: "tired", label: "Too tired", text: "you were too tired", tip: "Do the session that matters most earlier in the day." },
  { key: "forgot", label: "Forgot", text: "you forgot", tip: "Keep reminders on, so you hear when a session begins." },
  { key: "mood", label: "Didn't feel like it", text: "you didn't feel like it", tip: "Try starting with just 15 minutes." },
];

const mean = (l) => l.reduce((a, b) => a + b, 0) / l.length;
const recentSessions = (history, now, days) => history.filter((s) => s.ended_at && now - new Date(s.started_at) < days * DAY_MS && new Date(s.ended_at) - new Date(s.started_at) >= 5 * MIN);

// Finished days with what was done on them, without rest days.
function workdays(history, now, { restDay = null, skipBreaks = true }) {
  return prepareDays(history, now, { skipBreaks, count: WINDOW_DAYS }).days.filter((d) => d.date.getDay() !== restDay);
}

/** Do days in one group hold clearly more than in another? groups: Map key ->
 *  [minutes]. @returns null or { best, worst } as { key, minutes, n } */
function compareDays(groups, seed) {
  const list = [...groups].filter(([, l]) => l.length >= MIN_PER_GROUP).sort(([a], [b]) => (String(a) < String(b) ? -1 : 1));
  const all = list.flatMap(([, l]) => l);
  if (list.length < 2 || all.length < MIN_DAYS) return null;
  // As a share of a big day, so one huge day can't decide it.
  const top = Math.max(60, [...all].sort((a, b) => a - b)[Math.floor(all.length * 0.9)]);
  const ys = [];
  const parts = list.map(([key, l]) => ({ key, items: l.map((m) => [ys.push(Math.min(1, m / top)) - 1, 1]) }));
  const d = clearDifference(parts, ys, seed);
  if (!d) return null;
  const say = (key) => ({ key, minutes: Math.round(mean(groups.get(key))), n: groups.get(key).length });
  const out = { best: say(d.best.key), worst: say(d.worst.key) };
  return out.best.minutes - out.worst.minutes >= 15 ? out : null;
}

/** Sleep or energy against what got done that day, whichever says more. */
export function checkinFinding({ checkins = [], history = [], now = new Date(), restDay = null, skipBreaks = true }) {
  const done = new Map(workdays(history, now, { restDay, skipBreaks }).map((d) => [localDayKey(d.date), d.total]));
  const found = ["sleep", "energy"].map((what) => {
    const groups = new Map();
    for (const c of checkins) if (c[what] && done.has(c.day)) groups.set(c[what], [...(groups.get(c[what]) || []), done.get(c.day)]);
    const d = compareDays(groups, what);
    return d && { what, ...d };
  });
  return found.filter(Boolean).sort((a, b) => b.best.minutes - b.worst.minutes - (a.best.minutes - a.worst.minutes))[0] || null;
}

/** Days with two hours of meetings or more against the others. Weekdays only, or
 *  it would just compare weekends with the week. events: [{ start, end }] */
export function meetingFinding({ events = [], history = [], now = new Date(), restDay = null, skipBreaks = true, activeStart = 9, activeEnd = 21 }) {
  if (events.length === 0) return null;
  const since = now - MEETING_DAYS * DAY_MS;
  const spans = events.map((e) => [new Date(e.start).getTime(), new Date(e.end).getTime()]).sort((a, b) => a[0] - b[0]);
  const groups = new Map();
  for (const d of workdays(history, now, { restDay, skipBreaks })) {
    if (d.date < since || d.date.getDay() % 6 === 0) continue;
    const at = (h) => new Date(d.date.getFullYear(), d.date.getMonth(), d.date.getDate(), h).getTime();
    let cursor = at(activeStart);
    let minutes = 0;
    for (const [a, b] of spans) {
      const from = Math.max(a, cursor);
      const to = Math.min(b, at(activeEnd));
      if (to > from) {
        minutes += (to - from) / MIN; // two at once count once
        cursor = to;
      }
    }
    const key = minutes >= MEETING_HEAVY ? "heavy" : "light";
    groups.set(key, [...(groups.get(key) || []), d.total]);
  }
  return compareDays(groups, "meetings");
}

/** "phone", "computer", or null for a name that doesn't say. */
export function deviceKind(name) {
  if (!name) return null;
  if (/android|iphone|ios|ipad|phone|mobile/i.test(name)) return "phone";
  if (/mac|windows|linux|laptop|desktop|computer|\bpc\b/i.test(name)) return "computer";
  return null;
}
export function deviceFinding({ history = [], now = new Date() }) {
  const rated = recentSessions(history, now, WINDOW_DAYS).filter((s) => s.source === "timer" && s.quality && deviceKind(s.device_name));
  const groups = ["computer", "phone"].map((key) => ({ key, list: rated.filter((s) => deviceKind(s.device_name) === key) }));
  if (groups.some((g) => g.list.length < 6)) return null;
  const ys = [];
  const d = clearDifference(groups.map((g) => ({ key: g.key, items: g.list.map((s) => [ys.push(QUALITY_SCORE[s.quality]) - 1, 1]) })), ys, "device");
  if (!d) return null;
  const say = (key) => {
    const { list } = groups.find((g) => g.key === key);
    return { key, n: list.length, focused: list.filter((s) => isFocused(s.quality)).length, great: list.filter((s) => s.quality === "great").length };
  };
  return { best: say(d.best.key), worst: say(d.worst.key) };
}

/** When the sessions rated "great" come: { part, great, n, others } or null.
 *  Only from the first great rating on; before that nobody could give one. */
export function greatFinding({ history = [], now = new Date() }) {
  const rated = recentSessions(history, now, WINDOW_DAYS).filter((s) => s.quality);
  const first = Math.min(...rated.filter((s) => s.quality === "great").map((s) => new Date(s.started_at).getTime()));
  const list = rated.filter((s) => new Date(s.started_at).getTime() >= first);
  if (list.length < 20) return null;
  const groups = new Map();
  const ys = list.map((s, i) => {
    const { key } = partOf(new Date(s.started_at).getHours());
    groups.set(key, [...(groups.get(key) || []), i]);
    return s.quality === "great" ? 1 : 0;
  });
  const parts = [...groups].filter(([, l]) => l.length >= MIN_PER_GROUP).sort(([a], [b]) => (a < b ? -1 : 1));
  const d = clearDifference(parts.map(([key, l]) => ({ key, items: l.map((i) => [i, 1]) })), ys, "great");
  if (!d) return null;
  const mine = groups.get(d.best.key);
  const great = mine.reduce((a, i) => a + ys[i], 0);
  const rest = list.length - mine.length;
  return { part: partOf(new Date(list[mine[0]].started_at).getHours()), great, n: mine.length, others: { great: ys.reduce((a, b) => a + b, 0) - great, n: rest } };
}

/** The app behind most distractions: { app, count, n } or null. */
export function appFinding({ history = [], now = new Date() }) {
  const count = new Map();
  let n = 0;
  for (const s of history) {
    if (now - new Date(s.started_at) >= APP_DAYS * DAY_MS) continue;
    for (const a of s.pulled_apps || []) {
      count.set(a, (count.get(a) || 0) + 1);
      n += 1;
    }
  }
  const [app, top] = [...count].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0] || [];
  return n >= 6 && top / n >= 0.4 ? { app, count: top, n } : null;
}

/** The usual reason for missing a planned session. reasons: [{ reason }] */
export function reasonFinding(reasons = []) {
  if (reasons.length < MIN_REASONS) return null;
  const [top, second] = REASONS.map((r) => ({ ...r, count: reasons.filter((x) => x.reason === r.key).length })).sort((a, b) => b.count - a.count);
  return top.count / reasons.length >= 0.4 && top.count > second.count ? { ...top, n: reasons.length } : null;
}

/** An open task put off this often is worth a question. */
export const MOVED_OFTEN = 3;
export const stuckTask = (tasks = []) => tasks.filter((t) => t.status !== "done" && (t.moved_count || 0) >= MOVED_OFTEN && (!t.recurrence || t.recurrence === "none")).sort((a, b) => b.moved_count - a.moved_count)[0] || null;
