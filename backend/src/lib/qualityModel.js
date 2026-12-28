// The two fitted per-user models behind FocusDial's suggestions. Both are
// small weighted logistic regressions over the same handful of readable
// features, trained only on that one person's own sessions:
//
//   quality    P(a session started now is a good one). Learned from focus
//              ratings, plus (since "Adaptive learning", Dec 2026) the
//              free signal every timer session carries: did you finish the
//              length you planned, or stop well short? Feeds Next up's
//              predictedQuality factor (frontend priorityEngine.js).
//   completion P(you finish a session of N planned minutes started now).
//              Feeds "today looks like a 25-minute day" (frontend
//              learning.js suggestLengthToday).
//
// What changed in quality-2 (see HANDOVER "Adaptive learning"):
// - Local time. Training used to read hours with Date#getHours() on the
//   server, which runs in UTC on Render, while the app predicts with the
//   phone's local hour. Every user's "9am" was learned at the wrong hour
//   (by 1h in Lagos, 5-8h in the Americas), and days were split at UTC
//   midnight. Everything now goes through the user's time zone.
// - Weighted samples. A rating counts 1; a finished-or-abandoned planned
//   session counts IMPLICIT_LABEL_WEIGHT; and every sample fades with age
//   (RECENCY_HALF_LIFE_DAYS), so the model follows the person as they
//   change instead of averaging over who they used to be.
// - A prior instead of a cliff. The old model refused to exist below 40
//   ratings, then appeared fully confident. Now the L2 penalty is a
//   Gaussian prior centred on "no effect" (predict the person's base
//   rate), so a model is fit from MIN_EFFECTIVE_LABELS on and its
//   weights grow only as the evidence does. `confidence` travels with the
//   model and the frontend blends the prediction toward neutral by it.
//
// The frontend half (frontend/src/learning.js) MUST build the same feature
// vectors in the same order. frontend/test/learning.test.js imports this
// file and checks that, so a drift fails a test instead of silently
// misscoring forever.

// What changed in quality-3 / completion-2 ("A brain that checks itself"):
// - Each outcome now has several contestants (lib/modelContest.js); `kind`
//   says which one predicts best on sessions it hadn't seen, and `check`
//   how it did. `kind: "usual"` means nothing beats the person's usual rate,
//   and the app then makes no claim about better hours or lengths.
// - The quality model learns from the length a session was *planned* for, not
//   how long it ran. A session stopped early is short because it went badly,
//   so learning from the real length taught "short sessions go badly", while
//   the app only ever knows the planned length when it asks.

import { shiftToLocal, localDateISO } from "./time.js";
import { fitAll, runContest, predict } from "./modelContest.js";

export { sigmoid, trainLogisticRegression, predict, predictKind, groupKeys, PRIOR_STRENGTH } from "./modelContest.js";

export const QUALITY_MODEL_VERSION = "quality-3";
export const COMPLETION_MODEL_VERSION = "completion-2";
// A session's length when nothing says otherwise.
export const DEFAULT_SESSION_MINUTES = 30;

export const QUALITY_FEATURES = [
  "bias",
  "hour_sin",
  "hour_cos",
  "is_weekend",
  "session_minutes",
  "has_task",
  "minutes_logged_today_before",
  "hours_since_last_session",
  "is_deep_work",
];
// Kept for anything still importing the old name.
export const FEATURE_NAMES = QUALITY_FEATURES;

export const COMPLETION_FEATURES = [
  "bias",
  "hour_sin",
  "hour_cos",
  "is_weekend",
  "log_planned_minutes",
  "has_task",
  "minutes_logged_today_before",
  "hours_since_last_session",
  "is_deep_work",
];

// Same fixed threshold as DEEP_WORK_MIN_MEDIAN_MINUTES in the frontend's
// priorityWeights.js (classifyTagType): a tag whose median session is at
// least this long is deep work.
export const DEEP_WORK_MIN_MEDIAN_MINUTES = 25;

// Sample weighting.
export const RECENCY_HALF_LIFE_DAYS = 30;
// The contest forgets faster than the models: after a new job or timetable a
// model spends weeks being wrong before it catches up, and that shouldn't
// count against it for long once it has.
export const CHECK_HALF_LIFE_DAYS = 14;
// The `recent` contestant's memory (RECENCY_HALF_LIFE_DAYS for the others).
export const SHORT_MEMORY_DAYS = 10;
export const IMPLICIT_LABEL_WEIGHT = 0.4;
// Implicit labels from planned length: at least this share of the plan
// counts as finished; below STOPPED_EARLY_FRACTION as stopped early. In
// between says little either way and is left out.
// A session the distraction card had to interrupt this many times (with no
// rating to say otherwise) counts as a distracted one. Once is a slip; twice
// is a pattern. Only ever evidence of a bad session: zero says nothing,
// because the feature is opt-in and off for most sessions.
export const PULLED_AWAY_BAD = 2;
export const FINISHED_FRACTION = 0.9;
export const STOPPED_EARLY_FRACTION = 0.6;

// Gates. Effective labels = the sum of sample weights.
export const MIN_EFFECTIVE_LABELS = 15;
export const MIN_COMPLETION_SESSIONS = 12;
// Kept for anything still importing the old name.
export const MIN_LABELED_SESSIONS = MIN_EFFECTIVE_LABELS;
export const MIN_MINORITY_CLASS_FRACTION = 0.1;
// confidence = n / (n + CONFIDENCE_HALF): 0.5 at 25 effective labels.
export const CONFIDENCE_HALF = 25;

const DAY_MS = 24 * 60 * 60 * 1000;

export function localParts(date, tz) {
  const local = shiftToLocal(new Date(date), tz);
  return {
    hour: local.getUTCHours() + local.getUTCMinutes() / 60,
    weekday: local.getUTCDay(),
    dayKey: localDateISO(local),
  };
}

function minutesBetween(a, b) {
  return (new Date(b).getTime() - new Date(a).getTime()) / 60000;
}

// ---------------------------------------------------------------------
// Feature vectors (mirrored in frontend/src/learning.js)
// ---------------------------------------------------------------------
function timeFeatures(hour, weekday) {
  const angle = (hour / 24) * 2 * Math.PI;
  return [Math.sin(angle), Math.cos(angle), weekday === 0 || weekday === 6 ? 1 : 0];
}

// ctx: { minutesLoggedTodayBefore, hoursSinceLastSession }
export function qualityVector({ hour, weekday, sessionMinutes, hasTask, ctx, deepWork }) {
  return [
    1,
    ...timeFeatures(hour, weekday),
    sessionMinutes,
    hasTask ? 1 : 0,
    ctx.minutesLoggedTodayBefore,
    Math.min(ctx.hoursSinceLastSession, 24),
    deepWork ? 1 : 0,
  ];
}

export function completionVector({ hour, weekday, plannedMinutes, hasTask, ctx, deepWork }) {
  return [
    1,
    ...timeFeatures(hour, weekday),
    Math.log(Math.max(1, plannedMinutes)),
    hasTask ? 1 : 0,
    ctx.minutesLoggedTodayBefore,
    Math.min(ctx.hoursSinceLastSession, 24),
    deepWork ? 1 : 0,
  ];
}

// Per-tag median session length (all sessions, not just labeled ones,
// for a steadier median), for the deep-work flag.
// Shorter than this is a false start or a test of the timer, not a session: it
// says nothing about focus, and a pile of them makes every length look short.
// Mirrored in frontend/src/learning.js.
export const REAL_SESSION_MINUTES = 5;
const isReal = (s) => s.ended_at && minutesBetween(s.started_at, s.ended_at) >= REAL_SESSION_MINUTES;

export function buildTagStats(sessions) {
  const byTag = new Map();
  for (const s of sessions) {
    if (!s.tag_id || !isReal(s)) continue;
    if (!byTag.has(s.tag_id)) byTag.set(s.tag_id, []);
    byTag.get(s.tag_id).push(minutesBetween(s.started_at, s.ended_at));
  }
  const stats = new Map();
  for (const [tagId, durations] of byTag) {
    const sorted = [...durations].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    const median = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
    stats.set(tagId, { medianMinutes: median });
  }
  return stats;
}

export function isDeepWork(tagId, tagStats) {
  const m = tagId ? tagStats.get(tagId)?.medianMinutes : null;
  return m != null && m >= DEEP_WORK_MIN_MEDIAN_MINUTES;
}

// For each session: minutes already logged that *local* day before it
// started, and hours since the previous session ended. Needs the full
// chronological list, labeled or not.
export function buildContexts(sessions, tz) {
  const sorted = [...sessions].sort((a, b) => new Date(a.started_at) - new Date(b.started_at));
  const byId = new Map();
  const dayTotals = new Map();
  let lastEnd = null;
  for (const s of sorted) {
    const started = new Date(s.started_at);
    const { dayKey } = localParts(started, tz);
    const minutesLoggedTodayBefore = dayTotals.get(dayKey) || 0;
    const hoursSinceLastSession = lastEnd ? Math.max(0, (started.getTime() - lastEnd.getTime()) / 3600000) : 24;
    byId.set(s.id, { minutesLoggedTodayBefore, hoursSinceLastSession });
    dayTotals.set(dayKey, minutesLoggedTodayBefore + minutesBetween(s.started_at, s.ended_at));
    if (!lastEnd || new Date(s.ended_at) > lastEnd) lastEnd = new Date(s.ended_at);
  }
  return byId;
}

export function recencyWeight(startedAt, now, halfLifeDays = RECENCY_HALF_LIFE_DAYS) {
  const ageDays = Math.max(0, (now.getTime() - new Date(startedAt).getTime()) / DAY_MS);
  return Math.pow(0.5, ageDays / halfLifeDays);
}

// Is the planned length a target for this person, or a rough number they stop
// near, before or after? Someone who hardly ever reaches it isn't failing 19
// times in 20; they use it differently. Then stopping early says nothing about
// focus, and nobody needs a guess about finishing. Judged on their newest
// planned sessions. Mirrored in frontend/src/profile.js.
export const TARGET_LOOKBACK = 60;
export const TARGET_MIN_SESSIONS = 12;
export const TARGET_MIN_SHARE = 0.4;
export function lengthIsTarget(sessions) {
  const planned = sessions
    .filter((s) => isReal(s) && s.source === "timer" && s.planned_minutes > 0)
    .sort((a, b) => new Date(b.started_at) - new Date(a.started_at))
    .slice(0, TARGET_LOOKBACK);
  if (planned.length < TARGET_MIN_SESSIONS) return false;
  return planned.filter((s) => minutesBetween(s.started_at, s.ended_at) >= s.planned_minutes * FINISHED_FRACTION).length / planned.length >= TARGET_MIN_SHARE;
}

// What a session says about focus quality, or null if nothing. targeted: the
// person treats the planned length as a target (lengthIsTarget).
export function qualityLabel(s, targeted = true) {
  if (s.quality === "focused" || s.quality === "great") return { y: 1, w: 1, kind: "rating" };
  if (s.quality === "neutral" || s.quality === "distracted") return { y: 0, w: 1, kind: "rating" };
  // Before the planned-length check: finishing the clock while being pulled
  // away twice is still a distracted session.
  if (s.pulled_away >= PULLED_AWAY_BAD) return { y: 0, w: IMPLICIT_LABEL_WEIGHT, kind: "pulled-away" };
  if (targeted && s.source === "timer" && s.planned_minutes > 0 && s.ended_at) {
    const ratio = minutesBetween(s.started_at, s.ended_at) / s.planned_minutes;
    if (ratio >= FINISHED_FRACTION) return { y: 1, w: IMPLICIT_LABEL_WEIGHT, kind: "finished" };
    if (ratio < STOPPED_EARLY_FRACTION) return { y: 0, w: IMPLICIT_LABEL_WEIGHT, kind: "stopped-early" };
  }
  return null;
}

// ---------------------------------------------------------------------
// Training
// ---------------------------------------------------------------------
function median(values) {
  if (values.length === 0) return null;
  const v = [...values].sort((a, b) => a - b);
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

// The length to expect from a session that is about to start.
export function expectedMinutes({ plannedMinutes, tagMedian, overallMedian }) {
  return plannedMinutes || tagMedian || overallMedian || DEFAULT_SESSION_MINUTES;
}

// items: one per session with a known outcome, oldest first:
//   { s, y, w, shown, hour, weekday, ctx }
// vectorFor(item, { minutes, deepWork }) builds the features.
function fitModel(items, { version, featureNames, minEffective, vectorFor, logMinutes, now, previousKind }) {
  const weight = (it, at, halfLife) => it.w * recencyWeight(it.s.started_at, at, halfLife);
  const W = items.reduce((a, it) => a + weight(it, now), 0);
  if (items.length === 0 || W < minEffective) return null;
  const positive = items.reduce((a, it) => a + weight(it, now) * it.y, 0) / W;
  if (Math.min(positive, 1 - positive) < MIN_MINORITY_CLASS_FRACTION) return null;

  // Rows for sessions whose length is known (training)...
  const trainRows = (list, tagStats, at) =>
    list.map((it) => ({
      x: vectorFor(it, {
        minutes: it.s.planned_minutes > 0 ? it.s.planned_minutes : minutesBetween(it.s.started_at, it.s.ended_at),
        deepWork: isDeepWork(it.s.tag_id, tagStats),
      }),
      y: it.y,
      w: weight(it, at),
      wRecent: Math.max(1e-6, weight(it, at, SHORT_MEMORY_DAYS)),
      tagId: it.s.tag_id,
    }));
  // ...and for sessions seen only as they start (the contest's test).
  const testRows = (list, tagStats, overallMedian) =>
    list.map((it) => ({
      x: vectorFor(it, {
        minutes: expectedMinutes({ plannedMinutes: it.s.planned_minutes, tagMedian: tagStats.get(it.s.tag_id)?.medianMinutes, overallMedian }),
        deepWork: isDeepWork(it.s.tag_id, tagStats),
      }),
      tagId: it.s.tag_id,
    }));

  const { kind, check } = runContest(items, {
    logMinutes,
    previousKind,
    weightOf: (it) => recencyWeight(it.s.started_at, now, CHECK_HALF_LIFE_DAYS),
    rowsFor(trainItems, testItems) {
      const at = new Date(testItems[0].s.started_at);
      const past = trainItems.map((it) => it.s);
      const tagStats = buildTagStats(past);
      const overall = median(past.map((s) => minutesBetween(s.started_at, s.ended_at)));
      return { train: trainRows(trainItems, tagStats, at), test: testRows(testItems, tagStats, overall) };
    },
  });

  const effectiveN = Math.round(W * 10) / 10;
  return {
    version,
    featureNames,
    kind,
    check,
    ...fitAll(trainRows(items, items.tagStats, now), { logMinutes }),
    trainedOn: items.length,
    effectiveN,
    confidence: Math.round((W / (W + CONFIDENCE_HALF)) * 1000) / 1000,
  };
}

// Finished sessions with an outcome according to labelOf(s) -> { y, w,
// shown } | null, oldest first, with everything the features need.
function buildItems(sessions, tz, labelOf) {
  const done = sessions.filter((s) => s.ended_at).sort((a, b) => new Date(a.started_at) - new Date(b.started_at));
  const contexts = buildContexts(done, tz);
  const items = [];
  for (const s of done) {
    if (!isReal(s)) continue;
    const label = labelOf(s);
    if (!label) continue;
    const { hour, weekday } = localParts(s.started_at, tz);
    items.push({ s, ...label, hour, weekday, ctx: contexts.get(s.id) });
  }
  // Tag medians come from every finished session, with an outcome or not.
  items.tagStats = buildTagStats(done);
  return items;
}

export function trainQualityModel(sessions, { tz = null, now = new Date(), previousKind = null } = {}) {
  const targeted = lengthIsTarget(sessions);
  const items = buildItems(sessions, tz, (s) => {
    const label = qualityLabel(s, targeted);
    return label && { ...label, shown: label.kind === "rating" };
  });
  const model = fitModel(items, {
    version: QUALITY_MODEL_VERSION,
    featureNames: QUALITY_FEATURES,
    minEffective: MIN_EFFECTIVE_LABELS,
    logMinutes: false,
    now,
    previousKind,
    vectorFor: (it, { minutes, deepWork }) =>
      qualityVector({ hour: it.hour, weekday: it.weekday, sessionMinutes: minutes, hasTask: Boolean(it.s.task_id), ctx: it.ctx, deepWork }),
  });
  if (!model) return null;
  const ratings = items.filter((it) => it.shown).length;
  return { ...model, ratings, implicit: items.length - ratings };
}

export function trainCompletionModel(sessions, { tz = null, now = new Date(), previousKind = null } = {}) {
  if (!lengthIsTarget(sessions)) return null;
  const items = buildItems(sessions, tz, (s) =>
    s.source === "timer" && s.planned_minutes > 0
      ? { y: minutesBetween(s.started_at, s.ended_at) >= s.planned_minutes * FINISHED_FRACTION ? 1 : 0, w: 1, shown: true }
      : null
  );
  if (items.length < MIN_COMPLETION_SESSIONS) return null;
  // Recency weights can push the weighted count under the raw gate; the
  // raw count above is the real "enough sessions" test, so the weighted
  // gate here only needs to be positive.
  const model = fitModel(items, {
    version: COMPLETION_MODEL_VERSION,
    featureNames: COMPLETION_FEATURES,
    minEffective: 1,
    logMinutes: true,
    now,
    previousKind,
    vectorFor: (it, { minutes, deepWork }) =>
      completionVector({ hour: it.hour, weekday: it.weekday, plannedMinutes: minutes, hasTask: Boolean(it.s.task_id), ctx: it.ctx, deepWork }),
  });
  if (!model) return null;
  // The lengths it has actually seen planned. Suggestions stay inside
  // this range: a model that has only seen 25s and 50s knows nothing
  // about 90-minute sessions, whatever the curve says.
  const planned = items.map((it) => it.s.planned_minutes);
  return { ...model, plannedMin: Math.min(...planned), plannedMax: Math.max(...planned) };
}

// Backwards-compatible single-session prediction (used by tests).
export function predictQuality(model, session, context, tagStats, tz = null) {
  if (!model) return null;
  const { hour, weekday } = localParts(session.started_at, tz);
  return predict(
    model,
    qualityVector({
      hour,
      weekday,
      sessionMinutes: minutesBetween(session.started_at, session.ended_at),
      hasTask: Boolean(session.task_id),
      ctx: context,
      deepWork: isDeepWork(session.tag_id, tagStats),
    }),
    session.tag_id
  );
}

export function extractFeatureVector(session, context, tagStats, tz = null) {
  const { hour, weekday } = localParts(session.started_at, tz);
  return qualityVector({
    hour,
    weekday,
    sessionMinutes: minutesBetween(session.started_at, session.ended_at),
    hasTask: Boolean(session.task_id),
    ctx: context,
    deepWork: isDeepWork(session.tag_id, tagStats),
  });
}
