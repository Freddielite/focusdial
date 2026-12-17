// "Your usual times" nudges (see checkHabitNudge in routes/cron.js): the
// server learns which hours of which weekdays a person normally starts a
// session and pushes a nudge at those times, plus a catch-up nudge if
// nothing was logged afterwards. On by default like the other automations.
//
// habit_nudges is both the "already sent" ledger (the unique key makes a
// nudge fire once per window, even when two cron ticks overlap) and the
// history the back-off rule reads: three delivered start-nudges in a row
// that were never followed by a session pause the feature for a few days.
export const name = "habit_nudge";

export async function up(client) {
  await client.query(`
    ALTER TABLE settings
      ADD COLUMN IF NOT EXISTS automation_habit_nudge BOOLEAN NOT NULL DEFAULT true,
      ADD COLUMN IF NOT EXISTS habit_nudge_tag_id UUID REFERENCES tags(id) ON DELETE SET NULL
  `);
  await client.query(`
    CREATE TABLE IF NOT EXISTS habit_nudges (
      id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind         TEXT NOT NULL CHECK (kind IN ('start', 'catchup')),
      local_date   DATE NOT NULL,
      local_hour   INTEGER NOT NULL CHECK (local_hour BETWEEN 0 AND 23),
      sent_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      delivered_to INTEGER NOT NULL DEFAULT 0,
      UNIQUE (user_id, kind, local_date, local_hour)
    )
  `);
  await client.query(`CREATE INDEX IF NOT EXISTS idx_habit_nudges_user_sent ON habit_nudges (user_id, sent_at DESC)`);
}

export async function down(client) {
  await client.query(`DROP TABLE IF EXISTS habit_nudges`);
  await client.query(`
    ALTER TABLE settings
      DROP COLUMN IF EXISTS habit_nudge_tag_id,
      DROP COLUMN IF EXISTS automation_habit_nudge
  `);
}
