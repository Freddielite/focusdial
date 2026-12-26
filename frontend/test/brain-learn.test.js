// Trial and error (src/brainLearn.js): does it find what works, does it cost
// little when there's nothing to find, and can luck fool it?
process.env.TZ = "Africa/Lagos";
const { test } = await import("node:test");
const assert = (await import("node:assert/strict")).default;
const l = await import("../src/brainLearn.js");
const { placeBlocks } = await import("../src/brainPlan.js");

const usual = Array.from({ length: 24 }, (_, h) => (h >= 9 && h < 12 ? 1 : h >= 18 && h < 21 ? 0.7 : h >= 8 && h < 21 ? 0.3 : 0));
const NOW = new Date(2026, 11, 14, 8);
const ev = (daysAgo, hour, status) => {
  const t = new Date(2026, 11, 14 - daysAgo, hour);
  return { kind: "block", key: t.toISOString(), at: t.toISOString(), day: String(daysAgo), data: { hour, minutes: 45, weekday: t.getDay(), status } };
};

// Eight weeks of planned days for someone who does a block with odds p(hour).
function live(p, learn, people = 25) {
  const weeks = new Array(8).fill(0);
  for (let i = 0; i < people; i++) {
    const luck = l.seeded(`person${i}`);
    const events = [];
    for (let d = 0; d < 56; d++) {
      const now = new Date(2026, 9, 1 + d, 8);
      const weights = learn ? l.hourWorth({ results: l.blockResults(events), usualHours: usual, weekday: now.getDay(), now }) : usual;
      const plan = placeBlocks([{ minutes: 45 }, { minutes: 45 }, { minutes: 45 }], { from: now.getTime(), to: new Date(2026, 9, 1 + d, 21).getTime(), weights });
      for (const b of plan) {
        const s = new Date(b.start);
        const y = luck() < p(s.getHours());
        if (y) weeks[Math.floor(d / 7)] += 1 / plan.length / 7 / people;
        events.push({ kind: "block", key: b.start, at: b.start, day: String(d), data: { hour: s.getHours() + s.getMinutes() / 60, minutes: 45, weekday: s.getDay(), status: y ? "done" : "missed" } });
      }
    }
  }
  return weeks;
}

test("finds the hours that really work, within weeks", () => {
  const p = (h) => (h < 12 ? 0.25 : h >= 18 ? 0.85 : 0.5);
  const simple = live(p, false);
  const learned = live(p, true);
  assert.ok(learned[3] > simple[3] + 0.25, `${learned[3]} against ${simple[3]}`);
  assert.ok(learned[7] > 0.6);
});

test("costs little when the simple rule was right all along", () => {
  const p = (h) => (h < 12 ? 0.8 : h >= 18 ? 0.5 : 0.3);
  const mean = (w) => w.reduce((a, b) => a + b, 0) / w.length;
  assert.ok(mean(live(p, true)) > mean(live(p, false)) - 0.08);
});

test("a day off sick counts as one miss, and one bad day doesn't sink an hour", () => {
  const sick = l.blockResults([ev(1, 9, "missed"), ev(1, 10, "missed"), ev(1, 11, "missed")]);
  assert.ok(Math.abs(sick.reduce((a, r) => a + r.w, 0) - 1) < 1e-9);
  const mixed = l.blockResults([ev(1, 9, "missed"), ev(1, 14, "done")]);
  assert.deepEqual(mixed.map((r) => r.w), [1, 1]);
  const at10 = (e) => l.hourOdds(l.blockResults(e), usual, 1, NOW)[10].mean;
  assert.ok(at10([]) - at10([ev(1, 10, "missed"), ev(1, 11, "missed")]) < 0.15);
});

test("old results fade, near hours share, weekends are their own thing", () => {
  const o = (e, h, wd = 1) => l.hourOdds(l.blockResults(e), usual, wd, NOW)[h].mean;
  const recent = [3, 4, 5].map((d) => ev(d, 15, "done"));
  const old = [203, 204, 205].map((d) => ev(d, 15, "done"));
  assert.ok(o(recent, 15) > o(old, 15) + 0.1);
  assert.ok(o(recent, 16) > o([], 16));
  assert.equal(o(recent, 20), o([], 20));
  const saturday = [2, 9, 16].map((d) => ev(d, 15, "done"));
  assert.ok(o(saturday, 15, 6) > o(saturday, 15, 1));
});

test("the plan holds still within a day; an hour nobody works stays out", () => {
  const args = { results: l.blockResults([ev(1, 10, "missed"), ev(2, 19, "done")]), usualHours: usual, weekday: 1, now: NOW };
  assert.deepEqual(l.hourWorth(args), l.hourWorth(args));
  assert.ok(l.hourWorth(args)[3] < 0.3);
  assert.equal(l.hourWorth({ ...args, results: [] }), usual);
});

test("learned odds that do worse than the simple rule are set aside", () => {
  // What happens keeps turning over, so the past misleads.
  const flip = Array.from({ length: 60 }, (_, i) => ev(60 - i, 10, Math.floor(i / 3) % 2 ? "done" : "missed")).map((e) => ({ ...e, day: e.key + "x" }));
  const results = l.blockResults([...flip, ...flip.map((e, i) => ({ ...e, key: ev(60 - i, 19, "x").key, data: { ...e.data, hour: 19, status: e.data.status === "done" ? "missed" : "done" } }))]);
  const j = l.judgeOdds(results.slice(-120), usual);
  const worth = l.hourWorth({ results, usualHours: usual, weekday: 1, now: NOW });
  assert.equal(worth === usual, j.learned > j.simple);
});

const msg = (type, daysAgo, hour, data) => {
  const t = new Date(2026, 11, 14 - daysAgo, hour);
  return { kind: "message", key: `${type}:${t.toISOString()}`, at: t.toISOString(), day: String(daysAgo), data: { type, ...data } };
};
const started = (daysAgo, h, m) => ({ started_at: new Date(2026, 11, 14 - daysAgo, h, m).toISOString() });

test("did a message work: started around the block, or within 90 minutes of the last session", () => {
  const events = [msg("block", 1, 10, { offset: 0 }), msg("block", 2, 10, { offset: -10 }), msg("block", 3, 10, { held: true }), msg("block", 0, 8, { offset: 0 })];
  const r = l.messageResults(events, [started(1, 10, 25), started(2, 11, 0), started(3, 9, 50)], "block", NOW);
  assert.deepEqual(r.map((x) => [x.option, x.y]), [[0, 1], [-10, 0], ["held", 1]], "the one from just now is too early to tell");
  const m = l.messageResults([msg("more", 1, 11, { offset: 5 }), msg("more", 2, 11, { offset: 5 })], [started(1, 12, 20), started(2, 13, 0)], "more", NOW);
  assert.deepEqual(m.map((x) => x.y), [1, 0]);
  assert.equal(l.messageResults(events, [], "block", NOW, new Date(2026, 11, 13)).length, 1, "set aside before a correction");
});

test("settles on the timing that works, and keeps one in five back", () => {
  const rand = l.seeded("arms");
  const luck = l.seeded("luck");
  const odds = { "-10": 0.3, 0: 0.4, 10: 0.8, held: 0.3 };
  const results = [];
  const picks = { "-10": 0, 0: 0, 10: 0, held: 0 };
  for (let i = 0; i < 300; i++) {
    const o = l.chooseOption(results, l.REMIND_AT, rand);
    if (i >= 100) picks[o]++;
    results.push({ option: o, y: luck() < odds[o] ? 1 : 0, w: 1 });
  }
  assert.ok(picks.held > 20 && picks.held < 60, `${picks.held}`);
  assert.ok(picks[10] > picks[0] + picks[-10], JSON.stringify(picks));
});

test("says nothing before there's enough, and then only clear differences", () => {
  const say = (e, reminders = []) => l.whatLearned({ results: l.blockResults(e), usualHours: usual, now: NOW, reminders, more: [], startHour: 8, endHour: 21 });
  assert.equal(say([ev(1, 10, "done")]).blocks.best, null);
  const many = Array.from({ length: 10 }, (_, i) => [ev(i + 1, 10, "missed"), ev(i + 1, 19, "done")]).flat();
  const s = say(many).blocks;
  assert.ok(s.best.hour >= 18 && s.worst.hour <= 11 && s.best.mean > s.worst.mean + 0.3);
  const same = Array.from({ length: 10 }, (_, i) => [ev(i + 1, 10, i % 2 ? "done" : "missed"), ev(i + 1, 19, i % 2 ? "missed" : "done")]).flat();
  assert.equal(say(same).blocks.best, null);
  const r = (option, y, n) => Array.from({ length: n }, () => ({ option, y, w: 1 }));
  assert.deepEqual(say([], [...r(0, 0, 6), ...r(10, 1, 6), ...r("held", 0, 3)]).reminders.best, { option: 10, n: 6, yes: 6 });
  assert.equal(say([], r(10, 1, 6)).reminders.best, null);
});

test("luck alone rarely gets told as a finding; a real difference does", () => {
  const told = (p) => {
    let n = 0;
    for (let k = 0; k < 60; k++) {
      const luck = l.seeded(`told${k}`);
      const e = [];
      for (let d = 1; d <= 20; d++) for (const h of [9, 11, 14, 18, 20]) if (luck() < 0.6) e.push(ev(d, h, luck() < p(h) ? "done" : "missed"));
      n += l.whatLearned({ results: l.blockResults(e), usualHours: usual, now: NOW, reminders: [], more: [], startHour: 8, endHour: 21 }).blocks.best ? 1 : 0;
    }
    return n / 60;
  };
  assert.ok(told(() => 0.55) <= 0.08);
  assert.ok(told((h) => (h < 12 ? 0.3 : 0.8)) >= 0.8);
});

test("a block is judged by work at its own time, on anything", () => {
  const worked = (h, minutes = 45) => {
    const a = new Date(2026, 11, 13, h);
    return { started_at: a.toISOString(), ended_at: new Date(a.getTime() + minutes * 60000).toISOString() };
  };
  const y = (status, ...sessions) => l.blockResults([ev(1, 10, status)], null, sessions).map((r) => r.y);
  assert.deepEqual(y("done", worked(10)), [1]);
  assert.deepEqual(y("missed", worked(10)), [1], "other work at that time");
  assert.deepEqual(y("missed", worked(10, 15)), [0.5]);
  assert.deepEqual(y("done", worked(7)), [], "done earlier: 10 was never tried");
  assert.deepEqual(y("missed", worked(19)), [0]);
});

test("the check gives no credit for blocks failing everywhere alike", () => {
  const luck = l.seeded("flat");
  let better = 0;
  for (let k = 0; k < 20; k++) {
    const e = Array.from({ length: 60 }, (_, i) => ev(60 - i, [9, 10, 11, 18, 19, 14][i % 6], luck() < 0.3 ? "done" : "missed"));
    const j = l.judgeOdds(l.blockResults(e), usual);
    if (j.learned < j.simple * 0.9) better++;
  }
  assert.ok(better <= 4, `${better}`);
});
