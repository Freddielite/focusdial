import { test } from "node:test";
import assert from "node:assert/strict";
import { nextMove } from "../src/nextMove.js";

const next = { title: "Dev", minutes: 45 };
const taps = (choice, n, reached = false) => Array.from({ length: n }, () => ({ choice, reached }));

test("starts from the plain rule", () => {
  assert.equal(nextMove({ next, elapsedSeconds: 20 * 60 }).pick, "go");
  assert.equal(nextMove({ next, elapsedSeconds: 50 * 60 }).pick, "break");
  assert.equal(nextMove({ next, reached: true }).pick, "stop");
  assert.equal(nextMove({ next, dip: true, elapsedSeconds: 60 }).pick, "stop");
  assert.equal(nextMove({ next: null, elapsedSeconds: 60 }).pick, "break");
});

test("moves to what is tapped, after a few times, and only in the same spot", () => {
  const at = (t) => nextMove({ next, elapsedSeconds: 50 * 60, taps: t });
  assert.equal(at(taps("go", 1)).pick, "break");
  const learned = at(taps("go", 3));
  assert.equal(learned.pick, "go");
  assert.match(learned.why, /usually pick/);
  assert.equal(at(taps("stop", 9, true)).pick, "break", "aim reached is another spot");
  assert.equal(nextMove({ next: null, elapsedSeconds: 60, taps: taps("go", 9) }).pick, "break", "nothing to go on with");
});
