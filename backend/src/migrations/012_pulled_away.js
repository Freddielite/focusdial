// Pulled away: how many times the Android app's gentle distraction card had
// to bring someone back to work during a session (a picked app came to the
// front). It is evidence about how that session went, so the quality model
// reads it as an implicit "distracted" label (lib/qualityModel.js).
// NOT NULL with a constant default is a metadata-only change in Postgres, so
// it doesn't rewrite the sessions table.
export const name = "pulled_away";

export async function up(client) {
  await client.query(`ALTER TABLE sessions ADD COLUMN IF NOT EXISTS pulled_away INTEGER NOT NULL DEFAULT 0`);
  await client.query(`
    DO $$ BEGIN
      ALTER TABLE sessions ADD CONSTRAINT sessions_pulled_away_range
        CHECK (pulled_away BETWEEN 0 AND 1000) NOT VALID;
    EXCEPTION WHEN duplicate_object THEN NULL; END $$;
  `);
}

export async function down(client) {
  await client.query(`ALTER TABLE sessions DROP CONSTRAINT IF EXISTS sessions_pulled_away_range`);
  await client.query(`ALTER TABLE sessions DROP COLUMN IF EXISTS pulled_away`);
}
