import { test } from "node:test";
import assert from "node:assert/strict";
import { weekStats, drawWeekCard, rangeText, CARD_W, CARD_H } from "../src/weekCard.js";

const NOW = new Date(2026, 11, 22, 18, 0, 0);
const s = (d, h, m, minutes, tag = "t1") => {
  const a = new Date(2026, 11, d, h, m, 0);
  return { started_at: a.toISOString(), ended_at: new Date(a.getTime() + minutes * 60000).toISOString(), tag_id: tag };
};
const tags = [{ id: "t1", name: "Dev Stuff" }, { id: "t2", name: "Research" }];

test("week stats: totals, hours, best hour, longest, days and top tag", () => {
  const sessions = [s(22, 9, 30, 90), s(21, 10, 0, 30), s(20, 14, 0, 60, "t2"), s(10, 9, 0, 120) /* too old */];
  const w = weekStats(sessions, { now: NOW, tags, streakDays: 3 });
  assert.equal(w.sessionCount, 3);
  assert.equal(w.totalSeconds, (90 + 30 + 60) * 60);
  assert.equal(w.longestSeconds, 90 * 60);
  assert.equal(w.activeDays, 3);
  assert.equal(w.topTag.name, "Dev Stuff");
  assert.equal(w.topTag.seconds, 120 * 60);
  assert.equal(w.bestHour, 10, "9:30-11:00 puts 60 min in the 10 o'clock hour and 30+30 around it");
  assert.equal(w.hours[9], 30 * 60 + 30 * 60 /* 9:30-10:00 and the 21st's... */ - 30 * 60 + 0, "9 o'clock hour: 30 min from the 22nd");
  assert.equal(w.streakDays, 3);
});

test("a session across midnight or a running one is clipped and split by hour", () => {
  const running = { started_at: new Date(2026, 11, 22, 17, 30).toISOString(), ended_at: null, tag_id: null };
  const w = weekStats([running], { now: NOW });
  assert.equal(w.totalSeconds, 30 * 60);
  assert.equal(w.hours[17], 30 * 60);
  assert.equal(w.topTag, null);
  const empty = weekStats([], { now: NOW });
  assert.equal(empty.bestHour, null);
  assert.equal(empty.totalSeconds, 0);
});

test("range text", () => {
  assert.equal(rangeText(new Date(2026, 11, 16), new Date(2026, 11, 22)), "Dec 16 - 22");
  assert.equal(rangeText(new Date(2026, 11, 28), new Date(2027, 0, 3)), "Dec 28 - Jan 3");
});

test("the card draws without error and writes the headline, the best hour and the numbers", () => {
  const texts = [];
  const handler = {
    get(target, prop) {
      if (prop === "createLinearGradient") return () => ({ addColorStop() {} });
      if (prop === "measureText") return () => ({ width: 10 });
      if (prop === "fillText") return (text) => texts.push(String(text));
      return typeof target[prop] === "function" ? target[prop] : () => {};
    },
    set(target, prop, value) {
      target[prop] = value;
      return true;
    },
  };
  const ctx = new Proxy({}, handler);
  const stats = weekStats([s(22, 9, 30, 90), s(21, 10, 0, 30)], { now: NOW, tags, streakDays: 4 });
  drawWeekCard(ctx, stats, { name: "Freddie" });
  const all = texts.join(" | ");
  assert.match(all, /My focus week/);
  assert.match(all, /Dec 16 - 22/);
  assert.match(all, /Freddie/);
  assert.match(all, /PEAK/);
  assert.match(all, /2h 0m|2h/);
  assert.match(all, /Most time on Dev Stuff/);
  assert.match(all, /4-day streak/);
  assert.match(all, /FocusDial/);
  assert.equal(CARD_W, 1080);
  assert.equal(CARD_H, 1350);
});
