// Google sign-in / Calendar connect from the Android app.
//
// Google refuses OAuth inside embedded WebViews, so the app runs these
// flows in the phone's browser (a Custom Tab). The browser and the app
// don't share cookies, so the result crosses over as a short-lived,
// single-use code in a focusdial:// deep link:
//
//   sign in:   browser finishes Google → backend mints a "login" code →
//              focusdial://auth?code=… → app POSTs /auth/app-exchange,
//              which creates the session in the app's own WebView.
//   calendar:  app (signed in) POSTs /auth/google/app-link-start → gets a
//              "calendar" code → opens /auth/google/app-link?token=… in the
//              browser → Google → callback links Calendar to that user →
//              focusdial://calendar?result=connected.
//
// Codes are random 32-byte values; only their SHA-256 is stored, they
// expire after 2 minutes, and consuming one is a single atomic UPDATE so
// a code can never be used twice.
import { pool } from "../db.js";
import { hashToken, randomToken } from "./crypto.js";

const TTL_MS = 2 * 60 * 1000;
export const APP_SCHEME = "focusdial";

export async function mintHandoffCode(userId, kind) {
  const code = randomToken(32);
  await pool.query(`INSERT INTO app_handoff_codes (code_hash, user_id, kind, expires_at) VALUES ($1, $2, $3, $4)`, [
    hashToken(code),
    userId,
    kind,
    new Date(Date.now() + TTL_MS),
  ]);
  // Opportunistic cleanup of old rows; cheap thanks to the index.
  pool.query(`DELETE FROM app_handoff_codes WHERE expires_at < now() - interval '1 day'`).catch(() => {});
  return code;
}

// Returns the user id, or null if the code is unknown, expired, used, or
// of the wrong kind.
export async function consumeHandoffCode(code, kind) {
  if (typeof code !== "string" || code.length < 20 || code.length > 200) return null;
  const { rows } = await pool.query(
    `UPDATE app_handoff_codes SET used_at = now()
     WHERE code_hash = $1 AND kind = $2 AND used_at IS NULL AND expires_at > now()
     RETURNING user_id`,
    [hashToken(code), kind]
  );
  return rows[0]?.user_id ?? null;
}

export function appLink(path, params) {
  const qs = new URLSearchParams(params).toString();
  return `${APP_SCHEME}://${path}${qs ? `?${qs}` : ""}`;
}
