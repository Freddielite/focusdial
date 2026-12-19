// Launcher shortcuts and sharing (src/native.js, src/appActions.js).
import { test } from "node:test";
import assert from "node:assert/strict";

globalThis.window ??= { location: { origin: "https://focusdial.vercel.app" } };
const { parseAppLink, sharedToTaskTitle } = await import("../src/native.js");
const actions = await import("../src/appActions.js");

test("shortcut links become app actions", () => {
  assert.deepEqual(parseAppLink("focusdial://start?minutes=25"), { type: "start", minutes: 25 });
  assert.deepEqual(parseAppLink("focusdial://start"), { type: "start", minutes: null });
  assert.deepEqual(parseAppLink("focusdial://start?minutes=9999"), { type: "start", minutes: null }, "out of range ignored");
  assert.deepEqual(parseAppLink("focusdial://log"), { type: "log" });
  assert.deepEqual(parseAppLink("focusdial://task"), { type: "task", title: "" });
  assert.equal(parseAppLink("focusdial://auth?code=x"), null, "sign-in links are left to AuthGate");
  assert.equal(parseAppLink("https://evil.example/start"), null);
  assert.equal(parseAppLink("not a url"), null);
});

test("shared text becomes a sensible task title", () => {
  assert.equal(sharedToTaskTitle({ subject: "Read this", text: "https://example.com/a" }), "Read this https://example.com/a");
  assert.equal(sharedToTaskTitle({ text: "Check out https://example.com/x for the report" }), "Check out https://example.com/x for the report");
  assert.equal(sharedToTaskTitle({ text: "  Call   the bank \n tomorrow " }), "Call the bank tomorrow");
  assert.equal(sharedToTaskTitle({ title: "Article", url: "https://a.b/c" }), "Article https://a.b/c");
  assert.equal(sharedToTaskTitle({}), "");
  assert.equal(sharedToTaskTitle({ text: "x".repeat(500) }).length, 200, "fits the task title limit");
});

test("an action posted before its screen is showing waits for it", () => {
  actions.postAppAction({ type: "start", minutes: 25 });
  actions.postAppAction({ type: "start", minutes: 50 });
  assert.deepEqual(actions.takeAppAction("start"), { type: "start", minutes: 50 }, "a second tap replaces the first");
  assert.equal(actions.takeAppAction("start"), null, "taken once");
  let seen = null;
  const off = actions.onAppActionPosted((t) => (seen = t));
  actions.postAppAction({ type: "log" });
  off();
  assert.equal(seen, "log");
  assert.deepEqual(actions.takeAppAction("log"), { type: "log" });
});

test("app lock timing", async () => {
  const { lockOnLeave, lockOnReturn } = await import("../src/native.js");
  // Immediately: locks as you leave, and on return.
  assert.equal(lockOnLeave({ afterSeconds: 0, quickTrip: false }), true);
  assert.equal(lockOnReturn({ awayMs: 500, afterSeconds: 0, quickTrip: false, authSettling: false }), true);
  // After 5 minutes: not on leaving, not after 2 minutes, yes after 6.
  assert.equal(lockOnLeave({ afterSeconds: 300, quickTrip: false }), false);
  assert.equal(lockOnReturn({ awayMs: 120000, afterSeconds: 300, quickTrip: false, authSettling: false }), false);
  assert.equal(lockOnReturn({ awayMs: 360000, afterSeconds: 300, quickTrip: false, authSettling: false }), true);
  // The fingerprint prompt itself never re-locks the app.
  assert.equal(lockOnReturn({ awayMs: 3000, afterSeconds: 0, quickTrip: false, authSettling: true }), false);
  // A quick trip to the app's own system screens doesn't lock...
  assert.equal(lockOnLeave({ afterSeconds: 0, quickTrip: true }), false);
  assert.equal(lockOnReturn({ awayMs: 30000, afterSeconds: 0, quickTrip: true, authSettling: false }), false);
  // ...but staying away from there for long still does.
  assert.equal(lockOnReturn({ awayMs: 600000, afterSeconds: 0, quickTrip: true, authSettling: false }), true);
});
