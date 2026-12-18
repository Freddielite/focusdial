// Firebase Cloud Messaging tokens for the Android app. Android System
// WebView has no Web Push, so the app registers an FCM token instead of a
// browser PushSubscription (see lib/fcm.js and frontend/src/native.js).
// A token belongs to one phone install; re-registering it under another
// account moves it, which is why the token itself is the unique key.
export const name = "native_push";

export async function up(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS native_push_tokens (
      id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token        TEXT NOT NULL UNIQUE,
      platform     TEXT NOT NULL DEFAULT 'android' CHECK (platform IN ('android')),
      created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
      last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);
  await client.query(`CREATE INDEX IF NOT EXISTS idx_native_push_tokens_user ON native_push_tokens (user_id)`);
}

export async function down(client) {
  await client.query(`DROP TABLE IF EXISTS native_push_tokens`);
}
