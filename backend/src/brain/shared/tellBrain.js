// COPY of frontend/src - do not edit here. See backend/scripts/sync-brain.mjs.
// "Tell the brain": reads one sentence about today, another day, or every such
// day ("never before 10 on Mondays"). No AI: it knows a few kinds of thing, in
// many wordings, and says so when it doesn't understand. Questions about your own
// data are askData.js's. What it
// understood is always repeated back before anything changes (TellBrain.jsx), so
// it may guess, but it must never quietly ignore part of a sentence.
//
//   minutes          how long you want to focus today, in total
//   from, to         nothing before / after (ISO times)
//   out              [{ start, end }] stretches you're away
//   easy             a smaller day
//   focus            { type: "tag" | "task", id, name } comes first
//
//   off              nothing planned at all (other days only)
//
// The server keeps this as today's `wish` (backend lib/brain.js tellDay). What's
// said about other days is kept in brain_rules, with times in minutes after
// midnight instead (toRule, wishOn), and becomes that day's wish in the morning.

const NUM = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, forty: 40, fortyfive: 45, fifty: 50, ninety: 90 };
const N = `(?:\\d+(?:\\.\\d+)?|${Object.keys(NUM).join("|")})`;
const num = (s) => NUM[s] ?? Number(s);
export const MIN_DAY = 15;
export const MAX_DAY = 12 * 60;

const HOURS = "(?:hours?|hrs?|h)";
const MINUTES = "(?:minutes?|mins?|m)";
const LENGTHS = [
  [new RegExp(`\\b(${N}) ?${HOURS} (?:and )?(?:a )?half\\b`, "g"), (_, h) => num(h) * 60 + 30],
  [new RegExp(`\\b(${N}) and (?:a )?half ${HOURS}\\b`, "g"), (_, h) => num(h) * 60 + 30],
  [/\bhalf (?:an? )?hour\b/g, () => 30],
  [new RegExp(`\\b(${N}) ?${HOURS} ?(?:and )?(${N}) ?${MINUTES}?\\b(?! ?(?:am|pm|:))`, "g"), (_, h, m) => num(h) * 60 + num(m)],
  [new RegExp(`\\b(?:a )?couple (?:of )?${HOURS}\\b`, "g"), () => 120],
  [new RegExp(`\\b(${N}) ?${HOURS}\\b`, "g"), (_, h) => num(h) * 60],
  [new RegExp(`\\b(${N}) ?${MINUTES}\\b`, "g"), (_, m) => num(m)],
];

// A clock time, as written. Kept loose; `clock` below decides am or pm.
const T = `(?:half past \\d{1,2}|\\d{1,2}(?::\\d\\d|\\.[0-5]\\d)?(?: ?(?:am|pm|a\\.m\\.?|p\\.m\\.?))?(?: ?o'?clock)?|noon|midday|midnight)`;

function options(text) {
  if (/noon|midday/.test(text)) return [720];
  if (text === "midnight") return [1440];
  const half = text.match(/half past (\d+)/);
  const m = half ? [0, half[1], "30"] : text.match(/(\d{1,2})(?:[:.](\d\d))?/);
  const h = Number(m[1]);
  const min = Number(m[2] || 0);
  if (h > 24 || min > 59) return [];
  if (/p\.?m/.test(text)) return h >= 1 && h <= 12 ? [(h % 12) * 60 + 720 + min] : [];
  if (/a\.?m/.test(text)) return h >= 1 && h <= 12 ? [(h % 12) * 60 + min] : [];
  if (h === 0 || h > 12) return [h * 60 + min];
  return [(h % 12) * 60 + min, (h % 12) * 60 + 720 + min];
}
// "3" on its own: the next one that falls in your day.
const clock = (text, { after, start }) => {
  const all = options(text);
  return all.find((x) => x >= Math.max(after, start)) ?? all.at(-1) ?? null;
};
function range(a, b, { after, start }) {
  const ends = options(b);
  const pairs = options(a).flatMap((x) => ends.filter((y) => y > x).map((y) => [x, y]));
  return pairs.find(([x, y]) => y > after && x >= start) || pairs.find(([, y]) => y > after) || pairs.at(-1) || null;
}

const NOT = /\b(?:nothing|not|no|never|don'?t|do not|can'?t|cannot|won'?t|busy|out|away|gone|unavailable|at work|in class|at school|occupied|booked)\b/;
const FREE = /\b(?:free|available|only work|can work|work|focus)\b/;
const EVENT = /\b(?:meeting|call|appointment|class|lecture|lunch|dinner|breakfast|gym|church|mosque|doctor|dentist|errands?|interview|party|date|shift|lesson|exam|game|match|visit)\b/;
const EASY = /\b(?:go (?:easy|light)|take it (?:easy|slow|light)|(?:an? )?(?:easy|easier|light|lighter|slow|small|smaller|gentle) (?:day|one)|easy today|(?:less|fewer) (?:today|work|sessions)|(?:i'?m|i am|feeling|feel|still)(?: (?:so|very|really|quite|a bit|a little|too|pretty|just))* (?:tired|exhausted|drained|sick|ill|unwell|sleepy|worn out|low)|not feeling (?:well|good|great|it)|slept badly|didn'?t sleep(?: well| much)?)\b/;
const PAST = /\b(?:did|done|worked|spent|finished|logged|studied|slept|have been|was)\b/;
const CLEAR = /\b(?:forget (?:that|it|this|everything|what i (?:said|told you))|never ?mind|back to normal|normal day|reset|cancel that|undo that|ignore that|start over)\b/;
const WHY = /\bwhy\b|\bhow come\b|\bexplain\b/;
const FIRST = /\b(?:want to (?:do|work on|focus on|finish)|need to (?:do|work on|focus on|finish)|let me (?:do|work on)|work(?:ing)? on|focus(?:ing)? on|concentrate on|start with|begin with|prioriti[sz]e|do) (?:only |just )?(?:(?:my|the|some) )?/g;
// Nothing at all that day: only looked at when nothing else was said about it.
const OFF = /\b(?:off|holiday|vacation|rest day|day of rest|no (?:work|sessions?|plans?)|nothing|(?:not|never|don'?t|do not|can'?t|cannot|won'?t)(?: be)? (?:work|working|plan|focus|available|free|do anything)|busy|out|away|unavailable|keep .*\bfree)\b/;
const OFF_WORDS = new Set("off holiday vacation rest are is always usually never keep sessions plans plan anything all be been going".split(" "));
// Words that say nothing by themselves.
const FILLER = new Set("i i'm im i'll i've ive am is a an the my me have has got get only just about around roughly maybe today tonight day please hey hi ok okay so and but then or also now left more total in all of for to at on can could will would do work working focus focusing time be want need plan make it that's thats it's its there this actually well anything something with first sessions session free available nothing not no never don't dont can't cant start starting until till after before from by hours hour brain put give let us let's lets at least most than up max maximum minimum still really very bit little too out away busy because done finish stop".split(" "));

export const plain = (s) => String(s).toLowerCase().replace(/[’‘`]/g, "'").replace(/[–—]/g, "-").replace(/["“”]/g, "").replace(/\s+/g, " ").trim();

// The tag or task named at the start of `rest`: exact first, then its beginning.
export function named(rest, names) {
  const starts = names.filter((n) => n.key && (rest === n.key || (rest.startsWith(n.key) && /^[^\p{L}\p{N}]/u.test(rest.slice(n.key.length)))));
  if (starts.length) return { hit: starts.sort((a, b) => b.key.length - a.key.length)[0], length: starts[0].key.length };
  const phrase = rest.split(/ (?:today|first|for|from|until|till|before|after|and|but|then|now|please|because)\b|[,.;!?]/)[0].trim();
  if (phrase.length < 3) return { phrase };
  const close = names.filter((n) => n.key.startsWith(phrase) || ` ${n.key} `.includes(` ${phrase} `));
  return close.length ? { hit: close[0], length: phrase.length } : { phrase };
}

// ---- Which day is it about? --------------------------------------------
const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const D = `(?:${DAYS.join("|")})`;
const M = `(${MONTHS.map((m) => `${m}|${m.slice(0, 3)}`).join("|")})`;
const monthOf = (text) => MONTHS.findIndex((m) => m.startsWith(text.slice(0, 3)));
const EVERY = "(?:on |every |each |all |the )*";
const ALL = [0, 1, 2, 3, 4, 5, 6];
const plus = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
/** "2026-12-29", as the server writes a day. */
export const dayKeyOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const dateOf = (key) => {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, m - 1, d);
};
// First match wins at each place, so the longer wordings come first.
const DAY_WORDS = [
  [new RegExp(`${EVERY}(${D})s\\b`), (m) => ({ weekdays: [DAYS.indexOf(m[1])] })],
  [new RegExp(`(?:every|each) (${D})\\b`), (m) => ({ weekdays: [DAYS.indexOf(m[1])] })],
  [new RegExp(`${EVERY}week ?days\\b|(?:every|each) week ?day\\b`), () => ({ weekdays: [1, 2, 3, 4, 5] })],
  [new RegExp(`${EVERY}weekends\\b|(?:every|each) weekend\\b`), () => ({ weekdays: [0, 6] })],
  [/(?:every ?day|each day|daily|(?:a|per) day(?! off)|from now on)\b/, () => ({ weekdays: ALL })],
  [/(?:the )?day after tomorrow\b/, (m, t) => ({ dates: [plus(t, 2)] })],
  [/tomorrow\b/, (m, t) => ({ dates: [plus(t, 1)] })],
  [/(?:on |at |over )?(?:the |this |next |coming )*weekend\b/, (m, t) => {
    const sat = plus(t, (6 - t.getDay() + 7) % 7 || (/next/.test(m[0]) ? 7 : 0));
    return { dates: t.getDay() === 0 ? (/next/.test(m[0]) ? [plus(t, 6), plus(t, 7)] : [t]) : [sat, plus(sat, 1)] };
  }],
  [new RegExp(`(?:on )?(?:the )?(\\d{1,2})(?:st|nd|rd|th)?(?: of)? ${M}\\b`), (m, t) => onDate(Number(m[1]), monthOf(m[2]), t)],
  [new RegExp(`(?:on )?${M} (\\d{1,2})(?:st|nd|rd|th)?\\b(?!:)`), (m, t) => onDate(Number(m[2]), monthOf(m[1]), t)],
  [new RegExp(`(?:on )?(?:this |next |coming |the )*(${D})\\b`), (m, t) => {
    const ahead = (DAYS.indexOf(m[1]) - t.getDay() + 7) % 7;
    // "next Friday" is next week's, also on a Tuesday. It's said back with its date.
    const sameWeek = ahead > 0 && (t.getDay() + 6) % 7 < (DAYS.indexOf(m[1]) + 6) % 7;
    return { dates: [plus(t, /next/.test(m[0]) && sameWeek ? ahead + 7 : ahead || (/this/.test(m[0]) ? 0 : 7))] };
  }],
];
function onDate(day, month, today) {
  for (const y of [today.getFullYear(), today.getFullYear() + 1]) {
    const d = new Date(y, month, day);
    if (d.getMonth() === month && d >= today) return { dates: [d] };
  }
  return { bad: true };
}
// "by Friday" is a deadline, not a day to plan.
const UP_TO = /\b(?:before|by|until|till|since|after)(?: the)? ?$/;
const NOT_A_DAY = /\b(?:yesterday|(?:next|this|last) (?:week|month|year)|last night)\b/;
const EXCEPT = /\b(?:except|apart from|but not on|unless|other than)\b/;
const ONE_DAY = "One day at a time, please. Tell me about the other one after this.";

/** Takes the day out of a sentence. @returns { s, when, problem }: `when` is null
 *  for today, else { dates: ["2026-12-30"] } or { weekdays: [1] } (0 is Sunday). */
function takeDay(s, now) {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const no = { s, when: null, problem: "I can do today, another day, or a rule like “never before 10 on Mondays”." };
  if (NOT_A_DAY.test(s)) return no;
  const found = [];
  let rest = s;
  for (let guard = 0; guard < 8; guard++) {
    const hits = DAY_WORDS.map(([re, f], order) => ({ m: rest.match(new RegExp(`\\b${re.source}`)), f, order })).filter((x) => x.m).sort((a, b) => a.m.index - b.m.index || b.m[0].length - a.m[0].length || a.order - b.order);
    if (!hits.length) break;
    const { m, f } = hits[0];
    found.push({ at: m.index, end: m.index + m[0].length, ...f(m, today) });
    rest = `${rest.slice(0, m.index)}${"~".repeat(m[0].length)}${rest.slice(m.index + m[0].length)}`;
  }
  if (!found.length) {
    // "never before 10", "I always stop at 9": every day, unless it says today.
    if (/\b(?:never(?! ?mind)|always|usually)\b/.test(s) && !/\b(?:today|tonight|now|left)\b/.test(s)) return { s, when: { weekdays: ALL }, problem: null };
    return { s, when: null, problem: null };
  }
  if (UP_TO.test(s.slice(0, found[0].at))) return no;
  if (found.some((x) => x.bad)) return { s, when: null, problem: "I don't know that date." };
  if (EXCEPT.test(s)) return { s, when: null, problem: "Tell me which days you do mean, like “on weekdays”." };
  const weekly = Boolean(found[0].weekdays);
  // "Mondays and Wednesdays" is one thing said about both. Anything in between
  // could belong to either, so that isn't guessed at.
  const together = found.every((x, i) => Boolean(x.weekdays) === weekly && (i === 0 || /^(?:,| |and|or|&)*$/.test(s.slice(found[i - 1].end, x.at))));
  if (!together || /\b(?:today|tonight)\b/.test(s)) return { s, when: null, problem: ONE_DAY };
  const text = `${s.slice(0, found[0].at)} ${s.slice(found.at(-1).end)}`.replace(/\s+/g, " ").trim();
  if (weekly) return { s: text, when: { weekdays: [...new Set(found.flatMap((x) => x.weekdays))].sort() }, problem: null };
  const dates = [...new Set(found.flatMap((x) => x.dates).map(dayKeyOf))].sort();
  return dates.includes(dayKeyOf(today)) ? { s: text, when: null, problem: dates.length > 1 ? ONE_DAY : null } : { s: text, when: { dates }, problem: null };
}

/** The day in words: "Tomorrow", "Friday, Jan 1", "Mondays and Fridays". */
export function whenWords(when, now = new Date()) {
  if (!when) return "Today";
  if (when.weekdays) {
    const w = [...when.weekdays].sort();
    const is = (list) => w.length === list.length && list.every((d) => w.includes(d));
    if (is(ALL)) return "Every day";
    if (is([1, 2, 3, 4, 5])) return "Weekdays";
    if (is([0, 6])) return "Weekends";
    return listOf([...w].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map((d) => `${DAYS[d][0].toUpperCase()}${DAYS[d].slice(1)}s`));
  }
  const tomorrow = dayKeyOf(plus(now, 1));
  return listOf(when.dates.map((d) => (d === dayKeyOf(now) ? "Today" : d === tomorrow ? "Tomorrow" : dateOf(d).toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" }))));
}
const listOf = (l) => (l.length < 2 ? l[0] || "" : `${l.slice(0, -1).join(", ")} and ${l.at(-1)}`);

/**
 * @returns {
 *   kind: "wish" | "why" | "clear" | "unknown",
 *   wish,      only for "wish": the fields above that were mentioned
 *   when,      null for today, else which days (takeDay); times in `wish` are then
 *              those of the first of them
 *   missed,    words it couldn't place, or null
 *   problem,   what to say when it can't be used, or null
 * }
 */
export function readWish(input, { tags = [], tasks = [], now = new Date(), startHour = 7, doneMinutes = 0 } = {}) {
  const unknown = (problem = null) => ({ kind: "unknown", wish: null, when: null, missed: null, problem });
  let s = plain(input).replace(/[!?]+/g, " ").replace(/\s+/g, " ").trim();
  if (!s) return unknown();
  if (WHY.test(s)) return { kind: "why", wish: null, when: null, missed: null, problem: null };

  const names = [
    ...tags.filter((t) => !t.archived).map((t) => ({ type: "tag", id: t.id, name: t.name, key: plain(t.name) })),
    ...tasks.map((t) => ({ type: "task", id: t.id, name: t.title, key: plain(t.title) })),
  ];
  // Which day, before anything else. A name with a day in it ("Friday report")
  // says nothing about when, so it's kept out of the way meanwhile.
  const kept = [];
  for (const n of names) if (n.key && new RegExp(`\\b(?:${D}|${M}|today|tomorrow|week|daily|every)`).test(n.key)) s = s.replace(n.key, () => `#${"x".repeat(kept.push(n.key))}#`);
  const taken = takeDay(s, now);
  s = taken.s.replace(/#(x+)#/g, (_, x) => kept[x.length - 1]);
  if (taken.problem) return unknown(taken.problem);
  const { when } = taken;
  const forDay = when;
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());

  const wish = {};
  // Another day: from its own midnight, with all of it still to come.
  const midnight = !when ? today : when.dates ? dateOf(when.dates[0]) : plus(today, Math.min(...when.weekdays.map((d) => (d - today.getDay() + 7) % 7)));
  if (when) doneMinutes = 0;
  const iso = (m) => new Date(midnight.getFullYear(), midnight.getMonth(), midnight.getDate(), 0, m).toISOString();
  const nowMin = when ? -1 : now.getHours() * 60 + now.getMinutes();
  const day = { after: nowMin, start: startHour * 60 };

  // What comes first. Before the rest: a name may hold numbers and times.
  let lost = null;
  const take = (n, from, to) => {
    if (/(?:don'?t|do not|not|never|no) (?:want to |need to )?$/.test(s.slice(0, from))) return false;
    wish.focus = { type: n.type, id: n.id, name: n.name };
    s = `${s.slice(0, from)} | ${s.slice(to)}`;
    return true;
  };
  for (const m of [...s.matchAll(FIRST)]) {
    const at = m.index + m[0].length;
    const { hit, length, phrase } = named(s.slice(at), names);
    if (hit) {
      if (!take(hit, m.index, at + length)) return unknown();
      break;
    }
    if (phrase && /on |with |prioriti/.test(m[0]) && !new RegExp(`^${N}\\b`).test(phrase)) lost = phrase;
  }
  if (!wish.focus && !lost) {
    // "Dev first", "Dev today"
    const m = names.map((n) => ({ n, i: s.indexOf(n.key) })).filter(({ n, i }) => n.key && i >= 0 && (i === 0 || s[i - 1] === " ") && /^ (?:first|today)\b|^$/.test(s.slice(i + n.key.length))).sort((a, b) => b.n.key.length - a.n.key.length)[0];
    if (m && !take(m.n, m.i, m.i + m.n.key.length)) return unknown();
  }

  if (EASY.test(s) && !/(?:don'?t|not|no need to) (?:go|take|an? )/.test(s)) {
    wish.easy = true;
    for (let n = 0; n < 4 && EASY.test(s); n++) s = s.replace(EASY, " | ");
  }
  if (CLEAR.test(s)) return { kind: "clear", wish: null, when: forDay, missed: null, problem: null };

  // Lengths become <120>, so "an hour and a half" isn't taken apart below.
  for (const [re, f] of LENGTHS) s = s.replace(re, (...a) => `<${Math.round(f(...a))}>`);
  s = s.replace(new RegExp(`\\bbetween (${T}) and (${T})`, "g"), "from $1 to $2");

  let not = false;
  let problem = null;
  const left = [];
  for (let part of s.split(/\||[,;]|\.(?!\d)|\b(?:and|but|or|then)\b/)) {
    part = part.trim();
    if (!part) continue;
    // "nothing before 2 and after 6": the second half means it too.
    not = NOT.test(part) || (not && /^(?:before|after|until|till)\b/.test(part));
    const event = EVENT.test(part);
    const eat = (re, f) => {
      const m = part.match(re);
      if (!m) return false;
      f(m);
      part = `${part.slice(0, m.index)} ${part.slice(m.index + m[0].length)}`;
      return true;
    };
    const away = (a, b) => {
      if (b <= nowMin) problem = "That time has already passed.";
      else (wish.out ||= []).push({ start: iso(a), end: iso(b) });
    };
    // Planning ahead there's no "now" to go by: "before 6" starts early, and
    // "after 9" ends in the evening.
    const anyDay = (k, text) => (k === "from" ? options(text).find((x) => x >= 5 * 60) : options(text).at(-1)) ?? null;
    const bound = (key, text) => {
      const at = when ? anyDay(key, text) : clock(text, day);
      if (at == null) return void left.push(text);
      if (at <= nowMin) problem = "That time has already passed.";
      else wish[key] = iso(at);
    };
    const span = eat(new RegExp(`(?:\\bfrom )?\\b(${T}) ?(?:-|to|until|till) ?(${T})(?![\\d:])`), ([, a, b]) => {
      const r = range(a, b, day);
      if (!r) return void left.push(`${a} to ${b}`);
      if (!not && !event && FREE.test(part)) {
        // "I can work from 3 to 5": only then.
        if (r[1] <= nowMin) problem = "That time has already passed.";
        else {
          if (r[0] > nowMin) wish.from = iso(r[0]);
          wish.to = iso(r[1]);
        }
      } else away(...r);
    });
    if (!span) {
      // "a meeting at 3 for an hour", "out for 2 hours"
      if (event && eat(new RegExp(`\\bat (${T})(?: for <(\\d+)>)?`), ([, a, m]) => { const x = clock(a, day); if (x != null) away(x, Math.min(1440, x + Number(m || 60))); })) not = false;
      else if ((not || event) && eat(/\bfor (?:the next )?<(\d+)>/, ([, m]) => away(nowMin, Math.min(1440, nowMin + Number(m))))) not = false;
      while (eat(new RegExp(`\\b(before|after|until|till|by|from|at) (${T})(?![\\d:])`), ([, word, t]) => {
        const early = word === "before" ? not : word === "until" || word === "till" ? not : word === "by" ? false : !not;
        bound(early ? "from" : "to", t);
      }));
    }
    // How long. Not "in 2 hours", nor what's done already, nor "I can't do 2".
    if (!PAST.test(part) && !/\b(?:in|every|per|after|ago) <\d+>|<\d+> ago/.test(part)) {
      const cap = /\b(?:no|not|don'?t|do not|can'?t|cannot|won'?t)\b.*\b(?:more|longer|over|above) than/.test(part);
      if (cap || !/\b(?:nothing|not|no|never|don'?t|do not|can'?t|cannot|won'?t)\b/.test(part)) {
        const m = part.match(/<(\d+)>/);
        if (m && !(wish.focus && /\bfor <\d+>/.test(part) && !/\b(?:work|focus|study) for/.test(part))) {
          const more = /\b(?:left|more|now|from now)\b/.test(part) && !/more than/.test(part);
          const said = Number(m[1]);
          // "2 hours" when more than that is done already can only mean from now.
          const total = more || said <= doneMinutes ? Math.round(doneMinutes) + said : said;
          if (said < MIN_DAY || said > MAX_DAY) problem = "Give me something between 15 minutes and 12 hours.";
          else Object.assign(wish, { minutes: total, more: total - said > 0 ? said : undefined });
          part = part.replace(m[0], " ");
        }
      }
    }
    const words = (part.match(/\bnothing\b/) && !part.replace(/<\d+>/g, "").trim() ? "" : part).replace(/<(\d+)>/g, (_, m) => lengthText(Number(m))).split(/[^\p{L}\p{N}':]+/u).filter((w) => /[\p{L}\p{N}]/u.test(w) && !FILLER.has(w) && !(when && OFF_WORDS.has(w)));
    if (words.length) left.push(words.join(" "));
  }
  if (wish.more === undefined) delete wish.more;
  if (wish.minutes) delete wish.easy; // the number says it
  if (wish.from && wish.to && wish.from >= wish.to) return unknown("Those times leave nothing in between.");
  if (lost && !wish.focus) problem ||= `I can't find “${lost}” in your tags or tasks.`;
  if (!Object.keys(wish).length && !left.length && !problem && OFF.test(s)) {
    if (when) return { kind: "wish", wish: { off: true }, when, missed: null, problem: null };
    if (/\b(?:off|holiday|no work|not working|can'?t work|not going to work|nothing)\b/.test(s)) return unknown("For a day off today, tap “What I did” and then “I'll plan today myself”.");
  }
  if (!Object.keys(wish).length) return unknown(problem);
  const missed = left.filter((x) => !(wish.out && EVENT.test(x))).join(", ") || null;
  return { kind: "wish", wish, when, missed, problem };
}

const lengthText = (m) => (m < 60 ? `${m}m` : m % 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m / 60}h`);
const time = (iso) => new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).replace(":00", "");

/** The wish in words, one phrase each: ["3h today", "nothing before 2 PM"].
 *  today: false leaves out that it's about today. */
export function wishWords(w, today = true) {
  if (!w) return [];
  return [
    w.off && "nothing planned",
    w.minutes && (!today ? `${lengthText(w.minutes)} of focus` : w.more ? `${lengthText(w.more)} more today` : `${lengthText(w.minutes)} today`),
    w.easy && "an easier day",
    w.from && `nothing before ${time(w.from)}`,
    w.to && `nothing after ${time(w.to)}`,
    ...(w.out || []).map((o) => `away ${time(o.start)} to ${time(o.end)}`),
    w.focus && `${w.focus.name} first`,
  ].filter(Boolean);
}

/** What was said before, with the new on top: the newest of each kind counts. */
export function mergeWish(old, said) {
  if (!said) return old || null;
  if (said.off) return { off: true };
  const w = { ...(old || {}), ...said };
  delete w.off;
  if (said.minutes) delete w.easy;
  if (said.minutes && !said.more) delete w.more;
  if (said.easy) {
    delete w.minutes;
    delete w.more;
  }
  // A new start and an old end that no longer go together: the new one counts.
  if (w.from && w.to && w.from >= w.to) delete w[said.from ? "to" : "from"];
  if (said.out && old?.out) w.out = [...old.out.filter((o) => !said.out.some((n) => n.start < o.end && n.end > o.start)), ...said.out].slice(-6);
  return w;
}

// ---- Kept for other days -----------------------------------------------
const midnightOf = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
/** A wish as it's kept: times in minutes after midnight, so it fits any day. */
export function toRule(wish, when, now = new Date()) {
  const day = when.dates ? dateOf(when.dates[0]) : plus(now, Math.min(...when.weekdays.map((d) => (d - now.getDay() + 7) % 7)));
  const min = (iso) => {
    const t = new Date(iso);
    return t >= plus(day, 1) ? 1440 : t.getHours() * 60 + t.getMinutes();
  };
  const w = { ...wish };
  delete w.more;
  if (w.from) w.from = min(w.from);
  if (w.to) w.to = min(w.to);
  if (w.out) w.out = w.out.map((o) => ({ start: min(o.start), end: min(o.end) }));
  return w;
}
/** And back: the rule's wish on one day. */
export function wishOn(rule, date) {
  const iso = (m) => new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, m).toISOString();
  const w = { ...rule };
  if (w.from != null) w.from = iso(w.from);
  if (w.to != null) w.to = iso(w.to);
  if (w.out) w.out = w.out.map((o) => ({ start: iso(o.start), end: iso(o.end) }));
  return w;
}
export const ruleWords = (rule, now = new Date()) => wishWords(wishOn(rule, now), false);
/** What was said before and the new, both as kept (mergeWish compares times). */
export function mergeRule(old, said) {
  const day = new Date(2026, 0, 1);
  return toRule(mergeWish(old && wishOn(old, day), wishOn(said, day)), { dates: [dayKeyOf(day)] });
}
/** All that's kept for one day, as its wish, or null. rules: [{ day, weekdays,
 *  wish }]. The more exact one counts: a date over a weekday over every day. */
export function dayWish(rules, date) {
  const key = dayKeyOf(date);
  const width = (r) => (r.day ? 0 : r.weekdays.length);
  return rules
    .filter((r) => (r.day ? r.day === key : r.weekdays?.includes(date.getDay())))
    .sort((a, b) => width(b) - width(a))
    .reduce((w, r) => mergeWish(w, wishOn(r.wish, midnightOf(date))), null);
}

/** What came of it, from today's plan as it is now. wish: what holds today. */
export function outcome(today, wish = null, now = new Date()) {
  if (!today) return "Done.";
  const next = today.blocks.filter((b) => !b.dropped && new Date(b.start) > now).sort((a, b) => new Date(a.start) - new Date(b.start))[0];
  const short = wish?.minutes && today.target < wish.minutes - 5;
  return [
    short ? `Only ${lengthText(today.target)} still fits today, so that's the target.` : `Today's target is ${lengthText(today.target)}.`,
    next ? `Next: ${next.title} at ${time(next.start)}.` : "Nothing more is planned.",
  ].join(" ");
}

/** "Why this target?" in a sentence or two. */
export function whyTarget({ today, doneMinutes = 0 }) {
  if (!today) return "There's no target today.";
  today = { ...today, wish: mergeWish(today.rules, today.wish) };
  const said = wishWords(today.wish);
  const target = `Today's target is ${lengthText(today.target)}.`;
  if (today.wish?.minutes && today.target >= today.wish.minutes - 5) return `${target} That's what you told me.`;
  if (today.wish?.minutes) return `${target} You said ${lengthText(today.wish.minutes)}, but only this much still fits.`;
  if (said.length) return `${target} I planned it around what you told me: ${said.join(", ")}.`;
  return `${target} ${today.why || ""}${doneMinutes >= 1 ? ` You've done ${lengthText(Math.round(doneMinutes))} so far.` : ""}`.trim();
}
