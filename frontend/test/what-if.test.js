import { test } from "node:test";
import assert from "node:assert/strict";
import { runScenario, hoursNeeded, daysToFit } from "../src/whatIf.js";

const nowMs = new Date(2026, 11, 28, 0, 0).getTime(); // a Monday
const DAY = 86400000;
const weekdayOf = (ms) => new Date(ms).getDay();
const opts = { avgDailyHours: 2, nowMs, weekdayOf };
const items = [{ id: "a", remainingHours: 12, dueMs: nowMs + 4 * DAY }, { id: "b", remainingHours: 2, dueMs: nowMs + 10 * DAY }];

test("more hours or a later date lift the status", () => {
  assert.equal(runScenario(items, opts).get("a").status, "tight");
  assert.equal(runScenario(items, { ...opts, hoursPerDay: 3 }).get("a").status, "onTrack");
  assert.equal(runScenario(items, { ...opts, shifts: { a: 3 } }).get("a").status, "onTrack");
});

test("the hours it says it takes really are enough, and a quarter less isn't", () => {
  for (const weekdayHours of [null, [0.3, 2, 3, 2, 3, 2, 1]]) {
    const o = { ...opts, weekdayHours };
    const need = hoursNeeded(items, o);
    const ok = (h) => [...runScenario(items, { ...o, hoursPerDay: h }).values()].every((p) => ["ahead", "onTrack"].includes(p.status));
    assert.ok(ok(need));
    assert.ok(!ok(need - 0.25));
  }
  assert.equal(hoursNeeded([items[1]], opts), null);
});

test("days to fit counts light days as light", () => {
  const flat = daysToFit(10, nowMs + 4 * DAY, opts);
  assert.equal(flat, 1);
  assert.ok(daysToFit(10, nowMs + 4 * DAY, { ...opts, weekdayHours: [0, 2, 2, 2, 2, 0, 0] }) > flat);
});
