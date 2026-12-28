// "What's new" (src/whatsNew.js) tells what's new to this person, not everything
// that ever was.
import { test } from "node:test";
import assert from "node:assert/strict";
import { KEEP, MAX_ITEMS, RELEASES, newSince } from "../src/whatsNew.js";

const rel = (id, ...titles) => ({ id, items: titles.map((title) => ({ title })) });
const titles = (list) => list.map((i) => i.title);

test("only what came after the last one you saw, and never a long list", () => {
  const all = [rel("2027-01-03-a", "D"), rel("2026-12-28-e", "C"), rel("2026-12-28-d", "A", "B")];
  assert.deepEqual(titles(newSince("2026-12-28-e", all)), ["D"]);
  assert.deepEqual(titles(newSince("2026-12-28-d", all)), ["D", "C"]);
  assert.deepEqual(newSince("2027-01-03-a", all), []);
  assert.deepEqual(titles(newSince(null, all)), ["D", "C", "A"]);
  assert.deepEqual(titles(newSince("2026-10-01", all)), ["D", "C", "A"]);
});

test("the real list stays short, newest first", () => {
  assert.ok(RELEASES.length <= KEEP, `delete the oldest release: at most ${KEEP}`);
  const ids = RELEASES.map((r) => r.id);
  assert.deepEqual(ids, [...new Set(ids)].sort().reverse());
  for (const r of RELEASES) {
    assert.match(r.id, /^\d{4}-\d\d-\d\d-[a-z]$/);
    assert.ok(r.items.length >= 1 && r.items.length <= MAX_ITEMS);
  }
});
