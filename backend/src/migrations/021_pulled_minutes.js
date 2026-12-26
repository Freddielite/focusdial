// When in a session each "pulled away" happened, in whole minutes from its
// start. sessions.pulled_away stays the count; this says where the pattern is
// (frontend focusLimits.js). Filled in by the server from started_at, so the
// Android app sends the same request as before.
export const name = "pulled_minutes";

export async function up(client) {
  await client.query(`ALTER TABLE sessions ADD COLUMN IF NOT EXISTS pulled_minutes SMALLINT[] NOT NULL DEFAULT '{}'`);
}

export async function down(client) {
  await client.query(`ALTER TABLE sessions DROP COLUMN IF EXISTS pulled_minutes`);
}
