// COPY of frontend/src - do not edit here. See backend/scripts/sync-brain.mjs.
// How the brain learns by trial and error (HANDOVER "Learning from day one").
// Pure, and shared with the server like brainPlan.js. Three things are learned,
// all by keeping the odds of each option and letting old results fade. Message
// times also try what's uncertain now and then (Thompson sampling); hours don't.
//
//   when blocks get done     -> where the next blocks go
//   when to remind           -> before a block, on time, or a little after
//   when to suggest one more -> how long after a session
//
// Early results count little (PRIOR), and a day on which nothing happened at
// all counts as one miss, not as one per block: being ill says nothing about
// mornings. Tests: test/brain-learn.test.js.

const DAY_MS = 86400000;
const MIN = 60000;
const HALF_LIFE_DAYS = 45; // messages: few of them
const BLOCK_HALF_LIFE_DAYS = 21;
// What is believed at the start is worth this many results.
const PRIOR = 4;
const HOUR_SPREAD = 1.25; // results at 10 say something about 11, little about 14
const OTHER_KIND_OF_DAY = 0.5; // weekday results on a weekend, and back

// Minutes from a block's start to remind at, and from a session's end to
// suggest one more. `held`: said nothing on purpose, to compare with.
export const REMIND_AT = [-10, 0, 10];
export const SUGGEST_AFTER = [5, 15, 30];
export const HOLD_BACK = 0.2;
// It worked if work began by then.
const BLOCK_ANSWER = [-15, 30];
const MORE_ANSWER = 90;

// Claims need this many results; below, it says how many there are.
export const MIN_BLOCKS_TO_SAY = 12;
export const MIN_MESSAGES_TO_SAY = 12;
// From here on, the learned odds must beat the simple rule or are set aside.
export const MIN_BLOCKS_TO_JUDGE = 40;

const weekend = (d) => d === 0 || d === 6;
const fade = (at, now, half) => 0.5 ** (Math.max(0, now - new Date(at)) / DAY_MS / half);

// ---------------------------------------------------------------------
// Chance
// ---------------------------------------------------------------------
/** The same numbers for the same words, so a day's plan doesn't jump about. */
export function seeded(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return () => {
    h = (h + 0x6d2b79f5) >>> 0;
    let t = Math.imul(h ^ (h >>> 15), h | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gamma(k, rand) {
  if (k < 1) return gamma(k + 1, rand) * Math.max(rand(), 1e-12) ** (1 / k);
  const d = k - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  for (;;) {
    const z = Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand());
    const v = (1 + c * z) ** 3;
    if (v > 0 && Math.log(1 - rand()) < 0.5 * z * z + d - d * v + d * Math.log(v)) return d * v;
  }
}
/** One draw of how likely something might really be, given a and b. */
export function drawBeta(a, b, rand) {
  const x = gamma(a, rand);
  return x / (x + gamma(b, rand));
}

// ---------------------------------------------------------------------
// Blocks
// ---------------------------------------------------------------------
// Work this close to a block's time is work at that time.
const AROUND = 30;

/** Was there work at a block's own time? 1 yes, 0.5 some, 0 none. On anything:
 *  this is about the hour, not about the tag. spans: [[from, to]] in ms. */
export function workedAt(start, minutes, spans) {
  const from = start - AROUND * MIN;
  const to = start + (minutes + AROUND) * MIN;
  let sum = 0;
  for (const [a, b] of spans) sum += Math.max(0, Math.min(b, to) - Math.max(a, from));
  return sum >= minutes * 0.6 * MIN ? 1 : sum >= Math.min(10, minutes / 2) * MIN ? 0.5 : 0;
}

// events: brain_events rows. since: what came before was set aside ("That's not
// right"). sessions: judge by what was logged at the block's own time. `status`
// can't tell: it says whether the planned work got done at all that day, so a
// session at 8 would speak for a block at 10. Such a block is left out: its hour
// was never tried. -> [{ at, hour, weekday, y, w }], oldest first
export function blockResults(events, since = null, sessions = null) {
  const spans = sessions?.filter((s) => s.ended_at).map((s) => [new Date(s.started_at).getTime(), new Date(s.ended_at).getTime()]);
  const rows = events
    .filter((e) => e.kind === "block" && (!since || new Date(e.at) > new Date(since)))
    .map((e) => {
      const told = e.data.status === "done" ? 1 : e.data.status === "part" ? 0.5 : 0;
      let y = told;
      if (spans) {
        y = workedAt(new Date(e.key).getTime(), e.data.minutes || 45, spans);
        if (y === 0 && told > 0) return null;
      }
      return { at: e.key, day: e.day, hour: e.data.hour + (e.data.minutes || 0) / 120, weekday: e.data.weekday, y, w: 1 };
    })
    .filter(Boolean)
    .sort((a, b) => new Date(a.at) - new Date(b.at));
  const days = new Map();
  for (const r of rows) days.set(r.day, [...(days.get(r.day) || []), r]);
  for (const list of days.values()) if (list.every((r) => r.y === 0)) for (const r of list) r.w = 1 / list.length;
  return rows;
}

// Before anything is known: hours with more past work, better odds.
const startingOdds = (usual) => 0.25 + 0.5 * usual;

/** The odds of a block at each hour of a weekday: [{ a, b, mean, n }]. */
export function hourOdds(results, usualHours, weekday, now) {
  return usualHours.map((usual, h) => {
    const p = startingOdds(usual);
    let a = PRIOR * p;
    let b = PRIOR * (1 - p);
    let n = 0;
    for (const r of results) {
      const far = Math.abs(r.hour - (h + 0.5));
      if (far > 4) continue;
      const w = r.w * fade(r.at, now, BLOCK_HALF_LIFE_DAYS) * Math.exp(-0.5 * (far / HOUR_SPREAD) ** 2) * (weekend(r.weekday) === weekend(weekday) ? 1 : OTHER_KIND_OF_DAY);
      a += w * r.y;
      b += w * (1 - r.y);
      n += w;
    }
    return { a, b, mean: a / (a + b), n };
  });
}

/** Replays every block with only what was known before it: how far off were the
 *  learned odds, and the usual hours? Lower is better. The usual hours are first
 *  brought to the same overall level: that some blocks fail everywhere is no
 *  credit to having learned which hours do. */
export function judgeOdds(results, usualHours) {
  let learned = 0;
  let simple = 0;
  let W = 0;
  let gap = 0;
  results.forEach((r, i) => {
    const h = Math.min(23, Math.max(0, Math.floor(r.hour)));
    const p = hourOdds(results.slice(0, i).filter((x) => x.at < r.at), usualHours, r.weekday, new Date(r.at))[h].mean;
    const q = startingOdds(usualHours[h]);
    learned += r.w * (p - r.y) ** 2;
    simple += r.w * (Math.min(1, Math.max(0, q + gap / (W + PRIOR))) - r.y) ** 2;
    gap += r.w * (r.y - q);
    W += r.w;
  });
  return { n: results.length, learned: W ? learned / W : 0, simple: W ? simple / W : 0 };
}

/**
 * What placeBlocks should take each hour to be worth today, 0 to 1: the odds as
 * they stand. It used to draw them at random now and then, to try hours it knew
 * little about. On the owner's own weeks that picked worse hours than no learning
 * at all (scripts/stress-brain.mjs, HANDOVER "Stress test"), and days differ enough
 * by themselves. If the learning has had time and is worse than the usual hours,
 * the usual hours it is.
 */
export function hourWorth({ results, usualHours, weekday, now }) {
  if (results.length === 0) return usualHours;
  if (results.length >= MIN_BLOCKS_TO_JUDGE) {
    const j = judgeOdds(results.slice(-120), usualHours);
    if (j.learned > j.simple) return usualHours;
  }
  // An hour nobody ever works stays out.
  const worth = hourOdds(results, usualHours, weekday, now).map((o, h) => o.mean * (usualHours[h] < 0.05 ? 0.3 : 1));
  const top = Math.max(...worth);
  return worth.map((v) => v / top);
}

/** "Plan fewer afternoon sessions" (the Week map's button): hours is "12-17", or
 *  "22-5" past midnight. Those hours are worth nothing then, but still get used on
 *  a day with no other room. The others are worth at least a little, or someone
 *  who only ever worked at three times of day would see nothing change. */
const STAND_IN = 0.25;
export function avoidHours(weights, hours) {
  const m = /^(\d{1,2})-(\d{1,2})$/.exec(hours || "");
  if (!m) return weights;
  const [from, to] = [Number(m[1]), Number(m[2])];
  return weights.map((w, h) => ((from < to ? h >= from && h < to : h >= from || h < to) ? 0 : Math.max(w, STAND_IN)));
}

// ---------------------------------------------------------------------
// Messages
// ---------------------------------------------------------------------
/** type "block" or "more" -> [{ option, y, w }]; option is minutes or "held".
 *  Counted from when the choice was made, sent or not: someone who had already
 *  started when a late reminder was due is a result too. */
export function messageResults(events, sessions, type, now, since = null) {
  const starts = sessions.map((s) => new Date(s.started_at).getTime());
  const out = [];
  for (const e of events) {
    if (e.kind !== "message" || e.data.type !== type || (since && new Date(e.at) <= new Date(since))) continue;
    const t = new Date(e.key.slice(e.key.indexOf(":") + 1)).getTime();
    const [from, to] = type === "block" ? BLOCK_ANSWER.map((m) => t + m * MIN) : [t + 1, t + MORE_ANSWER * MIN];
    if (now.getTime() < to) continue; // too early to tell
    out.push({ option: e.data.held ? "held" : (e.data.offset ?? 0), y: starts.some((s) => s >= from && s <= to) ? 1 : 0, w: fade(e.at, now, HALF_LIFE_DAYS) });
  }
  return out;
}

const tally = (results, option) => {
  const mine = results.filter((r) => r.option === option);
  return { n: mine.length, yes: mine.reduce((a, r) => a + r.y, 0), W: mine.reduce((a, r) => a + r.w, 0), Y: mine.reduce((a, r) => a + r.w * r.y, 0) };
};

/** Which option to use this time: "held" one time in five, else a draw. */
export function chooseOption(results, options, rand) {
  if (rand() < HOLD_BACK) return "held";
  const sent = results.filter((r) => r.option !== "held");
  const W = sent.reduce((a, r) => a + r.w, 0);
  // All options start out equally good: as good as messages are overall.
  const mean = (1 + sent.reduce((a, r) => a + r.w * r.y, 0)) / (2 + W);
  let best = null;
  for (const option of options) {
    const t = tally(results, option);
    const v = drawBeta(2 * mean + t.Y, 2 * (1 - mean) + t.W - t.Y, rand);
    if (!best || v > best.v) best = { option, v };
  }
  return best.option;
}

// ---------------------------------------------------------------------
// In words' reach
// ---------------------------------------------------------------------
// Best and worst of several always differ, luck alone sees to that. So a
// difference is only told when shuffling the results almost never makes one as
// big. Starting guesses play no part: this is about what really happened.
const SHUFFLES = 200;
const LUCK_ALLOWED = 0.02; // looked at again every day, hence strict

// groups: [{ key, items: [[index into ys, weight]] }]
export function clearDifference(groups, ys, seedText) {
  if (groups.length < 2) return null;
  const rates = (y) => groups.map((g) => {
    let sum = 0;
    let W = 0;
    for (const [i, w] of g.items) {
      sum += w * y[i];
      W += w;
    }
    // One result's worth of the average, so a group of two can't be the best.
    return (sum + avg) / (W + 1);
  });
  const avg = ys.reduce((a, b) => a + b, 0) / ys.length;
  const real = rates(ys);
  const spread = (r) => Math.max(...r) - Math.min(...r);
  const seen = spread(real);
  if (seen < 0.15) return null;
  const rand = seeded(seedText);
  const y = [...ys];
  let asBig = 0;
  for (let k = 0; k < SHUFFLES; k++) {
    for (let i = y.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [y[i], y[j]] = [y[j], y[i]];
    }
    if (spread(rates(y)) >= seen - 1e-9 && ++asBig > SHUFFLES * LUCK_ALLOWED) return null;
  }
  const pick = (v) => ({ key: groups[real.indexOf(v)].key, rate: v });
  return { best: pick(Math.max(...real)), worst: pick(Math.min(...real)) };
}

/** What there is to say so far, for "What I've learned". Every part has `n`, and
 *  its finding only once there's enough. */
export function whatLearned({ results, usualHours, now, reminders, more, startHour = 0, endHour = 24 }) {
  const blocks = { n: results.length, need: MIN_BLOCKS_TO_SAY, best: null, worst: null, done: results.filter((r) => r.y === 1).length };
  if (results.length >= MIN_BLOCKS_TO_SAY) {
    const groups = [];
    for (let h = startHour; h < endHour; h++) {
      const items = results.map((r, i) => [i, r.w * fade(r.at, now, BLOCK_HALF_LIFE_DAYS) * Math.exp(-0.5 * ((r.hour - h - 0.5) / HOUR_SPREAD) ** 2)]).filter(([, w]) => w > 0.01);
      // Only hours that have really been tried.
      if (items.reduce((t, [, w]) => t + w, 0) >= 1.5) groups.push({ key: h, items });
    }
    const d = clearDifference(groups, results.map((r) => r.y), "hours");
    if (d) {
      blocks.best = { hour: d.best.key, mean: d.best.rate };
      blocks.worst = { hour: d.worst.key, mean: d.worst.rate };
    }
  }
  if (results.length >= MIN_BLOCKS_TO_JUDGE) blocks.check = judgeOdds(results.slice(-120), usualHours);
  const say = (list, options) => {
    const sent = list.filter((r) => r.option !== "held");
    const held = tally(list, "held");
    const out = { n: list.length, need: MIN_MESSAGES_TO_SAY, sent: { n: sent.length, yes: sent.reduce((a, r) => a + r.y, 0) }, held: { n: held.n, yes: held.yes }, best: null };
    if (list.length >= MIN_MESSAGES_TO_SAY) {
      const groups = options.map((key) => ({ key, items: sent.flatMap((r, i) => (r.option === key ? [[i, r.w]] : [])) })).filter((g) => g.items.length >= 3);
      const d = clearDifference(groups, sent.map((r) => r.y), "timing");
      if (d) {
        const t = tally(sent, d.best.key);
        out.best = { option: d.best.key, n: t.n, yes: t.yes };
      }
    }
    return out;
  };
  return { blocks, reminders: say(reminders, REMIND_AT), more: say(more, SUGGEST_AFTER) };
}
