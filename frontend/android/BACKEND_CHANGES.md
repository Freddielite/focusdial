# Google sign-in inside the Android app: implemented

Done in Dec 2026. This file explains how it works.

Google refuses OAuth inside embedded WebViews, so the app runs Google in
the phone's browser and the backend hands the result back with a
`focusdial://` deep link carrying a 2-minute, single-use code.

- `backend/src/lib/appHandoff.js`: mint/consume codes (SHA-256 stored only)
- `backend/src/migrations/006_app_handoff.js`: `app_handoff_codes` table
  (applied automatically on boot)
- `backend/src/routes/auth.js`:
  - `/auth/config` adds `appGoogleLoginEnabled`, `appCalendarLinkEnabled`
  - `/auth/google/login/start?client=app` → callback mints a code →
    `focusdial://auth?code=…` (errors: `focusdial://auth?authResult=…`)
  - `POST /auth/app-exchange`: code → session in the app (or MFA step)
  - `POST /auth/google/app-link-start` (signed in) → one-time browser URL
  - `GET /auth/google/app-link?token=…` → Google Calendar consent
  - `GET /auth/google/callback`: app flow only, otherwise falls through
    to the normal handler
- `backend/src/routes/googleAuth.js`: Calendar linking extracted to
  `completeCalendarLink()` so the web and app flows share it
- Tests: `backend/test/app-handoff.test.js`

No Google Cloud console changes: the same callback URLs are used.
