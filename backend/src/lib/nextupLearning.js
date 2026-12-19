// Learns how much each Next up factor matters to *this* person, from what
// they actually pick (see HANDOVER "Adaptive learning").
//
// Next up ranks open tasks by a weighted sum of 0..1 factor scores
// (frontend priorityEngine.js). The weights used to be the same fixed
// guesses for everyone. Now each person has an adjustment theta_k per
// factor, and their weights are
//
//   w_k = base_k * exp(theta_k), renormalised so they still sum to 1.
//
// Every time they start a task from Next up while other tasks were on
// offer, that's a preference "chosen > each other one". We take one
// gradient step on a Bradley-Terry (pairwise logistic) likelihood of that
// preference, so factors that separate what they pick from what they pass
// over gain weight. "Not this one" is a weaker version of the same signal
// (it can also mean "not right now"), so it moves things half as far.
//
// Safety rails: each theta is clamped to +-THETA_LIMIT (a factor can end
// up between ~0.3x and ~3.3x its default, never off or dominant), and a
// small pull toward 0 on every update means a habit that stops showing up
// slowly fades back to the default.

// Must match PRIORITY_WEIGHTS in frontend/src/priorityWeights.js
// (frontend/test/learning.test.js checks).
export const BASE_WEIGHTS = {
  urgency: 0.33,
  effortFit: 0.13,
  categoryBalance: 0.18,
  staleness: 0.18,
  energyFit: 0.05,
  predictedQuality: 0.05,
  peakFit: 0.08,
};
export const FACTORS = Object.keys(BASE_WEIGHTS);

export const THETA_LIMIT = 1.2;
export const LEARNING_RATE = 0.15;
export const SKIP_RATE_FACTOR = 0.5;
// Pull toward the default per update.
export const PRIOR_PULL = 0.025;
// Score differences are small (a few tenths); this turns them into a
// confident-or-not preference probability.
export const SCORE_SCALE = 10;
export const MAX_ALTERNATIVES = 4;

const BASE_TOTAL = FACTORS.reduce((a, k) => a + BASE_WEIGHTS[k], 0);

export function emptyState() {
  return { theta: Object.fromEntries(FACTORS.map((k) => [k, 0])), picks: 0, skips: 0 };
}

export function normalizeState(raw) {
  const s = emptyState();
  if (raw && typeof raw === "object") {
    for (const k of FACTORS) {
      const v = Number(raw.theta?.[k]);
      if (Number.isFinite(v)) s.theta[k] = Math.max(-THETA_LIMIT, Math.min(THETA_LIMIT, v));
    }
    s.picks = Number.isInteger(raw.picks) ? raw.picks : 0;
    s.skips = Number.isInteger(raw.skips) ? raw.skips : 0;
  }
  return s;
}

export function effectiveWeights(theta) {
  const raw = {};
  let z = 0;
  for (const k of FACTORS) {
    raw[k] = BASE_WEIGHTS[k] * Math.exp(theta?.[k] || 0);
    z += raw[k];
  }
  const out = {};
  for (const k of FACTORS) out[k] = (raw[k] / z) * BASE_TOTAL;
  return out;
}

function score(weights, x) {
  let s = 0;
  for (const k of FACTORS) s += weights[k] * (x[k] ?? 0);
  return s;
}

// One pairwise step: `a` was preferred over `b`. Returns a new theta.
export function preferenceStep(theta, a, b, rate = LEARNING_RATE) {
  const w = effectiveWeights(theta);
  const delta = score(w, a) - score(w, b);
  const p = 1 / (1 + Math.exp(-SCORE_SCALE * delta));
  const next = {};
  for (const k of FACTORS) {
    // d(delta)/d(theta_k) for the renormalised weights.
    const dDelta = w[k] * ((a[k] ?? 0) - (b[k] ?? 0) - delta / BASE_TOTAL);
    const t = (theta[k] || 0) + rate * (1 - p) * SCORE_SCALE * dDelta - PRIOR_PULL * (theta[k] || 0);
    next[k] = Math.max(-THETA_LIMIT, Math.min(THETA_LIMIT, t));
  }
  return next;
}

// event: { kind: "nextup_pick", chosen, others: [...] }
//     or { kind: "nextup_skip", skipped, next }
export function applyEvent(state, event) {
  const s = normalizeState(state);
  if (event.kind === "nextup_pick") {
    for (const other of event.others.slice(0, MAX_ALTERNATIVES)) s.theta = preferenceStep(s.theta, event.chosen, other);
    s.picks += 1;
  } else if (event.kind === "nextup_skip") {
    s.theta = preferenceStep(s.theta, event.next, event.skipped, LEARNING_RATE * SKIP_RATE_FACTOR);
    s.skips += 1;
  }
  return s;
}

// Validates and cleans a factor-score object from the client. Unknown
// keys are dropped; values must be finite and within a sane range.
export function cleanScores(x) {
  if (!x || typeof x !== "object" || Array.isArray(x)) return null;
  const out = {};
  for (const k of FACTORS) {
    if (x[k] === undefined || x[k] === null) continue;
    const v = Number(x[k]);
    if (!Number.isFinite(v) || v < 0 || v > 1.5) return null;
    out[k] = v;
  }
  return Object.keys(out).length ? out : null;
}
