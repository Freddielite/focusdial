// COPY of frontend/src - do not edit here. See backend/scripts/sync-brain.mjs.
// The app-side half of FocusDial's adaptive learning (see HANDOVER
// "Adaptive learning"). Pure functions only, no network.
//
//   - Inference for the two per-user models the backend fits
//     (backend/src/lib/qualityModel.js): focus quality and "will you
//     finish the length you planned". The feature vectors below MUST match
//     that file's qualityVector / completionVector exactly;
//     frontend/test/learning.test.js imports both and fails on any drift.
//   - Next up weights adjusted by what this person actually picks
//     (backend lib/nextupLearning.js does the learning; this only turns
//     the stored adjustments into weights).
//   - "Today looks like a 25-minute day": a session length for right now,
//     from the completion model.
//   - Rhythm-shift detection: when someone's working pattern changes
//     (new job, exam season), find roughly when, so the profile can
//     re-learn from the new pattern instead of averaging old and new.
//   - Corrections: "That's not right" on a You finding.

import { durationSeconds, startOfLocalDay } from "./analytics.js";
import { PRIORITY_WEIGHTS, DEEP_WORK_MIN_MEDIAN_MINUTES, NEUTRAL_FACTOR_SCORE } from "./priorityWeights.js";

export const QUALITY_MODEL_VERSION = "quality-3";
export const COMPLETION_MODEL_VERSION = "completion-2";

const DAY_MS = 24 * 60 * 60 * 1000;

// ---------------------------------------------------------------------
// Models: features and prediction (mirror of backend qualityModel.js)
// ---------------------------------------------------------------------
export function sigmoid(z) {
  if (z >= 0) {
    const e = Math.exp(-Math.min(z, 500));
    return 1 / (1 + e);
  }
  const e = Math.exp(Math.max(z, -500));
  return e / (1 + e);
}

function timeFeatures(hour, weekday) {
  const angle = (hour / 24) * 2 * Math.PI;
  return [Math.sin(angle), Math.cos(angle), weekday === 0 || weekday === 6 ? 1 : 0];
}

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

// Same as the backend's buildTagStats: per-tag median session minutes
// over every finished session, no minimum count.
// Shorter ones are false starts (backend REAL_SESSION_MINUTES).
export const REAL_SESSION_SECONDS = 300;
export function buildTagMedians(sessions) {
  const byTag = new Map();
  for (const s of sessions) {
    if (!s.tag_id || !s.ended_at || durationSeconds(s) < REAL_SESSION_SECONDS) continue;
    if (!byTag.has(s.tag_id)) byTag.set(s.tag_id, []);
    byTag.get(s.tag_id).push(durationSeconds(s) / 60);
  }
  const out = new Map();
  for (const [tagId, mins] of byTag) {
    const sorted = [...mins].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    out.set(tagId, sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2);
  }
  return out;
}

export function isDeepWork(tagId, tagMedians) {
  const m = tagId ? tagMedians.get(tagId) : null;
  return m != null && m >= DEEP_WORK_MIN_MEDIAN_MINUTES;
}

// The context a session started *now* would have: minutes already logged
// today, and hours since the last session ended.
export function contextNow(sessions, now) {
  const todayStart = startOfLocalDay(now);
  let minutesLoggedTodayBefore = 0;
  let lastEnd = null;
  for (const s of sessions) {
    if (!s.ended_at) continue;
    const started = new Date(s.started_at);
    const ended = new Date(s.ended_at);
    if (ended > now) continue;
    if (started >= todayStart && started <= now) minutesLoggedTodayBefore += durationSeconds(s) / 60;
    if (!lastEnd || ended > lastEnd) lastEnd = ended;
  }
  const hoursSinceLastSession = lastEnd ? Math.max(0, (now.getTime() - lastEnd.getTime()) / 3600000) : 24;
  return { minutesLoggedTodayBefore, hoursSinceLastSession };
}

// Several models compete on the backend (lib/modelContest.js) and model.kind
// names the winner. groupKeys and predictKind mirror that file.
export function groupKeys(raw, logMinutes, tagId) {
  const hour = ((Math.atan2(raw[1], raw[2]) / (2 * Math.PI)) * 24 + 24 + 1e-6) % 24;
  const part = hour < 5 || hour >= 22 ? "night" : hour < 9 ? "early" : hour < 12 ? "morning" : hour < 15 ? "midday" : hour < 18 ? "afternoon" : "evening";
  const minutes = (logMinutes ? Math.exp(raw[4]) : raw[4]) - 1e-6;
  const keys = [`part:${part}`, `length:${minutes <= 30 ? "short" : minutes <= 60 ? "medium" : "long"}`];
  if (raw[3]) keys.push("weekend");
  if (tagId) keys.push(`tag:${tagId}`);
  return keys;
}

function patternsLogit(model, raw) {
  if (!Array.isArray(model.weights) || model.weights.length !== raw.length) return null;
  let z = 0;
  for (let j = 0; j < raw.length; j++) z += (j === 0 ? raw[j] : (raw[j] - model.mean[j]) / (model.std[j] || 1)) * model.weights[j];
  return z;
}

function tagsLogit(model, raw, tagId) {
  if (!model.groups) return null;
  let z = model.groups.bias;
  for (const k of groupKeys(raw, model.logMinutes, tagId)) z += model.groups.effects[k] || 0;
  return z;
}

export function predictKind(kind, model, raw, tagId = null) {
  if (kind === "usual") return model.baseRate ?? null;
  if (kind === "recent") {
    const z = model.recent ? patternsLogit(model.recent, raw) : null;
    return z == null ? null : sigmoid(z);
  }
  const a = kind === "tags" ? null : patternsLogit(model, raw);
  const b = kind === "patterns" ? null : tagsLogit(model, raw, tagId);
  if (kind === "patterns") return a == null ? null : sigmoid(a);
  if (kind === "tags") return b == null ? null : sigmoid(b);
  if (kind === "blend") return a == null || b == null ? null : sigmoid((a + b) / 2);
  return null;
}

export function predict(model, raw, tagId = null) {
  if (!model) return null;
  return predictKind(model.kind || "patterns", model, raw, tagId);
}

// Tested, and nothing did better than the person's usual result: the model
// has no say in what to suggest or when.
export function knowsNoBetter(model) {
  return model?.kind === "usual";
}

export function usableQualityModel(model) {
  return model && model.version === QUALITY_MODEL_VERSION ? model : null;
}
export function usableCompletionModel(model) {
  return model && model.version === COMPLETION_MODEL_VERSION ? model : null;
}

// Next up's predictedQuality factor for a task started now. Blended
// toward neutral by the model's confidence: an early model nudges the
// ranking a little, a well-fed one a lot.
export function qualityFactorForTask(model, { task, sessionMinutes, sessions, tagMedians, now, ctx = null }) {
  const m = usableQualityModel(model);
  if (!m || knowsNoBetter(m)) return NEUTRAL_FACTOR_SCORE;
  const p = predict(
    m,
    qualityVector({
      hour: now.getHours() + now.getMinutes() / 60,
      weekday: now.getDay(),
      sessionMinutes,
      hasTask: true,
      ctx: ctx || contextNow(sessions, now),
      deepWork: isDeepWork(task.tag_id, tagMedians),
    }),
    task.tag_id
  );
  if (p == null) return NEUTRAL_FACTOR_SCORE;
  const c = Math.max(0, Math.min(1, m.confidence ?? 0.5));
  return NEUTRAL_FACTOR_SCORE + c * (p - NEUTRAL_FACTOR_SCORE);
}

// ---------------------------------------------------------------------
// Session length for right now
// ---------------------------------------------------------------------
export const LENGTH_CANDIDATES = [25, 50, 90];
// Suggest the longest length you'd likely finish...
export const LENGTH_FINISH_TARGET = 0.7;
// ...or, when none reaches that, the shortest one: but only if you'd still
// finish it more often than not, and clearly more often than a longer one.
// Otherwise there's no "short sessions work best" to claim.
export const SHORT_FINISH_MIN = 0.5;
export const SHORT_ADVANTAGE_MIN = 0.1;
// ...once the model has seen enough to be worth listening to.
export const LENGTH_MIN_CONFIDENCE = 0.25;

export function suggestLengthToday(model, { sessions, now = new Date(), sweetSpotMinutes = null, tagId = null, tagMedians = null } = {}) {
  const m = usableCompletionModel(model);
  // Untested, or no better than your usual result: nothing to say.
  if (!m || !m.check?.decided || knowsNoBetter(m) || (m.confidence ?? 0) < LENGTH_MIN_CONFIDENCE) return null;
  const ctx = contextNow(sessions, now);
  const medians = tagMedians || buildTagMedians(sessions);
  // Only lengths it has seen you plan (backend stores the range): it
  // can't know how a 90-minute session goes for someone who never tried one.
  const lengths = [...new Set([...LENGTH_CANDIDATES, ...(sweetSpotMinutes ? [sweetSpotMinutes] : [])])]
    .filter((minutes) => (m.plannedMin == null || minutes >= m.plannedMin * 0.9) && (m.plannedMax == null || minutes <= m.plannedMax * 1.1))
    .sort((a, b) => a - b);
  const options = lengths
    .map((minutes) => ({
      minutes,
      p: predict(
        m,
        completionVector({
          hour: now.getHours() + now.getMinutes() / 60,
          weekday: now.getDay(),
          plannedMinutes: minutes,
          hasTask: false,
          ctx,
          deepWork: isDeepWork(tagId, medians),
        }),
        tagId
      ),
    }))
    .filter((o) => o.p != null);
  if (options.length === 0) return null;
  const finishable = options.filter((o) => o.p >= LENGTH_FINISH_TARGET);
  const pick = finishable.length ? finishable[finishable.length - 1] : options[0];
  if (finishable.length === 0 && (pick.p < SHORT_FINISH_MIN || pick.p - options[options.length - 1].p < SHORT_ADVANTAGE_MIN)) return null;
  return {
    minutes: pick.minutes,
    probability: pick.p,
    shortDay: finishable.length === 0,
    options,
    confidence: m.confidence,
    dayKey: localDayKey(now),
  };
}

// ---------------------------------------------------------------------
// Next up weights
// ---------------------------------------------------------------------
const FACTORS = Object.keys(PRIORITY_WEIGHTS);
const BASE_TOTAL = FACTORS.reduce((a, k) => a + PRIORITY_WEIGHTS[k], 0);
// Mirror of backend nextupLearning.js THETA_LIMIT.
const THETA_LIMIT = 1.2;

export function effectiveWeights(theta) {
  if (!theta) return PRIORITY_WEIGHTS;
  const raw = {};
  let z = 0;
  for (const k of FACTORS) {
    const t = Math.max(-THETA_LIMIT, Math.min(THETA_LIMIT, Number(theta[k]) || 0));
    raw[k] = PRIORITY_WEIGHTS[k] * Math.exp(t);
    z += raw[k];
  }
  const out = {};
  for (const k of FACTORS) out[k] = (raw[k] / z) * BASE_TOTAL;
  return out;
}

// Factors this person weighs noticeably more or less than the default,
// for the You page. Needs a handful of reactions first.
export const RANKING_MIN_REACTIONS = 5;
export function describeRankingShift(nextup) {
  if (!nextup || (nextup.picks || 0) + (nextup.skips || 0) < RANKING_MIN_REACTIONS) return null;
  const w = effectiveWeights(nextup.theta);
  const rel = FACTORS.map((k) => ({ key: k, ratio: w[k] / PRIORITY_WEIGHTS[k] }));
  const more = rel.filter((r) => r.ratio >= 1.25).sort((a, b) => b.ratio - a.ratio);
  const less = rel.filter((r) => r.ratio <= 0.8).sort((a, b) => a.ratio - b.ratio);
  return { more, less, reactions: (nextup.picks || 0) + (nextup.skips || 0), picks: nextup.picks || 0, skips: nextup.skips || 0 };
}

// ---------------------------------------------------------------------
// Rhythm shift
// ---------------------------------------------------------------------
// Looks at active days only (days with a session), so a break isn't
// mistaken for a change. Tries every split of the last ~4 months into
// "before" and "after" and keeps the one that separates the two most
// clearly, for two kinds of change: *when* in the day you work (the
// time-weighted centre of each day's focus) and *how much* (hours per
// active day). Reported only when the change is both big and clear.
export const SHIFT_LOOKBACK_DAYS = 120;
export const SHIFT_MIN_DAYS_EACH_SIDE = 8;
export const SHIFT_MAX_RECENT_DAYS = 45;
export const SHIFT_MIN_HOURS_MOVED = 1.5;
export const SHIFT_MIN_VOLUME_CHANGE = 0.35;
export const SHIFT_MIN_T = 3;
// Share of the days since the change with a session, to be more than an early read.
export const SHIFT_MIN_DENSITY = 0.25;

export function localDayKey(d) {
  const x = new Date(d);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
}

function wrap12(h) {
  let x = h % 24;
  if (x > 12) x -= 24;
  if (x < -12) x += 24;
  return x;
}

// How bunched the hours are, 0 (all round the clock) to 1 (one moment). Early
// mornings plus late evenings average out to the middle of the night, a time
// nobody works, so a centre is only used when the hours really gather round it.
export const SHIFT_MIN_BUNCHING = 0.5;
function bunching(items) {
  let sx = 0;
  let sy = 0;
  let W = 0;
  for (const { hour, w } of items) {
    const a = (hour / 24) * 2 * Math.PI;
    sx += w * Math.cos(a);
    sy += w * Math.sin(a);
    W += w;
  }
  return W > 0 ? Math.hypot(sx, sy) / W : 0;
}

// Circular mean of hours (0..24) with weights.
function circularMeanHour(items) {
  let sx = 0;
  let sy = 0;
  for (const { hour, w } of items) {
    const a = (hour / 24) * 2 * Math.PI;
    sx += w * Math.cos(a);
    sy += w * Math.sin(a);
  }
  let h = (Math.atan2(sy, sx) / (2 * Math.PI)) * 24;
  if (h < 0) h += 24;
  return h;
}

function meanVar(values) {
  const n = values.length;
  const mean = values.reduce((a, b) => a + b, 0) / n;
  const v = values.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, n - 1);
  return { mean, v };
}

export function computeRhythmShift(sessions, now = new Date()) {
  const since = now.getTime() - SHIFT_LOOKBACK_DAYS * DAY_MS;
  const todayKey = localDayKey(now);
  const days = new Map();
  for (const s of sessions) {
    if (!s.ended_at) continue;
    const start = new Date(s.started_at);
    if (start.getTime() < since) continue;
    const key = localDayKey(start);
    if (key >= todayKey) continue; // today isn't finished
    const secs = durationSeconds(s);
    if (secs <= 0) continue;
    const mid = new Date(start.getTime() + (secs * 1000) / 2);
    const hour = mid.getHours() + mid.getMinutes() / 60;
    if (!days.has(key)) days.set(key, { key, seconds: 0, items: [] });
    const d = days.get(key);
    d.seconds += secs;
    d.items.push({ hour, w: secs });
  }
  const series = [...days.values()].sort((a, b) => (a.key < b.key ? -1 : 1)).map((d) => ({ key: d.key, hours: d.seconds / 3600, items: d.items, centre: circularMeanHour(d.items) }));
  const n = series.length;
  if (n < SHIFT_MIN_DAYS_EACH_SIDE * 2) return null;
  // The newest active day must be recent: a shift in a pattern that has
  // since stopped isn't worth re-learning from.
  const lastMs = new Date(`${series[n - 1].key}T12:00:00`).getTime();
  if (now.getTime() - lastMs > 14 * DAY_MS) return null;

  const gathered = (list) => bunching(list.flatMap((d) => d.items)) >= SHIFT_MIN_BUNCHING;
  let bestTime = null;
  let bestVolume = null;
  const minK = Math.max(SHIFT_MIN_DAYS_EACH_SIDE, n - SHIFT_MAX_RECENT_DAYS);
  for (let k = minK; k <= n - SHIFT_MIN_DAYS_EACH_SIDE; k++) {
    const before = series.slice(0, k);
    const after = series.slice(k);

    // When: centres on a circle, compared as signed hours.
    const cB = circularMeanHour(before.map((d) => ({ hour: d.centre, w: 1 })));
    const cA = circularMeanHour(after.map((d) => ({ hour: d.centre, w: 1 })));
    const moved = wrap12(cA - cB);
    const devB = meanVar(before.map((d) => wrap12(d.centre - cB)));
    const devA = meanVar(after.map((d) => wrap12(d.centre - cA)));
    const seT = Math.sqrt(devB.v / before.length + devA.v / after.length) || 1e-6;
    const tT = Math.abs(moved) / seT;
    if (Math.abs(moved) >= SHIFT_MIN_HOURS_MOVED && tT >= SHIFT_MIN_T && (!bestTime || tT > bestTime.t) && gathered(before) && gathered(after)) {
      bestTime = { k, t: tT, moved, before: cB, after: cA };
    }

    // How much.
    const hB = meanVar(before.map((d) => d.hours));
    const hA = meanVar(after.map((d) => d.hours));
    const seV = Math.sqrt(hB.v / before.length + hA.v / after.length) || 1e-6;
    const tV = Math.abs(hA.mean - hB.mean) / seV;
    const change = hB.mean > 0 ? (hA.mean - hB.mean) / hB.mean : 0;
    if (Math.abs(change) >= SHIFT_MIN_VOLUME_CHANGE && tV >= SHIFT_MIN_T && (!bestVolume || tV > bestVolume.t)) {
      bestVolume = { k, t: tV, change, before: hB.mean, after: hA.mean };
    }
  }
  if (!bestTime && !bestVolume) return null;

  // Report the clearer of the two.
  const useTime = bestTime && (!bestVolume || bestTime.t >= bestVolume.t);
  const best = useTime ? bestTime : bestVolume;
  const sinceKey = series[best.k].key;
  const sinceDate = new Date(`${sinceKey}T00:00:00`);
  const activeDaysAfter = n - best.k;
  const daysAgo = Math.round((startOfLocalDay(now).getTime() - sinceDate.getTime()) / DAY_MS);
  const base = {
    since: sinceKey,
    sinceDate,
    daysAgo,
    activeDaysAfter,
    // A handful of days spread thinly over a long time says little, however
    // different they look.
    confidence: activeDaysAfter < daysAgo * SHIFT_MIN_DENSITY ? "low" : best.t >= 6 && activeDaysAfter >= 15 ? "high" : best.t >= 4 ? "medium" : "low",
  };
  if (useTime) {
    return {
      ...base,
      kind: "time",
      direction: best.moved > 0 ? "later" : "earlier",
      hoursMoved: Math.abs(best.moved),
      beforeHour: best.before,
      afterHour: best.after,
      signature: `time:${best.moved > 0 ? "later" : "earlier"}`,
    };
  }
  return {
    ...base,
    kind: "volume",
    direction: best.change > 0 ? "more" : "less",
    change: best.change,
    beforeHours: best.before,
    afterHours: best.after,
    signature: `volume:${best.change > 0 ? "more" : "less"}`,
  };
}

// ---------------------------------------------------------------------
// Corrections
// ---------------------------------------------------------------------
// A correction holds for CORRECTION_DAYS, and only for the finding it was
// made on (same signature). If the app later learns something different
// for the same spot, that is shown again; and after the window the app
// gets to try again with fresher data.
export const CORRECTION_DAYS = 60;

export function isCorrected(corrections, key, signature = null, now = new Date()) {
  const c = corrections?.[key];
  if (!c) return false;
  if (now.getTime() - new Date(c.at).getTime() > CORRECTION_DAYS * DAY_MS) return false;
  return c.signature == null || signature == null || c.signature === String(signature);
}

// Signatures: a short string naming *which* finding was corrected.
export const signatureFor = {
  peakWindow: (p) => (p ? `${p.startHour}-${p.endHour}` : null),
  sweetSpot: (s) => (s ? String(s.minutes) : null),
  weekday: (w) => (w ? String(w.busiest?.weekday ?? "even") : null),
  estimates: (e) => (e ? String(e.worst?.name ?? "fine") : null),
  followThrough: () => "follow",
  rhythmShift: (r) => (r ? r.signature : null),
  planLoad: (l) => (l ? String(l.max) : null),
  planLate: (l) => (l ? String(l.hour) : null),
  stopPoint: (s) => (s ? String(s.after) : null),
  distractions: (d) => (d ? `${d.tag?.name ?? "-"}:${d.minute ? Math.round(d.minute.at / 10) : "-"}`.slice(0, 120) : null),
  dayStart: (e) => (e ? String(e.hour) : null),
  checkins: (c) => (c ? `${c.what}:${c.best.key}` : null),
  meetings: (m) => (m ? m.best.key : null),
  device: (d) => (d ? d.best.key : null),
  greatPart: (g) => (g ? g.part.key : null),
  pullApps: (a) => (a ? a.app.slice(0, 120) : null),
  missReason: (x) => (x ? x.key : null),
  lengthToday: (l) => (l ? `${l.dayKey}:${l.minutes}` : null),
};
