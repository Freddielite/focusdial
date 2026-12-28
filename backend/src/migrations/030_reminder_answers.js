// What was tapped on a reminder (brain_events kind "answer", same key as the
// message it answers). A message with no answer row was ignored.
export const name = "reminder_answers";

const allow = (client, kinds) =>
  client.query(`ALTER TABLE brain_events ADD CONSTRAINT brain_events_kind_check CHECK (kind IN (${kinds}))`);

export async function up(client) {
  await client.query(`ALTER TABLE brain_events DROP CONSTRAINT IF EXISTS brain_events_kind_check`);
  await allow(client, `'block', 'message', 'next', 'answer'`);
}

export async function down(client) {
  await client.query(`DELETE FROM brain_events WHERE kind = 'answer'`);
  await client.query(`ALTER TABLE brain_events DROP CONSTRAINT IF EXISTS brain_events_kind_check`);
  await allow(client, `'block', 'message', 'next'`);
}
