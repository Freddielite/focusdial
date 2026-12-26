// Adaptive learning (src/learning.js + backend/src/lib/qualityModel.js +
// backend/src/lib/nextupLearning.js). Run with: npm test (from frontend/).
//
// This file imports the backend's training code directly (both are pure
// ESM) so the one real risk in this design - the browser and the server
// building different feature vectors - fails a test instead of silently
// misscoring forever.

// A zone far from UTC, so a time-zone mistake can't hide. Set before any
// Date is made; node --test runs each file in its own process.
process.env.TZ = "America/New_York";

const { test } = await import("node:test");
const assert = (await import("node:assert/strict")).default;
const backend = await import("../../backend/src/lib/qualityModel.js");
const nextupBackend = await import("../../backend/src/lib/nextupLearning.js");
const learning = await import("../src/learning.js");
const { PRIORITY_WEIGHTS } = await import("../src/priorityWeights.js");
const { computeProfile } = await import("../src/profile.js");

const TZ = { timezone: "America/New_York", offsetMinutes: -300 };

function rng(seed) {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

function session(id, start, minutes, extra = {}) {
  return {
    id,
    tag_id: extra.tag_id ?? "tag-a",
    task_id: extra.task_id ?? null,
    started_at: start.toISOString(),
    ended_at: new Date(start.getTime() + minutes * 60000).toISOString(),
    quality: extra.quality ?? null,
    source: extra.source ?? "timer",
    planned_minutes: extra.planned_minutes ?? null,
  };
}

// 70 days: morning sessions (9am local) go well, evening ones (9pm) don't.
function morningPerson({ rated = true, days = 70, seed = 5 } = {}) {
  const r = rng(seed);
  const now = new Date(2026, 11, 18, 8, 0);
  const sessions = [];
  let id = 1;
  for (let d = days; d >= 1; d--) {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - d);
    for (const hour of [9, 21]) {
      const start = new Date(day.getFullYear(), day.getMonth(), day.getDate(), hour, Math.floor(r() * 20));
      const good = hour === 9 ? r() < 0.85 : r() < 0.15;
      const planned = 50;
      const minutes = rated ? 30 + r() * 30 : good ? 50 + r() * 5 : 10 + r() * 15;
      sessions.push(
        session(id++, start, minutes, {
          quality: rated ? (good ? "focused" : "distracted") : null,
          planned_minutes: planned,
        })
      );
    }
  }
  return { sessions, now };
}

test("frontend and backend build identical feature vectors", () => {
  const r = rng(11);
  for (let i = 0; i < 200; i++) {
    const args = {
      hour: r() * 24,
      weekday: Math.floor(r() * 7),
      sessionMinutes: r() * 120,
      plannedMinutes: 5 + Math.floor(r() * 120),
      hasTask: r() < 0.5,
      ctx: { minutesLoggedTodayBefore: r() * 300, hoursSinceLastSession: r() * 40 },
      deepWork: r() < 0.5,
    };
    assert.deepEqual(learning.qualityVector(args), backend.qualityVector(args));
    assert.deepEqual(learning.completionVector(args), backend.completionVector(args));
  }
  assert.equal(learning.QUALITY_MODEL_VERSION, backend.QUALITY_MODEL_VERSION);
  assert.equal(learning.COMPLETION_MODEL_VERSION, backend.COMPLETION_MODEL_VERSION);
  assert.deepEqual(backend.QUALITY_FEATURES.length, learning.qualityVector({ hour: 1, weekday: 1, sessionMinutes: 1, hasTask: 1, ctx: { minutesLoggedTodayBefore: 0, hoursSinceLastSession: 0 }, deepWork: 0 }).length);
});

test("deep-work flag matches between frontend and backend", () => {
  const { sessions } = morningPerson();
  sessions.push(session(9999, new Date(2026, 10, 1, 10), 10, { tag_id: "tag-short" }));
  const back = backend.buildTagStats(sessions);
  const front = learning.buildTagMedians(sessions);
  for (const tag of ["tag-a", "tag-short", "missing", null]) {
    assert.equal(learning.isDeepWork(tag, front), backend.isDeepWork(tag, back), `tag ${tag}`);
  }
});

test("Next up base weights and learned weights match the backend", () => {
  assert.deepEqual(nextupBackend.BASE_WEIGHTS, PRIORITY_WEIGHTS);
  const theta = { urgency: 0.7, staleness: -0.4, peakFit: 1.5 };
  const a = learning.effectiveWeights(theta);
  const b = nextupBackend.effectiveWeights(nextupBackend.normalizeState({ theta }).theta);
  for (const k of Object.keys(PRIORITY_WEIGHTS)) assert.ok(Math.abs(a[k] - b[k]) < 1e-12, k);
});

test("quality model learns in local time: 9am in New York is 9am", () => {
  const { sessions, now } = morningPerson();
  const model = backend.trainQualityModel(sessions, { tz: TZ, now });
  assert.ok(model, "model should train");
  assert.equal(model.version, "quality-3");
  const at = (h) =>
    learning.predict(
      model,
      learning.qualityVector({
        hour: h,
        weekday: 2,
        sessionMinutes: 45,
        hasTask: false,
        ctx: { minutesLoggedTodayBefore: 0, hoursSinceLastSession: 12 },
        deepWork: true,
      })
    );
  assert.ok(at(9) > 0.7, `9am should look good, got ${at(9)}`);
  assert.ok(at(21) < 0.35, `9pm should look bad, got ${at(21)}`);
  assert.ok(at(9) - at(21) > 0.4);
});

test("the old UTC training would have learned the wrong hours", () => {
  // Same data trained as if the user lived in UTC (what quality-1 did on
  // the server): 9am New York is 2pm UTC, so its "good hour" lands at 2pm.
  const { sessions, now } = morningPerson();
  const wrong = backend.trainQualityModel(sessions, { tz: { timezone: "UTC" }, now });
  const right = backend.trainQualityModel(sessions, { tz: TZ, now });
  const vec = (h) => learning.qualityVector({ hour: h, weekday: 2, sessionMinutes: 45, hasTask: false, ctx: { minutesLoggedTodayBefore: 0, hoursSinceLastSession: 12 }, deepWork: true });
  assert.ok(learning.predict(right, vec(9)) > learning.predict(wrong, vec(9)) + 0.2);
});

test("learns from finished vs stopped-early sessions with no ratings at all", () => {
  const { sessions, now } = morningPerson({ rated: false });
  const model = backend.trainQualityModel(sessions, { tz: TZ, now });
  assert.ok(model, "implicit labels alone should be enough");
  assert.equal(model.ratings, 0);
  assert.ok(model.implicit > 100);
  const vec = (h) => learning.qualityVector({ hour: h, weekday: 2, sessionMinutes: 45, hasTask: false, ctx: { minutesLoggedTodayBefore: 0, hoursSinceLastSession: 12 }, deepWork: true });
  assert.ok(learning.predict(model, vec(9)) > learning.predict(model, vec(21)));
});

test("starts early and grows more confident with data", () => {
  const few = morningPerson({ days: 9 });
  const many = morningPerson({ days: 70 });
  const small = backend.trainQualityModel(few.sessions, { tz: TZ, now: few.now });
  const big = backend.trainQualityModel(many.sessions, { tz: TZ, now: many.now });
  assert.ok(small, "18 rated sessions is enough to start (the old bar was 40)");
  assert.ok(small.confidence < big.confidence);
  // Below the bar there is no model, not a confident-looking one.
  const tiny = morningPerson({ days: 4 });
  assert.equal(backend.trainQualityModel(tiny.sessions, { tz: TZ, now: tiny.now }), null);
});

test("recent sessions outweigh old ones", () => {
  // Morning person for 60 days, then 30 days where evenings go well.
  const r = rng(3);
  const now = new Date(2026, 11, 18, 8, 0);
  const sessions = [];
  let id = 1;
  for (let d = 90; d >= 1; d--) {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - d);
    const flipped = d <= 30;
    for (const hour of [9, 21]) {
      const good = (hour === 9) !== flipped ? r() < 0.85 : r() < 0.15;
      sessions.push(session(id++, new Date(day.getFullYear(), day.getMonth(), day.getDate(), hour), 40, { quality: good ? "focused" : "distracted" }));
    }
  }
  const model = backend.trainQualityModel(sessions, { tz: TZ, now });
  const vec = (h) => learning.qualityVector({ hour: h, weekday: 2, sessionMinutes: 40, hasTask: false, ctx: { minutesLoggedTodayBefore: 0, hoursSinceLastSession: 12 }, deepWork: true });
  assert.ok(learning.predict(model, vec(21)) > learning.predict(model, vec(9)), "the newer pattern should win");
});

test("suggests a length for right now from finished vs abandoned sessions", () => {
  // Finishes 50-minute sessions in the morning, only 25-minute ones at night.
  const r = rng(9);
  const now = new Date(2026, 11, 18, 9, 0);
  const sessions = [];
  let id = 1;
  for (let d = 40; d >= 1; d--) {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - d);
    const plan = (hour, planned, finishes) =>
      sessions.push(session(id++, new Date(day.getFullYear(), day.getMonth(), day.getDate(), hour), finishes ? planned : planned * 0.4, { planned_minutes: planned }));
    plan(9, 50, r() < 0.9);
    plan(21, 50, r() < 0.1);
    plan(22, 25, r() < 0.9);
  }
  const model = backend.trainCompletionModel(sessions, { tz: TZ, now });
  assert.ok(model);
  const morning = learning.suggestLengthToday(model, { sessions, now, tagId: null });
  // The end of a usual day: the morning block done, the 9pm one given up on.
  const today = [
    session(id++, new Date(2026, 11, 18, 9), 50, { planned_minutes: 50 }),
    session(id++, new Date(2026, 11, 18, 21), 20, { planned_minutes: 50 }),
  ];
  const night = learning.suggestLengthToday(model, { sessions: [...sessions, ...today], now: new Date(2026, 11, 18, 22, 0), tagId: null });
  assert.ok(morning.minutes >= 50, `morning ${morning.minutes}`);
  assert.ok(night.minutes < morning.minutes, `night ${night.minutes} vs morning ${morning.minutes}`);
  assert.ok(night.probability >= learning.SHORT_FINISH_MIN);
  assert.equal(learning.suggestLengthToday(null, { sessions, now }), null);
  // Never suggests a length outside what was ever planned (25-50 here).
  assert.equal(model.plannedMax, 50);
  assert.ok(morning.options.every((o) => o.minutes <= 55), JSON.stringify(morning.options));
});

test("blends a young model toward neutral in Next up", () => {
  const { sessions, now } = morningPerson();
  const model = backend.trainQualityModel(sessions, { tz: TZ, now });
  const at9 = new Date(2026, 11, 18, 9, 0);
  const full = learning.qualityFactorForTask({ ...model, confidence: 1 }, { task: { tag_id: "tag-a" }, sessionMinutes: 45, sessions, tagMedians: learning.buildTagMedians(sessions), now: at9 });
  const young = learning.qualityFactorForTask({ ...model, confidence: 0.2 }, { task: { tag_id: "tag-a" }, sessionMinutes: 45, sessions, tagMedians: learning.buildTagMedians(sessions), now: at9 });
  assert.ok(full > young && young > 0.5);
  assert.equal(learning.qualityFactorForTask({ ...model, version: "quality-1" }, { task: {}, sessionMinutes: 45, sessions, tagMedians: new Map(), now: at9 }), 0.5);
});

// ---- Rhythm shift ----
function shiftedUser({ shiftAfterDays = 25, total = 85, newHour = 15, oldHour = 9, gapDays = 0 } = {}) {
  const r = rng(21);
  const now = new Date(2026, 11, 18, 12, 0);
  const sessions = [];
  let id = 1;
  for (let d = total; d >= 1; d--) {
    if (d > shiftAfterDays && d <= shiftAfterDays + gapDays) continue;
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - d);
    if (r() < 0.15) continue;
    const hour = d <= shiftAfterDays ? newHour : oldHour;
    sessions.push(session(id++, new Date(day.getFullYear(), day.getMonth(), day.getDate(), hour, Math.floor(r() * 40)), 45 + r() * 30));
    sessions.push(session(id++, new Date(day.getFullYear(), day.getMonth(), day.getDate(), hour + 1, 30), 30 + r() * 20));
  }
  return { sessions, now };
}

test("notices when someone's working hours move", () => {
  const { sessions, now } = shiftedUser();
  const shift = learning.computeRhythmShift(sessions, now);
  assert.ok(shift, "shift should be found");
  assert.equal(shift.kind, "time");
  assert.equal(shift.direction, "later");
  assert.ok(Math.abs(shift.daysAgo - 25) <= 3, `found ${shift.daysAgo} days ago`);
  assert.ok(shift.hoursMoved > 4.5 && shift.hoursMoved < 7.5, `moved ${shift.hoursMoved}`);
});

test("a steady person has no rhythm shift, and a break isn't one", () => {
  const steady = shiftedUser({ newHour: 9 });
  assert.equal(learning.computeRhythmShift(steady.sessions, steady.now), null);
  const withBreak = shiftedUser({ newHour: 9, gapDays: 20 });
  assert.equal(learning.computeRhythmShift(withBreak.sessions, withBreak.now), null);
});

test("notices doing a lot more each day", () => {
  const r = rng(4);
  const now = new Date(2026, 11, 18, 12, 0);
  const sessions = [];
  let id = 1;
  for (let d = 80; d >= 1; d--) {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - d);
    const blocks = d <= 20 ? 4 : 1;
    for (let b = 0; b < blocks; b++) sessions.push(session(id++, new Date(day.getFullYear(), day.getMonth(), day.getDate(), 10 + b, 0), 40 + r() * 15));
  }
  const shift = learning.computeRhythmShift(sessions, now);
  assert.ok(shift);
  assert.equal(shift.kind, "volume");
  assert.equal(shift.direction, "more");
});

test("the profile re-learns peak hours from the new pattern, unless told not to", () => {
  const { sessions, now } = shiftedUser({ shiftAfterDays: 20 });
  const p = computeProfile({ sessions, now });
  assert.ok(p.rhythmShift);
  assert.ok(p.peakWindow.sinceShift, "peak should come from after the shift");
  assert.ok(p.peakWindow.startHour >= 14 && p.peakWindow.startHour <= 16, `peak at ${p.peakWindow.startHour}`);
  const ignored = computeProfile({ sessions, now, ignoreShiftSignature: p.rhythmShift.signature });
  assert.ok(ignored.rhythmShift.ignored);
  assert.equal(ignored.peakWindow.sinceShift, undefined);
  assert.match(p.weeklyNote.findings[0], /rhythm moved later/);
});

// ---- Corrections ----
test("corrections hold for one finding, for a while", () => {
  const now = new Date(2026, 11, 18);
  const corrections = { peakWindow: { signature: "9-11", at: new Date(2026, 11, 1).toISOString() } };
  assert.equal(learning.isCorrected(corrections, "peakWindow", "9-11", now), true);
  assert.equal(learning.isCorrected(corrections, "peakWindow", "20-22", now), false, "a different finding shows again");
  assert.equal(learning.isCorrected(corrections, "peakWindow", "9-11", new Date(2027, 2, 1)), false, "expires");
  assert.equal(learning.isCorrected(null, "peakWindow", "9-11", now), false);
});

// ---- Next up learning ----
test("Next up learns what this person goes for", () => {
  const r = rng(8);
  const task = () => Object.fromEntries(Object.keys(PRIORITY_WEIGHTS).map((k) => [k, r()]));
  let state = nextupBackend.emptyState();
  for (let i = 0; i < 25; i++) {
    const opts = [task(), task(), task()].sort((a, b) => b.staleness - a.staleness);
    state = nextupBackend.applyEvent(state, { kind: "nextup_pick", chosen: opts[0], others: opts.slice(1) });
  }
  const w = learning.effectiveWeights(state.theta);
  assert.ok(w.staleness > PRIORITY_WEIGHTS.staleness * 1.5, `staleness ${w.staleness}`);
  const sum = Object.values(w).reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(sum - 1) < 1e-9, "weights still sum to 1");
  const shift = learning.describeRankingShift(state);
  assert.equal(shift.more[0].key, "staleness");
  // Clamped: no factor is ever switched off or allowed to dominate.
  for (const k of Object.keys(PRIORITY_WEIGHTS)) assert.ok(Math.abs(state.theta[k]) <= nextupBackend.THETA_LIMIT);
});

test("bad reaction payloads are rejected", () => {
  assert.equal(nextupBackend.cleanScores({ urgency: 7 }), null);
  assert.equal(nextupBackend.cleanScores({ urgency: "x" }), null);
  assert.equal(nextupBackend.cleanScores([]), null);
  assert.deepEqual(nextupBackend.cleanScores({ urgency: 0.4, evil: 3 }), { urgency: 0.4 });
});
