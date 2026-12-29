// What "Tell the brain" understands (src/tellBrain.js), and what it must not
// pretend to.
import { test } from "node:test";
import assert from "node:assert/strict";
import { dayWish, mergeRule, mergeWish, outcome, readWish, ruleWords, toRule, whenWords, whyTarget, wishOn, wishWords } from "../src/tellBrain.js";

const now = new Date(2026, 11, 29, 9, 10);
const tags = [{ id: "d", name: "Dev" }, { id: "r", name: "Research" }, { id: "s", name: "Dev Stuff" }];
const tasks = [{ id: "t1", title: "Write chapter 2 and 3" }, { id: "t2", title: "Fix login" }];
const read = (s, o = {}) => readWish(s, { tags, tasks, now, ...o });
const words = (s, o) => {
  const r = read(s, o);
  return r.kind === "wish" ? wishWords(r.wish).join(", ") + (r.missed ? ` [${r.missed}]` : "") + (r.problem ? ` !${r.problem}` : "") : r.kind + (r.problem ? `: ${r.problem}` : "");
};
const all = (want, list, o) => {
  for (const s of list) assert.equal(words(s, o), want, s);
};

test("how long, in any amount and many wordings", () => {
  all("2h today", ["I only have 2 hours today", "2h", "just 2 hrs", "two hours today please", "I have a couple of hours", "no more than 2 hours", "I can't do more than 2 hours today", "120 minutes", "Only 2 hours.", "I can work for 2 hours"]);
  all("3h today", ["I have only 3 hours", "3 hours today", "just 3h", "make it three hours", "I’ve got 3 hours"]);
  all("4h today", ["actually I have 4 hours", "4 hours of focus today"]);
  all("1h 30m today", ["90 minutes", "an hour and a half", "1.5 hours", "1h30", "1h 30m", "one and a half hours", "1 hour 30 minutes"]);
  all("30m today", ["half an hour", "only 30 min today"]);
  assert.equal(words("I have 2 hours left", { doneMinutes: 60 }), "2h more today");
  assert.equal(read("I have 2 hours left", { doneMinutes: 60 }).wish.minutes, 180);
  assert.equal(read("I only have 1 hour", { doneMinutes: 100 }).wish.minutes, 160, "less than is done: from now");
  assert.equal(read("3 hours today", { doneMinutes: 60 }).wish.minutes, 180);
});

test("nothing before, nothing after, in any wording", () => {
  all("nothing before 2 PM", ["Nothing before 2pm", "nothing before 2", "not before 14:00", "I can't start before 2", "don't plan anything before 2 pm", "I'm busy until 2", "start at 2pm", "I'm free after 2", "from 2pm", "I can't work until 2pm", "I'm not free before 2"]);
  all("nothing after 6 PM", ["nothing after 6pm", "nothing after 6", "I work until 6pm", "until 18:00", "done by 6", "I can't work after 6", "I'm out after 6"]);
  all("nothing before 2 PM, nothing after 6 PM", ["nothing before 2 and after 6", "nothing before 2pm, nothing after 6pm", "I can only work from 2 to 6", "I'm free between 2 and 6pm"]);
  all("nothing before 2:30 PM", ["nothing before 2:30", "nothing before half past 2", "not before 2.30pm"]);
  all("nothing before 12 PM", ["nothing before noon", "busy until midday"]);
  assert.equal(words("nothing before 10"), "nothing before 10 AM");
  assert.equal(words("nothing before 10", { now: new Date(2026, 11, 29, 11) }), "nothing before 10 PM", "10 AM is behind us; it's repeated back");
});

test("away for a while", () => {
  all("away 3 PM to 5 PM", ["I'm out from 3 to 5", "out 3-5pm", "I'm out from 3pm to 5pm", "busy 3 to 5", "I can't work from 3 to 5", "not free between 3 and 5", "meeting 3-5", "I have a meeting from 3 to 5", "away 15:00 to 17:00", "class from 3 – 5"]);
  assert.equal(words("lunch from 12 to 1"), "away 12 PM to 1 PM");
  assert.equal(words("at work from 9 to 5"), "away 9 AM to 5 PM");
  assert.equal(words("out from 11 to 1"), "away 11 AM to 1 PM");
  assert.equal(words("I have a meeting at 3 for 30 minutes"), "away 3 PM to 3:30 PM");
  assert.equal(words("dentist at 3"), "away 3 PM to 4 PM");
  assert.equal(words("I'm out for 2 hours"), "away 9:10 AM to 11:10 AM");
  assert.equal(words("out from 1 to 2 and from 4 to 5"), "away 1 PM to 2 PM, away 4 PM to 5 PM");
});

test("an easier day", () => {
  all("an easier day", ["go easy today", "I'm tired, go easy", "I'm tired", "I'm so tired today", "take it easy", "I am sick", "light day please", "not feeling well", "I didn't sleep well"]);
  assert.equal(words("I'm tired, only 1 hour"), "1h today");
});

test("what comes first", () => {
  all("Dev first", ["I want to work on Dev today", "work on dev", "focus on Dev", "Dev first", "start with dev", "I need to work on Dev", "prioritise Dev"]);
  assert.equal(words("I want to work on Dev Stuff"), "Dev Stuff first");
  assert.equal(words("work on Write chapter 2 and 3 today"), "Write chapter 2 and 3 first");
  assert.equal(words("work on login"), "Fix login first");
  assert.equal(words("I want to work on Piano today"), "unknown: I can't find “piano” in your tags or tasks.");
  assert.equal(words("I don't want to work on Dev"), "unknown");
  assert.equal(words("work on Dev for 2 hours"), "Dev first [2h]", "for Dev or for the day? It says what it left out");
});

test("several at once", () => {
  assert.equal(words("3 hours today, nothing before 2pm"), "3h today, nothing before 2 PM");
  assert.equal(words("I only have 3 hours, out from 4 to 5 and I want to work on research"), "3h today, away 4 PM to 5 PM, Research first");
  assert.equal(words("go easy and nothing after 8pm"), "an easier day, nothing after 8 PM");
});

test("it doesn't pretend", () => {
  all("unknown", ["my cousin is visiting so today is weird", "", "hello", "I did 2 hours", "I worked 3 hours", "I don't have 2 hours", "call mum in 2 hours", "what's the weather", "don't go easy on me"]);
  all("unknown: I can do today, another day, or a rule like “never before 10 on Mondays”.", ["next week I'm away", "I did 2 hours yesterday", "3 hours by friday", "busy until tomorrow"]);
  assert.equal(words("2 hours today, my cousin is visiting"), "2h today [cousin visiting]");
  assert.equal(words("nothing before 8am"), "unknown: That time has already passed.");
  assert.equal(words("I have 20 hours"), "unknown: Give me something between 15 minutes and 12 hours.");
  assert.equal(words("nothing before 25"), "unknown");
});

test("why, and starting over", () => {
  all("why", ["Why this target?", "why 2 hours", "how come it's so high?"]);
  all("clear", ["forget that", "never mind", "back to normal", "forget what I said"]);
});

test("the newest of each kind counts", () => {
  const w = (a, b) => wishWords(mergeWish(read(a).wish, read(b).wish)).join(", ");
  assert.equal(w("2 hours", "4 hours"), "4h today");
  assert.equal(w("2 hours", "nothing before 2pm"), "2h today, nothing before 2 PM");
  assert.equal(w("2 hours", "go easy"), "an easier day");
  assert.equal(w("go easy", "3 hours"), "3h today");
  assert.equal(w("out from 3 to 5", "out from 4 to 6"), "away 4 PM to 6 PM");
  assert.equal(w("out from 1 to 2", "out from 4 to 6"), "away 1 PM to 2 PM, away 4 PM to 6 PM");
  assert.equal(w("nothing after 1pm", "nothing before 2pm"), "nothing before 2 PM");
});

test("why this target", () => {
  assert.equal(whyTarget({ today: { target: 120, why: "A little more than you usually do." } }), "Today's target is 2h. A little more than you usually do.");
  assert.equal(whyTarget({ today: { target: 180, wish: { minutes: 180 } } }), "Today's target is 3h. That's what you told me.");
  assert.match(whyTarget({ today: { target: 60, wish: { minutes: 180 } } }), /You said 3h, but only this much still fits/);
});

// What's kept, as the sheet says it back: "Mondays: nothing before 10 AM".
const kept = (text, o) => {
  const r = read(text, o);
  if (r.kind !== "wish") return r.kind + (r.problem ? `: ${r.problem}` : "");
  return `${whenWords(r.when, now)}: ${ruleWords(toRule(r.wish, r.when, now), now).join(", ")}${r.missed ? ` [${r.missed}]` : ""}`;
};
const each = (want, list, o) => {
  for (const t of list) assert.equal(kept(t, o), want, t);
};

test("another day", () => {
  each("Tomorrow: away 2 PM to 5 PM", ["I'm out tomorrow from 2 to 5", "tomorrow I'm busy 2-5pm", "I can't work from 2 to 5 tomorrow", "meeting tomorrow 14:00 to 17:00"]);
  each("Tomorrow: nothing before 7 AM", ["nothing before 7 tomorrow", "tomorrow not before 7am"]);
  each("Tomorrow: 2h of focus", ["2 hours tomorrow", "tomorrow I only have 2 hours"], { doneMinutes: 90 });
  each("Tomorrow: nothing planned", ["I'm off tomorrow", "tomorrow is a day off", "I'm away tomorrow", "no work tomorrow", "I can't work tomorrow", "don't plan anything tomorrow", "I'm out all day tomorrow"]);
  each("Friday, Jan 1: nothing before 2 PM", ["nothing before 2pm on Friday", "this friday nothing before 2", "on 1 january nothing before 2", "nothing before 2pm on Jan 1st"]);
  assert.equal(kept("next friday 4 hours"), "Friday, Jan 8: 4h of focus");
  assert.equal(kept("the day after tomorrow I'm busy until noon"), "Thursday, Dec 31: nothing before 12 PM");
  assert.equal(kept("go easy this weekend"), "Saturday, Jan 2 and Sunday, Jan 3: an easier day");
  assert.equal(kept("I want to work on Dev tomorrow"), "Tomorrow: Dev first");
  assert.equal(kept("nothing before 2 on tuesday"), "Tuesday, Jan 5: nothing before 2 PM", "today is Tuesday: the next one, said back with its date");
});

test("every such day", () => {
  each("Mondays: nothing before 10 AM", ["never before 10 on Mondays", "I'm not free before 10 on Mondays", "every monday nothing before 10am", "Mondays: nothing before 10"]);
  each("Every day: nothing before 10 AM", ["never before 10", "from now on nothing before 10", "every day nothing before 10"]);
  each("Every day: nothing after 9 PM", ["never after 9", "I never work after 9"]);
  each("Sundays: nothing planned", ["I never work on Sundays", "Sundays off", "keep Sundays free", "every sunday is a day off"]);
  assert.equal(kept("on mondays and wednesdays I have class from 2 to 4"), "Mondays and Wednesdays: away 2 PM to 4 PM");
  assert.equal(kept("only 3 hours on weekends"), "Weekends: 3h of focus");
  assert.equal(kept("weekdays nothing after 10pm"), "Weekdays: nothing after 10 PM");
  assert.equal(kept("4 hours a day"), "Every day: 4h of focus");
  assert.equal(words("never before 2 today"), "nothing before 2 PM");
  assert.deepEqual(read("forget what I said about mondays").when, { weekdays: [1] });
});

test("two days in one sentence are never mixed up", () => {
  for (const t of ["nothing before 10 tomorrow and 2 hours today", "out tomorrow 2 to 5 and out friday 3 to 4", "2 hours tomorrow, nothing before 10 on mondays"]) assert.match(kept(t), /One day at a time/, t);
  assert.match(kept("every day except sunday nothing before 9"), /which days you do mean/);
  assert.equal(kept("my cousin comes tomorrow"), "unknown");
  assert.equal(kept("I'm out tomorrow afternoon"), "unknown", "it can't place the afternoon, so not the whole day either");
  const names = { tags: [{ id: "f", name: "Friday report" }] };
  assert.equal(words("work on friday report today", names), "Friday report first");
});

test("what's kept fits any day, and the more exact one counts", () => {
  const monday = new Date(2027, 0, 4);
  const rule = (text) => {
    const r = read(text);
    return { day: r.when.dates?.[0] || null, weekdays: r.when.weekdays || null, wish: toRule(r.wish, r.when, now) };
  };
  const rules = [rule("never before 10 on Mondays"), rule("never before 9"), rule("out on 4 january from 2 to 4"), rule("I never work on Sundays")];
  assert.deepEqual(wishWords(dayWish(rules, monday), false), ["nothing before 10 AM", "away 2 PM to 4 PM"]);
  assert.deepEqual(wishWords(dayWish(rules, new Date(2027, 0, 5)), false), ["nothing before 9 AM"]);
  assert.deepEqual(dayWish(rules, new Date(2027, 0, 3)), { off: true });
  assert.deepEqual(dayWish([...rules, rule("3 hours on 3 january")], new Date(2027, 0, 3)).off, undefined, "that Sunday he does work");
  assert.equal(dayWish(rules.slice(0, 1), new Date(2027, 0, 5)), null);
  assert.equal(new Date(wishOn({ from: 600 }, monday).from).getHours(), 10);
  assert.deepEqual(mergeRule({ from: 600, out: [{ start: 840, end: 900 }] }, { from: 660, to: 1440 }), { from: 660, to: 1440, out: [{ start: 840, end: 900 }] });
  assert.deepEqual(mergeRule({ from: 600 }, { off: true }), { off: true });
  assert.deepEqual(mergeRule({ off: true }, { from: 600 }), { from: 600 });
});

test("what came of it", () => {
  const at = (h) => new Date(2026, 11, 29, h).toISOString();
  const blocks = [{ title: "Old", start: at(8) }, { title: "Dev", start: at(14) }];
  assert.equal(outcome({ target: 120, blocks }, null, now), "Today's target is 2h. Next: Dev at 2 PM.");
  assert.equal(outcome({ target: 60, blocks: [] }, { minutes: 180 }, now), "Only 1h still fits today, so that's the target. Nothing more is planned.");
});
