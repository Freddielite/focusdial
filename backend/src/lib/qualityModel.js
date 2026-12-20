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

import { shiftToLocal, localDateISO } from "./time.js";

export const QUALITY_MODEL_VERSION = "quality-2";
export const COMPLETION_MODEL_VERSION = "completion-1";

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
// Strength of the "no effect" prior (L2 on everything but the bias).
export const PRIOR_STRENGTH = 2;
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

export function sigmoid(z) {
  // Clamped before exponentiating so a large |z| can't overflow to NaN.
  if (z >= 0) {
    const e = Math.exp(-Math.min(z, 500));
    return 1 / (1 + e);
  }
  const e = Math.exp(Math.max(z, -500));
  return e / (1 + e);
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
export function buildTagStats(sessions) {
  const byTag = new Map();
  for (const s of sessions) {
    if (!s.tag_id || !s.ended_at) continue;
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

export function recencyWeight(startedAt, now) {
  const ageDays = Math.max(0, (now.getTime() - new Date(startedAt).getTime()) / DAY_MS);
  return Math.pow(0.5, ageDays / RECENCY_HALF_LIFE_DAYS);
}

// What a session says about focus quality, or null if nothing.
export function qualityLabel(s) {
  if (s.quality === "focused") return { y: 1, w: 1, kind: "rating" };
  if (s.quality === "neutral" || s.quality === "distracted") return { y: 0, w: 1, kind: "rating" };
  // Before the planned-length check: finishing the clock while being pulled
  // away twice is still a distracted session.
  if (s.pulled_away >= PULLED_AWAY_BAD) return { y: 0, w: IMPLICIT_LABEL_WEIGHT, kind: "pulled-away" };
  if (s.source === "timer" && s.planned_minutes > 0 && s.ended_at) {
    const ratio = minutesBetween(s.started_at, s.ended_at) / s.planned_minutes;
    if (ratio >= FINISHED_FRACTION) return { y: 1, w: IMPLICIT_LABEL_WEIGHT, kind: "finished" };
    if (ratio < STOPPED_EARLY_FRACTION) return { y: 0, w: IMPLICIT_LABEL_WEIGHT, kind: "stopped-early" };
  }
  return null;
}

// ---------------------------------------------------------------------
// Training
// ---------------------------------------------------------------------
// Weighted z-score standardization; the bias column is left alone.
function weightedMoments(X, w) {
  const d = X[0].length;
  const W = w.reduce((a, b) => a + b, 0);
  const mean = Array(d).fill(0);
  const std = Array(d).fill(1);
  for (let j = 1; j < d; j++) {
    let sum = 0;
    for (let i = 0; i < X.length; i++) sum += w[i] * X[i][j];
    mean[j] = sum / W;
    let sq = 0;
    for (let i = 0; i < X.length; i++) sq += w[i] * (X[i][j] - mean[j]) ** 2;
    // A constant column would divide by zero; 1 leaves it inert.
    std[j] = Math.sqrt(sq / W) || 1;
  }
  return { mean, std };
}

function applyStandardization(row, mean, std) {
  return row.map((v, j) => (j === 0 ? v : (v - mean[j]) / (std[j] || 1)));
}

// Batch gradient descent on weighted log-loss plus a Gaussian prior (L2)
// on every weight but the bias. The penalty is NOT divided away as data
// grows: with little data it dominates and keeps the model near "predict
// the base rate"; with lots of data the evidence outweighs it.
export function trainLogisticRegression(X, y, { iterations = 800, learningRate = 0.3, l2 = PRIOR_STRENGTH, weights: w = null } = {}) {
  const n = X.length;
  const d = X[0].length;
  const sw = w || Array(n).fill(1);
  const W = sw.reduce((a, b) => a + b, 0);
  const theta = Array(d).fill(0);
  for (let iter = 0; iter < iterations; iter++) {
    const grad = Array(d).fill(0);
    for (let i = 0; i < n; i++) {
      let z = 0;
      for (let j = 0; j < d; j++) z += X[i][j] * theta[j];
      const err = (sigmoid(z) - y[i]) * sw[i];
      for (let j = 0; j < d; j++) grad[j] += err * X[i][j];
    }
    for (let j = 0; j < d; j++) {
      const reg = j === 0 ? 0 : l2 * theta[j];
      theta[j] -= (learningRate * (grad[j] + reg)) / W;
    }
  }
  return theta;
}

// rows: [{ x, y, w }]. Returns null below the gates.
function fitModel(rows, { version, featureNames, minEffective }) {
  const W = rows.reduce((a, r) => a + r.w, 0);
  if (rows.length === 0 || W < minEffective) return null;
  const positive = rows.reduce((a, r) => a + r.w * r.y, 0) / W;
  if (Math.min(positive, 1 - positive) < MIN_MINORITY_CLASS_FRACTION) return null;

  const X = rows.map((r) => r.x);
  const w = rows.map((r) => r.w);
  const { mean, std } = weightedMoments(X, w);
  const Xs = X.map((row) => applyStandardization(row, mean, std));
  const weights = trainLogisticRegression(
    Xs,
    rows.map((r) => r.y),
    { weights: w }
  );
  const effectiveN = Math.round(W * 10) / 10;
  return {
    version,
    featureNames,
    weights,
    mean,
    std,
    trainedOn: rows.length,
    effectiveN,
    baseRate: positive,
    confidence: Math.round((W / (W + CONFIDENCE_HALF)) * 1000) / 1000,
  };
}

export function trainQualityModel(sessions, { tz = null, now = new Date() } = {}) {
  const done = sessions.filter((s) => s.ended_at);
  const tagStats = buildTagStats(done);
  const contexts = buildContexts(done, tz);
  const rows = [];
  let ratings = 0;
  let implicit = 0;
  for (const s of done) {
    const label = qualityLabel(s);
    if (!label) continue;
    if (label.kind === "rating") ratings += 1;
    else implicit += 1;
    const { hour, weekday } = localParts(s.started_at, tz);
    rows.push({
      x: qualityVector({
        hour,
        weekday,
        sessionMinutes: minutesBetween(s.started_at, s.ended_at),
        hasTask: Boolean(s.task_id),
        ctx: contexts.get(s.id),
        deepWork: isDeepWork(s.tag_id, tagStats),
      }),
      y: label.y,
      w: label.w * recencyWeight(s.started_at, now),
    });
  }
  const model = fitModel(rows, { version: QUALITY_MODEL_VERSION, featureNames: QUALITY_FEATURES, minEffective: MIN_EFFECTIVE_LABELS });
  return model ? { ...model, ratings, implicit } : null;
}

export function trainCompletionModel(sessions, { tz = null, now = new Date() } = {}) {
  const done = sessions.filter((s) => s.ended_at);
  const tagStats = buildTagStats(done);
  const contexts = buildContexts(done, tz);
  const rows = [];
  for (const s of done) {
    if (s.source !== "timer" || !(s.planned_minutes > 0)) continue;
    const { hour, weekday } = localParts(s.started_at, tz);
    rows.push({
      x: completionVector({
        hour,
        weekday,
        plannedMinutes: s.planned_minutes,
        hasTask: Boolean(s.task_id),
        ctx: contexts.get(s.id),
        deepWork: isDeepWork(s.tag_id, tagStats),
      }),
      y: minutesBetween(s.started_at, s.ended_at) >= s.planned_minutes * FINISHED_FRACTION ? 1 : 0,
      w: recencyWeight(s.started_at, now),
    });
  }
  if (rows.length < MIN_COMPLETION_SESSIONS) return null;
  // Recency weights can push the weighted count under the raw gate; the
  // raw count above is the real "enough sessions" test, so the weighted
  // gate here only needs to be positive.
  const model = fitModel(rows, { version: COMPLETION_MODEL_VERSION, featureNames: COMPLETION_FEATURES, minEffective: 1 });
  if (!model) return null;
  // The lengths it has actually seen planned. Suggestions stay inside
  // this range: a model that has only seen 25s and 50s knows nothing
  // about 90-minute sessions, whatever the curve says.
  const planned = done.filter((s) => s.source === "timer" && s.planned_minutes > 0).map((s) => s.planned_minutes);
  return { ...model, plannedMin: Math.min(...planned), plannedMax: Math.max(...planned) };
}

export function predict(model, raw) {
  if (!model || !Array.isArray(model.weights) || model.weights.length !== raw.length) return null;
  const x = applyStandardization(raw, model.mean, model.std);
  let z = 0;
  for (let j = 0; j < x.length; j++) z += x[j] * model.weights[j];
  return sigmoid(z);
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
    })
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
