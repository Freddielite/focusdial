// Why a day goes well or badly (HANDOVER "Asking why"): a morning check-in, a
// fourth rating, how often a task was put off, and which app pulled you away.
// Why a planned session was missed goes in brain_events (data.reason).
export const name = "why";

// By what it checks, not by name: the live database has surprised us before.
const dropQualityCheck = `
  DO $$
  DECLARE c TEXT;
  BEGIN
    FOR c IN SELECT conname FROM pg_constraint
             WHERE conrelid = 'sessions'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%quality%distracted%'
    LOOP EXECUTE format('ALTER TABLE sessions DROP CONSTRAINT %I', c); END LOOP;
  END $$`;

export async function up(client) {
  await client.query(dropQualityCheck);
  await client.query(`ALTER TABLE sessions ADD CONSTRAINT sessions_quality_check CHECK (quality IN ('great', 'focused', 'neutral', 'distracted'))`);
  await client.query(`ALTER TABLE sessions ADD COLUMN IF NOT EXISTS pulled_apps TEXT[] NOT NULL DEFAULT '{}'`);
  await client.query(`ALTER TABLE settings ADD COLUMN IF NOT EXISTS checkin_enabled BOOLEAN NOT NULL DEFAULT true`);
  await client.query(`ALTER TABLE tasks ADD COLUMN IF NOT EXISTS moved_count INTEGER NOT NULL DEFAULT 0`);
  // The brain has logged its own moves all along.
  await client.query(`
    UPDATE tasks t SET moved_count = m.n
    FROM (SELECT user_id, undo->>'task_id' AS task_id, count(*)::int AS n FROM brain_log
          WHERE kind = 'move' AND undone_at IS NULL AND undo->>'type' = 'task_due' GROUP BY 1, 2) m
    WHERE t.id::text = m.task_id AND t.user_id = m.user_id AND t.moved_count = 0`);
  await client.query(`
    CREATE TABLE IF NOT EXISTS day_checkins (
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      day     DATE NOT NULL,
      sleep   SMALLINT CHECK (sleep BETWEEN 1 AND 3),
      energy  SMALLINT CHECK (energy BETWEEN 1 AND 3),
      at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (user_id, day)
    )`);
}

export async function down(client) {
  await client.query(`DROP TABLE IF EXISTS day_checkins`);
  await client.query(`ALTER TABLE tasks DROP COLUMN IF EXISTS moved_count`);
  await client.query(`ALTER TABLE settings DROP COLUMN IF EXISTS checkin_enabled`);
  await client.query(`ALTER TABLE sessions DROP COLUMN IF EXISTS pulled_apps`);
  await client.query(`UPDATE sessions SET quality = 'focused' WHERE quality = 'great'`);
  await client.query(dropQualityCheck);
  await client.query(`ALTER TABLE sessions ADD CONSTRAINT sessions_quality_check CHECK (quality IN ('focused', 'neutral', 'distracted'))`);
}
