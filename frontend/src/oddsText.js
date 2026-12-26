// dayOdds.js in words. Pure; tests in test/day-odds.test.js.
import { chanceText } from "./dayOdds.js";
import { formatDuration, formatHour, usesHour12 } from "./format.js";

const mins = (m) => formatDuration(Math.max(0, m) * 60);
const round10 = (m) => Math.round(m / 10) * 10;

/** "9:40 AM" from minutes since midnight; whole hours as the app writes them. */
export function clockText(minute) {
  const m = Math.round(minute) % 1440;
  if (m % 60 === 0) return formatHour(m / 60);
  const h = Math.floor(m / 60);
  const mm = String(m % 60).padStart(2, "0");
  return usesHour12() ? `${h % 12 === 0 ? 12 : h % 12}:${mm}${h < 12 ? "AM" : "PM"}` : `${String(h).padStart(2, "0")}:${mm}`;
}

/** Where the day will likely end, never below what's already done. A single
 *  number when both ends round to the same. */
export function rangeText(o) {
  const low = Math.max(Math.floor(o.done), round10(o.low));
  const high = Math.max(low, round10(o.high));
  if (high - low < 10) return { low, high, text: `about ${mins(Math.max(high, 10))}`, single: true };
  return { low, high, text: `${mins(low)} to ${mins(high)}`, single: false };
}

// What another hour now does, when it does something worth saying.
function hourText(o) {
  if (o.chanceWithHour == null || o.chance >= 0.9) return null;
  if (o.chanceWithHour >= 0.999) return "One more hour gets you there.";
  if (o.chanceWithHour - o.chance < 0.05 || chanceText(o.chanceWithHour) === chanceText(o.chance)) return null;
  return `One more hour now makes it ${chanceText(o.chanceWithHour)}.`;
}

/** "40% chance of getting there. One more hour now makes it 60%." */
export function oddsLine(o, ofWhat) {
  const c = chanceText(o.chance);
  return [`${c[0].toUpperCase()}${c.slice(1)} chance ${ofWhat}.`, hourText(o)].filter(Boolean).join(" ");
}

const reasonText = {
  count: (r) => `${r.mine === 1 ? "1 session" : `${r.mine} sessions`} instead of your usual ${r.usual}`,
  length: (r) => `sessions ran about ${mins(Math.max(5, Math.round(r.mine / 5) * 5))}, not your usual ${mins(Math.round(r.usual / 5) * 5)}`,
  start: (r) => `you started at ${clockText(Math.round(r.start / 5) * 5)}, and ${r.start < r.hour * 60 ? "early" : "later"} starts usually go with ${r.start < r.hour * 60 ? "bigger" : "smaller"} days`,
};

/** "A light day: 35m, against your usual 2h. 1 session instead of your usual 3." */
export function whyText(w) {
  const lead = `${w.direction === "high" ? "A big day" : "A light day"}: ${mins(w.total)}, against your usual ${mins(round10(w.usual))}.`;
  const body = w.reasons.map((r) => reasonText[r.kind](r)).join("; ");
  return `${lead} ${body[0].toUpperCase()}${body.slice(1)}.`;
}
