// "Time to refocus" nudges (see checkIdleNudge in routes/cron.js): a push
// when nothing has been logged for a while during the person's active
// hours. On by default, like the other automations - it only ever fires
// inside the active-hours window and at most once per idle stretch.
export const name = "idle_nudge";

export async function up(client) {
  await client.query(`
    ALTER TABLE settings
      ADD COLUMN IF NOT EXISTS automation_idle_nudge BOOLEAN NOT NULL DEFAULT true,
      ADD COLUMN IF NOT EXISTS idle_nudge_minutes INTEGER NOT NULL DEFAULT 180,
      ADD COLUMN IF NOT EXISTS active_hours_start INTEGER NOT NULL DEFAULT 9,
      ADD COLUMN IF NOT EXISTS active_hours_end INTEGER NOT NULL DEFAULT 21,
      ADD COLUMN IF NOT EXISTS last_idle_nudge_at TIMESTAMPTZ
  `);
  await client.query(`
    DO $$ BEGIN
      ALTER TABLE settings ADD CONSTRAINT settings_idle_nudge_minutes_range CHECK (idle_nudge_minutes BETWEEN 30 AND 720);
      ALTER TABLE settings ADD CONSTRAINT settings_active_hours_range
        CHECK (active_hours_start BETWEEN 0 AND 23 AND active_hours_end BETWEEN 1 AND 24 AND active_hours_start < active_hours_end);
    EXCEPTION WHEN duplicate_object THEN NULL; END $$;
  `);
}

export async function down(client) {
  await client.query(`ALTER TABLE settings DROP CONSTRAINT IF EXISTS settings_active_hours_range`);
  await client.query(`ALTER TABLE settings DROP CONSTRAINT IF EXISTS settings_idle_nudge_minutes_range`);
  await client.query(`
    ALTER TABLE settings
      DROP COLUMN IF EXISTS last_idle_nudge_at,
      DROP COLUMN IF EXISTS active_hours_end,
      DROP COLUMN IF EXISTS active_hours_start,
      DROP COLUMN IF EXISTS idle_nudge_minutes,
      DROP COLUMN IF EXISTS automation_idle_nudge
  `);
}
