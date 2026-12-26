import { test } from "node:test";
import assert from "node:assert/strict";
import { axisOf, follow, goesOn, velocityOf } from "../src/pagerMath.js";

test("a scroll stays a scroll, a swipe is a swipe", () => {
  assert.equal(axisOf(4, 3), null);
  assert.equal(axisOf(-20, 6), "x");
  assert.equal(axisOf(12, 12), "y");
  assert.equal(axisOf(3, 30), "y");
});

test("follows the finger exactly, and holds back past the last tab", () => {
  assert.equal(follow(-137, 400, true), -137);
  assert.equal(follow(-600, 400, true), -400);
  const held = follow(200, 400, false);
  assert.ok(held > 30 && held < 88);
  assert.ok(follow(400, 400, false) > held);
});

test("a flick goes on from anywhere, a slow drag from halfway", () => {
  assert.equal(goesOn(-40, -0.8, 400), true);
  assert.equal(goesOn(-150, 0, 400), false);
  assert.equal(goesOn(-220, 0.1, 400), true);
  assert.equal(goesOn(-300, 0.9, 400), false, "flicked back");
});

test("a finger that stops before lifting isn't a flick", () => {
  const s = [0, 16, 32, 48].map((t) => ({ t, x: -t * 2 }));
  assert.equal(velocityOf(s, 50), -2);
  assert.equal(velocityOf(s, 400), 0);
});
