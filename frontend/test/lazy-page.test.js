// Opening a tab after an update went live (src/lazyPage.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { lazyPage, preloadPages, shouldReload } from "../src/lazyPage.js";

const storage = (items = {}) => ({ getItem: (k) => items[k] ?? null, setItem: (k, v) => (items[k] = v) });

test("reloads once for a missing file, not over and over", () => {
  const s = storage();
  assert.equal(shouldReload(s, 1_000_000), true);
  assert.equal(shouldReload(s, 1_030_000), false);
  assert.equal(shouldReload(s, 1_070_000), true);
  assert.equal(shouldReload({ getItem: () => { throw new Error("blocked"); } }, 1), false, "without storage it can't tell, so it doesn't");
});

test("fetching ahead never fails, even when a page does", async () => {
  lazyPage(() => Promise.resolve({ default: () => null }));
  assert.equal(await preloadPages(), true);
  lazyPage(() => Promise.reject(new Error("gone")));
  assert.equal(await preloadPages(), false);
});
