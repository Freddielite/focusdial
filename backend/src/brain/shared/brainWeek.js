// COPY of frontend/src - do not edit here. See backend/scripts/sync-brain.mjs.
// The brain's week (HANDOVER "The brain plans the week"): what's left of the
// weekly budgets, shared over the days left, and on Sunday what came of it.
// Pure, and shared with the server like brainPlan.js. It never changes a budget.
//
// Shared evenly on purpose: on the owner's data, expecting more of the weekdays
// that used to hold more missed by more than expecting the same of each.
// Tests: test/brain-week.test.js.
import { MIN_DAYS, aheadOdds, daysLeftInWeek, prepareDays } from "./dayOdds.js";
import { splitSessionByLocalDay } from "./analytics.js";

export const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
// News only while there's something to do about it: Wednesday to Friday.
const NEWS_DAYS = [3, 4, 5];
const NEWS_CHANCE = 0.3;
// Past this there's no point in pushing: plan normal days and say so.
const LOST_CHANCE = 0.05;
const LOST_PER_DAY = 6 * 60;
// A review needs this many days the brain ran.
export const REVIEW_MIN_DAYS = 3;

/** Monday 00:00 of the week `d` is in. */
export const mondayOf = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7));
/** "2026-12-14", as day_plans has it. */
export const dateKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const plusDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

// Minutes per day, Monday first, of the week from `monday`; tagIds: only those.
function weekMinutes(sessions, monday, tagIds = null) {
  const out = [0, 0, 0, 0, 0, 0, 0];
  const end = plusDays(monday, 7);
  for (const s of sessions) {
    if (!s.ended_at || (tagIds && !tagIds.has(s.tag_id)) || new Date(s.ended_at) <= monday || new Date(s.started_at) >= end) continue;
    for (const seg of splitSessionByLocalDay(s)) {
      const i = Math.round((seg.date - monday) / 86400000);
      if (i >= 0 && i < 7) out[i] += seg.seconds / 60;
    }
  }
  return out;
}
const sum = (v) => v.reduce((a, b) => a + b, 0);

function open(budgets, tags) {
  return budgets
    .map((b) => ({ name: b.name, target: b.weekly_target_seconds / 60, tagIds: new Set(tags.filter((t) => t.budget_id === b.id).map((t) => t.id)) }))
    .filter((b) => b.target > 0 && b.tagIds.size > 0);
}

/**
 * This week against its budgets. sessions: finished ones, plus a running one
 * closed at now. null without a budget that has a tag.
 * @returns { name, target, done, need, today, days: [{ done, share, rest }],
 *            perDay, daysLeft, chance, expected, tagId }, in minutes.
 * off: is this date a day they said they don't work?
 * today: today's share as it stood this morning. tagId: what to put focus time on.
 */
export function planWeek({ sessions, budgets, tags, now, restDay = null, off = () => false, skipBreaks = true }) {
  const list = open(budgets, tags);
  if (list.length === 0) return null;
  const monday = mondayOf(now);
  const t = (now.getDay() + 6) % 7;
  for (const b of list) {
    b.days = weekMinutes(sessions, monday, b.tagIds);
    b.done = sum(b.days);
    b.need = Math.max(0, b.target - b.done);
    b.dawn = Math.max(0, b.target - (b.done - b.days[t]));
  }
  const days = Array.from({ length: 7 }, (_, i) => ({ done: Math.round(sum(list.map((b) => b.days[i]))), share: 0, rest: (i + 1) % 7 === restDay || Boolean(off(plusDays(monday, i))) }));
  const dawn = sum(list.map((b) => b.dawn));
  const need = sum(list.map((b) => b.need));
  const ahead = days.map((d, i) => i).filter((i) => i > t && !days[i].rest);
  const today = days[t].rest ? 0 : dawn / (ahead.length + 1);
  // What today still holds goes to today; the rest over the days after it.
  const later = Math.max(0, need - Math.max(0, today - days[t].done));
  days[t].share = Math.round(today);
  for (const i of ahead) days[i].share = Math.round(later / ahead.length);

  const all = new Set(list.flatMap((b) => [...b.tagIds]));
  const own = prepareDays(sessions, now, { skipBreaks, tagIds: all });
  const odds = own.days.length >= MIN_DAYS && need > 0 ? aheadOdds({ days: own.days, minute: own.minute, done: own.today.total }, need, daysLeftInWeek(now)) : null;
  const perDay = Math.round(today || (ahead.length ? later / ahead.length : 0));
  const lost = need > 0 && ((odds && odds.chance < LOST_CHANCE) || perDay > LOST_PER_DAY || (days[t].rest && ahead.length === 0));
  // Focus time goes where most is missing, on the tag last used for it.
  const behind = [...list].sort((a, b) => b.need - a.need)[0];
  const recent = behind.need > 0 ? [...sessions].filter((s) => behind.tagIds.has(s.tag_id)).sort((a, b) => new Date(b.started_at) - new Date(a.started_at))[0] : null;
  return {
    name: list.length === 1 ? list[0].name : "Your budgets",
    target: Math.round(sum(list.map((b) => b.target))),
    done: Math.round(sum(list.map((b) => b.done))),
    need: Math.round(need),
    today: Math.round(today),
    days,
    daysLeft: ahead.length + (days[t].rest ? 0 : 1),
    perDay,
    lost: Boolean(lost),
    chance: need <= 0 ? 1 : (odds?.chance ?? null),
    expected: odds ? Math.round(sum(list.map((b) => b.done)) + odds.expected) : null,
    tagId: behind.need > 0 ? (recent?.tag_id ?? [...behind.tagIds][0]) : null,
    // Just back from a break: what came before it says little about this week.
    justBack: own.days.length > 6 && now - own.days[6].date > 10 * 86400000,
    openTags: list.filter((b) => b.need > 0).flatMap((b) => [...b.tagIds]),
  };
}

/** Is the week slipping away while it can still be turned? */
export function weekSlips(week, now) {
  return Boolean(week && !week.justBack && week.need > 0 && week.chance != null && week.chance < NEWS_CHANCE && week.daysLeft >= 2 && NEWS_DAYS.includes(now.getDay()));
}

// ---------------------------------------------------------------------
// Sunday
// ---------------------------------------------------------------------
const h12 = (h) => `${h % 12 || 12} ${h < 12 ? "AM" : "PM"}`;
const dur = (m) => {
  const r = Math.round(m);
  const h = Math.floor(r / 60);
  return h === 0 ? `${r}m` : r % 60 ? `${h}h ${r % 60}m` : `${h}h`;
};

/**
 * The week from `monday`: planned against done, where the plans were wrong, and
 * what follows from that. Every line under `next` is something the brain really
 * does with these numbers (brainPlan.js chooseAim, brainLearn.js hourWorth), or
 * a setting that's the person's to change.
 *   plans:  day_plans rows; events: brain_events; record: aimRecord() by now
 */
export function reviewWeek({ monday, sessions, plans, events, budgets, tags, restDay = null, record }) {
  const keys = Array.from({ length: 7 }, (_, i) => dateKey(plusDays(monday, i)));
  const closed = plans.filter((p) => keys.includes(p.day) && p.brain?.closed).map((p) => p.brain.closed);
  if (closed.length < REVIEW_MIN_DAYS) return null;
  const total = sum(weekMinutes(sessions, monday));
  const last = sum(weekMinutes(sessions, plusDays(monday, -7)));
  // The latest weeks in which anything was done, this one first.
  const weeks = [];
  for (let k = 0; k < 12 && weeks.length < 4; k++) {
    const m = plusDays(monday, -7 * k);
    if (sum(weekMinutes(sessions, m)) > 0) weeks.push(m);
  }
  const wrong = [];
  const next = [];

  const hit = closed.filter((c) => c.done >= c.target * 0.95).length;
  const mine = closed.filter((c) => !c.own); // not the targets they set themselves
  const missed = mine.length >= REVIEW_MIN_DAYS && mine.filter((c) => c.done >= c.target * 0.95).length / mine.length < 0.4;
  const aim = sum(mine.map((c) => c.target)) / Math.max(1, mine.length);
  const did = sum(mine.map((c) => c.done)) / Math.max(1, mine.length);
  if (missed) wrong.push(`I asked for too much: about ${dur(aim)} a day. You did about ${dur(did)}.`);
  else if (did > aim * 1.3) wrong.push(`I asked for too little: about ${dur(aim)} a day. You did about ${dur(did)}.`);
  if (record.days >= 3 && record.factor < 0.8) next.push("Smaller daily targets, until you reach more of them.");
  if (record.days >= 3 && record.factor > 1.2) next.push("Bigger daily targets, because you reach most of them.");

  // Two-hour stretches: single hours hold too few blocks in a week.
  const slots = new Map();
  for (const e of events) {
    if (e.kind !== "block" || !keys.includes(e.day)) continue;
    const s = Math.floor(e.data.hour / 2) * 2;
    const x = slots.get(s) || { s, n: 0, done: 0 };
    x.n += 1;
    if (e.data.status === "done") x.done += 1;
    slots.set(s, x);
  }
  const bad = [...slots.values()].filter((x) => x.n >= 3 && x.done / x.n <= 1 / 3).sort((a, b) => b.n - b.done - (a.n - a.done))[0];
  if (bad) {
    wrong.push(`${h12(bad.s)} to ${h12((bad.s + 2) % 24)} was a bad time to plan: you did ${bad.done} of ${bad.n} sessions.`);
    next.push("Fewer sessions at that time, if it stays like this.");
  }

  const list = open(budgets, tags);
  const budget = list.map((b) => ({ name: b.name, target: Math.round(b.target), done: Math.round(sum(weekMinutes(sessions, monday, b.tagIds))), past: weeks.map((m) => sum(weekMinutes(sessions, m, b.tagIds))) })).sort((a, b) => b.target - a.target)[0];
  if (budget) {
    const missed = budget.past.filter((v) => v < budget.target).length;
    if (budget.past.length === 4 && missed >= 3 && budget.done < budget.target)
      next.push(`${dur(budget.target)} a week for ${budget.name} may be too much. You usually do about ${dur(sum(budget.past) / 4)}. You can change it in Settings.`);
    delete budget.past;
  }
  if (restDay != null && weeks.length >= 3) {
    const worked = weeks.filter((m) => weekMinutes(sessions, m)[(restDay + 6) % 7] >= 60).length;
    if (worked >= 3) next.push(`You worked on ${worked} of your last ${weeks.length} rest days. If ${DAY_NAMES[restDay]} isn't your rest day any more, change it in Settings.`);
  }
  return {
    week: keys[0],
    total: Math.round(total),
    last: last > 0 ? Math.round(last) : null,
    budget: budget || null,
    aims: { hit, days: closed.length },
    blocks: { done: sum(closed.map((c) => c.blocksDone || 0)), planned: sum(closed.map((c) => c.blocks || 0)) },
    wrong,
    next,
  };
}
