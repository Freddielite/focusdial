// "Fix login bug tomorrow 45m research" -> a title, a due date, a length and
// a tag. Runs as you type (TasksWidget.jsx); nothing is sent anywhere. It
// only takes what it's sure about, shows it, and each part can be turned off
// (`ignore`), which puts the words back in the title. Pure.
// Tests: test/task-parse.test.js.

import { localDayKey } from "./learning.js";

const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH_RE = "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";
const LEAD = "(?:(?:by|on|due|for|until|before)\\s+)?";
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function addDays(now, n) {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + n);
}

function monthDay(now, month, day) {
  const d = new Date(now.getFullYear(), month, day);
  if (d.getMonth() !== month || d.getDate() !== day) return null; // 31 Feb
  if (d < addDays(now, 0)) d.setFullYear(d.getFullYear() + 1);
  return d;
}

// Each rule: [regex, match -> value or null]. The first that fits wins.
function repeatRules(now) {
  const next = (name) => {
    const wd = DAYS.findIndex((d) => d.startsWith(name.slice(0, 3)));
    return addDays(now, (wd - now.getDay() + 7) % 7);
  };
  return [
    [new RegExp(`\\bevery\\s+(${DAYS.join("|")}|sun|mon|tues?|wed|thu(?:rs?)?|fri|sat)s?\\b`, "i"), (m) => ({ recurrence: "weekly", date: next(m[1].toLowerCase()) })],
    [/\b(?:every\s?day|daily)\b/i, () => ({ recurrence: "daily", date: addDays(now, 0) })],
    [/\b(?:every\s+week|weekly)$/i, () => ({ recurrence: "weekly", date: addDays(now, 0) })],
    [/\b(?:every\s+month|monthly)$/i, () => ({ recurrence: "monthly", date: addDays(now, 0) })],
  ];
}

function dateRules(now) {
  const weekday = (name, skipWeek) => {
    const wd = DAYS.findIndex((d) => d.startsWith(name.slice(0, 3)));
    // "Friday" said on a Friday means the next one.
    let n = (wd - now.getDay() + 7) % 7 || 7;
    // "Next Friday" is the one in next week, not the one coming up.
    if (skipWeek && n < 7 && (now.getDay() + 6) % 7 < (wd + 6) % 7) n += 7;
    return addDays(now, n);
  };
  return [
    [new RegExp(`\\b${LEAD}(?:today|tonight)\\b`, "i"), () => addDays(now, 0)],
    [new RegExp(`\\b${LEAD}(?:tomorrow|tmrw|tmr)\\b`, "i"), () => addDays(now, 1)],
    [/\bin\s+(\d{1,2}|a|one|two|three)\s+(day|week)s?\b/i, (m) => {
      const n = { a: 1, one: 1, two: 2, three: 3 }[m[1].toLowerCase()] || Number(m[1]);
      return addDays(now, n * (m[2].toLowerCase() === "week" ? 7 : 1));
    }],
    [new RegExp(`\\b${LEAD}next\\s+week\\b`, "i"), () => addDays(now, 8 - (now.getDay() || 7))],
    [new RegExp(`\\b(?:(?:by|on|due|until|before)\\s+)?(next|this)?\\s*\\b(${DAYS.join("|")})\\b`, "i"), (m) => weekday(m[2].toLowerCase(), m[1]?.toLowerCase() === "next")],
    // Short names double as words ("sat", "sun", "wed"), so only with a
    // lead-in or as the last word.
    [/\b(?:by|on|due|until|before|next|this)\s+(sun|mon|tues?|wed|thu(?:rs?)?|fri|sat)\b/i, (m) => weekday(m[1].toLowerCase(), /^next/i.test(m[0]))],
    [/\s(mon|tues?|wed|thu(?:rs?)?|fri|sat|sun)$/i, (m) => weekday(m[1].toLowerCase())],
    [new RegExp(`\\b${LEAD}(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${MONTH_RE})\\b`, "i"), (m) => monthDay(now, MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()), Number(m[1]))],
    [new RegExp(`\\b${LEAD}(${MONTH_RE})\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b`, "i"), (m) => monthDay(now, MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()), Number(m[2]))],
  ];
}

const HM = "\\s*(?:h|hrs?|hours?)";
const MIN = "\\s*(?:m|mins?|minutes?)";
const LENGTH_RULES = [
  [new RegExp(`\\b(?:for\\s+|~)?(\\d{1,2})${HM}\\s*(?:and\\s+)?(\\d{1,2})(?:${MIN})?\\b`, "i"), (m) => Number(m[1]) * 60 + Number(m[2])],
  [new RegExp(`\\b(?:for\\s+|~)?(\\d{1,2}(?:[.,]\\d{1,2})?)${HM}\\b`, "i"), (m) => Math.round(Number(m[1].replace(",", ".")) * 60)],
  [new RegExp(`\\b(?:for\\s+|~)?(\\d{1,3})${MIN}\\b`, "i"), (m) => Number(m[1])],
  [/\b(?:for\s+)?(?:half\s+an?\s+hour)\b/i, () => 30],
  [/\bfor\s+an\s+hour\b/i, () => 60],
];

function take(state, rules) {
  for (const [re, fn] of rules) {
    const m = re.exec(state.text);
    if (!m) continue;
    const value = fn(m);
    if (value == null) continue;
    // Never leave a title with nothing in it: "Tomorrow" is just a title.
    const rest = `${state.text.slice(0, m.index)} ${state.text.slice(m.index + m[0].length)}`.replace(/\s+/g, " ").trim();
    if (!/[\p{L}\p{N}]/u.test(rest)) continue;
    state.text = rest;
    return { value, words: m[0].trim() };
  }
  return null;
}

/**
 * @param tags    [{ id, name }]
 * @param ignore  Set of "date" | "repeat" | "length" | "tag" the person turned off
 * @returns { title, dueDate, recurrence, minutes, tagId, found } - `found` has
 *   the words each part came from.
 */
export function parseTask(input, { tags = [], now = new Date(), ignore = new Set() } = {}) {
  const state = { text: String(input || "").replace(/\s+/g, " ").trim() };
  const found = {};
  const out = { dueDate: null, recurrence: "none", minutes: null, tagId: null };

  if (!ignore.has("length")) {
    const len = take(state, LENGTH_RULES);
    if (len && len.value > 0 && len.value <= 1440) {
      out.minutes = len.value;
      found.length = len.words;
    }
  }
  // The tag before the date, so "...research tomorrow" and "...tomorrow
  // research" both end up with it as the last word at some point.
  const byLength = [...tags].sort((a, b) => b.name.length - a.name.length);
  const findTag = () => {
    if (ignore.has("tag") || out.tagId) return;
    for (const t of byLength) {
      const name = esc(t.name).replace(/\\? /g, "[\\s_-]?");
      const hit = take(state, [[new RegExp(`(?:^|\\s)#${name}(?![\\p{L}\\p{N}])`, "iu"), () => t.id]]) || take(state, [[new RegExp(`\\s${name}$`, "iu"), () => t.id]]);
      if (hit) {
        out.tagId = hit.value;
        found.tag = hit.words;
        return;
      }
    }
  };
  findTag();
  if (!ignore.has("repeat")) {
    const rep = take(state, repeatRules(now));
    if (rep) {
      out.recurrence = rep.value.recurrence;
      out.dueDate = localDayKey(rep.value.date);
      found.repeat = rep.words;
    }
  }
  if (!ignore.has("date") && !found.repeat) {
    const date = take(state, dateRules(now));
    if (date) {
      out.dueDate = localDayKey(date.value);
      found.date = date.words;
    }
  }
  findTag();
  const title = state.text.replace(/[\s,;-]+$/, "").trim();
  return { ...out, title: title || String(input || "").trim(), found };
}
