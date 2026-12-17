// One-time codes that carry a Google result between the phone's browser
// and the FocusDial Android app (see lib/appHandoff.js). Only the hash is
// stored; codes live two minutes and are consumed atomically.
export const name = "app_handoff";

export async function up(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS app_handoff_codes (
      code_hash  TEXT PRIMARY KEY,
      user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind       TEXT NOT NULL CHECK (kind IN ('login', 'calendar')),
      expires_at TIMESTAMPTZ NOT NULL,
      used_at    TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);
  await client.query(`CREATE INDEX IF NOT EXISTS idx_app_handoff_expires ON app_handoff_codes (expires_at)`);
}

export async function down(client) {
  await client.query(`DROP TABLE IF EXISTS app_handoff_codes`);
}
