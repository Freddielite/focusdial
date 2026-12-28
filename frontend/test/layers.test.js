// A window on its way out must not count as open (src/layers.js): one that never
// finished closing used to block swiping between tabs after a delete.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { LAYER_OPEN, OVERLAY_OPEN } from "../src/layers.js";

const read = (f) => readFileSync(new URL(`../src/${f}`, import.meta.url), "utf8");

test("closing windows are left out, and everything that draws one says when it's closing", () => {
  assert.equal(OVERLAY_OPEN, ".fd-modal-overlay:not([data-closing])");
  assert.ok(LAYER_OPEN.includes(OVERLAY_OPEN));
  const drawers = readdirSync(new URL("../src/components", import.meta.url)).filter((f) => /className="fd-modal-overlay/.test(read(`components/${f}`)));
  assert.deepEqual(drawers.sort(), ["GrowModal.jsx", "Sheet.jsx"]);
  for (const f of drawers) assert.match(read(`components/${f}`), /data-closing=\{isPresent \? undefined : ""\}/, f);
});

test("nothing asks for open windows with a list of its own", () => {
  for (const f of ["components/TabPager.jsx", "scrollLock.js", "native.js"]) assert.doesNotMatch(read(f), /querySelector(All)?\([^)]*fd-modal-overlay/, f);
});
