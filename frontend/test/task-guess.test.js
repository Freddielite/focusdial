import { test } from "node:test";
import assert from "node:assert/strict";
import { buildWorkLog, guessMinutes, wordsOf } from "../src/taskGuess.js";

let id = 0;
const s = (title, min, o = {}) => ({ id: ++id, note: title, tag_id: "t", started_at: "2026-12-01T09:00:00Z", ended_at: new Date(Date.parse("2026-12-01T09:00:00Z") + min * 60000).toISOString(), ...o });

test("similar finished work gives the length; one marathon doesn't skew it", () => {
  const log = buildWorkLog([s("Write client invoice", 40), s("Client invoice for March", 45), s("Invoice client again", 200), s("Gym plan", 20), s("Fix header bug", 60)]);
  const g = guessMinutes("New client invoice", "t", log);
  assert.equal(g.minutes, 45);
  assert.equal(g.count, 3);
});

test("a task's sessions add up, and open tasks aren't counted", () => {
  const h = [s(null, 30, { task_id: "a", task_title: "Prepare tax return" }), s(null, 40, { task_id: "a", task_title: "Prepare tax return" }), s(null, 10, { task_id: "b", task_title: "Prepare tax return" })];
  assert.equal(guessMinutes("Prepare tax return", null, buildWorkLog(h, [{ id: "b" }])).minutes, 70);
});

test("nothing alike means no guess", () => {
  const log = buildWorkLog([s("Write client invoice", 40), s("Fix header bug", 60)]);
  assert.equal(guessMinutes("Water plants", null, log), null);
  assert.equal(guessMinutes("Fix sink", null, log), null);
  assert.equal(guessMinutes("", null, log), null);
  assert.deepEqual(wordsOf("Fixing the 3 bugs"), ["fix", "bug"]);
});
