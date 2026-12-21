import { test } from "node:test";
import assert from "node:assert/strict";
import { buildForecast, typicalSession, windowLabel, nextPeakStart, smoothPath, flatMessage, partOfDay, peakAdvice, dipAdvice, MIN_HOUR_SESSIONS, FORECAST_MIN_CONFIDENCE } from "../src/forecast.js";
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

// History with sessions in every hour from 6 to 21 (MIN_HOUR_SESSIONS each),
// the way a person who works across the day has.
function wideHistory() {
  const out = [];
  for (let h = 6; h <= 21; h++) for (let k = 0; k < MIN_HOUR_SESSIONS; k++) out.push(session(`w${h}-${k}`, h, 40));
  return out;
}

test("no model, or a young one, means 'learning' with no curve", () => {
  assert.equal(buildForecast(null, { date: day }).state, "learning");
  assert.equal(buildForecast(morningModel(FORECAST_MIN_CONFIDENCE - 0.1), { date: day }).state, "learning");
  assert.equal(buildForecast({ ...morningModel(), version: "old" }, { date: day }).state, "learning");
});

test("a morning-loving model puts the peak in the morning and the dip in the evening", () => {
  const f = buildForecast(morningModel(), { sessions: wideHistory(), date: day, startHour: 6, endHour: 21 });
  assert.equal(f.state, "ready");
  assert.equal(f.points.length, 16);
  assert.ok(f.peak.start >= 6 && f.peak.start <= 9, `peak at ${f.peak.start}`);
  assert.ok(f.dip.start >= 16, `dip at ${f.dip.start}`);
  assert.equal(f.peak.end - f.peak.start, 2);
  assert.ok(f.dip.start > f.peak.end || f.dip.end <= f.peak.start, "the dip never overlaps the peak");
  assert.ok(f.peak.p > f.dip.p);
});

test("confidence shrinks the curve toward neutral", () => {
  const opts = { sessions: wideHistory(), date: day, startHour: 6, endHour: 21 };
  const sure = buildForecast(morningModel(0.9), opts);
  const unsure = buildForecast(morningModel(0.3), opts);
  const spread = (f) => Math.max(...f.points.map((p) => p.p)) - Math.min(...f.points.map((p) => p.p));
  assert.ok(spread(sure) > spread(unsure));
});

test("a model with no hour effect is 'flat': no peak or dip is claimed", () => {
  const m = morningModel();
  m.weights = m.weights.map(() => 0);
  const f = buildForecast(m, { sessions: wideHistory(), date: day, startHour: 6, endHour: 21 });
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
  const f = buildForecast(m, { sessions: wideHistory(), date: day, startHour: 6, endHour: 21 });
  assert.equal(f.state, "ready");
  const blendedSpread = Math.max(...f.points.map((p) => p.p)) - Math.min(...f.points.map((p) => p.p));
  assert.ok(blendedSpread < 0.06, "what is displayed as a probability stays cautious");
  assert.equal(f.shape.length, f.points.length);
  const range = (f2) => Math.max(...f2.shape.map((s) => s.v)) - Math.min(...f2.shape.map((s) => s.v));
  assert.ok(range(f) > 0.25 && range(f) < 1, `a modest effect is drawn gently (range ${range(f).toFixed(2)})`);
  const strong = buildForecast(morningModel(0.9), { sessions: wideHistory(), date: day, startHour: 6, endHour: 21 });
  assert.ok(Math.abs(range(strong) - 1) < 1e-9, "a strong effect uses the full height");
  assert.ok(Math.max(...f.shape.map((s) => s.v)) <= 1 && Math.min(...f.shape.map((s) => s.v)) >= 0);
});

test("a small difference is shown and called slight, a bigger one clear or strong", () => {
  const weak = morningModel(0.6);
  weak.weights[1] = 0.09;
  weak.weights[2] = -0.04;
  const f = buildForecast(weak, { sessions: wideHistory(), date: day, startHour: 6, endHour: 21 });
  assert.equal(f.state, "ready", "a few points is shown, not hidden");
  assert.equal(f.strength, "slight");
  assert.ok(f.spread >= 0.02 && f.spread < 0.06, `spread ${f.spread}`);
  const strong = buildForecast(morningModel(0.9), { sessions: wideHistory(), date: day, startHour: 6, endHour: 21 });
  assert.equal(strong.strength, "strong");
  const none = morningModel();
  none.weights = none.weights.map(() => 0);
  assert.equal(buildForecast(none, { sessions: wideHistory(), date: day, startHour: 6, endHour: 21 }).state, "flat", "nothing at all is still flat");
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

test("a peak is only called in hours the person actually works", () => {
  // Real history from 9 to 12 only: the model likes 7 AM, but nobody works then.
  const hist = [];
  for (let h = 9; h <= 12; h++) for (let k = 0; k < MIN_HOUR_SESSIONS; k++) hist.push(session(`h${h}-${k}`, h, 40));
  const f = buildForecast(morningModel(), { sessions: hist, date: day, startHour: 6, endHour: 21 });
  if (f.state === "ready") {
    for (const w of [f.peak, f.dip]) assert.ok(w.start >= 9 && w.end <= 13, `window ${w.start}-${w.end} is inside the hours with history`);
  } else {
    assert.equal(f.reason, "few-hours");
  }
  const none = buildForecast(morningModel(), { sessions: [session("only", 10, 40)], date: day, startHour: 6, endHour: 21 });
  assert.equal(none.state, "flat");
  assert.equal(none.reason, "few-hours");
});

test("a flat day always says why", () => {
  const m = morningModel();
  m.weights = m.weights.map(() => 0);
  const f = buildForecast(m, { sessions: wideHistory(), date: day, startHour: 6, endHour: 21 });
  assert.equal(f.state, "flat");
  assert.equal(f.reason, "no-pattern");
  assert.match(flatMessage(f), /No hour stands out yet: your best and worst hours differ by under 1 point\./);
  assert.equal(flatMessage({ reason: "few-hours" }), "Your sessions fall in too few hours to compare yet.");
  assert.match(flatMessage({ reason: "no-pattern", spread: 0.045 }), /by 5 points\./);
});

test("parts of the day", () => {
  assert.equal(partOfDay(0), "night");
  assert.equal(partOfDay(23), "night");
  assert.equal(partOfDay(4), "night");
  assert.equal(partOfDay(5), "early");
  assert.equal(partOfDay(9), "morning");
  assert.equal(partOfDay(12), "midday");
  assert.equal(partOfDay(16), "afternoon");
  assert.equal(partOfDay(19), "evening");
  assert.equal(partOfDay(24), "night", "24 is midnight");
});

test("the advice fits the hour: no walk at 1 AM", () => {
  const peak = { start: 10, end: 12 };
  for (const start of [0, 1, 23, 3]) {
    const text = dipAdvice({ start, end: start + 2 }, peak);
    assert.doesNotMatch(text, /walk|break|admin|quick tasks/i, `a ${start}:00 dip gets night advice`);
    assert.match(text, /rest/i);
    assert.match(text, /10 AM to 12 PM/, "points at the real peak");
  }
  assert.match(dipAdvice({ start: 13, end: 15 }, peak), /break|quick tasks/i);
  assert.match(dipAdvice({ start: 19, end: 21 }, peak), /planning tomorrow/i);
  assert.match(dipAdvice({ start: 6, end: 8 }, peak), /Ease in/);
});

test("peak advice names the tag, quotes odds only when they are a majority, and flags late nights", () => {
  const day = peakAdvice({ start: 10, end: 12 }, { tagName: "Dev Stuff", outOf10: 7 });
  assert.equal(day, "Dev Stuff tends to go best here. About 7 in 10 sessions starting in this window go well.");
  assert.doesNotMatch(peakAdvice({ start: 10, end: 12 }, { tagName: "Dev Stuff", outOf10: 4 }), /in 10/);
  assert.match(peakAdvice({ start: 23, end: 25 }, { tagName: "Dev Stuff", outOf10: 6 }), /keep an eye on your sleep/);
  assert.doesNotMatch(day, /sleep/);
});
