// What the brain will learn from (HANDOVER "What the brain records"): one row per
// planned block, with what became of it, and one per message it sent or chose
// not to send. Whether a message helped is worked out when read, from the
// sessions that followed.
//
// key: the block's planned start, so a block is one row however often the plan
// is looked at.
export const name = "brain_events";

export async function up(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS brain_events (
      id      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      day     DATE NOT NULL,
      at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      kind    TEXT NOT NULL CHECK (kind IN ('block', 'message')),
      key     TEXT NOT NULL,
      data    JSONB NOT NULL,
      UNIQUE (user_id, kind, key)
    )
  `);
  await client.query(`CREATE INDEX IF NOT EXISTS idx_brain_events_user ON brain_events (user_id, at DESC)`);
}

export async function down(client) {
  await client.query(`DROP TABLE IF EXISTS brain_events`);
}
