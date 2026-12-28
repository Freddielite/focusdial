// What goes with good and bad days (src/whys.js): found when it's there, silent
// when it's thin or luck.
process.env.TZ = "Africa/Lagos";
const { test } = await import("node:test");
const assert = (await import("node:assert/strict")).default;
const w = await import("../src/whys.js");
const { seeded } = await import("../src/brainLearn.js");
const { computeSummary } = await import("../src/analytics.js");

const NOW = new Date(2026, 11, 20, 20); // a Sunday
const day = (k, h = 0, m = 0) => new Date(2026, 11, 20 - k, h, m);
const key = (k) => `${day(k).getFullYear()}-${String(day(k).getMonth() + 1).padStart(2, "0")}-${String(day(k).getDate()).padStart(2, "0")}`;
const s = (k, h, minutes, more = {}) => ({ id: `${k}-${h}`, source: "timer", started_at: day(k, h).toISOString(), ended_at: new Date(day(k, h).getTime() + minutes * 60000).toISOString(), ...more });

test("sleep that goes with bigger days is found, with the real averages", () => {
  const checkins = [];
  const history = [];
  for (let k = 1; k <= 24; k++) {
    const good = k % 2 === 0;
    checkins.push({ day: key(k), sleep: good ? 3 : 1, energy: 2 });
    history.push(s(k, 9, good ? 180 : 60));
  }
  const f = w.checkinFinding({ checkins, history, now: NOW });
  assert.deepEqual(f, { what: "sleep", best: { key: 3, minutes: 180, n: 12 }, worst: { key: 1, minutes: 60, n: 12 } });
  assert.equal(w.checkinFinding({ checkins: checkins.slice(0, 8), history, now: NOW }), null, "too few mornings");
  assert.equal(w.checkinFinding({ checkins, history: history.map((x) => ({ ...x, ended_at: new Date(new Date(x.started_at).getTime() + 5400000).toISOString() })), now: NOW }), null, "no difference");
});

test("luck rarely makes a finding about sleep", () => {
  let claims = 0;
  for (let p = 0; p < 150; p++) {
    const r = seeded(`luck${p}`);
    const checkins = [];
    const history = [];
    for (let k = 1; k <= 30; k++) {
      checkins.push({ day: key(k), sleep: 1 + Math.floor(r() * 3), energy: 1 + Math.floor(r() * 3) });
      if (r() < 0.8) history.push(s(k, 9, 20 + r() * 300));
    }
    if (w.checkinFinding({ checkins, history, now: NOW })) claims += 1;
  }
  assert.ok(claims <= 12, `${claims} of 150`);
});

test("meetings: weekdays only, overlaps once, outside active hours not at all", () => {
  const history = [];
  const events = [];
  for (let k = 1; k <= 42; k++) {
    const wd = day(k).getDay();
    const heavy = wd === 2 || wd === 4;
    history.push(s(k, 8, wd % 6 === 0 ? 20 : heavy ? 60 : 200));
    if (heavy) events.push({ start: day(k, 13).toISOString(), end: day(k, 15).toISOString() }, { start: day(k, 14).toISOString(), end: day(k, 15).toISOString() });
    else if (wd % 6) events.push({ start: day(k, 5).toISOString(), end: day(k, 8).toISOString() }, { start: day(k, 13).toISOString(), end: day(k, 14).toISOString() }, { start: day(k, 13).toISOString(), end: day(k, 14).toISOString() });
  }
  const f = w.meetingFinding({ events, history, now: NOW });
  assert.deepEqual([f.best, f.worst], [{ key: "light", minutes: 200, n: 18 }, { key: "heavy", minutes: 60, n: 12 }]);
  assert.equal(w.meetingFinding({ events: [], history, now: NOW }), null);
});

test("phone or computer: from the name, and only with enough of both", () => {
  assert.deepEqual(["Chrome on Android", "Safari on iOS", "Firefox on Linux", "Chrome on Mac", "Freddie's thing", null].map(w.deviceKind), ["phone", "phone", "computer", "computer", null, null]);
  const history = [];
  for (let k = 1; k <= 14; k++) history.push(s(k, 9, 50, { quality: "great", device_name: "Chrome on Linux" }), s(k, 15, 50, { quality: k % 3 ? "distracted" : "focused", device_name: "Chrome on Android" }));
  const f = w.deviceFinding({ history, now: NOW });
  assert.deepEqual(f.best, { key: "computer", n: 14, focused: 14, great: 14 });
  assert.deepEqual([f.worst.key, f.worst.focused], ["phone", 4]);
  assert.equal(w.deviceFinding({ history: history.slice(0, 8), now: NOW }), null);
});

test("great sessions: when they come, counted from the first one", () => {
  const history = [];
  for (let k = 60; k > 14; k--) history.push(s(k, 9, 50, { quality: "focused" })); // before there was a "Great"
  for (let k = 14; k >= 1; k--) history.push(s(k, 9, 50, { quality: k % 5 ? "great" : "focused" }), s(k, 15, 50, { quality: "focused" }));
  const f = w.greatFinding({ history, now: NOW });
  assert.deepEqual([f.part.key, f.great, f.n, f.others], ["morning", 12, 14, { great: 0, n: 14 }]);
  assert.equal(w.greatFinding({ history: history.slice(0, 40), now: NOW }), null);
});

test("apps and reasons: the usual one, when there is one", () => {
  const apps = (...a) => [s(2, 9, 50, { pulled_apps: a })];
  assert.deepEqual(w.appFinding({ history: apps("X", "X", "X", "X", "Y", "Z"), now: NOW }), { app: "X", count: 4, n: 6 });
  assert.equal(w.appFinding({ history: apps("X", "X", "Y"), now: NOW }), null);
  assert.equal(w.appFinding({ history: [s(2, 9, 50)], now: NOW }), null);
  const rs = (...l) => l.map((reason) => ({ reason }));
  assert.equal(w.reasonFinding(rs("tired", "tired", "tired", "busy", "forgot", "tired")).key, "tired");
  assert.equal(w.reasonFinding(rs("tired", "tired", "tired", "busy", "busy", "busy")), null, "a tie isn't a finding");
  assert.equal(w.reasonFinding(rs("tired")), null);
});

test("a task put off three times is asked about, the most often first", () => {
  const t = (id, moved_count, more) => ({ id, moved_count, status: "open", recurrence: "none", ...more });
  assert.equal(w.stuckTask([t("a", 2), t("b", 3), t("c", 5), t("d", 9, { recurrence: "daily" }), t("e", 9, { status: "done" })]).id, "c");
  assert.equal(w.stuckTask([t("a", 2), { id: "old", status: "open" }]), null);
});

test("great counts as focused everywhere it's counted", () => {
  const history = Array.from({ length: 8 }, (_, i) => s(i + 1, 9, 50, { quality: i % 2 ? "great" : "focused" }));
  assert.equal(computeSummary(history, NOW).quality.focusRatePct, 100);
});
