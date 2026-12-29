// COPY of frontend/src - do not edit here. See backend/scripts/sync-brain.mjs.
// The brain's judgement: what to aim for today, what goes where, and when the
// plan has to change (HANDOVER "The brain runs the day"). Pure, and shared: the
// server runs a copy (backend/src/brain/shared) and is the only one that makes
// or changes a plan; the app draws the result with brainToPlan. After editing,
// run `node backend/scripts/sync-brain.mjs`; a test fails if the copy is stale.
//
// Tests: test/brain-plan.test.js.

import { breakAfter, buildDayPlan, freeGaps } from "./dayPlan.js";
import { reviewDay } from "./dayReview.js";
import { MIN_DAYS, NIGHT_ENDS_MINUTE, todayOdds } from "./dayOdds.js";

const MIN = 60000;
const GRID = 15; // minutes
const dateKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export const MAX_BRAIN_BLOCKS = 6;
export const MIN_FOCUS_MINUTES = 15;
const WORKED_MINUTES = 20;
// A block nobody started this long after its time has been missed.
export const LATE_AFTER_MINUTES = 20;
// The plan may differ from what's still needed by this much before it's redone.
const DRIFT_MINUTES = 25;

const round10 = (m) => Math.round(m / 10) * 10;
const median = (v) => {
  const s = [...v].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : null;
};

// ---------------------------------------------------------------------
// What this person's days look like (days: dayOdds.js prepareDays)
// ---------------------------------------------------------------------
// Days until a day counts half. Short, so a new routine shows within two weeks
// (30 took over three), and long enough not to chase one odd day.
const HOURS_HALF_LIFE = 10;
/** 24 numbers, 1 for the busiest hour: how much gets done in each. After a
 *  change of routine (routineChange), only the days since. */
export function hourWeights(days) {
  const k = routineChange(days);
  return hoursOf(k ? days.filter((d) => d.total >= WORKED_MINUTES).slice(0, k) : days);
}

// The new hours have to be this far off the old ones: a wide margin, because
// someone whose days just vary mustn't lose their history over it.
const SAME_HOURS = 0.45;
const OLD_DAYS = 7;
/** Did the hours move to another part of the day? The number of worked days
 *  since, or 0. Work counts as "the same" in hours that used to hold a fair
 *  share of it. Tried on the owner's weeks: never once in seven of them. */
export function routineChange(days) {
  const worked = days.filter((d) => d.total >= WORKED_MINUTES);
  for (let k = Math.min(14, worked.length - OLD_DAYS); k >= 2; k--) {
    const old = hoursOf(worked.slice(k));
    let same = 0;
    let all = 0;
    let eachDay = true;
    for (const d of worked.slice(0, k)) {
      let own = 0;
      for (const [a, b] of d.parts)
        for (let h = Math.floor(a / 60); h < 24 && h * 60 < b; h++) own += Math.max(0, Math.min(b, (h + 1) * 60) - Math.max(a, h * 60)) * Math.min(1, old[h] / 0.35);
      same += own;
      all += d.total;
      if (own >= d.total * 0.75) eachDay = false; // that day was as before
    }
    if (eachDay && same < all * SAME_HOURS) return k;
  }
  return 0;
}

function hoursOf(days) {
  const out = new Array(24).fill(0);
  days.forEach((d, i) => {
    const w = 0.5 ** (i / HOURS_HALF_LIFE);
    for (const [a, b] of d.parts)
      for (let h = Math.floor(a / 60); h < 24 && h * 60 < b; h++) out[h] += w * Math.max(0, Math.min(b, (h + 1) * 60) - Math.max(a, h * 60));
  });
  const top = Math.max(...out);
  return top > 0 ? out.map((v) => v / top) : out;
}

/** The hour to have the plan ready: one before days usually start. */
export function wakeHour(days, startHour, endHour) {
  const firsts = days
    .slice(0, 30)
    .map((d) => d.parts.filter(([a, b, here]) => here && b - a >= 5 && a >= NIGHT_ENDS_MINUTE).map(([a]) => a))
    .filter((v) => v.length)
    .map((v) => Math.min(...v) / 60);
  const usual = firsts.length ? Math.floor(median(firsts)) - 1 : startHour;
  return Math.max(startHour, Math.min(usual, endHour - 4, 12));
}

/** The tag most used lately and a usual session's length, for focus time that
 *  has no task. sessions: finished, any order. */
export function usualSession(sessions) {
  const recent = sessions
    .filter((s) => s.ended_at && new Date(s.ended_at) - new Date(s.started_at) >= 10 * MIN)
    .sort((a, b) => new Date(b.started_at) - new Date(a.started_at))
    .slice(0, 100);
  const count = new Map();
  for (const s of recent) if (s.tag_id) count.set(s.tag_id, (count.get(s.tag_id) || 0) + 1);
  const tagId = [...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  const m = median(recent.map((s) => (new Date(s.ended_at) - new Date(s.started_at)) / MIN)) ?? 45;
  return { tagId, minutes: Math.max(25, Math.min(60, Math.round(m / 5) * 5)) };
}

// ---------------------------------------------------------------------
// A slump
// ---------------------------------------------------------------------
// The last week against the three before it. Tried on the owner's data: the
// weeks before he stopped using the app for seven showed it a month earlier,
// with no false alarm in the weeks before that.
export const SLUMP_RATIO = 0.6;
const SLUMP_MIN_USUAL = 30; // minutes a day: less than this can't fall far
/** days: finished days, newest first. @returns null or { recent, usual } in
 *  minutes a day. */
export function findSlump(days, now = new Date()) {
  if (days.length < 28) return null;
  // Just back from a break (left out of `days`): that's a start, not a slump.
  if (now - days[6].date > 10 * 86400000) return null;
  const mean = (list) => list.reduce((a, d) => a + d.total, 0) / list.length;
  const recent = mean(days.slice(0, 7));
  const usual = mean(days.slice(7, 28));
  return usual >= SLUMP_MIN_USUAL && recent < usual * SLUMP_RATIO ? { recent, usual } : null;
}
// During one, days are planned this much smaller: a day that gets finished is
// what turns it round.
const SLUMP_AIM = 0.6;
const LIGHT_AIM = 0.6; // on a rest day

// ---------------------------------------------------------------------
// The aim
// ---------------------------------------------------------------------
const AIM_UP = 1.1;
const AIM_DOWN = 1.2;
const LEAST_SHARE = 0.65;
/** How the last aims went. closed: [{ target, done }], newest first. A target the
 *  person set for the day (`own`) says nothing about the brain's. One that was
 *  made smaller after missed sessions (`asked`: what it was before) does: it was
 *  too much, whatever became of the smaller one. */
export function aimRecord(closed) {
  const last = closed.filter((c) => c && c.target > 0 && !c.own).slice(0, 14);
  const reached = (c) => c.done >= c.target * 0.95;
  // What the next aim is multiplied by: a little up after each one reached, down
  // twice as far after a miss. That settles where about two in three are reached,
  // whoever it is.
  const asked = (c) => (c.asked > c.target ? { ...c, target: c.asked } : c);
  const factor = Math.exp(last.reduce((a, c) => a + (reached(asked(c)) ? Math.log(AIM_UP) : -Math.log(AIM_DOWN)), 0));
  return { days: last.length, hit: last.filter(reached).length, factor: Math.min(1.4, Math.max(0.5, factor)) };
}

/**
 * Minutes to aim for today: a little more than a usual day on which any real
 * work was done (days off would drag it down to nothing), never more than the
 * goal. When past aims were mostly missed it comes down to the likely day;
 * when nearly all were reached it goes up. Without two weeks of days: the goal,
 * but no more than two hours, so the first plans can be kept.
 */
export function chooseAim({ days, minute = 0, done = 0, goalMinutes = null, record = { days: 0, hit: 0 }, slump = null, week = null, light = false }) {
  const worked = days.filter((d) => d.total >= WORKED_MINUTES);
  const o = worked.length >= MIN_DAYS ? todayOdds(worked, { minute, done, goalMinutes }) : null;
  if (!o && light) return { minutes: 60, why: "rest" };
  if (!o) return { minutes: Math.min(goalMinutes || Infinity, Math.max(round10(done) + 30, Math.min(goalMinutes || 120, 120))), why: "start" };
  const factor = record.factor ?? 1;
  // In the morning a usual day counts too, whatever hour its work was done at:
  // after a flight, or a change of routine, "what's usually still to come at
  // this hour" says next to nothing.
  const floor = minute < 12 * 60 && done < 30 ? median(worked.slice(0, 30).map((d) => d.total)) * 0.75 : 0;
  // Whoever works to the aim does less when it drops, which would drop it again.
  // So never far below what a working day has been over the last two months.
  const least = median(worked.slice(0, 60).map((d) => d.total)) * LEAST_SHARE;
  let minutes = round10(Math.max(least, Math.max(floor, o.mid + (o.high - o.mid) / 6) * factor));
  if (slump) return { minutes: Math.min(goalMinutes || Infinity, Math.max(30, round10(done) + 30, round10(minutes * Math.min(1, SLUMP_AIM / Math.min(1, factor))))), why: "slump" };
  minutes = Math.max(minutes, round10(done) + 30, 30);
  // A rest day that turned into a working one: something small.
  if (light) return { minutes: Math.min(goalMinutes || Infinity, Math.max(30, round10(o.mid * LIGHT_AIM))), why: "rest" };
  // Today's share of the week's budgets raises the aim, but only as far as a
  // good day goes: an aim out of reach helps no week.
  const share = week && !week.lost ? round10(week.today) : 0;
  if (share > minutes) {
    const raised = Math.min(goalMinutes || Infinity, share, Math.max(minutes, round10(o.high)));
    if (raised >= minutes + 10) return { minutes: raised, why: "week" };
  }
  if (goalMinutes && minutes >= goalMinutes) return { minutes: goalMinutes, why: "goal" };
  return { minutes, why: factor < 0.8 ? "easier" : factor > 1.2 ? "harder" : "likely" };
}

// ---------------------------------------------------------------------
// Placing blocks
// ---------------------------------------------------------------------
// Gives blocks start times, in the order they come: at the hours this person
// really works, inside the free gaps, with breaks between. Tries every quarter
// of an hour (dynamic programming), so an early block never crowds out a later
// one. Blocks that can't fit are left off the end.
export function placeBlocks(blocks, { from, to, busy = [], weights }) {
  const step = GRID * MIN;
  const first = Math.ceil(from / step) * step;
  const gaps = freeGaps(first, to, busy);
  const slots = Math.max(0, Math.floor((to - first) / step));
  const flat = !weights?.some((w) => w > 0);
  const worth = (start, minutes) => {
    if (flat) return 0;
    let sum = 0;
    for (let m = 0; m < minutes; m += 5) sum += weights[new Date(start + m * MIN).getHours()];
    return sum / Math.ceil(minutes / 5);
  };
  for (let n = blocks.length; n > 0; n--) {
    // best[i][g]: the best worth of blocks i.. when none starts before slot g.
    const best = Array.from({ length: n + 1 }, (_, i) => new Array(slots + 2).fill(i === n ? 0 : -Infinity));
    const pick = Array.from({ length: n }, () => new Array(slots + 2).fill(-1));
    for (let i = n - 1; i >= 0; i--) {
      const { minutes } = blocks[i];
      const taken = Math.ceil((minutes + breakAfter(minutes)) / GRID);
      for (let g = slots; g >= 0; g--) {
        best[i][g] = best[i][g + 1];
        pick[i][g] = pick[i][g + 1];
        const start = first + g * step;
        const end = start + minutes * MIN;
        if (!gaps.some((x) => start >= x.start && end <= x.end)) continue;
        // Later is riskier: a block left for the evening has no second chance.
        const v = worth(start, minutes) - 0.25 * (g / Math.max(1, slots)) + best[i + 1][Math.min(slots + 1, g + taken)];
        if (v >= best[i][g] && v > -Infinity) {
          best[i][g] = v;
          pick[i][g] = g;
        }
      }
    }
    if (best[0][0] === -Infinity) continue;
    const out = [];
    let g = 0;
    for (let i = 0; i < n; i++) {
      const at = pick[i][g];
      out.push({ ...blocks[i], start: new Date(first + at * step).toISOString() });
      g = Math.min(slots + 1, at + Math.ceil((blocks[i].minutes + breakAfter(blocks[i].minutes)) / GRID));
    }
    return out;
  }
  return [];
}

/**
 * The blocks still to come, for `aim` minutes in all today.
 * inputs: what dayPlan.js takes (deadlines, tags, estimates, limits, now...).
 * usual:  usualSession(). Time no task covers becomes plain focus time.
 */
// first: what the person asked to start with today ({ type: "tag" | "task", id }).
export function planBlocks({ ranked, inputs, aim, done, weights, usual, blocksBehind = 0, notBefore = 0, first = null }) {
  const need = aim - done;
  if (need < 10) return [];
  const isFirst = (x) => first && (first.type === "task" ? x.task_id === first.id : x.tag_id === first.id);
  if (first) {
    ranked = [...ranked].sort((a, b) => Number(isFirst({ task_id: b.task.id, tag_id: b.task.tag_id })) - Number(isFirst({ task_id: a.task.id, tag_id: a.task.tag_id })));
    if (first.type === "tag") usual = { ...usual, tagId: first.id };
  }
  const local = buildDayPlan({ ...inputs, ranked, running: null, todaySeconds: done * 60, dailyGoalSeconds: aim * 60, preferredMinutes: null, openEnded: false });
  const items = local.blocks.map((b) => ({ title: b.title, kind: b.kind, task_id: b.taskId, tag_id: b.tagId, minutes: b.minutes }));
  let max = inputs.longDay ? 2 * MAX_BRAIN_BLOCKS : MAX_BRAIN_BLOCKS; // longDay: they said how long
  if (inputs.maxBlocks != null) max = Math.min(max, Math.max(1, inputs.maxBlocks - blocksBehind));
  if (inputs.sessionsBeforeDip != null) max = Math.min(max, Math.max(1, inputs.sessionsBeforeDip));
  let left = need - items.reduce((a, b) => a + b.minutes, 0);
  const tag = (inputs.tags || []).find((t) => t.id === usual.tagId);
  while (left >= MIN_FOCUS_MINUTES && items.length < max) {
    // Two blocks rather than one and a scrap.
    const minutes = left <= usual.minutes * 1.4 ? Math.max(MIN_FOCUS_MINUTES, Math.min(90, Math.round(left / 5) * 5)) : usual.minutes;
    items.push({ title: tag ? tag.name : "Focus time", kind: "focus", task_id: null, tag_id: tag?.id ?? null, minutes });
    left -= minutes;
  }
  if (first) {
    // A tag with no task due: other work filled the day, so it gives way.
    if (first.type === "tag" && tag && !items.some(isFirst)) {
      const minutes = Math.min(need, usual.minutes);
      items.unshift({ title: tag.name, kind: "focus", task_id: null, tag_id: tag.id, minutes });
      let over = items.reduce((a, b) => a + b.minutes, 0) - need;
      while (over > 0 && items.length > 1) {
        const last = items.at(-1);
        const cut = last.minutes - over >= MIN_FOCUS_MINUTES ? over : last.minutes;
        over -= cut;
        if (cut === last.minutes) items.pop();
        else last.minutes -= cut;
      }
    }
    items.sort((a, b) => Number(isFirst(b)) - Number(isFirst(a)));
  }
  const now = inputs.now.getTime();
  const from = Math.max(now + 5 * MIN, notBefore, new Date(inputs.now).setHours(inputs.dayStartHour ?? 0, 0, 0, 0));
  const to = new Date(inputs.now).setHours(inputs.dayEndHour || 24, 0, 0, 0);
  const place = (list) => placeBlocks(list, { from, to, busy: inputs.busyBlocks || [], weights });
  const all = items.slice(0, max);
  const placed = place(all);
  // They said how long: a shorter last session is better than none.
  if (inputs.longDay && placed.length < all.length) {
    const next = all[placed.length];
    for (let m = next.minutes - 5; m >= MIN_FOCUS_MINUTES; m -= 5) {
      const more = place([...all.slice(0, placed.length), { ...next, minutes: m }]);
      if (more.length > placed.length) return more;
    }
  }
  return placed;
}

// ---------------------------------------------------------------------
// Has the plan come apart?
// ---------------------------------------------------------------------
const endOf = (b) => new Date(b.start).getTime() + b.minutes * MIN;

/** Splits the day's blocks: `pending` can still be done, the rest is behind. */
export function splitBlocks(blocks, sessions, openTasks, now) {
  const { rows } = reviewDay({ blocks, sessions, openTasks, now });
  const pending = [];
  const behind = [];
  rows.forEach((r, i) => (r.status === "done" || endOf(r) <= now.getTime() ? behind : pending).push({ block: blocks[i], status: r.status, logged: r.loggedSeconds }));
  return { pending, behind, done: rows.filter((r) => r.status === "done").length };
}

/**
 * Why the plan needs redoing, or null.
 *   { kind: "late", title } a block's time came and went
 *   { kind: "busy", title } something in the calendar is in the way
 *   { kind: "done" }        a planned task is already finished
 *   { kind: "new", title }  something due today isn't in the plan
 *   { kind: "ahead" | "short" } what's logged no longer matches
 */
export function whyReplan({ blocks, aim, done, sessions, openTasks, busy = [], dueToday = [], seenDue = [], sessionChanged = false, now }) {
  const t = now.getTime();
  const { pending, behind } = splitBlocks(blocks, sessions, openTasks, now);
  const open = new Set(openTasks.map((x) => x.id));
  const missed = [...pending.filter((p) => t - new Date(p.block.start).getTime() >= LATE_AFTER_MINUTES * MIN && p.logged < 60), ...behind.filter((p) => p.status === "missed" && !p.block.dropped)];
  if (missed.length) return { kind: "late", title: missed[0].block.title, count: missed.length };
  const clash = pending.find((p) => busy.some((b) => new Date(b.start) < endOf(p.block) && new Date(b.end) > new Date(p.block.start)));
  if (clash) return { kind: "busy", title: clash.block.title };
  // Finished ahead of its time: its place in the day is free again.
  if (behind.some((p) => p.block.task_id && !open.has(p.block.task_id) && !p.block.dropped && new Date(p.block.start).getTime() > t)) return { kind: "done" };
  // One that was already due when the plan was made was left out on purpose.
  const fresh = dueToday.find((x) => !seenDue.includes(x.id) && !blocks.some((b) => b.task_id === x.id));
  if (fresh) return { kind: "new", title: fresh.title };
  if (sessionChanged) {
    const gap = pending.reduce((a, p) => a + p.block.minutes - Math.min(p.block.minutes, p.logged / 60), 0) - Math.max(0, aim - done);
    if (gap > DRIFT_MINUTES) return { kind: "ahead" };
    if (gap < -DRIFT_MINUTES) return { kind: "short" };
  }
  return null;
}

/** Minutes to leave someone alone after `misses` changes in a row with nothing
 *  logged in between: chasing them every half hour gets nobody started. After
 *  five late starts in a day it's never sooner than 45, after seven than 90,
 *  short sessions in between or not. */
export const backOff = (misses, today = 0) => Math.max(today > 7 ? 90 : today > 5 ? 45 : 0, misses < 2 ? 0 : Math.min(180, 45 * 2 ** (misses - 2)));

/** Did a new plan really change anything a person would notice? */
export function samePlan(a, b) {
  return a.length === b.length && a.every((x, i) => x.title === b[i].title && x.minutes === b[i].minutes && Math.abs(new Date(x.start) - new Date(b[i].start)) < GRID * MIN);
}

// ---------------------------------------------------------------------
// Still this much today?
// ---------------------------------------------------------------------
/** Planned sessions missed today before it asks whether to make the day smaller. */
export const MISSES_BEFORE_ASKING = 2;
/** The smaller target to offer: half of what's left, to the quarter of an hour,
 *  or null when that's hardly smaller or hardly worth starting. */
export function smallerTarget(target, done) {
  const left = target - done;
  const to = Math.round((done + Math.max(MIN_FOCUS_MINUTES, left / 2)) / 15) * 15;
  return to >= done + 10 && target - to >= 20 ? to : null;
}

// ---------------------------------------------------------------------
// Unfinished work
// ---------------------------------------------------------------------
/** The first of the next seven days with room for `minutes` more, or tomorrow
 *  if none has. load: Map day key -> minutes already due that day. off: is this
 *  date a day they said they don't work? */
export function dayWithRoom({ tomorrow, minutes, load, usualDay, restDay = null, off = () => false }) {
  let fallback = null;
  for (let i = 0; i < 7; i++) {
    const d = new Date(tomorrow.getFullYear(), tomorrow.getMonth(), tomorrow.getDate() + i);
    if (d.getDay() === restDay || off(d)) continue;
    const key = dateKey(d);
    fallback ||= key;
    if ((load.get(key) || 0) + minutes <= usualDay) return key;
  }
  return fallback || dateKey(tomorrow); // every day off: still not lost
}

// ---------------------------------------------------------------------
// Did it happen without the timer?
// ---------------------------------------------------------------------
export const ASK_AFTER_MINUTES = 10;
/** Is it time to ask about a block that passed in silence? Only once its whole
 *  time is over, on the same day, and only if nothing was logged during it. */
export function askable(block, sessions, now) {
  const from = new Date(block.start).getTime();
  const to = endOf(block);
  const t = now.getTime();
  if (t < to + ASK_AFTER_MINUTES * MIN || t > to + 6 * 60 * MIN) return false;
  return !sessions.some((s) => new Date(s.started_at) < to && new Date(s.ended_at || now) > from);
}

// ---------------------------------------------------------------------
// In the app
// ---------------------------------------------------------------------
/**
 * The brain's blocks in the shape buildDayPlan returns, so the dial, Next up,
 * the Start card and the widget all draw them without knowing the difference.
 * local: buildDayPlan's own result, for task sizes and the day's end.
 */
export function brainToPlan({ brain, local, ranked = [], tags = [], sessions = [], openTasks = [], now = new Date(), goalSeconds = null, todaySeconds = 0 }) {
  const { pending } = splitBlocks(brain.blocks, sessions, openTasks, now);
  const entryOf = new Map(ranked.map((e) => [e.task.id, e]));
  const tagOf = new Map(tags.map((t) => [t.id, t]));
  const sizes = new Map(local.sizes);
  const blocks = pending.map(({ block: b }, i) => {
    const entry = entryOf.get(b.task_id) || null;
    const start = new Date(b.start).getTime();
    if (b.task_id) sizes.set(b.task_id, b.minutes);
    return {
      id: b.task_id ? `task-${b.task_id}` : `${b.kind}-${b.tag_id || "any"}-${start}`,
      kind: b.kind,
      entry,
      taskId: b.task_id,
      tagId: b.tag_id,
      title: b.title,
      minutes: b.minutes,
      startMinutes: b.minutes,
      partial: false,
      reason: entry?.reason || (b.kind === "deadline" ? "Today's share of this deadline" : "Time set aside for focus"),
      score: entry?.score ?? 0,
      lead: i === 0,
      color: tagOf.get(b.tag_id)?.color || null,
      tagName: tagOf.get(b.tag_id)?.name || null,
      start,
      end: start + b.minutes * MIN,
      inPeak: false,
    };
  });
  const projectedSeconds = todaySeconds + blocks.reduce((a, b) => a + b.minutes * 60, 0);
  return {
    ...local,
    byBrain: true,
    blocks,
    sizes,
    heldTo: null,
    heldBy: null,
    reason: blocks.length ? null : todaySeconds >= brain.target * 60 * 0.95 ? "aim-met" : "day-over",
    finishAt: blocks.length ? blocks[blocks.length - 1].end : null,
    projectedSeconds,
    goalReached: goalSeconds > 0 && projectedSeconds >= goalSeconds,
    missingSeconds: goalSeconds > 0 ? Math.max(0, goalSeconds - projectedSeconds) : 0,
  };
}
