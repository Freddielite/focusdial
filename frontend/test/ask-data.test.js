// Questions about your own data (src/askData.js): the right sums, and no answer
// to a question it didn't understand.
import { test } from "node:test";
import assert from "node:assert/strict";
import { answerQuestion, readQuestion } from "../src/askData.js";
import { readWish } from "../src/tellBrain.js";

const now = new Date(2026, 11, 29, 9, 10); // a Tuesday
const tags = [{ id: "d", name: "Dev" }, { id: "m", name: "Music" }, { id: "w", name: "Work" }];
const names = { d: "Dev", m: "Music", w: "Work" };
let id = 0;
const s = (month, day, hour, minutes, tag, more = {}) => {
  const from = new Date(2026, month - 1, day, hour);
  return { id: ++id, tag_id: tag, tag_name: names[tag], started_at: from.toISOString(), ended_at: new Date(+from + minutes * 60000).toISOString(), ...more };
};
const sessions = [
  s(11, 30, 10, 60, "d"),
  s(12, 14, 10, 60, "d"), // the week before last
  s(12, 15, 10, 30, "m"),
  s(12, 21, 10, 60, "d"), // last week
  s(12, 23, 10, 90, "d", { task_id: "old", task_title: "Write the intro" }),
  s(12, 23, 15, 30, "m"),
  s(12, 27, 23, 120, "w"), // Sunday 11 PM to Monday 1 AM
  s(12, 28, 10, 45, "d"),
];
const ask = (text, o = {}) => {
  const q = readQuestion(text, { tags, tasks: [], sessions, now, ...o });
  return q && answerQuestion(q, { sessions, now, ...o });
};

test("a week, a day, a month", () => {
  const week = "Last week (Dec 21 to Dec 27) you did 4h in 4 sessions, on 3 days. The week before: 1h 30m. Most went to Dev, 2h 30m. Best day: Wednesday, 2h.";
  for (const t of ["How was last week?", "how did I do last week", "How much did I focus last week?", "show me last week", "how much in total last week"]) assert.equal(ask(t), week, t);
  assert.equal(ask("how was yesterday"), "Yesterday you did 1h 45m in 1 session. Most went to Work, 1h.", "midnight splits the late one");
  assert.equal(ask("how much did I do on Wednesday"), "On Wednesday, Dec 23 you did 2h in 2 sessions. Most went to Dev, 1h 30m.");
  assert.equal(ask("how much did I do today?"), "Nothing logged today.");
  assert.match(ask("how is this week going"), /^This week you did 1h 45m .* By this point last week: 1h\./);
  assert.match(ask("how was november"), /^In November you did 1h /);
  assert.match(ask("how much in the last 3 days"), /^In the last 3 days you did 2h 45m/);
});

test("one tag or task", () => {
  assert.equal(ask("How long did I spend on Dev?"), "Dev: 45m this week and 2h 30m last week. In all 5h 15m in 5 sessions, since Nov 30.");
  assert.match(ask("how long did I spend on dev last week"), /^Last week .* 2h 30m on Dev in 2 sessions, on 2 days\. The week before: 1h\./);
  assert.match(ask("Dev last week?"), /2h 30m on Dev/);
  assert.match(ask("how much time on the intro"), /^Write the intro: 0m this week and 1h 30m last week/, "a finished task, by its sessions");
  assert.match(ask("how much did I work on work last week"), /1h on Work/);
  assert.match(ask("how much did I work last week"), /^Last week .* you did 4h in/, "here it's no tag");
  assert.equal(ask("how much time on Piano last month"), "I can't find “piano” in your tags or tasks.");
});

test("when, which day, longest, average", () => {
  const peak = { startHour: 10, endHour: 12, share: 0.34, best: true, inPct: 80, outPct: 60 };
  for (const t of ["When do I focus best?", "what's my best time", "what time of day am I most productive?", "when am I most productive"]) assert.match(ask(t, { peakWindow: peak }), /^You do your best work 10–12PM\.|^You do your best work 10AM–12PM\./, t);
  assert.match(ask("when do I focus best", { peakWindow: { ...peak, best: false } }), /^Most of your focus lands .* But you rate sessions at other times better\.$/);
  assert.equal(ask("when do I focus best"), "No part of the day stands out yet.");
  assert.equal(ask("what was my best day last week"), "Your best day last week was Wednesday: 2h.");
  assert.match(ask("which day do I work most"), /^Over the last 4 full weeks you did most on Mondays: 45m on average\. Then Wednesdays, 30m/);
  assert.equal(ask("longest session"), "Your longest session was 2h, on Sunday, Dec 27, on Work.");
  assert.match(ask("how much do I usually do a day"), /a day on average, days off included\. On the \d+ days you worked/);
  assert.equal(ask("what did I work on last week"), "Last week (Dec 21 to Dec 27): Dev 2h 30m, Work 1h, Music 30m. 4h in total.");
});

test("it says so when a word doesn't fit, and leaves the rest alone", () => {
  assert.match(ask("how was last week's weather"), /didn't understand/);
  assert.match(ask("what time did I start yesterday"), /didn't understand “start”/);
  // Not about the past: these are for tellBrain.js, or for nobody.
  for (const t of ["why this target?", "how about 2 hours", "2 hours today", "how long can I work today?", "what should I do", "I did 2 hours", "Dev first", "nothing before 2pm", "out from 3 to 5", "what's the weather", "how much is left", "never before 10 on Mondays", "I want to work on Dev today", "go easy today", "hello"]) assert.equal(readQuestion(t, { tags, sessions, now }), null, t);
  assert.equal(readWish("how was last week", { now }).kind, "unknown");
  assert.equal(answerQuestion(readQuestion("how was last week", { now }), { sessions: [], now }), "There's nothing logged yet.");
});
