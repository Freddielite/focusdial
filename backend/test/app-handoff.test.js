// Google sign-in / Calendar connect from the Android app (lib/appHandoff.js).
// Google itself can't be reached in tests, so these cover everything on
// our side of it: the one-time codes, the app-exchange session, the
// browser hops, and that the web flow is untouched.
process.env.GOOGLE_CLIENT_ID ||= "test-client-id";
process.env.GOOGLE_CLIENT_SECRET ||= "test-client-secret";
process.env.GOOGLE_REDIRECT_URI ||= "http://localhost/api/auth/google/callback";
process.env.GOOGLE_LOGIN_REDIRECT_URI ||= "http://localhost/api/auth/google/login/callback";

const { test, before, after, beforeEach } = await import("node:test");
const assert = (await import("node:assert/strict")).default;
const { startServer, signUp, client, randomIp, resetLimits, pool } = await import("./helpers.js");
const { mintHandoffCode } = await import("../src/lib/appHandoff.js");

let srv;
before(async () => {
  srv = await startServer();
});
after(async () => srv.close());
beforeEach(() => resetLimits());

test("config advertises the app flows", async () => {
  const r = await client(srv.base).get("/api/auth/config");
  assert.equal(r.body.appGoogleLoginEnabled, true);
  assert.equal(r.body.appCalendarLinkEnabled, true);
});

test("login start with client=app goes to Google", async () => {
  const r = await client(srv.base).get("/api/auth/google/login/start?client=app");
  assert.equal(r.status, 302);
  assert.match(r.headers.get("location"), /accounts\.google\.com/);
});

test("a login code signs the app in once, and only once", async () => {
  const { user } = await signUp(srv.base);
  const code = await mintHandoffCode(user.id, "login");

  const app = client(srv.base, { ip: randomIp() });
  const r = await app.post("/api/auth/app-exchange", { code });
  assert.equal(r.status, 200);
  assert.equal(r.body.id, user.id);
  assert.equal((await app.get("/api/auth/me")).body.user.id, user.id);
  assert.equal((await app.get("/api/tags")).status, 200);

  const again = await client(srv.base, { ip: randomIp() }).post("/api/auth/app-exchange", { code });
  assert.equal(again.status, 400);
});

test("expired, wrong-kind and junk codes are refused", async () => {
  const { user } = await signUp(srv.base);
  const expired = await mintHandoffCode(user.id, "login");
  await pool.query(`UPDATE app_handoff_codes SET expires_at = now() - interval '1 second'`);
  const calendarCode = await mintHandoffCode(user.id, "calendar");
  for (const code of [expired, calendarCode, "nope", undefined]) {
    const r = await client(srv.base, { ip: randomIp() }).post("/api/auth/app-exchange", { code });
    assert.equal(r.status, 400, `code ${code} should be refused`);
  }
});

test("MFA accounts get the second step after exchange, not a session", async () => {
  const { user } = await signUp(srv.base);
  await pool.query(`UPDATE users SET totp_enabled = true, totp_secret = 'x' WHERE id = $1`, [user.id]);
  const app = client(srv.base, { ip: randomIp() });
  const r = await app.post("/api/auth/app-exchange", { code: await mintHandoffCode(user.id, "login") });
  assert.deepEqual(r.body, { mfaRequired: true });
  assert.equal((await app.get("/api/tags")).status, 401);
});

test("calendar link: needs sign-in, then hands the browser to Google", async () => {
  assert.equal((await client(srv.base).post("/api/auth/google/app-link-start")).status, 401);

  const { c } = await signUp(srv.base);
  const start = await c.post("/api/auth/google/app-link-start");
  assert.equal(start.status, 200);
  assert.match(start.body.url, /^\/api\/auth\/google\/app-link\?token=/);

  const browser = client(srv.base); // the phone's browser: no FocusDial session
  const hop = await browser.get(start.body.url);
  assert.equal(hop.status, 302);
  assert.match(hop.headers.get("location"), /accounts\.google\.com/);

  // Replaying the same link fails back to the app.
  const replay = await client(srv.base).get(start.body.url);
  assert.equal(replay.headers.get("location"), "focusdial://calendar?result=expired");

  // A callback with a forged state goes back to the app as an error.
  const cb = await browser.get("/api/auth/google/callback?code=abc&state=forged");
  assert.equal(cb.headers.get("location"), "focusdial://calendar?result=error");
});

test("the web Calendar callback is untouched (still needs a session)", async () => {
  const r = await client(srv.base).get("/api/auth/google/callback?code=abc&state=x");
  assert.equal(r.status, 401);
});
