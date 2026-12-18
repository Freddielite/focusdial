import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { startServer, signUp, pool } from "./helpers.js";
import { _setFcmSenderForTests, buildMessage } from "../src/lib/fcm.js";
import { sendPushToUser } from "../src/lib/push.js";

// A fake FCM: records each multicast message and answers per token from
// `outcomes` (token -> error code), success otherwise.
const sent = [];
let outcomes = {};
let throwWholeRequest = false;

let srv;
before(async () => {
  srv = await startServer();
  _setFcmSenderForTests(async (message) => {
    if (throwWholeRequest) throw Object.assign(new Error("auth failed"), { code: "app/invalid-credential" });
    sent.push(message);
    const responses = message.tokens.map((t) =>
      outcomes[t] ? { success: false, error: { code: outcomes[t] } } : { success: true, messageId: `m-${t.slice(-6)}` }
    );
    return { responses, successCount: responses.filter((r) => r.success).length, failureCount: responses.filter((r) => !r.success).length };
  });
});
after(async () => {
  _setFcmSenderForTests(null);
  await srv.close();
});
beforeEach(() => {
  sent.length = 0;
  outcomes = {};
  throwWholeRequest = false;
});

let n = 0;
const fakeToken = (label = "tok") => `${label}${Date.now()}${++n}:APA91b${"x".repeat(140)}`;
const tokensOf = async (userId) =>
  (await pool.query(`SELECT token FROM native_push_tokens WHERE user_id = $1 ORDER BY created_at`, [userId])).rows.map((r) => r.token);

test("public-key reports whether Android push is configured", async () => {
  const { c } = await signUp(srv.base);
  const r = await c.get("/api/push/public-key");
  assert.equal(r.status, 200);
  assert.equal(typeof r.body.nativeConfigured, "boolean");
});

test("register stores the token; registering again is idempotent", async () => {
  const { c, user } = await signUp(srv.base);
  const token = fakeToken();
  assert.equal((await c.post("/api/push/native/register", { token })).status, 201);
  assert.equal((await c.post("/api/push/native/register", { token })).status, 201);
  assert.deepEqual(await tokensOf(user.id), [token]);
});

test("register rejects missing or malformed tokens", async () => {
  const { c } = await signUp(srv.base);
  for (const body of [{}, { token: 5 }, { token: "short" }, { token: "has spaces in it but is long enough" }, { token: "x".repeat(5000) }]) {
    assert.equal((await c.post("/api/push/native/register", body)).status, 400, JSON.stringify(body).slice(0, 60));
  }
});

test("register needs a signed-in user", async () => {
  const r = await fetch(`${srv.base}/api/push/native/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token: fakeToken() }),
  });
  assert.equal(r.status, 401);
});

test("a phone that signs in to another account moves its token there", async () => {
  const a = await signUp(srv.base);
  const b = await signUp(srv.base);
  const token = fakeToken("shared");
  await a.c.post("/api/push/native/register", { token });
  await b.c.post("/api/push/native/register", { token });
  assert.deepEqual(await tokensOf(a.user.id), []);
  assert.deepEqual(await tokensOf(b.user.id), [token]);
});

test("unregister only removes the caller's own token", async () => {
  const a = await signUp(srv.base);
  const b = await signUp(srv.base);
  const token = fakeToken();
  await a.c.post("/api/push/native/register", { token });
  assert.equal((await b.c.post("/api/push/native/unregister", { token })).status, 204);
  assert.deepEqual(await tokensOf(a.user.id), [token], "another user can't remove it");
  assert.equal((await a.c.post("/api/push/native/unregister", { token })).status, 204);
  assert.deepEqual(await tokensOf(a.user.id), []);
});

test("sendPushToUser delivers to every token of that user only", async () => {
  const a = await signUp(srv.base);
  const b = await signUp(srv.base);
  const [t1, t2, other] = [fakeToken("a1"), fakeToken("a2"), fakeToken("b1")];
  await a.c.post("/api/push/native/register", { token: t1 });
  await a.c.post("/api/push/native/register", { token: t2 });
  await b.c.post("/api/push/native/register", { token: other });

  const r = await sendPushToUser(a.user.id, { title: "Reminder", body: "Stand-up", tag: "rem-1", url: "/?tab=today" });
  assert.equal(r.native, 2);
  assert.equal(sent.length, 1);
  assert.deepEqual([...sent[0].tokens].sort(), [t1, t2].sort());
  assert.deepEqual(sent[0].notification, { title: "Reminder", body: "Stand-up" });
  assert.deepEqual(sent[0].data, { url: "/?tab=today", tag: "rem-1" });
  assert.equal(sent[0].android.notification.channelId, "focusdial");
  assert.equal(sent[0].android.notification.tag, "rem-1");
});

test("tokens FCM reports as gone are deleted; other failures keep the token", async () => {
  const { c, user } = await signUp(srv.base);
  const [good, gone, invalid, flaky] = [fakeToken("good"), fakeToken("gone"), fakeToken("bad"), fakeToken("flaky")];
  for (const token of [good, gone, invalid, flaky]) await c.post("/api/push/native/register", { token });
  outcomes = {
    [gone]: "messaging/registration-token-not-registered",
    [invalid]: "messaging/invalid-registration-token",
    [flaky]: "messaging/internal-error",
  };
  const r = await sendPushToUser(user.id, { title: "T", body: "B" });
  assert.equal(r.native, 1);
  assert.deepEqual((await tokensOf(user.id)).sort(), [good, flaky].sort());
});

test("a failed FCM request doesn't throw or delete tokens", async () => {
  const { c, user } = await signUp(srv.base);
  const token = fakeToken();
  await c.post("/api/push/native/register", { token });
  throwWholeRequest = true;
  const r = await sendPushToUser(user.id, { title: "T", body: "B" });
  assert.equal(r.native, 0);
  assert.deepEqual(await tokensOf(user.id), [token]);
});

test("the master switch silences the app too", async () => {
  const { c, user } = await signUp(srv.base);
  await c.post("/api/push/native/register", { token: fakeToken() });
  const put = await c.put("/api/settings", { push_enabled: false });
  assert.equal(put.status, 200, JSON.stringify(put.body));
  const r = await sendPushToUser(user.id, { title: "T", body: "B" });
  assert.equal(r.skipped, "push_disabled");
  assert.equal(sent.length, 0);
});

test("/notify reaches the app when VAPID isn't configured", async () => {
  const { c } = await signUp(srv.base);
  // Off by default for new accounts since migration 010; this test is
  // about delivery, so switch it on.
  await c.put("/api/settings", { notify_session_completed: true });
  await c.post("/api/push/native/register", { token: fakeToken() });
  const r = await c.post("/api/notify", { type: "session_completed", title: "Session done", body: "25m on Writing" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.native, 1);
  assert.equal(sent[0].notification.title, "Session done");
});

test("sign out of other devices removes their tokens but can keep this phone's", async () => {
  const { c, user } = await signUp(srv.base);
  const [mine, other] = [fakeToken("mine"), fakeToken("other")];
  await c.post("/api/push/native/register", { token: mine });
  await c.post("/api/push/native/register", { token: other });
  const r = await c.post("/api/account/sessions/revoke", { keepCurrent: true, currentNativeToken: mine });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(await tokensOf(user.id), [mine]);
});

test("deleting the account removes its tokens", async () => {
  const { user } = await signUp(srv.base);
  await pool.query(`INSERT INTO native_push_tokens (user_id, token) VALUES ($1, $2)`, [user.id, fakeToken()]);
  await pool.query(`DELETE FROM users WHERE id = $1`, [user.id]);
  assert.deepEqual(await tokensOf(user.id), []);
});

test("message builder: strings only, sane defaults", () => {
  const m = buildMessage(["t"], { title: "Hi" });
  assert.deepEqual(m.data, { url: "/" });
  assert.equal(m.notification.body, "");
  assert.equal(m.android.notification.tag, undefined);
  for (const v of Object.values(buildMessage(["t"], { title: "x", tag: 5, url: "/a" }).data)) assert.equal(typeof v, "string");
});

test("new accounts start on the Balanced notification level", async () => {
  const { c } = await signUp(srv.base);
  const s = (await c.get("/api/settings")).body;
  for (const key of ["automation_category_nudge", "automation_risk_reminders", "automation_idle_nudge", "notify_session_completed"]) {
    assert.equal(s[key], false, key);
  }
  for (const key of ["automation_reminders", "automation_deadline_pace", "automation_streak", "notify_deadline_completed"]) {
    assert.equal(s[key], true, key);
  }
});
