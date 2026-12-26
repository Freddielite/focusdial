// "A brain that checks itself" (see HANDOVER): several small models compete
// to predict one yes/no outcome per session, and the one that predicts best
// is used. Pure maths, no database.
//
// The contestants:
//   usual     always the person's own usual rate. The bar to beat: a model
//             that can't do better than this knows nothing yet.
//   patterns  the smooth logistic model (hour, length, day so far...).
//   recent    the same model with a short memory: after a new job or timetable
//             it catches up in weeks, where patterns takes months.
//   tags      what you work on, part of the day and length, as plain groups.
//             The only one that knows tags.
//   blend     patterns and tags averaged.
//
// The test is honest about time: each stretch of sessions is predicted by
// models fitted only on sessions from before it, with only what is known when
// a session starts.
//
// predictKind / groupKeys are mirrored in frontend/src/learning.js;
// frontend/test/learning.test.js checks the two agree.

export const KINDS = ["usual", "patterns", "recent", "tags", "blend"];

// Newest known outcomes used as the test, and in how many steps.
export const CHECK_MAX = 120;
export const CHECK_FOLDS = 10;
// Sessions each step learns from (newest first: older ones have faded).
export const CHECK_TRAIN_MAX = 600;
// Outcomes needed before the contest decides anything.
export const MIN_CHECKED = 20;
// A challenger must beat "usual" by this many standard errors, so that luck
// rarely wins (about 1 in 20 simulated people without any pattern, against 7
// to 9 in 10 real patterns found after 40 days). Once chosen, it stays for as
// long as it is still ahead, so the app's suggestions don't switch on and off
// from one session to the next.
//
// Judged on the odds, not on right-or-wrong calls: someone whose mornings go
// well 97% of the time and evenings 55% gets "it'll go well" either way, so
// calls can't tell a model that knows this from one that doesn't. That also
// means a winner may have no more right calls than "usual"; `sure` and `doubt`
// below show what it does know.
export const WIN_MARGIN_SE = 1;
// Outcomes needed to compare the sure third with the doubted third.
export const MIN_SPLIT = 30;
// Strength of the "no effect" prior (L2 on everything but the bias).
export const PRIOR_STRENGTH = 2;
// Sessions a tag needs before it gets its own effect.
export const MIN_TAG_ROWS = 3;

export function sigmoid(z) {
  // Clamped before exponentiating so a large |z| can't overflow to NaN.
  if (z >= 0) {
    const e = Math.exp(-Math.min(z, 500));
    return 1 / (1 + e);
  }
  const e = Math.exp(Math.max(z, -500));
  return e / (1 + e);
}

const softplus = (z) => (z > 0 ? z + Math.log1p(Math.exp(-z)) : Math.log1p(Math.exp(z)));

// Solves A x = b (small, symmetric, positive definite) by elimination.
function solve(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(M[r][i]) > Math.abs(M[p][i])) p = r;
    [M[i], M[p]] = [M[p], M[i]];
    const pivot = M[i][i] || 1e-12;
    for (let r = i + 1; r < n; r++) {
      const f = M[r][i] / pivot;
      if (f === 0) continue;
      for (let c = i; c <= n; c++) M[r][c] -= f * M[i][c];
    }
  }
  const x = Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let v = M[i][n];
    for (let c = i + 1; c < n; c++) v -= M[i][c] * x[c];
    x[i] = v / (M[i][i] || 1e-12);
  }
  return x;
}

// Weighted logistic regression with a Gaussian prior on every weight but the
// bias, by Newton's method. The penalty is NOT divided away as data grows:
// with little data it keeps the model near "predict the usual rate"; with
// lots of data the evidence outweighs it.
export function trainLogisticRegression(X, y, { l2 = PRIOR_STRENGTH, weights = null, maxSteps = 25 } = {}) {
  const n = X.length;
  const d = X[0].length;
  const w = weights || Array(n).fill(1);
  const loss = (t) => {
    let L = 0;
    for (let i = 0; i < n; i++) {
      let z = 0;
      for (let j = 0; j < d; j++) z += X[i][j] * t[j];
      L += w[i] * (softplus(z) - y[i] * z);
    }
    for (let j = 1; j < d; j++) L += (l2 / 2) * t[j] * t[j];
    return L;
  };
  let theta = Array(d).fill(0);
  let current = loss(theta);
  for (let step = 0; step < maxSteps; step++) {
    const grad = Array(d).fill(0);
    const H = Array.from({ length: d }, () => Array(d).fill(0));
    for (let i = 0; i < n; i++) {
      let z = 0;
      for (let j = 0; j < d; j++) z += X[i][j] * theta[j];
      const p = sigmoid(z);
      const g = w[i] * (p - y[i]);
      const h = w[i] * p * (1 - p);
      for (let j = 0; j < d; j++) {
        if (X[i][j] === 0) continue;
        grad[j] += g * X[i][j];
        for (let k = 0; k <= j; k++) H[j][k] += h * X[i][j] * X[i][k];
      }
    }
    for (let j = 0; j < d; j++) {
      if (j > 0) {
        grad[j] += l2 * theta[j];
        H[j][j] += l2;
      }
      H[j][j] += 1e-9;
      for (let k = 0; k < j; k++) H[k][j] = H[j][k];
    }
    const dir = solve(H, grad);
    // Halve the step until it really improves (it nearly always does).
    let size = 1;
    let next = null;
    let nextLoss = current;
    for (let tries = 0; tries < 20; tries++, size /= 2) {
      const t = theta.map((v, j) => v - size * dir[j]);
      const L = loss(t);
      if (L <= current) {
        next = t;
        nextLoss = L;
        break;
      }
    }
    if (!next) break;
    const gained = current - nextLoss;
    theta = next;
    current = nextLoss;
    if (gained < 1e-9 * (1 + Math.abs(current))) break;
  }
  return theta;
}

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
    // A constant column would divide by zero (or by rounding noise); 1 leaves
    // it inert.
    const s = Math.sqrt(sq / W);
    std[j] = s > 1e-9 ? s : 1;
  }
  return { mean, std };
}

// ---------------------------------------------------------------------
// Prediction (mirrored in frontend/src/learning.js)
// ---------------------------------------------------------------------
// The plain groups a session falls in, read back from its feature vector
// (see qualityModel.js for the order). Ranges are half-open; the nudge keeps
// "exactly noon" from landing before noon after the trip through sin/cos.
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

// A stored model's prediction, by whichever contestant won.
export function predict(model, raw, tagId = null) {
  if (!model) return null;
  return predictKind(model.kind || "patterns", model, raw, tagId);
}

// ---------------------------------------------------------------------
// Fitting every contestant on one set of rows
// ---------------------------------------------------------------------
// rows: [{ x, y, w, wRecent, tagId }]; wRecent is the short-memory weight. The parameters of all kinds share one object.
function fitPatterns(rows, w) {
  const { mean, std } = weightedMoments(
    rows.map((r) => r.x),
    w
  );
  const X = rows.map((r) => r.x.map((v, j) => (j === 0 ? v : (v - mean[j]) / std[j])));
  return { weights: trainLogisticRegression(X, rows.map((r) => r.y), { weights: w }), mean, std };
}

export function fitAll(rows, { logMinutes = false } = {}) {
  const w = rows.map((r) => r.w);
  const y = rows.map((r) => r.y);
  const W = w.reduce((a, b) => a + b, 0);
  const baseRate = rows.reduce((a, r) => a + r.w * r.y, 0) / W;

  const keysOf = rows.map((r) => groupKeys(r.x, logMinutes, r.tagId));
  const counts = new Map();
  for (const keys of keysOf) for (const k of keys) counts.set(k, (counts.get(k) || 0) + 1);
  const columns = [...counts].filter(([k, n]) => !k.startsWith("tag:") || n >= MIN_TAG_ROWS).map(([k]) => k);
  const index = new Map(columns.map((k, i) => [k, i + 1]));
  const Xg = keysOf.map((keys) => {
    const row = Array(columns.length + 1).fill(0);
    row[0] = 1;
    for (const k of keys) if (index.has(k)) row[index.get(k)] = 1;
    return row;
  });
  const g = trainLogisticRegression(Xg, y, { weights: w });
  const round = (v) => Math.round(v * 1e5) / 1e5;
  return {
    baseRate,
    ...fitPatterns(rows, w),
    recent: fitPatterns(rows, rows.map((r) => r.wRecent)),
    logMinutes,
    groups: { bias: round(g[0]), effects: Object.fromEntries(columns.map((k, i) => [k, round(g[i + 1])])) },
  };
}

// ---------------------------------------------------------------------
// The contest
// ---------------------------------------------------------------------
// items:     known outcomes, oldest first: { y, w, shown } plus whatever
//            rowsFor needs. `shown` marks the ones the person can check for
//            themselves (a rating they gave, a length they set).
// rowsFor:   (trainItems, testItems) -> { train, test } rows. test rows may
//            only use what was known when each session started.
// weightOf:  how much an item counts in the test (recent ones more: what matters
//            is which model is right about this person now).
// Returns { kind, check }. `check` is null until there's something to test on.
export function runContest(items, { rowsFor, logMinutes = false, previousKind = null, minTrain = 15, weightOf = () => 1 }) {
  const first = Math.max(minTrain, items.length - CHECK_MAX);
  const testCount = items.length - first;
  if (testCount <= 0) return { kind: "patterns", check: null };

  const size = Math.ceil(testCount / CHECK_FOLDS);
  const results = [];
  for (let at = first; at < items.length; at += size) {
    const testItems = items.slice(at, at + size);
    const { train, test } = rowsFor(items.slice(Math.max(0, at - CHECK_TRAIN_MAX), at), testItems);
    const model = fitAll(train, { logMinutes });
    for (let i = 0; i < testItems.length; i++) {
      const p = {};
      for (const kind of KINDS) p[kind] = predictKind(kind, model, test[i].x, test[i].tagId);
      results.push({ y: testItems[i].y, w: testItems[i].w * weightOf(testItems[i]), shown: testItems[i].shown, p });
    }
  }

  const W = results.reduce((a, r) => a + r.w, 0);
  const miss = (r, kind) => (r.p[kind] - r.y) ** 2;
  const error = {};
  for (const kind of KINDS) error[kind] = results.reduce((a, r) => a + r.w * miss(r, kind), 0) / W;

  // Calls that turned out right, over the outcomes the person sees.
  const shown = results.filter((r) => r.shown);
  const right = (k) => shown.filter((r) => r.p[k] >= 0.5 === (r.y === 1)).length;

  let kind = "patterns";
  if (results.length >= MIN_CHECKED) {
    kind = "usual";
    for (const k of KINDS.slice(1)) {
      const gain = error.usual - error[k];
      const spread = results.reduce((a, r) => a + r.w * r.w * (miss(r, "usual") - miss(r, k) - gain) ** 2, 0);
      const se = Math.sqrt(spread) / W;
      const wins = k === previousKind ? gain > 0 : gain > WIN_MARGIN_SE * se && gain > 0;
      if (wins && error[k] < error[kind]) kind = k;
    }
  }

  const round = (v) => Math.round(v * 1e4) / 1e4;
  // How the third it was surest about really went, and the third it doubted.
  let split = null;
  if (kind !== "usual" && shown.length >= MIN_SPLIT) {
    const ranked = [...shown].sort((a, b) => a.p[kind] - b.p[kind]);
    const third = Math.floor(ranked.length / 3);
    const rate = (list) => round(list.reduce((a, r) => a + r.y, 0) / list.length);
    split = { sure: rate(ranked.slice(-third)), doubt: rate(ranked.slice(0, third)) };
  }
  return {
    kind,
    check: {
      tested: results.length,
      decided: results.length >= MIN_CHECKED,
      error: Object.fromEntries(KINDS.map((k) => [k, round(error[k])])),
      n: shown.length,
      right: right(kind),
      usualRight: right("usual"),
      ...split,
    },
  };
}
