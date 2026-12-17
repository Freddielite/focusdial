# Backend changes for Google sign-in inside the Android app

**Why:** Google refuses OAuth inside embedded WebViews (error
`disallowed_useragent`). So in the Android app, `src/native.js` opens
Google's flow in the phone's browser (a Custom Tab), and the backend sends
the person back into the app with a `focusdial://` deep link. The browser
and the app don't share cookies, so a short-lived one-time code carries
the result across.

Nothing changes for the website: every new branch below is keyed on
`client=app` or an `appLink` token.

## 1. Advertise support: `GET /api/auth/config`

Add `appGoogleLoginEnabled: true` once steps 2–3 are live. The app shows
the Google button only when this is true.

## 2. Sign in with Google from the app

`GET /api/auth/google/login/start?client=app`: same as today, but carry
`client: "app"` through the OAuth `state`.

In the login callback, when `state.client === "app"`:

- **Success:** don't create the session here (this is the browser, not the
  app). Mint a one-time code and redirect:
  `302 → focusdial://auth?code=<code>`
- **Failure:** `302 → focusdial://auth?authResult=error` (any `authResult`
  value the web's AuthGate MESSAGES map knows also works).

`POST /api/auth/app-exchange` with body `{ "code": "..." }`:
consume the code (single use, expires after ~2 minutes), then do exactly
what a successful Google callback does today on the web: create the
session (cookie) or the pending-MFA state. Respond with the **same JSON
shape as `POST /api/auth/login`** (`{ user }` or `{ mfaRequired: true }`).
This request comes from the app's WebView through Vercel, so the cookie
lands in the app.

## 3. Connect Google Calendar from the app

`POST /api/auth/google/app-link-start` (requires the normal signed-in
session): mint a one-time token bound to `req.session.userId` (~2 min) and
respond `{ "url": "/api/auth/google/start?appLink=<token>" }`.

`GET /api/auth/google/start?appLink=<token>`: accept the token **instead
of** the session cookie (the browser has none), consume it, and start the
normal Calendar OAuth with `state = { client: "app", userId }`.

In the Calendar callback, when `state.client === "app"`: link the tokens
to `state.userId` as usual, then
`302 → focusdial://calendar?result=connected` (or `?result=error`).

## Sketch (Express)

```js
import crypto from "node:crypto";

// Codes live 2 minutes and are single use. In-memory is fine for one
// Render instance; use a DB table if you ever run several.
const pending = new Map(); // sha256(code) -> { userId, kind, expires }
const hash = (c) => crypto.createHash("sha256").update(c).digest("hex");

export function mintCode(userId, kind) {
  const code = crypto.randomBytes(32).toString("base64url");
  pending.set(hash(code), { userId, kind, expires: Date.now() + 120_000 });
  return code;
}

export function consumeCode(code, kind) {
  const key = hash(String(code || ""));
  const entry = pending.get(key);
  pending.delete(key);
  if (!entry || entry.kind !== kind || entry.expires < Date.now()) return null;
  return entry.userId;
}

// Login callback, app branch:
//   if (state.client === "app") return res.redirect(`focusdial://auth?code=${mintCode(user.id, "login")}`);

router.post("/auth/app-exchange", async (req, res) => {
  const userId = consumeCode(req.body.code, "login");
  if (!userId) return res.status(400).json({ error: "That sign-in link expired. Please try again." });
  // Reuse whatever the web Google callback does after it finds the user:
  // MFA check, req.session.regenerate, req.session.userId = userId, ...
  return finishLogin(req, res, userId); // must reply like POST /auth/login
});

router.post("/auth/google/app-link-start", requireAuth, (req, res) => {
  const token = mintCode(req.session.userId, "calendar");
  res.json({ url: `/api/auth/google/start?appLink=${encodeURIComponent(token)}` });
});
```

Keep the existing rate limits on these routes, and never log the codes.
