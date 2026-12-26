import { test } from "node:test";
import assert from "node:assert/strict";
import { pickInsightLead, nextWindowStart, qualityByWindow, reminderFor } from "../src/insightLead.js";

const now = new Date(2026, 11, 30, 12, 0); // Wednesday
const s = (day, h, min, quality = null) => ({ started_at: new Date(2026, 11, day, h).toISOString(), ended_at: new Date(2026, 11, day, h, min).toISOString(), quality });
const peak = { startHour: 9, endHour: 11, share: 0.4, best: true };

test("a deadline in trouble leads, then a week that missed the best hours, then the hours", () => {
  const d = { id: 1, status: "behind", dueAt: now };
  assert.equal(pickInsightLead({ deadlines: [d], peakWindow: peak, now }).kind, "deadline");
  const late = [28, 29, 30].flatMap((x) => [s(x, 5, 59), s(x, 6, 59)]);
  assert.equal(pickInsightLead({ history: late, peakWindow: peak, now }).kind, "peak-missed");
  const good = [28, 29, 30].flatMap((x) => [s(x, 9, 59), s(x, 10, 59)]);
  assert.equal(pickInsightLead({ history: good, peakWindow: peak, now }).kind, "peak");
  assert.equal(pickInsightLead({ now }), null);
});

test("the reminder lands on the next time the window opens", () => {
  assert.equal(nextWindowStart(peak, now).getDate(), 31);
  assert.equal(nextWindowStart(peak, new Date(2026, 11, 30, 7)).getDate(), 30);
});

test("quality inside and outside needs ratings on both sides", () => {
  const h = [1, 2, 3, 4].flatMap((d) => [s(d, 9, 30, "focused"), s(d, 15, 30, d < 3 ? "focused" : "distracted")]);
  assert.deepEqual(qualityByWindow(h, peak, now), { inPct: 100, outPct: 50 });
  assert.equal(qualityByWindow(h.slice(0, 3), peak, now), null);
});

test("a reminder that's already set is found again, and only that one", () => {
  const when = nextWindowStart(peak, now);
  const r = { status: "pending", title: "Your best hours: 9–11AM", remind_at: when.toISOString() };
  assert.equal(reminderFor([r], when), r);
  assert.equal(reminderFor([{ ...r, status: "dismissed" }], when), null);
  assert.equal(reminderFor([{ ...r, title: "Call mum" }], when), null);
});

test("hours that are only busy, not better, are never called missed best hours", () => {
  const late = [28, 29, 30].flatMap((x) => [s(x, 5, 59), s(x, 6, 59)]);
  assert.equal(pickInsightLead({ history: late, peakWindow: { ...peak, best: false }, now }).kind, "peak");
});
