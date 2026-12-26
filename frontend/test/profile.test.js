// Run with: npm test (from frontend/). Plain Node, no browser needed:
// profile.js and the files it imports are pure.
import { test } from "node:test";
import assert from "node:assert/strict";
import { computeProfile, isInPeakWindow, estimateMultiplier } from "../src/profile.js";

// A deterministic user: Mondays heavy, Saturdays mostly off, 9-11 AM peak,
// ~50-minute sessions feel focused while long ones don't, recent late
// nights, and Dev Stuff tasks taking 1.5x their estimate.
function makeUser() {
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const now = new Date(2026, 11, 18, 22, 0);
  const sessions = [];
  let id = 1;
  for (let d = 70; d >= 1; d--) {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - d);
    const wd = day.getDay();
    if (wd === 6 && rnd() < 0.8) continue;
    const blocks = wd === 1 ? 5 : wd === 0 ? 1 : 3;
    for (let b = 0; b < blocks; b++) {
      const h = 9 + b * 1.5;
      const start = new Date(day);
      start.setHours(Math.floor(h), (h % 1) * 60);
      const long = rnd() < 0.3;
      const mins = long ? 100 + rnd() * 30 : 45 + rnd() * 15;
      const quality = long ? (rnd() < 0.3 ? "focused" : "distracted") : rnd() < 0.8 ? "focused" : "neutral";
      sessions.push({ id: id++, started_at: start.toISOString(), ended_at: new Date(start.getTime() + mins * 60000).toISOString(), tag_id: 1 + (b % 2), quality, source: "timer", planned_minutes: 50, task_id: null });
    }
    if (d <= 12) {
      const s = new Date(day);
      s.setHours(23, 30);
      sessions.push({ id: id++, started_at: s.toISOString(), ended_at: new Date(s.getTime() + 70 * 60000).toISOString(), tag_id: 2, quality: "distracted", source: "timer", task_id: null });
    }
  }
  const completedTasks = [];
  for (let i = 0; i < 4; i++) {
    const tid = 900 + i;
    completedTasks.push({ id: tid, tag_id: 1, estimate_minutes: 60 });
    const s = new Date(now.getTime() - (20 + i) * 864e5);
    sessions.push({ id: id++, started_at: s.toISOString(), ended_at: new Date(s.getTime() + 90 * 60000).toISOString(), tag_id: 1, task_id: tid, source: "timer" });
  }
  sessions.sort((a, b) => new Date(a.started_at) - new Date(b.started_at));
  return { now, sessions, completedTasks, tags: [{ id: 1, name: "Dev Stuff" }, { id: 2, name: "Study" }] };
}

const u = makeUser();
const p = computeProfile({ ...u, weekSoFarSeconds: 8 * 3600, todaySeconds: 2 * 3600, allTimeSeconds: 180 * 3600, deadlineTrackRecord: { resolved: 4, onTimeRatePct: 75 } });

test("weekday capacity finds the heavy and light days", () => {
  assert.equal(p.weekday.busiest.weekday, 1);
  assert.equal(p.weekday.quietest.weekday, 6);
  assert.equal(p.weekday.varied, true);
});

test("sweet spot comes from focus ratings, not just length", () => {
  assert.equal(p.sweetSpot.basis, "ratings");
  assert.ok(p.sweetSpot.minutes >= 45 && p.sweetSpot.minutes <= 55, String(p.sweetSpot.minutes));
  assert.ok(p.sweetSpot.longerRate < p.sweetSpot.focusedRate);
});

test("peak window is the 9-11 AM stretch", () => {
  assert.equal(p.peakWindow.startHour, 9);
  assert.ok(isInPeakWindow(p.peakWindow, new Date(2026, 11, 18, 10)));
  assert.ok(!isInPeakWindow(p.peakWindow, new Date(2026, 11, 18, 15)));
});

test("estimate accuracy catches the underestimated tag", () => {
  assert.equal(p.estimates.worst.name, "Dev Stuff");
  assert.ok(Math.abs(estimateMultiplier(p.estimates, 1).ratio - 1.5) < 0.01);
  assert.equal(estimateMultiplier(p.estimates, 2), null);
});

test("warning signs flag the late nights only", () => {
  assert.deepEqual(p.warnings.map((w) => w.key), ["late-nights"]);
});

test("forecast and follow-through are filled in", () => {
  assert.ok(p.forecast.weekEndHours > 8);
  assert.equal(p.forecast.milestone.hours, 200);
  assert.equal(p.followThrough.deadlines.rate, 0.75);
  assert.ok(p.weeklyNote.suggestion.includes("11 PM"));
});

test("a brand-new user gets nothing made up", () => {
  const empty = computeProfile({ sessions: u.sessions.slice(-5), now: u.now });
  assert.equal(empty.weekday, null);
  assert.equal(empty.sweetSpot, null);
  assert.equal(empty.peakWindow, null);
  assert.equal(empty.estimates, null);
  assert.deepEqual(empty.warnings, []);
});

test("the window is only called best when sessions there are rated at least as well", async () => {
  const { computePeakWindow } = await import("../src/profile.js");
  const now = new Date(2026, 11, 26, 12);
  const mk = (d, h, q) => ({ started_at: new Date(2026, 11, d, h).toISOString(), ended_at: new Date(2026, 11, d, h, 55).toISOString(), quality: q });
  const days = Array.from({ length: 20 }, (_, i) => i + 1);
  // Two hours every evening, one better-rated hour every morning.
  const busy = days.flatMap((d) => [mk(d, 20, d % 5 ? "focused" : "distracted"), mk(d, 21, "focused"), mk(d, 10, "focused")]);
  const w = computePeakWindow(busy, now);
  assert.equal(w.startHour, 20);
  assert.equal(w.best, false);
  assert.equal(computePeakWindow(busy.map((s) => (new Date(s.started_at).getHours() === 10 ? { ...s, quality: "neutral" } : s)), now).best, true);
});
