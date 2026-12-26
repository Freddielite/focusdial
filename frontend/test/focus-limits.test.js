import { test } from "node:test";
import assert from "node:assert/strict";
import { learnDistractions, learnStopPoint } from "../src/focusLimits.js";

const now = new Date(2026, 11, 26, 12);
const s = (d, h, q, o = {}) => ({ source: "timer", tag_id: "a", started_at: new Date(2026, 11, d, h).toISOString(), ended_at: new Date(2026, 11, d, h, 50).toISOString(), quality: q, pulled_away: 0, ...o });
const days = Array.from({ length: 12 }, (_, i) => i + 1);

test("finds the session after which focus drops", () => {
  const h = days.flatMap((d) => [s(d, 8, "focused"), s(d, 10, "focused"), s(d, 13, d % 4 ? "focused" : "neutral"), s(d, 15, d % 4 ? "distracted" : "focused"), s(d, 17, "distracted")]);
  const r = learnStopPoint(h, now);
  assert.equal(r.after, 3);
  assert.ok(r.beforePct > 85 && r.afterPct < 20);
});

test("no steady drop, or too little to go on, says nothing", () => {
  assert.equal(learnStopPoint(days.flatMap((d) => [8, 10, 13].map((h) => s(d, h, d % 3 ? "focused" : "neutral"))), now), null);
  assert.equal(learnStopPoint([s(1, 8, "focused"), s(1, 10, "distracted")], now), null);
});

test("says which tag loses you and when, with a length that ends before it", () => {
  const h = days.flatMap((d) => [s(d, 9, null, { tag_id: "x", tag_name: "Admin", pulled_away: d % 4 ? 2 : 0, pulled_minutes: d % 4 ? [30 + (d % 5), 44] : [] }), s(d, 14, null)]);
  const r = learnDistractions(h, [{ id: "x", name: "Admin" }], now);
  assert.equal(r.tag.name, "Admin");
  assert.equal(r.minute.at, 31);
  assert.equal(r.minute.suggest, 25);
  assert.equal(learnDistractions(h.slice(0, 4), [], now), null);
});

test("counts from before minutes were stored still name the tag", () => {
  const h = days.flatMap((d) => [s(d, 9, null, { tag_id: "x", pulled_away: 1 }), s(d, 14, null)]);
  const r = learnDistractions(h, [], now);
  assert.equal(r.minute, null);
  assert.ok(r.tag);
});
