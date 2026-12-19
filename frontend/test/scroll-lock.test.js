// Page scroll freezing (src/scrollLock.js): layers that overlap must never
// leave the app unable to scroll.
import { test } from "node:test";
import assert from "node:assert/strict";

globalThis.document = { documentElement: { style: { overflow: "" } }, body: { style: { overflow: "" } } };
const { freezeScroll } = await import("../src/scrollLock.js");
const frozen = () => document.body.style.overflow === "hidden" && document.documentElement.style.overflow === "hidden";

test("opening locked with a session running, then unlocking and closing the room", () => {
  const unlock = freezeScroll(); // lock screen up
  const closeRoom = freezeScroll(); // focus room opens underneath
  unlock(); // fingerprint OK
  assert.equal(frozen(), true, "room still open: still frozen");
  closeRoom();
  assert.equal(frozen(), false, "everything closed: the app scrolls again");
});

test("any order, and releasing twice, is harmless", () => {
  const a = freezeScroll();
  const b = freezeScroll();
  a();
  a();
  assert.equal(frozen(), true);
  b();
  assert.equal(frozen(), false);
  b();
  assert.equal(frozen(), false);
});
