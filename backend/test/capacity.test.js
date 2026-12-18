import { test } from "node:test";
import assert from "node:assert/strict";
import { computeCapacityPace, workingDaysBetween } from "../src/lib/capacity.js";

const H = 3_600_000;
const D = 24 * H;
const now = Date.UTC(2026, 11, 18, 12); // Fri 18 Dec 2026, noon

test("two deadlines that each fit alone but not together are flagged", () => {
  // The case from the review: 1h 54m/day and 1h 40m/day against a 1h 52m average.
  const items = [
    { id: "tax", remainingHours: 3, dueMs: now + 1.8 * D },
    { id: "thesis", remainingHours: 17.4, dueMs: now + 9.15 * D },
  ];
  const pace = computeCapacityPace(items, 1.87, { nowMs: now });
  assert.equal(pace.get("tax").status, "onTrack");
  assert.equal(pace.get("tax").sharedWith, 0);
  // Alone the thesis needs ~1.9h/day; with the tax work first it needs ~2.2h/day.
  assert.ok(pace.get("thesis").ownHoursPerDay < 1.96);
  assert.ok(pace.get("thesis").sharedHoursPerDay > 2.2);
  assert.equal(pace.get("thesis").status, "tight");
  assert.equal(pace.get("thesis").sharedWith, 1);
});

test("a single deadline behaves exactly like the old per-deadline check", () => {
  const pace = computeCapacityPace([{ id: 1, remainingHours: 10, dueMs: now + 10 * D }], 1, { nowMs: now });
  assert.equal(pace.get(1).sharedHoursPerDay, 1);
  assert.equal(pace.get(1).status, "onTrack");
});

test("done, overdue and unknown are kept", () => {
  const pace = computeCapacityPace(
    [
      { id: "done", remainingHours: 0, dueMs: now + D },
      { id: "late", remainingHours: 2, dueMs: now - H },
      { id: "far", remainingHours: 2, dueMs: now + 5 * D },
    ],
    0,
    { nowMs: now }
  );
  assert.equal(pace.get("done").status, "done");
  assert.equal(pace.get("late").status, "overdue");
  assert.equal(pace.get("far").status, "unknown");
});

test("overdue work still counts against later deadlines", () => {
  const pace = computeCapacityPace(
    [
      { id: "late", remainingHours: 6, dueMs: now - H },
      { id: "next", remainingHours: 2, dueMs: now + 4 * D },
    ],
    1,
    { nowMs: now }
  );
  assert.equal(pace.get("next").sharedHoursPerDay, 2);
  assert.equal(pace.get("next").status, "behind");
});

test("rest days are not counted as working time", () => {
  const weekdayOf = (ms) => new Date(ms).getUTCDay();
  // Fri noon -> next Fri noon spans one Sunday.
  const days = workingDaysBetween(now, now + 7 * D, 0, weekdayOf);
  assert.ok(Math.abs(days - 6) < 1e-9);
  assert.equal(workingDaysBetween(now, now + 7 * D, null, weekdayOf), 7);
});

test("a deadline due on the rest day still has the time before it", () => {
  const weekdayOf = (ms) => new Date(ms).getUTCDay();
  const satNoon = now + D;
  const days = workingDaysBetween(satNoon, satNoon + 0.4 * D, 0, weekdayOf);
  assert.ok(days > 0);
});

import { computeWeekCommitment } from "../src/lib/capacity.js";

test("week commitment adds budgets and this week's share of deadline work", () => {
  const c = computeWeekCommitment({
    budgets: [{ id: 1, name: "Deep Work", remainingHours: 10, tagIds: new Set([1]) }],
    deadlines: [
      { id: "a", tagId: 9, remainingHours: 30, ownHoursPerDay: 2, dueMs: now + 10 * D }, // only 2 days of it fall this week
      { id: "b", tagId: 1, remainingHours: 5, ownHoursPerDay: 5, dueMs: now + D }, // its tag is budgeted: not double counted
    ],
    avgDailyHours: 2,
    nowMs: now,
    weekEndMs: now + 2 * D,
  });
  assert.equal(c.budgetHours, 10);
  assert.equal(c.deadlineHours, 4);
  assert.equal(c.capacityHours, 4);
  assert.equal(c.overByHours, 10);
  assert.equal(c.overcommitted, true);
  assert.equal(c.biggestBudget.id, 1);
});

test("a week that fits is not flagged", () => {
  const c = computeWeekCommitment({
    budgets: [{ id: 1, name: "B", remainingHours: 3, tagIds: new Set() }],
    avgDailyHours: 2,
    nowMs: now,
    weekEndMs: now + 2 * D,
  });
  assert.equal(c.overcommitted, false);
});

import { computeWeekdayCapacity, capacityHoursBetween } from "../src/lib/capacity.js";

test("weekday capacity averages each weekday, pulled toward the overall average", () => {
  const days = [];
  for (let w = 0; w < 6; w++) {
    days.push({ weekday: 1, hours: 6 }); // Mondays heavy
    days.push({ weekday: 6, hours: 0 }); // Saturdays off
    for (const wd of [2, 3, 4, 5]) days.push({ weekday: wd, hours: 3 });
  }
  const cap = computeWeekdayCapacity(days, 3);
  assert.ok(cap[1] > 5 && cap[1] < 6, `Monday ${cap[1]}`);
  assert.ok(cap[6] > 0 && cap[6] < 1, `Saturday ${cap[6]}`);
  assert.equal(cap[0], 3); // never seen: the overall average
});

test("capacity over a window uses each day's own hours", () => {
  const weekdayOf = (ms) => new Date(ms).getUTCDay();
  const fri = Date.UTC(2026, 11, 18, 0); // Friday midnight
  const hours = [1, 6, 3, 3, 3, 3, 0]; // Sun..Sat
  // Fri + Sat + Sun = 3 + 0 + 1
  assert.equal(capacityHoursBetween(fri, fri + 3 * D, { avgDailyHours: 3, weekdayHours: hours, weekdayOf }), 4);
  // Flat average falls back to avg x days.
  assert.equal(capacityHoursBetween(fri, fri + 3 * D, { avgDailyHours: 3, weekdayOf }), 9);
});

test("a weekend deadline that fits a flat average can be tight by weekday", () => {
  const weekdayOf = (ms) => new Date(ms).getUTCDay();
  const fri = Date.UTC(2026, 11, 18, 0);
  const items = [{ id: 1, remainingHours: 7, dueMs: fri + 3 * D }];
  const flat = computeCapacityPace(items, 3, { nowMs: fri, weekdayOf });
  const byDay = computeCapacityPace(items, 3, { nowMs: fri, weekdayOf, weekdayHours: [1, 6, 3, 3, 3, 3, 0] });
  assert.equal(flat.get(1).status, "onTrack"); // 7 of 9
  assert.equal(byDay.get(1).status, "behind"); // 7 of 4
});
