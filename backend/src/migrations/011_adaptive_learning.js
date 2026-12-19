// Adaptive learning (see HANDOVER "Adaptive learning"): the app now
// learns from how each person *reacts* to it, not only from their sessions.
//
// - learning_events: an append-only log of reactions (a Next up pick, a
//   "Not this one", a "That's not right" correction). Kept small and
//   per-user; it is the record the models below were updated from, and
//   is included in the account export.
// - user_models: per-user learned state that isn't a fitted batch model:
//   the Next up ranking adjustments (nextup) and the profile corrections
//   (corrections). One row per user, upserted.
// - quality_models.completion_model: a second fitted model next to the
//   focus-quality one: P(you finish the length you planned), used to
//   suggest today's session length. model itself becomes nullable, since
//   a person can have enough planned sessions for one and not enough
//   ratings for the other.
// - habit_nudges.skipped: the usual-times nudge now learns which of its
//   times get a response. A window it decides not to send is still
//   claimed (so later cron ticks in the same hour don't re-roll the
//   decision), but marked skipped, and every "was a nudge sent?" query
//   ignores those rows.
export const name = "adaptive_learning";

export async function up(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS learning_events (
      id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind       TEXT NOT NULL,
      payload    JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);
  await client.query(`CREATE INDEX IF NOT EXISTS idx_learning_events_user_created ON learning_events (user_id, created_at DESC)`);
  await client.query(`
    CREATE TABLE IF NOT EXISTS user_models (
      user_id     UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      nextup      JSONB NOT NULL DEFAULT '{}'::jsonb,
      corrections JSONB NOT NULL DEFAULT '{}'::jsonb,
      updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);
  await client.query(`ALTER TABLE quality_models ADD COLUMN IF NOT EXISTS completion_model JSONB`);
  await client.query(`ALTER TABLE quality_models ALTER COLUMN model DROP NOT NULL`);
  await client.query(`ALTER TABLE habit_nudges ADD COLUMN IF NOT EXISTS skipped BOOLEAN NOT NULL DEFAULT false`);
}

export async function down(client) {
  await client.query(`ALTER TABLE habit_nudges DROP COLUMN IF EXISTS skipped`);
  await client.query(`DELETE FROM quality_models WHERE model IS NULL`);
  await client.query(`ALTER TABLE quality_models ALTER COLUMN model SET NOT NULL`);
  await client.query(`ALTER TABLE quality_models DROP COLUMN IF EXISTS completion_model`);
  await client.query(`DROP TABLE IF EXISTS user_models`);
  await client.query(`DROP TABLE IF EXISTS learning_events`);
}
