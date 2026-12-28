// COPY of frontend/src - do not edit here. See backend/scripts/sync-brain.mjs.
// "Tell the brain": reads one sentence about today. No AI: it knows five kinds
// of thing, in many wordings, and says so when it doesn't understand. What it
// understood is always repeated back before anything changes (TellBrain.jsx), so
// it may guess, but it must never quietly ignore part of a sentence.
//
//   minutes          how long you want to focus today, in total
//   from, to         nothing before / after (ISO times)
//   out              [{ start, end }] stretches you're away
//   easy             a smaller day
//   focus            { type: "tag" | "task", id, name } comes first
//
// The server keeps this as today's `wish` (backend lib/brain.js tellDay).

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
const OTHER_DAY = /\b(?:tomorrow|yesterday|next week|this week|weekend|every ?day|each day|always|usually|(?:mon|tues|wednes|thurs|fri|satur|sun)days?)\b/;
const PAST = /\b(?:did|done|worked|spent|finished|logged|studied|slept|have been|was)\b/;
const CLEAR = /\b(?:forget (?:that|it|this|everything|what i (?:said|told you))|never ?mind|back to normal|normal day|reset|cancel that|undo that|ignore that|start over)\b/;
const WHY = /\bwhy\b|\bhow come\b|\bexplain\b/;
const FIRST = /\b(?:want to (?:do|work on|focus on|finish)|need to (?:do|work on|focus on|finish)|let me (?:do|work on)|work(?:ing)? on|focus(?:ing)? on|concentrate on|start with|begin with|prioriti[sz]e|do) (?:only |just )?(?:(?:my|the|some) )?/g;
// Words that say nothing by themselves.
const FILLER = new Set("i i'm im i'll i've ive am is a an the my me have has got get only just about around roughly maybe today tonight day please hey hi ok okay so and but then or also now left more total in all of for to at on can could will would do work working focus focusing time be want need plan make it that's thats it's its there this actually well anything something with first sessions session free available nothing not no don't dont can't cant start starting until till after before from by hours hour brain put give let us let's lets at least most than up max maximum minimum still really very bit little too out away busy because done finish stop".split(" "));

const plain = (s) => String(s).toLowerCase().replace(/[’‘`]/g, "'").replace(/[–—]/g, "-").replace(/["“”]/g, "").replace(/\s+/g, " ").trim();

// The tag or task named at the start of `rest`: exact first, then its beginning.
function named(rest, names) {
  const starts = names.filter((n) => n.key && (rest === n.key || (rest.startsWith(n.key) && /^[^\p{L}\p{N}]/u.test(rest.slice(n.key.length)))));
  if (starts.length) return { hit: starts.sort((a, b) => b.key.length - a.key.length)[0], length: starts[0].key.length };
  const phrase = rest.split(/ (?:today|first|for|from|until|till|before|after|and|but|then|now|please|because)\b|[,.;!?]/)[0].trim();
  if (phrase.length < 3) return { phrase };
  const close = names.filter((n) => n.key.startsWith(phrase) || ` ${n.key} `.includes(` ${phrase} `));
  return close.length ? { hit: close[0], length: phrase.length } : { phrase };
}

/**
 * @returns {
 *   kind: "wish" | "why" | "clear" | "unknown",
 *   wish,      only for "wish": the fields above that were mentioned
 *   missed,    words it couldn't place, or null
 *   problem,   what to say when it can't be used, or null
 * }
 */
export function readWish(input, { tags = [], tasks = [], now = new Date(), startHour = 7, doneMinutes = 0 } = {}) {
  const unknown = (problem = null) => ({ kind: "unknown", wish: null, missed: null, problem });
  let s = plain(input).replace(/[!?]+/g, " ").replace(/\s+/g, " ").trim();
  if (!s) return unknown();
  if (WHY.test(s)) return { kind: "why", wish: null, missed: null, problem: null };
  if (OTHER_DAY.test(s)) return unknown("I can only change today for now.");

  const wish = {};
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const iso = (m) => new Date(midnight.getFullYear(), midnight.getMonth(), midnight.getDate(), 0, m).toISOString();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const day = { after: nowMin, start: startHour * 60 };

  // What comes first. Before the rest: a name may hold numbers and times.
  const names = [
    ...tags.filter((t) => !t.archived).map((t) => ({ type: "tag", id: t.id, name: t.name, key: plain(t.name) })),
    ...tasks.map((t) => ({ type: "task", id: t.id, name: t.title, key: plain(t.title) })),
  ];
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
  if (CLEAR.test(s)) return { kind: "clear", wish: null, missed: null, problem: null };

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
    const bound = (key, text) => {
      const at = clock(text, day);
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
    const words = part.replace(/<(\d+)>/g, (_, m) => lengthText(Number(m))).split(/[^\p{L}\p{N}':]+/u).filter((w) => w && !FILLER.has(w));
    if (words.length) left.push(words.join(" "));
  }
  if (wish.more === undefined) delete wish.more;
  if (wish.minutes) delete wish.easy; // the number says it
  if (wish.from && wish.to && wish.from >= wish.to) return unknown("Those times leave nothing in between.");
  if (lost && !wish.focus) problem ||= `I can't find “${lost}” in your tags or tasks.`;
  if (!Object.keys(wish).length) return unknown(problem);
  const missed = left.filter((x) => !(wish.out && EVENT.test(x))).join(", ") || null;
  return { kind: "wish", wish, missed, problem };
}

const lengthText = (m) => (m < 60 ? `${m}m` : m % 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m / 60}h`);
const time = (iso) => new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).replace(":00", "");

/** The wish in words, one phrase each: ["3h today", "nothing before 2 PM"]. */
export function wishWords(w) {
  if (!w) return [];
  return [
    w.minutes && (w.more ? `${lengthText(w.more)} more today` : `${lengthText(w.minutes)} today`),
    w.easy && "an easier day",
    w.from && `nothing before ${time(w.from)}`,
    w.to && `nothing after ${time(w.to)}`,
    ...(w.out || []).map((o) => `away ${time(o.start)} to ${time(o.end)}`),
    w.focus && `${w.focus.name} first`,
  ].filter(Boolean);
}

/** What was said before, with the new on top: the newest of each kind counts. */
export function mergeWish(old, said) {
  const w = { ...(old || {}), ...said };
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

/** "Why this target?" in a sentence or two. */
export function whyTarget({ today, doneMinutes = 0 }) {
  if (!today) return "There's no target today.";
  const said = wishWords(today.wish);
  const target = `Today's target is ${lengthText(today.target)}.`;
  if (today.wish?.minutes && today.target >= today.wish.minutes - 5) return `${target} That's what you told me.`;
  if (today.wish?.minutes) return `${target} You said ${lengthText(today.wish.minutes)}, but only this much still fits.`;
  if (said.length) return `${target} I planned it around what you told me: ${said.join(", ")}.`;
  return `${target} ${today.why || ""}${doneMinutes >= 1 ? ` You've done ${lengthText(Math.round(doneMinutes))} so far.` : ""}`.trim();
}
