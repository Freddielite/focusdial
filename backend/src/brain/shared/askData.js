// COPY of frontend/src - do not edit here. See backend/scripts/sync-brain.mjs.
// Questions about your own data in the "Tell the brain" box: "How was last week?",
// "How long did I spend on Dev?", "When do I focus best?" Answered from the
// sessions themselves: sums and counts, no guesses. Where the app already has an
// answer (best hours), this gives the same one. A word it can't place means it
// says so instead of answering something else.
//
// Shared with the server, which answers the same questions in a notification.
// Tests: test/ask-data.test.js.
import { splitSessionByLocalDay } from "./analytics.js";
import { formatDuration, formatHourRange } from "./format.js";
import { named, plain } from "./tellBrain.js";

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const D = DAYS.join("|").toLowerCase();
const M = MONTHS.map((m) => `${m}|${m.slice(0, 3)}`).join("|").toLowerCase();
const M_ALONE = M.replace(/\bmay\|/g, ""); // "may" on its own is a verb
const AVERAGE_DAYS = 28;

const day = (d, n = 0) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const monday = (d) => day(d, -((d.getDay() + 6) % 7));
const short = (d) => d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
const times = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

// ---- The period --------------------------------------------------------
// { from, to (not included), name, before: the one to compare with }
function period(kind, m, now) {
  const t = day(now);
  const y = t.getFullYear();
  const mo = t.getMonth();
  const week = monday(t);
  // Half a week is compared with the same half of the week before.
  const soFar = (from, prev) => ({ from, to: day(now, 1), before: { from: prev, to: new Date(prev.getTime() + (now - from)) } });
  switch (kind) {
    case "today": return { from: t, to: day(t, 1), name: "today", one: true };
    case "yesterday": return { from: day(t, -1), to: t, name: "yesterday", one: true };
    case "thisWeek": return { ...soFar(week, day(week, -7)), name: "this week", beforeName: "By this point last week" };
    case "lastWeek": return { from: day(week, -7), to: week, name: "last week", dates: true, before: { from: day(week, -14), to: day(week, -7) }, beforeName: "The week before" };
    case "thisMonth": return { from: new Date(y, mo, 1), to: day(t, 1), name: "this month" };
    case "lastMonth": return { from: new Date(y, mo - 1, 1), to: new Date(y, mo, 1), name: "last month", before: { from: new Date(y, mo - 2, 1), to: new Date(y, mo - 1, 1) }, beforeName: "The month before" };
    case "thisYear": return { from: new Date(y, 0, 1), to: day(t, 1), name: "this year" };
    case "lastYear": return { from: new Date(y - 1, 0, 1), to: new Date(y, 0, 1), name: "last year" };
    case "all": return { from: new Date(0), to: day(t, 1), name: "in all", all: true };
    case "past": {
      const n = Number(m[1] || 1) * (m[2].startsWith("week") ? 7 : m[2].startsWith("month") ? 30 : 1);
      return n >= 1 && n <= 3660 ? { from: day(t, 1 - n), to: day(t, 1), name: `in the last ${times(n, "day")}` } : null;
    }
    case "month": {
      const i = MONTHS.findIndex((x) => x.toLowerCase().startsWith((m[1] || m[2]).slice(0, 3)));
      const yy = i <= mo ? y : y - 1;
      return { from: new Date(yy, i, 1), to: new Date(yy, i + 1, 1), name: `in ${MONTHS[i]}${yy === y ? "" : ` ${yy}`}` };
    }
    default: {
      // "on Monday": the last one, today included unless it says "last".
      const i = DAYS.findIndex((x) => x.toLowerCase() === m[1]);
      const back = (t.getDay() - i + 7) % 7 || (/last/.test(m[0]) ? 7 : 0);
      const at = day(t, -back);
      return { from: at, to: day(at, 1), name: back === 0 ? "today" : `on ${DAYS[i]}, ${short(at)}`, one: true };
    }
  }
}
const PERIODS = [
  ["yesterday", /\byesterday\b/],
  ["today", /\b(?:today|so far today)\b/],
  ["thisWeek", /\b(?:this week|the week so far)\b/],
  ["past", /\b(?:in |over |for |during )?(?:the )?(?:last|past) (\d{1,4}) (days?|weeks?|months?)\b/],
  ["past", /\b(?:in |over |for |during )?the (?:last|past)( )(week|month)\b/],
  ["lastWeek", /\b(?:last|previous|past) week\b/],
  ["thisMonth", /\bthis month\b/],
  ["lastMonth", /\b(?:last|previous|past) month\b/],
  ["thisYear", /\bthis year\b/],
  ["lastYear", /\blast year\b/],
  ["month", new RegExp(`\\b(?:in|during|last|for) (${M})\\b|\\b(${M_ALONE})\\b`)],
  ["weekday", new RegExp(`\\b(?:on |last |this )*(${D})\\b`)],
  ["all", /\b(?:ever|all time|of all time|altogether|overall|in total|in all|so far|since i started|up to now|until now)\b/],
];

// ---- What's asked ------------------------------------------------------
const ASKS = /^(?:(?:and|so|hey|hi|ok|okay|please|brain|can you|could you) )*(?:how|when|what|what's|whats|which|show|tell me|give me|did|do i|am i|total|average|my|longest|best|busiest|time spent)\b/;
const FILLER = new Set(
  "how much many long was were is are did do does have has had i i've ive my me the a an on in at of for to it go going went get got done spend spent spending work worked working focus focused focusing log logged study studied time times hours hour minutes total and so hey hi ok okay please brain can you could tell show give what what's whats which when with been doing during over by about most best more day days week weeks month put into only just really actually now that this usually normally".split(" ")
);
const KINDS = [
  // Order matters: the more exact question first.
  ["session", /\b(?:usual|average|typical|normal) sessions?\b|\bsessions? (?:usually|normally|on average)\b|\bhow long (?:is|are) (?:my|a) (?:\w+ )?sessions?\b/, "usual average typical normal session sessions"],
  ["longest", /\blongest session\b/, "longest session"],
  ["hours", /\b(?:when|what time|what hours?|which hours?)\b.*\b(?:focus|work|best|productive|concentrate|most)\b|\b(?:best|peak|productive) (?:time|hours?)\b/, "productive concentrate peak hours time am better"],
  ["bestDay", /\b(?:which|what|what's|whats|my|the)\b.*\b(?:best|busiest|productive|most)\b.*\bdays?\b|\b(?:which|what) (?:week ?)?days? (?:do|did|am|was|is|of)\b|^(?:best|busiest) day\b/, "productive busiest weekday am"],
  ["split", /\bwhat (?:did|have|do) i (?:do|done|work|worked|spend|spent|focus)\b|\b(?:which|what) (?:tags?|projects?|tasks?|things?)\b|\bwhat (?:took|got)\b|\bwhere did (?:my|the) time\b/, "tag tags project projects task tasks thing things took got where from"],
  ["count", /\bhow many sessions\b/, "sessions"],
  ["average", /\b(?:average|usually|normally|typically|typical|(?:a|per|each) day|every day|daily)\b/, "average typically typical per each every daily"],
  ["total", /\b(?:how (?:much|long|many hours|was|did|is|were|has|have)|how's|total|time|hours)\b/, "how's"],
];

/**
 * @returns null when it isn't a question about the past, else
 *   { kind, period, about: { type, id, name } | null, problem }
 */
export function readQuestion(input, { tags = [], tasks = [], sessions = [], now = new Date() } = {}) {
  const asked = /\?\s*$/.test(String(input).trim());
  let s = plain(input).replace(/[!?.,;:]+(?= |$)/g, " ").replace(/\s+/g, " ").trim();
  if (!s || (!asked && !ASKS.test(s)) || /\bwhy\b|\bhow come\b|\bshould\b|\bwill\b|\bcan i\b|\bhow about\b|\bwhat about\b|\bwhat if\b|\btomorrow\b|\bnext\b|\bleft\b/.test(s)) return null;

  // Finished tasks aren't in the list of tasks, but their sessions name them.
  const seen = new Map(tasks.map((t) => [t.id, t.title]));
  for (const x of sessions) if (x.task_id && x.task_title && !seen.has(x.task_id)) seen.set(x.task_id, x.task_title);
  const names = [...tags.map((t) => ({ type: "tag", id: t.id, name: t.name, key: plain(t.name) })), ...[...seen].map(([id, name]) => ({ type: "task", id, name, key: plain(name) }))].filter((n) => n.key.length > 1);
  let about = null;
  // Its own name, exactly. One that's also an everyday word ("Work", "Study")
  // only counts after "on" or "for".
  for (const n of [...names].sort((a, b) => b.key.length - a.key.length)) {
    const common = FILLER.has(n.key) || /^(?:today|yesterday|week|month)$/.test(n.key);
    let at = -1;
    do at = ` ${s} `.indexOf(` ${n.key} `, at + 1);
    while (at >= 0 && common && !/\b(?:on|for|with|doing)(?: my| the)? $/.test(s.slice(0, at)));
    if (at < 0) continue;
    about = { type: n.type, id: n.id, name: n.name };
    s = `${s.slice(0, at)} ${s.slice(at + n.key.length)}`.replace(/\s+/g, " ").trim();
    break;
  }

  let range = null;
  const kind = KINDS.find(([, re]) => re.test(s));
  for (const [key, re] of PERIODS) {
    const m = s.match(re);
    if (!m) continue;
    // "in total last week": the week says when, "in total" says nothing more.
    if (!range) range = period(key, m, now);
    s = s.replace(re, " ");
  }
  // "Dev last week?", "show me last week": how much, then.
  if (!kind && !range && !about) return null;
  const known = new Set(kind ? kind[2].split(" ") : []);
  const left = s.split(/[^\p{L}\p{N}']+/u).filter((w) => w && !FILLER.has(w) && !known.has(w));
  if (!kind && left.length) return null;
  let problem = null;
  if (left.length && !about) {
    // "on pian": the start of a name will do, as when telling it something.
    const phrase = s.match(new RegExp(`\\b(?:on|for|with|doing)(?: my| the)? ((?:\\S+ )*?${left.at(-1).replace(/[^\p{L}\p{N}]/gu, "\\$&")})(?= |$)`, "u"))?.[1]?.trim();
    const { hit } = phrase ? named(phrase, names) : {};
    if (hit) about = { type: hit.type, id: hit.id, name: hit.name };
    else problem = phrase ? `I can't find “${phrase}” in your tags or tasks.` : `I can answer questions about your focus time, but I didn't understand “${left.join(" ")}”.`;
  } else if (left.length) problem = `I can answer questions about your focus time, but I didn't understand “${left.join(" ")}”.`;
  return { kind: kind ? kind[0] : "total", period: range, about, problem };
}

// ---- The answer --------------------------------------------------------
const isAbout = (s, a) => !a || (a.type === "tag" ? s.tag_id === a.id : s.task_id === a.id);

function add(sessions, { from, to }, about = null) {
  const out = { seconds: 0, n: 0, days: new Map(), tags: new Map() };
  for (const s of sessions) {
    if (!s.ended_at || !isAbout(s, about)) continue;
    const a = new Date(s.started_at);
    const b = new Date(s.ended_at);
    if (b <= from || a >= to || b <= a) continue;
    if (a >= from) out.n += 1;
    for (const seg of splitSessionByLocalDay({ started_at: new Date(Math.max(a, from)), ended_at: new Date(Math.min(b, to)) })) {
      out.seconds += seg.seconds;
      const k = seg.date.getTime();
      out.days.set(k, (out.days.get(k) || 0) + seg.seconds);
      const tag = s.tag_name || "No tag";
      out.tags.set(tag, (out.tags.get(tag) || 0) + seg.seconds);
    }
  }
  return out;
}
const top = (map) => [...map].sort((a, b) => b[1] - a[1]);
const Up = (t) => t[0].toUpperCase() + t.slice(1);
const dated = (p) => (p.dates ? `${p.name} (${short(p.from)} to ${short(day(p.to, -1))})` : p.name);
const dayName = (ms, p) => {
  const d = new Date(ms);
  return (p.to - p.from) / 86400000 <= 8 ? DAYS[d.getDay()] : `${DAYS[d.getDay()]}, ${short(d)}`;
};

/**
 * peakWindow: the one the rest of the app shows (null when it's too early or was
 * corrected). sessions: all of them, a running one closed at now.
 */
export function answerQuestion(q, { sessions = [], now = new Date(), peakWindow = null } = {}) {
  if (q.problem) return q.problem;
  const done = sessions.filter((s) => s.ended_at);
  if (!done.length) return "There's nothing logged yet.";
  const first = new Date(Math.min(...done.map((s) => new Date(s.started_at))));
  const { about } = q;
  const on = about ? ` on ${about.name}` : "";
  const all = { ...period("all", null, now), from: day(first) };
  const p = q.period?.all ? { ...q.period, from: day(first) } : q.period;
  const nothing = (x) => `Nothing logged${on} ${x.name}.`;

  if (q.kind === "hours") {
    if (about || p) return "I can only say when you focus best over the last three months, for everything together.";
    if (!peakWindow) return "No part of the day stands out yet.";
    const range = formatHourRange(peakWindow.startHour, peakWindow.endHour);
    const share = `${Math.round(peakWindow.share * 100)}% of your focus time`;
    if (peakWindow.best) return `You do your best work ${range}. ${share} falls in those two hours, and you rate sessions then at least as well as others.`;
    return `Most of your focus lands ${range}: ${share}.${peakWindow.inPct != null ? " But you rate sessions at other times better." : ""}`;
  }

  if (q.kind === "longest") {
    const w = p || all;
    const best = done.filter((s) => isAbout(s, about) && new Date(s.started_at) >= w.from && new Date(s.started_at) < w.to).sort((a, b) => new Date(b.ended_at) - new Date(b.started_at) - (new Date(a.ended_at) - new Date(a.started_at)))[0];
    if (!best) return nothing(w);
    const at = new Date(best.started_at);
    return `Your longest session${on}${p ? ` ${w.name}` : ""} was ${formatDuration((new Date(best.ended_at) - at) / 1000)}, on ${DAYS[at.getDay()]}, ${short(at)}${at.getFullYear() === now.getFullYear() ? "" : ` ${at.getFullYear()}`}${!about && best.tag_name ? `, on ${best.tag_name}` : ""}.`;
  }

  if (q.kind === "session") {
    const w = p || { from: day(now, 1 - AVERAGE_DAYS), to: day(now, 1), name: `in the last ${AVERAGE_DAYS} days` };
    const list = done.filter((s) => isAbout(s, about) && new Date(s.started_at) >= w.from && new Date(s.started_at) < w.to).map((s) => (new Date(s.ended_at) - new Date(s.started_at)) / 1000).sort((a, b) => a - b);
    if (!list.length) return nothing(w);
    const mid = list.length % 2 ? list[list.length >> 1] : (list[list.length / 2 - 1] + list[list.length / 2]) / 2;
    return `A usual session${on} was ${formatDuration(mid)} ${w.name}, from ${times(list.length, "session")}.`;
  }

  if (q.kind === "average") {
    // Counted from the first session, and days off count too: it says so.
    let w = p && !p.one ? p : { from: day(now, -AVERAGE_DAYS), to: day(now), name: `over the last ${AVERAGE_DAYS} days` };
    if (first > w.from) w = { ...w, from: day(first) };
    const end = Math.min(w.to, w === p ? day(now, 1) : w.to);
    const n = Math.max(1, Math.round((end - w.from) / 86400000));
    const got = add(done, w, about);
    if (!got.seconds) return nothing(w);
    const worked = got.days.size;
    return `${Up(w.name)} you did ${formatDuration(got.seconds / n)} a day${on} on average, days off included. On the ${times(worked, "day")} you worked${on ? on : ""}, it was ${formatDuration(got.seconds / worked)}.`;
  }

  if (q.kind === "bestDay") {
    if (p?.one) return "Give me a week, a month or longer to compare days in.";
    if (p) {
      const got = add(done, p, about);
      if (!got.seconds) return nothing(p);
      const [ms, seconds] = top(got.days)[0];
      return `Your best day${on} ${p.name} was ${dayName(ms, p)}: ${formatDuration(seconds)}.`;
    }
    // Which weekday: whole weeks only, so each has had as many turns.
    const until = monday(now);
    const weeks = Math.min(8, Math.floor((until - monday(first)) / (7 * 86400000)));
    if (weeks < 2) return "I need two full weeks before I can compare weekdays.";
    const w = { from: day(until, -7 * weeks), to: until };
    const got = add(done, w, about);
    if (!got.seconds) return `Nothing logged${on} in the last ${weeks} weeks.`;
    const by = new Map();
    for (const [ms, sec] of got.days) by.set(new Date(ms).getDay(), (by.get(new Date(ms).getDay()) || 0) + sec);
    const order = top(by);
    const big = top(add(done, all, about).days)[0];
    return `Over the last ${weeks} full weeks you did most${on} on ${DAYS[order[0][0]]}s: ${formatDuration(order[0][1] / weeks)} on average.${order[1] ? ` Then ${DAYS[order[1][0]]}s, ${formatDuration(order[1][1] / weeks)}.` : ""} Your biggest day ever was ${short(new Date(big[0]))}, with ${formatDuration(big[1])}.`;
  }

  if (q.kind === "split" && !about) {
    const w = p || period("thisWeek", null, now);
    const got = add(done, w);
    if (!got.seconds) return nothing(w);
    const list = top(got.tags);
    const more = list.slice(4).reduce((a, [, s]) => a + s, 0);
    return `${Up(dated(w))}: ${list.slice(0, 4).map(([n, s]) => `${n} ${formatDuration(s)}`).join(", ")}${more ? `, and ${formatDuration(more)} on other tags` : ""}. ${formatDuration(got.seconds)} in total.`;
  }

  // How much, how long, how many sessions, how was it.
  if (about && !p) {
    const a = add(done, period("thisWeek", null, now), about);
    const b = add(done, period("lastWeek", null, now), about);
    const total = add(done, all, about);
    if (!total.seconds) return `Nothing logged${on} yet.`;
    const from = done.filter((s) => isAbout(s, about)).reduce((m, s) => Math.min(m, new Date(s.started_at)), Infinity);
    return `${about.name}: ${formatDuration(a.seconds)} this week and ${formatDuration(b.seconds)} last week. In all ${formatDuration(total.seconds)} in ${times(total.n, "session")}, since ${short(new Date(from))}${new Date(from).getFullYear() === now.getFullYear() ? "" : ` ${new Date(from).getFullYear()}`}.`;
  }
  const w = p || period("thisWeek", null, now);
  const got = add(done, w, about);
  if (!got.seconds) return nothing(w);
  const parts = [`${Up(dated(w))} you did ${formatDuration(got.seconds)}${on} in ${times(got.n, "session")}${w.one ? "" : `, on ${times(got.days.size, "day")}`}.`];
  if (w.before && w.before.from >= day(first)) parts.push(`${w.beforeName}: ${formatDuration(add(done, w.before, about).seconds)}.`);
  if (!about && got.tags.size > 1) parts.push(`Most went to ${top(got.tags)[0][0]}, ${formatDuration(top(got.tags)[0][1])}.`);
  if (!w.one && got.days.size > 1) parts.push(`Best day: ${dayName(top(got.days)[0][0], w)}, ${formatDuration(top(got.days)[0][1])}.`);
  return parts.join(" ");
}
