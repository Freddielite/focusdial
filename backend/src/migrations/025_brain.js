// "The brain runs the day" (lib/brain.js, HANDOVER).
//
// - settings.brain_enabled: off until the person turns it on, because it moves
//   their unfinished tasks and decides when to message them.
// - day_plans.brain: today's live plan as the brain has it. `blocks` keeps the
//   plan as first made, which the evening review compares with.
// - brain_log: everything it did and why. `undo` holds what is needed to put a
//   change back; null when there's nothing to undo.
export const name = "brain";

export async function up(client) {
  await client.query(`ALTER TABLE settings ADD COLUMN IF NOT EXISTS brain_enabled BOOLEAN NOT NULL DEFAULT false`);
  await client.query(`ALTER TABLE day_plans ADD COLUMN IF NOT EXISTS brain JSONB`);
  await client.query(`
    CREATE TABLE IF NOT EXISTS brain_log (
      id        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id   UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      day       DATE NOT NULL,
      at        TIMESTAMPTZ NOT NULL DEFAULT now(),
      kind      TEXT NOT NULL,
      text      TEXT NOT NULL,
      why       TEXT,
      undo      JSONB,
      undone_at TIMESTAMPTZ
    )
  `);
  await client.query(`CREATE INDEX IF NOT EXISTS idx_brain_log_user ON brain_log (user_id, at DESC)`);
}

export async function down(client) {
  await client.query(`DROP TABLE IF EXISTS brain_log`);
  await client.query(`ALTER TABLE day_plans DROP COLUMN IF EXISTS brain`);
  await client.query(`ALTER TABLE settings DROP COLUMN IF EXISTS brain_enabled`);
}
