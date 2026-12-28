// What people type at "Tell the brain", understood or not (brain_events kind
// "said"), so it can be taught what they really say.
export const name = "said";

const allow = (client, kinds) =>
  client.query(`ALTER TABLE brain_events ADD CONSTRAINT brain_events_kind_check CHECK (kind IN (${kinds}))`);

export async function up(client) {
  await client.query(`ALTER TABLE brain_events DROP CONSTRAINT IF EXISTS brain_events_kind_check`);
  await allow(client, `'block', 'message', 'next', 'answer', 'said'`);
}

export async function down(client) {
  await client.query(`DELETE FROM brain_events WHERE kind = 'said'`);
  await client.query(`ALTER TABLE brain_events DROP CONSTRAINT IF EXISTS brain_events_kind_check`);
  await allow(client, `'block', 'message', 'next', 'answer'`);
}
