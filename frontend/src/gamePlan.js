// Game Plan: turns what the app already knows into an ordered schedule for
// today.
//   WHAT  - budgets and deadlines that are behind, and the top of Next up
//   HOW LONG - corrected estimates ("usually takes X% longer"), the sweet-spot
//              session length, and a realistic amount for the day
//   WHEN  - the Focus Forecast (best hours for hard work, the dip for light
//           work) and the free time around Google Calendar events
// Pure functions: no fetching, no React. UI: components/GamePlan.jsx. The
// server stores a locked plan and notifies at each block (backend
// routes/plans.js + routes/cron.js).
//
// Rules, in one place:
// - Hard work first: every "deep" chunk is placed before any "light" one, in
//   priority order, each in the best free spot by the forecast (ties go to
//   the earlier time). Light work then goes in the dip if it fits, else the
//   earliest free spot.
// - A piece of work is split into blocks of about the person's usual session
//   length (at most MAX_CHUNKS_PER_ITEM of them), never under MIN_BLOCK_MINUTES.
// - Blocks never overlap calendar events (with a small buffer) or each other
//   (with a break between), and stay inside active hours and after "now".
// - The total is capped at a realistic day, less what's already been done.

export const MIN_BLOCK_MINUTES = 20;
export const MAX_BLOCK_MINUTES = 90;
export const BREAK_MINUTES = 10;
export const BUSY_BUFFER_MINUTES = 5;
export const STEP_MINUTES = 5;
export const MAX_BLOCKS = 8;
export const MAX_CHUNKS_PER_ITEM = 3;
export const DEFAULT_CAP_MINUTES = 240;
// How full the day should be: scales the realistic-day cap.
export const INTENSITY = { light: 0.7, balanced: 1, full: 1.3 };
// Past blocks needed before the plan starts adapting to follow-through.
export const MIN_BLOCKS_TO_LEARN = 8;
export const MAX_CAP_MINUTES = 480;
const SMALLEST_ITEM_MINUTES = 15;

const MIN = 60000;
const round5 = (n) => Math.round(n / STEP_MINUTES) * STEP_MINUTES;
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));

/**
 * Block length for planning: the length the person's focus holds best at
 * over the whole day (their sweet spot), else the model's pick for right now,
 * else what their longer sessions usually run, else 50.
 *
 * Not "today's" pick first: that one is about THIS hour ("short sessions land
 * best right now"), so at 5 AM it says 25 and a plan built on it chops every
 * piece of work into 25-minute blocks. And not the median of all sessions:
 * someone who often starts and stops has a median of a few minutes.
 */
export function planBlockMinutes({ sweetSpot = null, lengthToday = null, sessions = [] }) {
  const long = sessions
    .filter((s) => s.ended_at)
    .map((s) => (new Date(s.ended_at) - new Date(s.started_at)) / 60000)
    .filter((m) => m >= 20)
    .sort((a, b) => a - b);
  const median = long.length >= 5 ? long[Math.floor(long.length / 2)] : null;
  return clamp(Math.round(sweetSpot?.minutes ?? lengthToday?.minutes ?? median ?? 50), 25, 90);
}

// "2026-12-21" in the person's local time (not localDayKey from analytics.js,
// which is not zero-padded and is only for comparing).
export function isoDay(date) {
  const p = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
}

const WEEKDAY = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function dueText(due, now) {
  const d = new Date(due);
  if (Number.isNaN(d.getTime())) return null;
  const days = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - new Date(now.getFullYear(), now.getMonth(), now.getDate())) / 86400000);
  if (days < 0) return "Overdue";
  if (days === 0) return "Due today";
  if (days === 1) return "Due tomorrow";
  return `Due ${WEEKDAY[d.getDay()]}`;
}

/**
 * What there is to plan, most important first.
 * Each item: { key, title, taskId, tagId, minutes, deep, priority, reason }.
 *
 * @param ranked        priorityRanking.ranked: [{ task, score, reason }]
 * @param budgetsProgress  computeBudgetProgress output
 * @param deadlinesProgress  computeDeadlineProgress output
 * @param estimateHint  (tagId, minutes) => corrected minutes or null
 *                      (priorityEngine.estimateHintMinutes bound to the stats)
 * @param tagMinutes    Map tagId -> typical session minutes
 * @param isDeepTag     (tagId) => boolean
 */
export function collectPlanItems({ ranked = [], budgetsProgress = [], deadlinesProgress = [], estimateHint = () => null, tagMinutes = new Map(), isDeepTag = () => false, now = new Date(), blockMinutes = 50 }) {
  const cap = MAX_CHUNKS_PER_ITEM * blockMinutes;
  const byTag = new Map(); // budget / deadline items, one per tag
  const keep = (item) => {
    const prev = item.tagId ? byTag.get(item.tagId) : null;
    if (!prev) {
      if (item.tagId) byTag.set(item.tagId, item);
      return item;
    }
    // A budget and a deadline asking for the same tag are the same hours.
    prev.minutes = Math.max(prev.minutes, item.minutes);
    if (item.priority > prev.priority) {
      prev.priority = item.priority;
      prev.reason = item.reason;
      prev.title = item.title;
    }
    return null;
  };

  const items = [];
  const todayIdx = (now.getDay() + 6) % 7; // Monday = 0, like dayTotals
  for (const b of budgetsProgress) {
    if (!(b.remainingSeconds > 0) || !(b.secondsPerDayNeeded > 0)) continue;
    const doneToday = (b.dayTotals?.[todayIdx] || 0) / 60;
    const minutes = round5(Math.min(cap, b.secondsPerDayNeeded / 60 - doneToday));
    if (minutes < MIN_BLOCK_MINUTES) continue;
    const weekFraction = clamp(1 - (b.hoursLeftInWeek ?? 0) / 168, 0, 1);
    const behind = (b.pct ?? 0) + 0.05 < weekFraction;
    const it = keep({
      key: `budget:${b.id ?? b.name}`,
      title: b.name,
      taskId: null,
      tagId: b.tags?.[0]?.id ?? null,
      minutes,
      deep: true,
      priority: behind ? 0.95 : 0.8,
      reason: behind ? `Behind on your ${b.name} budget` : `Part of your ${b.name} budget`,
    });
    if (it) items.push(it);
  }
  for (const d of deadlinesProgress) {
    if (!["overdue", "behind", "tight"].includes(d.status)) continue;
    const minutes = round5(Math.min(cap, (d.hoursPerDayNeeded || 0) * 60));
    if (minutes < MIN_BLOCK_MINUTES) continue;
    const it = keep({
      key: `deadline:${d.id ?? d.title}`,
      title: d.title,
      taskId: null,
      tagId: d.tag_id ?? null,
      minutes,
      deep: true,
      priority: d.status === "overdue" ? 1 : d.status === "behind" ? 0.9 : 0.7,
      reason: dueText(d.dueAt || d.due_date, now) || "Deadline",
    });
    if (it) items.push(it);
  }

  // Specific tasks from Next up. Their time counts toward a budget/deadline
  // on the same tag, so the plan doesn't ask for that tag twice.
  ranked.slice(0, 5).forEach((entry, i) => {
    const t = entry.task;
    if (!t) return;
    const entered = t.estimate_minutes > 0 ? t.estimate_minutes : null;
    const base = entered ? estimateHint(t.tag_id, entered) ?? entered : tagMinutes.get(t.tag_id) || blockMinutes;
    const minutes = round5(clamp(base, SMALLEST_ITEM_MINUTES, cap));
    const tagItem = t.tag_id ? byTag.get(t.tag_id) : null;
    if (tagItem) {
      tagItem.minutes = Math.max(0, tagItem.minutes - minutes);
      if (tagItem.minutes < MIN_BLOCK_MINUTES) {
        const at = items.indexOf(tagItem);
        if (at >= 0) items.splice(at, 1);
      }
    }
    const due = t.due_date ? dueText(t.due_date, now) : null;
    items.push({
      key: `task:${t.id}`,
      title: t.title,
      taskId: t.id,
      tagId: t.tag_id ?? null,
      minutes,
      deep: isDeepTag(t.tag_id) || minutes >= 40,
      priority: 0.85 - i * 0.05,
      reason: due && due !== "Overdue" ? due : i === 0 ? "Top of your Next up" : "In your Next up",
    });
  });

  return items.sort((a, b) => b.priority - a.priority);
}

// ---- carrying yesterday's missed work over ----------------------------

export const CARRIED = "Carried over from yesterday";

/**
 * Work from yesterday's locked plan that didn't get done goes into today's
 * items with a high priority and the reason "Carried over from yesterday".
 * Only what still makes sense is carried:
 *  - a task block, if the task is still open;
 *  - a budget/deadline block, if today's items still ask for that work (it
 *    just gets bumped), so finished or satisfied work isn't resurrected;
 *  - never something that was itself already carried (once is a nudge, twice
 *    means it isn't getting done: the budgets and deadlines will say if it matters).
 */
export function applyCarryOver(items, pastPlans, sessions, { openTaskIds = new Set(), now = new Date() } = {}) {
  const yesterday = isoDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1));
  const plan = pastPlans.find((p) => p.date === yesterday && p.locked_at);
  if (!plan) return items;
  const out = items.map((i) => ({ ...i }));
  const bump = (item, minutes) => {
    item.priority = Math.max(item.priority, 0.97);
    item.minutes = Math.max(item.minutes, minutes);
    item.reason = CARRIED;
  };
  for (const b of plan.blocks || []) {
    if (blockStatus(b, sessions, now) === "done") continue;
    if ((b.reason || "").startsWith(CARRIED)) continue;
    if (b.task_id) {
      if (!openTaskIds.has(b.task_id)) continue;
      const same = out.find((i) => i.taskId === b.task_id);
      if (same) bump(same, b.minutes);
      else out.push({ key: `carry:${b.id}`, title: b.title, taskId: b.task_id, tagId: b.tag_id ?? null, minutes: b.minutes, deep: b.kind === "deep", priority: 0.97, reason: CARRIED });
      continue;
    }
    const same = out.find((i) => !i.taskId && ((b.tag_id && i.tagId === b.tag_id) || i.title === b.title));
    if (same) bump(same, b.minutes);
  }
  return out.sort((a, b) => b.priority - a.priority);
}

// ---- free time -------------------------------------------------------

// Free [start, end) intervals (ms) inside [from, to], after removing busy
// blocks padded by BUSY_BUFFER_MINUTES.
export function freeIntervals(from, to, busy = []) {
  const pad = BUSY_BUFFER_MINUTES * MIN;
  const cuts = busy
    .map((b) => [new Date(b.start).getTime() - pad, new Date(b.end).getTime() + pad])
    .filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b) && b > from && a < to)
    .sort((x, y) => x[0] - y[0]);
  const out = [];
  let cursor = from;
  for (const [a, b] of cuts) {
    if (a > cursor) out.push([cursor, Math.min(a, to)]);
    cursor = Math.max(cursor, b);
  }
  if (cursor < to) out.push([cursor, to]);
  return out.filter(([a, b]) => b > a);
}

// The forecast's score for a moment: linear between hour points, constant
// when there is no usable forecast.
function scoreAt(forecast, ms) {
  if (!forecast || forecast.state !== "ready" || !forecast.points?.length) return 0.5;
  const d = new Date(ms);
  const h = d.getHours() + d.getMinutes() / 60;
  const pts = forecast.points;
  if (h <= pts[0].hour) return pts[0].raw;
  if (h >= pts[pts.length - 1].hour) return pts[pts.length - 1].raw;
  for (let i = 0; i < pts.length - 1; i++) {
    if (h >= pts[i].hour && h <= pts[i + 1].hour) {
      const f = (h - pts[i].hour) / (pts[i + 1].hour - pts[i].hour);
      return pts[i].raw + f * (pts[i + 1].raw - pts[i].raw);
    }
  }
  return 0.5;
}

// The average score across a whole block (five samples), so a block that sits
// fully inside the peak beats one that only touches it.
function blockScore(forecast, start, end) {
  let sum = 0;
  for (let i = 0; i < 5; i++) sum += scoreAt(forecast, start + ((end - start) * i) / 4);
  return sum / 5;
}

const hoursToMs = (day, h) => {
  const d = new Date(day);
  d.setHours(0, 0, 0, 0);
  return d.getTime() + h * 3600000;
};

/**
 * Build today's plan.
 * @returns {{ blocks, unplaced, plannedMinutes, capMinutes, reason }}
 *   reason: null, "goal-met" (nothing left to do today), "no-time" (no free
 *   time left in active hours), or "nothing-to-plan".
 */
export function buildGamePlan({ now = new Date(), items = [], forecast = null, busyBlocks = [], activeStart = 9, activeEnd = 21, doneTodayMinutes = 0, capMinutes = DEFAULT_CAP_MINUTES, capFactor = 1, hourBonus = null, blockMinutes = 50 }) {
  const cap = clamp(Math.round(capMinutes * capFactor), 0, MAX_CAP_MINUTES);
  const empty = (reason) => ({ blocks: [], unplaced: [], plannedMinutes: 0, capMinutes: cap, reason });
  let remaining = Math.round(cap - doneTodayMinutes);
  if (remaining < MIN_BLOCK_MINUTES) return empty("goal-met");
  if (items.length === 0) return empty("nothing-to-plan");

  const dayStart = hoursToMs(now, activeStart);
  const dayEnd = hoursToMs(now, Math.min(activeEnd, 24));
  const earliest = Math.max(dayStart, Math.ceil((now.getTime() + 5 * MIN) / (STEP_MINUTES * MIN)) * STEP_MINUTES * MIN);
  const free = freeIntervals(earliest, dayEnd, busyBlocks);
  if (free.reduce((n, [a, b]) => n + (b - a) / MIN, 0) < MIN_BLOCK_MINUTES) return empty("no-time");

  // Work -> chunks of about a usual session.
  const chunks = [];
  for (const item of items) {
    const n = clamp(Math.round(item.minutes / blockMinutes), 1, MAX_CHUNKS_PER_ITEM);
    const size = clamp(round5(item.minutes / n), MIN_BLOCK_MINUTES, MAX_BLOCK_MINUTES);
    for (let i = 0; i < n; i++) chunks.push({ item, minutes: size, parts: n });
  }
  // Hard work claims the best hours first; light work takes what's left.
  const order = [...chunks.filter((c) => c.item.deep), ...chunks.filter((c) => !c.item.deep)];

  const placed = []; // { start, end, chunk }
  const unplaced = [];
  const breakMs = BREAK_MINUTES * MIN;
  const fits = (start, end) =>
    free.some(([a, b]) => start >= a && end <= b) && placed.every((p) => end + breakMs <= p.start || start >= p.end + breakMs);
  const peak = forecast?.state === "ready" ? forecast.peak : null;
  const dip = forecast?.state === "ready" ? forecast.dip : null;
  const hourOf = (ms) => new Date(ms).getHours() + new Date(ms).getMinutes() / 60;

  for (const chunk of order) {
    if (placed.length >= MAX_BLOCKS || remaining < MIN_BLOCK_MINUTES) {
      unplaced.push(chunk);
      continue;
    }
    const len = Math.min(chunk.minutes, remaining);
    if (len < MIN_BLOCK_MINUTES) {
      unplaced.push(chunk);
      continue;
    }
    const lenMs = len * MIN;
    let best = null;
    for (const [a, b] of free) {
      for (let t = Math.ceil(a / (STEP_MINUTES * MIN)) * STEP_MINUTES * MIN; t + lenMs <= b; t += STEP_MINUTES * MIN) {
        if (!fits(t, t + lenMs)) continue;
        let score;
        // Hours the person has actually followed through in get a small nudge.
        if (chunk.item.deep) score = blockScore(forecast, t, t + lenMs) + (hourBonus ? hourBonus(hourOf(t + lenMs / 2)) : 0);
        else {
          // Light work: the dip first, then simply the earliest.
          const inDip = dip && hourOf(t) >= dip.start && hourOf(t + lenMs) <= dip.end;
          score = inDip ? 1 : 0;
        }
        // Higher score wins; the earlier start wins a tie (the loop runs
        // forward in time, so only a strictly better score replaces it).
        if (!best || score > best.score + 1e-9) best = { t, score };
        else if (!chunk.item.deep && best.score === 0 && score === 0) continue;
      }
    }
    if (!best) {
      unplaced.push(chunk);
      continue;
    }
    placed.push({ start: best.t, end: best.t + lenMs, chunk });
    remaining -= len;
  }

  placed.sort((x, y) => x.start - y.start);
  // "part 1 of 2" counted in time order, not in the order they were placed.
  const seen = new Map();
  for (const p of placed) {
    const k = p.chunk.item.key;
    seen.set(k, (seen.get(k) || 0) + 1);
    p.part = seen.get(k);
  }
  const blocks = placed.map((p, i) => {
    const mid = hourOf(p.start + (p.end - p.start) / 2);
    let reason = p.chunk.item.reason;
    if (p.chunk.parts > 1) reason += `, part ${p.part} of ${p.chunk.parts}`;
    if (peak && mid >= peak.start && mid <= peak.end) reason += ", in your peak window";
    else if (dip && !p.chunk.item.deep && mid >= dip.start && mid <= dip.end) reason += ", light work for your dip";
    return {
      id: `b${i + 1}`,
      start: new Date(p.start).toISOString(),
      end: new Date(p.end).toISOString(),
      minutes: Math.round((p.end - p.start) / MIN),
      title: p.chunk.item.title,
      kind: p.chunk.item.deep ? "deep" : "light",
      task_id: p.chunk.item.taskId,
      tag_id: p.chunk.item.tagId,
      reason,
    };
  });
  return {
    blocks,
    unplaced: unplaced.map((c) => ({ title: c.item.title, minutes: c.minutes })),
    plannedMinutes: blocks.reduce((n, b) => n + b.minutes, 0),
    capMinutes: cap,
    reason: blocks.length ? null : "no-time",
  };
}

// ---- how the day went -------------------------------------------------

/**
 * "done", "now", "next" (still ahead) or "missed" for a block.
 * A block is done when about 60% of its length was logged in or just around it.
 */
export function blockStatus(block, sessions, now = new Date()) {
  const start = new Date(block.start).getTime();
  const end = new Date(block.end).getTime();
  const from = start - 10 * MIN;
  const to = end + 15 * MIN;
  let minutes = 0;
  for (const s of sessions) {
    const a = new Date(s.started_at).getTime();
    const b = new Date(s.ended_at || now).getTime();
    const overlap = Math.min(b, to) - Math.max(a, from);
    if (overlap > 0) minutes += overlap / MIN;
  }
  if (minutes >= 0.6 * block.minutes) return "done";
  const t = now.getTime();
  if (t >= start && t < end) return "now";
  if (t < start) return "next";
  return "missed";
}

// ---- learning from how past plans went --------------------------------

/**
 * How well the person followed their past plans. Only locked plans count
 * (the ones they committed to), and only blocks that are over.
 * @param pastPlans  [{ date, blocks, locked_at }] from GET /plans
 * @returns {{ total, done, rate, byHour, weekByHour }} (rate null with no blocks)
 *   byHour/weekByHour: Map of start hour -> { done, total }
 */
export function followThrough(pastPlans, sessions, now = new Date()) {
  const byHour = new Map();
  const weekByHour = new Map();
  let total = 0;
  let done = 0;
  const weekAgo = now.getTime() - 7 * 86400000;
  const bump = (map, hour, ok) => {
    const e = map.get(hour) || { done: 0, total: 0 };
    e.total += 1;
    if (ok) e.done += 1;
    map.set(hour, e);
  };
  for (const plan of pastPlans) {
    if (!plan.locked_at) continue;
    for (const b of plan.blocks || []) {
      if (new Date(b.end) > now) continue;
      const ok = blockStatus(b, sessions, now) === "done";
      const hour = new Date(b.start).getHours();
      total += 1;
      if (ok) done += 1;
      bump(byHour, hour, ok);
      if (new Date(b.start).getTime() >= weekAgo) bump(weekByHour, hour, ok);
    }
  }
  return { total, done, rate: total ? done / total : null, byHour, weekByHour };
}

// The day's size follows how much they really finish: a person who completes
// nearly everything is asked for a little more, one who finishes under half, less.
export function capFactorFor(stats) {
  if (!stats || stats.total < MIN_BLOCKS_TO_LEARN) return 1;
  if (stats.rate >= 0.85) return 1.1;
  if (stats.rate >= 0.6) return 1;
  if (stats.rate >= 0.4) return 0.85;
  return 0.7;
}

// A small score bonus for hours they tend to follow through in (and a
// penalty for hours they tend to skip); bounded so the forecast still leads.
export function hourBonusFor(stats) {
  if (!stats || stats.total < MIN_BLOCKS_TO_LEARN) return null;
  return (hour) => {
    const e = stats.byHour.get(Math.floor(hour));
    if (!e || e.total < 3) return 0;
    return clamp((e.done / e.total - stats.rate) * 0.15, -0.05, 0.05);
  };
}

const hourName = (h) => `${h % 12 || 12} ${h >= 12 ? "PM" : "AM"}`;

// One sentence about what the plans have shown, or null.
export function planInsight(stats) {
  if (!stats || stats.total < MIN_BLOCKS_TO_LEARN) return null;
  let worst = null;
  for (const [hour, e] of stats.weekByHour) {
    const missed = e.total - e.done;
    if (missed >= 2 && e.done / e.total <= 0.34 && (!worst || missed > worst.missed)) worst = { hour, missed };
  }
  if (worst) return `You've missed the ${hourName(worst.hour)} block ${worst.missed} times this week. Try an earlier slot.`;
  const pct = Math.round(stats.rate * 100);
  if (stats.rate >= 0.85) return `You finished ${pct}% of your planned blocks lately, so today's plan asks for a little more.`;
  if (stats.rate < 0.6) return `You finished ${pct}% of your planned blocks lately, so today's plan is lighter.`;
  return null;
}

// "3 of 4 blocks done" and the minutes behind it.
export function planSummary(blocks, sessions, now = new Date()) {
  const statuses = blocks.map((b) => blockStatus(b, sessions, now));
  const done = statuses.filter((s) => s === "done").length;
  return { done, total: blocks.length, missed: statuses.filter((s) => s === "missed").length, statuses };
}
