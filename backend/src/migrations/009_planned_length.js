// Planned session length. A session can now be started with a target
// ("50 minutes") instead of only as an open-ended stopwatch, so the focus
// room can count down, chime at the end and offer a break. Nullable: an
// open-ended session simply has no plan. Adding a nullable column with
// no default is a metadata-only change in Postgres, so it doesn't
// rewrite or lock the sessions table for long.
export const name = "planned_length";

export async function up(client) {
  await client.query(`ALTER TABLE sessions ADD COLUMN IF NOT EXISTS planned_minutes INTEGER`);
  await client.query(`
    DO $$ BEGIN
      ALTER TABLE sessions ADD CONSTRAINT sessions_planned_minutes_range
        CHECK (planned_minutes IS NULL OR (planned_minutes BETWEEN 1 AND 600)) NOT VALID;
    EXCEPTION WHEN duplicate_object THEN NULL; END $$;
  `);
}

export async function down(client) {
  await client.query(`ALTER TABLE sessions DROP CONSTRAINT IF EXISTS sessions_planned_minutes_range`);
  await client.query(`ALTER TABLE sessions DROP COLUMN IF EXISTS planned_minutes`);
}
