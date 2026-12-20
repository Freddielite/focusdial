import { test } from "node:test";
import assert from "node:assert/strict";
import { buildForecast, typicalSession, windowLabel, nextPeakStart, smoothPath, FORECAST_MIN_CONFIDENCE } from "../src/forecast.js";
import { QUALITY_MODEL_VERSION, qualityVector } from "../src/learning.js";

// A model that likes the early morning: a positive weight on sin(hour) and a
// negative one on cos(hour) score the hours around 7 highest and the
// evening lowest. Everything else is inert.
function morningModel(confidence = 0.8) {
  const probe = qualityVector({ hour: 9, weekday: 2, sessionMinutes: 45, hasTask: false, ctx: { minutesLoggedTodayBefore: 0, hoursSinceLastSession: 2 }, deepWork: false });
  const weights = probe.map(() => 0);
  weights[1] = 1.6; // sin(hour): positive in the morning (hours 0-12)
  weights[2] = -0.6; // cos(hour)
  const mean = probe.map(() => 0);
  const std = probe.map(() => 1);
  return { version: QUALITY_MODEL_VERSION, weights, mean, std, confidence };
}

const day = new Date(2026, 11, 21, 8, 0, 0); // a Monday morning, local time

function session(id, startH, mins, extra = {}) {
  const a = new Date(2026, 11, 14, startH, 0, 0);
  return { id, started_at: a.toISOString(), ended_at: new Date(a.getTime() + mins * 60000).toISOString(), tag_id: "t1", task_id: null, ...extra };
}

test("no model, or a young one, means 'learning' with no curve", () => {
  assert.equal(buildForecast(null, { date: day }).state, "learning");
  assert.equal(buildForecast(morningModel(FORECAST_MIN_CONFIDENCE - 0.1), { date: day }).state, "learning");
  assert.equal(buildForecast({ ...morningModel(), version: "old" }, { date: day }).state, "learning");
});

test("a morning-loving model puts the peak in the morning and the dip in the evening", () => {
  const f = buildForecast(morningModel(), { sessions: [session("a", 9, 45)], date: day, startHour: 6, endHour: 21, activeStart: 6, activeEnd: 21 });
  assert.equal(f.state, "ready");
  assert.equal(f.points.length, 16);
  assert.ok(f.peak.start >= 6 && f.peak.start <= 9, `peak at ${f.peak.start}`);
  assert.ok(f.dip.start >= 16, `dip at ${f.dip.start}`);
  assert.equal(f.peak.end - f.peak.start, 2);
  assert.ok(f.dip.start > f.peak.end || f.dip.end <= f.peak.start, "the dip never overlaps the peak");
  assert.ok(f.peak.p > f.dip.p);
});

test("confidence shrinks the curve toward neutral", () => {
  const opts = { sessions: [session("a", 9, 45)], date: day, startHour: 6, endHour: 21, activeStart: 6, activeEnd: 21 };
  const sure = buildForecast(morningModel(0.9), opts);
  const unsure = buildForecast(morningModel(0.3), opts);
  const spread = (f) => Math.max(...f.points.map((p) => p.p)) - Math.min(...f.points.map((p) => p.p));
  assert.ok(spread(sure) > spread(unsure));
});

test("a model with no hour effect is 'flat': no peak or dip is claimed", () => {
  const m = morningModel();
  m.weights = m.weights.map(() => 0);
  const f = buildForecast(m, { sessions: [session("a", 9, 45)], date: day, startHour: 6, endHour: 21, activeStart: 6, activeEnd: 21 });
  assert.equal(f.state, "flat");
  assert.equal(f.peak, null);
  assert.deepEqual(f.shape, [], "nothing is drawn when no hour stands out");
});

test("a modest but real hour effect still counts, even from a model that isn't very sure", () => {
  // Blended toward neutral by a low confidence, this spread would be tiny;
  // the model's own hour effect is what's judged.
  const m = morningModel(0.3);
  m.weights[1] = 0.22;
  m.weights[2] = -0.09;
  const f = buildForecast(m, { sessions: [session("a", 9, 45)], date: day, startHour: 6, endHour: 21, activeStart: 6, activeEnd: 21 });
  assert.equal(f.state, "ready");
  const blendedSpread = Math.max(...f.points.map((p) => p.p)) - Math.min(...f.points.map((p) => p.p));
  assert.ok(blendedSpread < 0.06, "what is displayed as a probability stays cautious");
  assert.equal(f.shape.length, f.points.length);
  assert.equal(Math.max(...f.shape.map((s) => s.v)), 1, "the drawn shape uses the full height");
  assert.equal(Math.min(...f.shape.map((s) => s.v)), 0);
});

test("smoothPath makes a path through the points", () => {
  const d = smoothPath([[0, 10], [10, 0], [20, 10]]);
  assert.match(d, /^M0\.00 10\.00 L/);
  assert.ok(d.includes("Q"));
  assert.equal(smoothPath([[0, 0]]), "");
});

test("typical session: median length, task majority, busiest tag", () => {
  const t = typicalSession([session("a", 9, 30, { tag_id: "x", task_id: "k" }), session("b", 10, 60, { tag_id: "x", task_id: "k" }), session("c", 11, 90, { tag_id: "y" })]);
  assert.equal(t.minutes, 60);
  assert.equal(t.hasTask, true);
  assert.equal(t.tagId, "x");
  assert.equal(typicalSession([]).minutes, 45, "a sensible default");
});

test("window labels read naturally", () => {
  assert.equal(windowLabel(9, 11), "9 to 11 AM");
  assert.equal(windowLabel(11, 13), "11 AM to 1 PM");
  assert.equal(windowLabel(13, 15), "1 to 3 PM");
  assert.equal(windowLabel(23, 25), "11 PM to 1 AM");
});

test("the reminder goes to today's peak if it is still ahead, else tomorrow's", () => {
  const forToday = { peak: { start: 10, end: 12, p: 0.9 } };
  const forTomorrow = { peak: { start: 9, end: 11, p: 0.9 } };
  const early = nextPeakStart(new Date(2026, 11, 21, 8, 0), forToday, forTomorrow);
  assert.equal(early.day, "today");
  assert.equal(early.when.getHours(), 10);
  const late = nextPeakStart(new Date(2026, 11, 21, 15, 0), forToday, forTomorrow);
  assert.equal(late.day, "tomorrow");
  assert.equal(late.when.getDate(), 22);
  assert.equal(late.when.getHours(), 9);
  const tooClose = nextPeakStart(new Date(2026, 11, 21, 9, 50), forToday, forTomorrow);
  assert.equal(tooClose.day, "tomorrow", "less than 15 minutes ahead doesn't count");
  assert.equal(nextPeakStart(new Date(), { peak: null }, { peak: null }), null);
});
