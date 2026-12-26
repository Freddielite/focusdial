// Odds for today, the week and deadlines, and why a day went the way it did
// (src/dayOdds.js, src/oddsText.js), plus "is the length a target?".
process.env.TZ = "Africa/Lagos";
const { test } = await import("node:test");
const assert = (await import("node:assert/strict")).default;
const o = await import("../src/dayOdds.js");
const t = await import("../src/oddsText.js");
const backend = await import("../../backend/src/lib/qualityModel.js");
const { computeFollowThrough } = await import("../src/profile.js");
const { recentGuesses } = await import("../src/trackRecord.js");

const NOW = new Date(2026, 11, 18, 12, 0);
const rng = (seed) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;
let id = 0;
const at = (daysAgo, hour, minutes, extra = {}) => {
  const start = new Date(2026, 11, 18 - daysAgo, 0, Math.round(hour * 60));
  return { id: ++id, tag_id: "a", started_at: start.toISOString(), ended_at: new Date(start.getTime() + minutes * 60000).toISOString(), source: "timer", planned_minutes: null, ...extra };
};
// 40 days: an hour every morning, and on some days two more in the evening.
function person(eveningOdds = 0.5, days = 40, seed = 77) {
  const r = rng(seed);
  const s = [];
  for (let d = days; d >= 1; d--) {
    s.push(at(d, 9, 60));
    if (r() < eveningOdds) s.push(at(d, 19, 120));
  }
  return s;
}

test("days: split at midnight, breaks left out, tags kept apart", () => {
  const s = [...person(0, 20), at(3, 23.5, 60, { tag_id: "b" }), ...Array.from({ length: 16 }, (_, i) => at(60 + i, 10, 30))];
  const { days, minute } = o.prepareDays(s, NOW);
  assert.equal(minute, 720);
  assert.equal(days.length, 36, "the 39 empty days between are a break");
  assert.equal(days[2].total, 90, "half of the late session belongs to that day");
  assert.equal(days[1].total, 90, "and half to the next");
  assert.ok(days[1].parts.some(([a, b, here]) => a === 0 && b === 30 && !here));
  const b = o.prepareDays(s, NOW, { tagIds: new Set(["b"]) }).days;
  assert.equal(b.length, 36);
  assert.equal(b[0].total, 0);
  assert.equal(b[2].total, 30);
  assert.equal(o.loggedBefore(days[0], 9 * 60 + 20), 20);
});

test("today: nothing claimed before two weeks; the range closes in as the day goes on", () => {
  assert.equal(o.todayOdds(o.prepareDays(person(0.5, 10), NOW).days, { minute: 0, done: 0, goalMinutes: 180 }), null);
  const { days } = o.prepareDays(person(), NOW);
  const noon = o.todayOdds(days, { minute: 720, done: 60, goalMinutes: 180 });
  assert.ok(noon.chance > 0.25 && noon.chance < 0.75, `${noon.chance}`);
  assert.ok(noon.high - noon.low > 60);
  const late = o.todayOdds(days, { minute: 1320, done: 60, goalMinutes: 180 });
  assert.equal(late.chance, 0);
  assert.ok(late.high - late.low < 1);
  assert.equal(o.todayOdds(days, { minute: 1320, done: 180, goalMinutes: 180 }).chance, 1);
  assert.equal(o.todayOdds(days, { minute: 1320, done: 130, goalMinutes: 180 }).chanceWithHour, 1);
  assert.equal(o.todayOdds(days, { minute: 1400, done: 130, goalMinutes: 180 }).chanceWithHour, null, "no hour left today");
});

test("several days: more needed is less likely, an extra hour never hurts, same answer twice", () => {
  const { days } = o.prepareDays(person(), NOW);
  const state = { days, minute: 720, done: 60 };
  let last = 1;
  for (const need of [60, 200, 400, 600, 900, 2000]) {
    const x = o.aheadOdds(state, need, 3);
    assert.ok(x.chance <= last);
    assert.ok(x.chanceWithHour >= x.chance);
    assert.deepEqual(o.aheadOdds(state, need, 3), x);
    last = x.chance;
  }
  assert.equal(o.aheadOdds(state, 0, 3).chance, 1);
  assert.ok(o.aheadOdds(state, 300, 3).chance > o.aheadOdds(state, 300, 1).chance);
  // Due at 1 PM today: only that hour counts, and nobody works then.
  assert.equal(o.aheadOdds(state, 30, 0, { untilMinute: 780 }).chance, 0);
  assert.equal(o.aheadOdds({ days: days.slice(0, 13), minute: 0, done: 0 }, 60, 1), null);
});

test("several days: odds of a steady person come true about as often as said", () => {
  const { days } = o.prepareDays(person(0.5, 110, 4242), NOW);
  const bins = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let i = 3; i + 30 < days.length; i++) {
    const real = days.slice(i - 3, i + 1).reduce((a, d) => a + d.total, 0);
    for (const need of [300, 420, 480, 540, 660]) {
      const p = o.aheadOdds({ days: days.slice(i + 1), minute: 0, done: 0 }, need, 3).chance;
      const b = bins[Math.min(2, Math.floor(p * 3))];
      b[0] += p;
      b[1] += real >= need;
      b[2] += 1;
    }
  }
  for (const [said, happened, n] of bins) assert.ok(Math.abs(said / n - happened / n) < 0.2, `${said / n} vs ${happened / n} (${n})`);
});

test("learns that it has been too hopeful", () => {
  const steady = o.prepareDays(person(0, 60), NOW).days;
  assert.ok(Math.abs(o.forecastBias(steady) - 1) < 0.01);
  const fading = o.prepareDays(Array.from({ length: 60 }, (_, i) => at(i + 1, 9, 20 + i * 3)), NOW).days;
  assert.ok(o.forecastBias(fading) < 0.8, `${o.forecastBias(fading)}`);
});

test("replays the last days fairly", () => {
  const c = o.checkDays(o.prepareDays(person(0.5, 60), NOW).days, 180);
  assert.equal(c.n, 20);
  assert.ok(c.inRange >= 10);
  assert.equal(o.checkDays(o.prepareDays(person(0.5, 20), NOW).days, 180), null, "too few to judge");
});

test("why: names what was different, and stays quiet about ordinary days", () => {
  const base = Array.from({ length: 40 }, (_, i) => [at(i + 2, 9, 45), at(i + 2, 14, 40 + (i % 5) * 4), at(i + 2, 17, 45)]).flat();
  const why = (...today) => o.whyDay(o.prepareDays([...base, ...today], NOW).days, 0);
  const light = why(at(1, 9, 45));
  assert.equal(light.direction, "low");
  assert.deepEqual(light.reasons.map((r) => [r.kind, r.mine, r.usual]), [["count", 1, 3]]);
  assert.match(t.whyText(light), /^A light day: 45m, against your usual 2h 20m\. 1 session instead of your usual 3\.$/);
  const short = why(at(1, 9, 15), at(1, 14, 15), at(1, 17, 15));
  assert.deepEqual(short.reasons.map((r) => r.kind), ["length"]);
  assert.equal(why(at(1, 9, 45), at(1, 14, 50), at(1, 17, 45)), null);
  assert.equal(why(), null, "an empty day isn't explained");
});

test("early starts: said only when clear", () => {
  const s = Array.from({ length: 40 }, (_, i) => (i % 2 ? [at(i + 1, 7, 100 + (i % 7) * 10), at(i + 1, 15, 60)] : [at(i + 1, 13, 60 + (i % 5) * 10)])).flat();
  const e = o.startEffect(o.prepareDays(s, NOW).days);
  assert.ok(e && e.early > e.late * 1.5);
  const same = Array.from({ length: 40 }, (_, i) => at(i + 1, i % 2 ? 7 : 13, 60 + (i % 5) * 10));
  assert.equal(o.startEffect(o.prepareDays(same, NOW).days), null);
});

test("wording", () => {
  assert.equal(o.chanceText(0.01), "under 5%");
  assert.equal(o.chanceText(0.99), "over 95%");
  assert.equal(o.chanceText(0.42), "40%");
  assert.equal(t.oddsLine({ chance: 0.42, chanceWithHour: 0.61 }, "of 15h"), "40% chance of 15h. One more hour now makes it 60%.");
  assert.equal(t.oddsLine({ chance: 0.42, chanceWithHour: 0.44 }, "of 15h"), "40% chance of 15h.");
  assert.equal(t.oddsLine({ chance: 0.3, chanceWithHour: 1 }, "of 4h"), "30% chance of 4h. One more hour gets you there.");
  assert.equal(t.oddsLine({ chance: 0.01, chanceWithHour: 0.02 }, "of 4h"), "Under 5% chance of 4h.");
  assert.equal(t.rangeText({ done: 190, low: 190, high: 326 }).text, "3h 10m to 5h 30m");
  assert.equal(t.rangeText({ done: 0, low: 0, high: 3 }).single, true);
});

test("a length you rarely reach isn't a target, and stopping early isn't a miss", () => {
  const planned = (n, share) => Array.from({ length: n }, (_, i) => at(n - i, 10, i / n < share ? 50 : 12, { planned_minutes: 50 }));
  assert.equal(backend.lengthIsTarget(planned(20, 0.1)), false);
  assert.equal(backend.lengthIsTarget(planned(20, 0.6)), true);
  assert.equal(backend.lengthIsTarget(planned(8, 1)), false, "too few to say");
  assert.equal(backend.trainCompletionModel(planned(30, 0.15), { now: NOW }), null);
  assert.equal(backend.qualityLabel(at(1, 10, 12, { planned_minutes: 50 }), false), null);
  assert.equal(backend.qualityLabel(at(1, 10, 12, { planned_minutes: 50 })).kind, "stopped-early");
  assert.equal(computeFollowThrough(planned(20, 0.1), null, NOW).planned, null);
  assert.ok(computeFollowThrough(planned(20, 0.6), null, NOW).planned.rate > 0.5);
  const score = { finish: { calls: [{ sessionId: 1, startedAt: NOW, expected: true, happened: false, right: false }] } };
  assert.deepEqual(recentGuesses(score, 5, { focus: {}, finish: null }), [], "old finish guesses aren't listed");
});

test("usual hours: what the forecast card shows when no hour is reliably better", async () => {
  const { buildRhythm, windowsText } = await import("../src/forecast.js");
  const s = Array.from({ length: 20 }, (_, i) => [at(i + 1, 6, 50), at(i + 1, 20, 110), ...(i === 3 ? [at(i + 1, 2, 5)] : [])]).flat();
  const r = buildRhythm(s, { date: NOW });
  assert.deepEqual(r.windows, [{ start: 20, end: 22 }], "the morning is under two thirds as busy");
  assert.equal(r.startHour, 6, "widened to the early hour, not to one stray night");
  assert.equal(r.endHour, 22);
  assert.equal(Math.max(...r.shape.map((p) => p.v)), 1);
  const two = buildRhythm(Array.from({ length: 20 }, (_, i) => [at(i + 1, 6, 100), at(i + 1, 21, 110)]).flat(), { date: NOW });
  assert.equal(windowsText(two.windows), "6 to 8 AM and 9 to 11 PM");
  assert.equal(buildRhythm(s.slice(0, 8), { date: NOW }), null, "too few days");
});
