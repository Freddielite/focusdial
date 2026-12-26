// The brain's week (HANDOVER "The brain plans the week"): the Sunday review is
// kept as it was told (brain_log.data), and what was tapped at "What next?" is
// recorded (brain_events kind "next").
export const name = "brain_week";

export async function up(client) {
  await client.query(`ALTER TABLE brain_log ADD COLUMN IF NOT EXISTS data JSONB`);
  // One review a week, whoever gets there first.
  await client.query(`CREATE UNIQUE INDEX IF NOT EXISTS idx_brain_log_review ON brain_log (user_id, (data->>'week')) WHERE kind = 'review'`);
  await client.query(`ALTER TABLE brain_events DROP CONSTRAINT IF EXISTS brain_events_kind_check`);
  await client.query(`ALTER TABLE brain_events ADD CONSTRAINT brain_events_kind_check CHECK (kind IN ('block', 'message', 'next'))`);
}

export async function down(client) {
  await client.query(`DROP INDEX IF EXISTS idx_brain_log_review`);
  await client.query(`DELETE FROM brain_events WHERE kind = 'next'`);
  await client.query(`ALTER TABLE brain_events DROP CONSTRAINT IF EXISTS brain_events_kind_check`);
  await client.query(`ALTER TABLE brain_events ADD CONSTRAINT brain_events_kind_check CHECK (kind IN ('block', 'message'))`);
  await client.query(`ALTER TABLE brain_log DROP COLUMN IF EXISTS data`);
}
