// The come-back reminder (lib/comeback.js, routes/cron.js checkComeback): a
// push after a few quiet days, then less and less often, then none.
//
// It shares habit_nudges with "your usual times", so the two never stack and
// each can see what the other sent. Off for anyone who turned those off.
export const name = "comeback_nudge";

export async function up(client) {
  await client.query(`ALTER TABLE settings ADD COLUMN IF NOT EXISTS automation_comeback_nudge BOOLEAN NOT NULL DEFAULT true`);
  await client.query(`UPDATE settings SET automation_comeback_nudge = false WHERE automation_habit_nudge = false`);
  await client.query(`ALTER TABLE habit_nudges DROP CONSTRAINT IF EXISTS habit_nudges_kind_check`);
  await client.query(`ALTER TABLE habit_nudges ADD CONSTRAINT habit_nudges_kind_check CHECK (kind IN ('start', 'catchup', 'comeback'))`);
}

export async function down(client) {
  await client.query(`DELETE FROM habit_nudges WHERE kind = 'comeback'`);
  await client.query(`ALTER TABLE habit_nudges DROP CONSTRAINT IF EXISTS habit_nudges_kind_check`);
  await client.query(`ALTER TABLE habit_nudges ADD CONSTRAINT habit_nudges_kind_check CHECK (kind IN ('start', 'catchup'))`);
  await client.query(`ALTER TABLE settings DROP COLUMN IF EXISTS automation_comeback_nudge`);
}
