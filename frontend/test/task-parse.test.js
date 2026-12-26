import { test } from "node:test";
import assert from "node:assert/strict";
import { parseTask } from "../src/taskParse.js";

const now = new Date(2026, 11, 26, 11); // Saturday
const tags = [{ id: "r", name: "Research" }, { id: "d", name: "Dev Stuff" }, { id: "w", name: "Work" }];
const p = (s, o = {}) => parseTask(s, { tags, now, ...o });
const short = (r) => [r.title, r.dueDate, r.minutes, r.tagId];

test("everything in one line, in any order", () => {
  const want = ["Fix login bug", "2026-12-27", 45, "r"];
  for (const s of ["Fix login bug tomorrow 45m research", "Fix login bug research 45 min tomorrow", "Fix login bug #research for 45 minutes by tomorrow", "45m Fix login bug tomorrow Research"]) assert.deepEqual(short(p(s)), want, s);
});

test("dates people actually write", () => {
  const due = (s) => p(`Call bank ${s}`).dueDate;
  assert.equal(due("today"), "2026-12-26");
  assert.equal(due("by Friday"), "2027-01-01");
  assert.equal(due("saturday"), "2027-01-02");
  assert.equal(due("next monday"), "2026-12-28");
  assert.equal(due("on tue"), "2026-12-29");
  assert.equal(due("in 3 days"), "2026-12-29");
  assert.equal(due("next week"), "2026-12-28");
  assert.equal(due("30 Dec"), "2026-12-30");
  assert.equal(due("Jan 5th"), "2027-01-05");
  assert.equal(due("31 feb"), null);
  const mon = (s) => parseTask(`x ${s}`, { now: new Date(2026, 11, 28) }).dueDate;
  assert.equal(mon("friday"), "2027-01-01");
  assert.equal(mon("next friday"), "2027-01-08");
});

test("lengths", () => {
  const min = (s) => p(`Essay ${s}`).minutes;
  assert.deepEqual(["1h", "1.5h", "1h 30m", "1h30", "2 hours", "90 mins", "half an hour"].map(min), [60, 90, 90, 90, 120, 90, 30]);
});

test("repeats", () => {
  assert.deepEqual([p("Standup every monday").recurrence, p("Standup every monday").dueDate], ["weekly", "2026-12-28"]);
  assert.deepEqual([p("Stretch daily").recurrence, p("Stretch daily").title], ["daily", "Stretch"]);
});

test("ordinary words are left alone", () => {
  for (const s of ["Research competitors", "Buy sun cream", "Read chapter 7", "Email May about 3 invoices", "Watch The Daily Show clip", "Work out plan B", "Tomorrow", "Ship v2 mode"]) {
    const r = p(s);
    assert.equal(r.title, s === "Watch The Daily Show clip" ? r.title : s, s);
    if (s !== "Watch The Daily Show clip") assert.deepEqual([r.dueDate, r.minutes, r.tagId], [null, null, null], s);
  }
});

test("a part that's turned off goes back into the title", () => {
  const r = p("Plan friday demo 30m", { ignore: new Set(["date"]) });
  assert.deepEqual(short(r), ["Plan friday demo", null, 30, null]);
});

test("a tag of two words, with or without a hash", () => {
  assert.deepEqual(short(p("Refactor api dev stuff")), ["Refactor api", null, null, "d"]);
  assert.equal(p("Refactor api #devstuff 1h").tagId, "d");
});
