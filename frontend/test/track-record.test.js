// "A brain that checks itself": the contest between models (backend
// lib/modelContest.js), and what the app says about its own score.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as backend from "../../backend/src/lib/qualityModel.js";
import { KINDS, trainLogisticRegression } from "../../backend/src/lib/modelContest.js";
import { scorePredictions } from "../../backend/src/lib/predictionScore.js";
import * as learning from "../src/learning.js";
import { buildForecast, flatMessage } from "../src/forecast.js";
import { describeTrackRecord, recentGuesses } from "../src/trackRecord.js";

function rng(seed) {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}
const NOW = new Date(2026, 11, 18, 8, 0);

// Three sessions a day; `odds(hour, tag)` is the chance one goes well.
function person(odds, { days = 80, seed = 101 } = {}) {
  const r = rng(seed);
  const out = [];
  let id = 1;
  for (let d = days; d >= 1; d--) {
    for (const hour of [9, 14, 20]) {
      const tag = ["a", "b", "c"][Math.floor(r() * 3)];
      const planned = [25, 50][Math.floor(r() * 2)];
      const good = r() < odds(hour, tag);
      const start = new Date(2026, 11, 18 - d, hour, Math.floor(r() * 30));
      out.push({
        id: id++,
        tag_id: tag,
        task_id: null,
        started_at: start.toISOString(),
        ended_at: new Date(start.getTime() + planned * (good ? 1 : 0.4) * 60000).toISOString(),
        quality: good ? "focused" : "distracted",
        source: "timer",
        planned_minutes: planned,
      });
    }
  }
  return out;
}

test("the browser and the server predict the same, for every contestant", () => {
  const r = rng(7);
  const sessions = person((h, t) => (h === 9 ? 0.8 : 0.4) + (t === "a" ? 0.15 : 0));
  for (const [model, vector] of [
    [backend.trainQualityModel(sessions, { now: NOW }), (o) => learning.qualityVector({ ...o, sessionMinutes: o.minutes })],
    [backend.trainCompletionModel(sessions, { now: NOW }), (o) => learning.completionVector({ ...o, plannedMinutes: o.minutes })],
  ]) {
    // As the browser gets it: through JSON.
    const sent = JSON.parse(JSON.stringify(model));
    for (let i = 0; i < 300; i++) {
      const raw = vector({
        hour: i < 24 ? i : r() * 24,
        weekday: Math.floor(r() * 7),
        minutes: [25, 30, 50, 60, 90][i % 5],
        hasTask: r() < 0.5,
        ctx: { minutesLoggedTodayBefore: r() * 200, hoursSinceLastSession: r() * 30 },
        deepWork: r() < 0.5,
      });
      const tag = ["a", "b", "c", "new", null][i % 5];
      assert.deepEqual(learning.groupKeys(raw, sent.logMinutes, tag), backend.groupKeys(raw, model.logMinutes, tag));
      for (const kind of KINDS) {
        const p = learning.predictKind(kind, sent, raw, tag);
        assert.ok(p > 0 && p < 1, `${kind} ${p}`);
        assert.equal(p, backend.predictKind(kind, model, raw, tag), kind);
      }
    }
  }
});

test("groups: whole hours and lengths land on the right side", () => {
  const keys = (hour, minutes) =>
    learning.groupKeys(
      learning.completionVector({ hour, weekday: 2, plannedMinutes: minutes, hasTask: false, ctx: { minutesLoggedTodayBefore: 0, hoursSinceLastSession: 1 }, deepWork: false }),
      true,
      null
    );
  assert.deepEqual(keys(12, 30), ["part:midday", "length:short"]);
  assert.deepEqual(keys(9, 60), ["part:morning", "length:medium"]);
  assert.deepEqual(keys(22, 61), ["part:night", "length:long"]);
  assert.deepEqual(keys(0, 25), ["part:night", "length:short"]);
  assert.deepEqual(keys(5, 25), ["part:early", "length:short"]);
});

test("a real pattern wins the contest, and is tested on sessions it hadn't seen", () => {
  const hours = backend.trainQualityModel(person((h) => (h === 9 ? 0.9 : h === 14 ? 0.6 : 0.15)), { now: NOW });
  assert.notEqual(hours.kind, "usual");
  assert.ok(hours.check.right > hours.check.usualRight, JSON.stringify(hours.check));
  // Only the tag matters: the model that can't see tags must not win.
  const tags = backend.trainQualityModel(person((h, t) => (t === "a" ? 0.9 : t === "b" ? 0.6 : 0.15)), { now: NOW });
  assert.ok(["tags", "blend"].includes(tags.kind), tags.kind);
  assert.ok(tags.groups.effects["tag:a"] > tags.groups.effects["tag:c"] + 1);
});

test("knowing good mornings from so-so evenings counts, even when both are likelier than not", () => {
  let found = 0;
  for (let seed = 1; seed <= 10; seed++) {
    const m = backend.trainQualityModel(person((h) => (h === 9 ? 0.97 : 0.5), { days: 45, seed: seed * 7919 }), { now: NOW });
    if (m.kind === "usual") continue;
    found++;
    assert.ok(m.check.sure > m.check.doubt, JSON.stringify(m.check));
  }
  assert.ok(found >= 8, `${found} of 10`);
});

test("with no pattern, it nearly always admits its guess is no better than usual", () => {
  let invented = 0;
  for (let seed = 1; seed <= 40; seed++) {
    if (backend.trainQualityModel(person(() => 0.65, { days: 50, seed: seed * 7919 }), { now: NOW }).kind !== "usual") invented++;
  }
  assert.ok(invented <= 6, `${invented} of 40`);
});

test("the winner stays while it is still ahead", () => {
  const sessions = person((h) => (h === 9 ? 0.7 : 0.58), { days: 60, seed: 5 });
  const fresh = backend.trainQualityModel(sessions, { now: NOW });
  const e = fresh.check.error;
  const ahead = KINDS.slice(1).filter((k) => e[k] < e.usual);
  for (const k of ahead) assert.notEqual(backend.trainQualityModel(sessions, { now: NOW, previousKind: k }).kind, "usual", k);
});

test("the test can't see how long a session ran", () => {
  // Open-ended sessions: the bad ones are short, which nobody knows at the start.
  const r = rng(11);
  const sessions = person(() => 0.6, { days: 60, seed: 77 }).map((s) => {
    const minutes = s.quality === "focused" ? 45 + r() * 20 : 5 + r() * 10;
    return { ...s, planned_minutes: null, ended_at: new Date(new Date(s.started_at).getTime() + minutes * 60000).toISOString() };
  });
  const m = backend.trainQualityModel(sessions, { now: NOW });
  assert.ok(m.check.right / m.check.n < 0.75, `suspiciously good: ${m.check.right} of ${m.check.n}`);
});

test("Newton's fit is the true optimum (gradient is zero)", () => {
  const r = rng(3);
  const X = Array.from({ length: 80 }, () => [1, r() * 2 - 1, r() * 2 - 1]);
  const y = X.map((x) => (r() < learning.sigmoid(0.5 + 2 * x[1]) ? 1 : 0));
  const t = trainLogisticRegression(X, y);
  for (let j = 0; j < 3; j++) {
    const g = X.reduce((a, x, i) => a + (learning.sigmoid(x[0] * t[0] + x[1] * t[1] + x[2] * t[2]) - y[i]) * x[j], 0) + (j ? backend.PRIOR_STRENGTH * t[j] : 0);
    assert.ok(Math.abs(g) < 1e-4, `gradient ${j}: ${g}`);
  }
  assert.ok(trainLogisticRegression([[1, 1], [1, -1]], [1, 0]).every(Number.isFinite), "perfectly separable is fine");
});

test("a model that knows no better steers nothing", () => {
  const sessions = person((h) => (h === 9 ? 0.9 : 0.2));
  const q = { ...backend.trainQualityModel(sessions, { now: NOW }), kind: "usual" };
  const c = { ...backend.trainCompletionModel(sessions, { now: NOW }), kind: "usual" };
  assert.equal(learning.qualityFactorForTask(q, { task: { tag_id: "a" }, sessionMinutes: 25, sessions, tagMedians: new Map(), now: NOW }), 0.5);
  assert.equal(learning.suggestLengthToday(c, { sessions, now: NOW }), null);
  const fc = buildForecast(q, { sessions, date: NOW });
  assert.equal(fc.state, "flat");
  assert.match(flatMessage(fc), /No hour is reliably better/);
});

test("never calls short sessions best when you rarely finish them, or before it's tested", () => {
  const sessions = person((h) => (h === 9 ? 0.9 : 0.2));
  const real = backend.trainCompletionModel(sessions, { now: NOW });
  // A model that gives `short` to 25 minutes and less to longer ones.
  const withOdds = (short, slope, check = { decided: true }) => ({
    ...real, kind: "patterns", check, confidence: 0.6, plannedMin: 25, plannedMax: 50,
    weights: [Math.log(short / (1 - short)), 0, 0, 0, slope, 0, 0, 0, 0],
    mean: [0, 0, 0, 0, Math.log(25), 0, 0, 0, 0], std: Array(9).fill(1),
  });
  const suggest = (m) => learning.suggestLengthToday(m, { sessions, now: NOW });
  assert.equal(suggest(withOdds(0.06, -1)), null, "6% is not landing best");
  assert.equal(suggest(withOdds(0.6, 0)), null, "no better than a longer one");
  assert.equal(suggest(withOdds(0.6, -2)).shortDay, true);
  assert.equal(suggest(withOdds(0.6, -2, { decided: false })), null);
  assert.equal(suggest(withOdds(0.9, 0)).minutes, 50);
});

test("a change of rhythm: thin evidence is an early read, and half a day has no direction", async () => {
  const { rhythmShiftText } = await import("../src/profile.js");
  const s = [];
  let id = 1;
  const add = (daysAgo, hour) => s.push({ id: id++, started_at: new Date(2026, 11, 18 - daysAgo, hour, 0).toISOString(), ended_at: new Date(2026, 11, 18 - daysAgo, hour, 50).toISOString() });
  for (let d = 110; d > 64; d--) add(d, 13);
  for (const d of [64, 56, 48, 40, 32, 24, 16, 8, 2]) add(d, 1);
  const shift = learning.computeRhythmShift(s, new Date(2026, 11, 18, 16, 0));
  assert.equal(shift.activeDaysAfter, 9);
  assert.equal(shift.confidence, "low");
  assert.match(rhythmShiftText(shift), /^Your rhythm moved about 64 days ago: .*1\s?AM instead of 1\s?PM/);
});

test("early mornings plus late evenings aren't a move to the middle of the night", () => {
  const s = [];
  let id = 1;
  const add = (daysAgo, hour) => s.push({ id: id++, started_at: new Date(2026, 11, 18 - daysAgo, hour, 0).toISOString(), ended_at: new Date(2026, 11, 18 - daysAgo, hour, 50).toISOString() });
  for (let d = 60; d > 15; d--) add(d, 13);
  for (let d = 15; d > 0; d--) add(d, d % 2 ? 5 : 21), add(d, d % 2 ? 6 : 22);
  const shift = learning.computeRhythmShift(s, new Date(2026, 11, 18, 16, 0));
  assert.notEqual(shift?.kind, "time");
});

const prediction = (i, o = {}) => ({
  session_id: `s${i}`,
  started_at: new Date(2026, 11, 18, 9, -60 * i).toISOString(),
  ended_at: new Date(2026, 11, 18, 9, -60 * i + 25).toISOString(),
  planned_minutes: 25,
  predicted_minutes: 25,
  quality: "focused",
  p_focus: 0.8,
  usual_focus: 0.6,
  p_finish: 0.3,
  usual_finish: 0.6,
  tag_name: "Research",
  ...o,
});

test("scoring: only what somebody can check counts", () => {
  const s = scorePredictions([
    prediction(1),
    prediction(2, { quality: "neutral" }),
    prediction(3, { quality: null }),
    prediction(4, { planned_minutes: null }), // paused
    prediction(5, { p_finish: null, predicted_minutes: null }),
  ]);
  assert.deepEqual([s.focus.n, s.focus.right, s.focus.usualRight], [4, 3, 3]);
  assert.deepEqual([s.finish.n, s.finish.right, s.finish.usualRight], [3, 0, 3]);
  assert.equal(scorePredictions(Array.from({ length: 50 }, (_, i) => prediction(i))).focus.n, 20);
});

const model = (kind, check) => ({ kind, check: { decided: true, n: 60, right: 41, usualRight: 38, ...check } });
const live = (n, right, usualRight) => ({ n, right, usualRight, calls: [] });

test("what it says: tested first, live once there are ten, and always against the usual guess", () => {
  assert.equal(describeTrackRecord({ score: null, focusModel: null, finishModel: null }), null);
  assert.equal(describeTrackRecord({ score: null, focusModel: model("patterns", { decided: false }) }), null);

  const tested = describeTrackRecord({ score: { focus: live(3, 2, 2), finish: live(4, 1, 2) }, focusModel: model("tags"), finishModel: model("usual", { right: 38 }) });
  assert.equal(tested.live, false);
  assert.equal(tested.rows.length, 2);
  assert.match(tested.evidence, /would get 38\. .*after 10 \(4 so far\)/);

  const mixed = describeTrackRecord({ score: { focus: live(3, 2, 2), finish: live(20, 14, 12) }, focusModel: model("tags"), finishModel: model("patterns") });
  assert.deepEqual([mixed.live, mixed.rows.length, mixed.right, mixed.n], [true, 1, 14, 20], "live and tested aren't mixed");

  const even = describeTrackRecord({ score: { focus: live(20, 14, 14) }, focusModel: model("patterns") });
  assert.match(even.evidence, /get 14 too, so I'm not ahead yet/);
  const behind = describeTrackRecord({ score: { focus: live(20, 12, 14) }, focusModel: model("patterns") });
  assert.match(behind.evidence, /behind/);
  const odds = describeTrackRecord({ score: { focus: live(20, 13, 14) }, focusModel: model("tags", { sure: 0.94, doubt: 0.48 }) });
  assert.match(odds.evidence, /would get 14\. But I can tell your better times apart: in my test, 94% of .* felt focused, and 48%/);
  const usual = describeTrackRecord({ score: { focus: live(20, 14, 14) }, focusModel: model("usual") });
  assert.equal(usual.evidence, "Nothing I tried beats your usual result, so I'm not steering you by it.");
});

test("the latest guesses, one entry per session, newest first", () => {
  const g = recentGuesses(scorePredictions([prediction(1), prediction(2, { quality: null })]));
  assert.deepEqual(g.map((x) => x.id), ["s1", "s2"]);
  assert.deepEqual(g[0].guesses.map((x) => [x.text, x.right]), [
    ["Felt focused, as expected", true],
    ["Finished, expected to stop", false],
  ]);
  assert.equal(g[1].guesses.length, 1);
  assert.deepEqual(recentGuesses(null), []);
});

test("false starts teach nothing", () => {
  const sessions = person((h) => (h === 9 ? 0.9 : 0.2));
  const noise = sessions.slice(0, 60).map((s, i) => ({ ...s, id: `n${i}`, ended_at: new Date(new Date(s.started_at).getTime() + 60000).toISOString(), quality: "focused" }));
  const clean = backend.trainQualityModel(sessions, { now: NOW });
  assert.equal(backend.trainQualityModel([...sessions, ...noise], { now: NOW }).ratings, clean.ratings);
  assert.deepEqual(learning.buildTagMedians([...sessions, ...noise]), learning.buildTagMedians(sessions));
  const short = prediction(1, { ended_at: new Date(new Date(prediction(1).started_at).getTime() + 120000).toISOString() });
  assert.deepEqual([scorePredictions([short]).focus.n, scorePredictions([short]).finish.n], [0, 0]);
});
