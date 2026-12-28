// Phones whose app can show buttons on reminders and set reminders by itself
// (HANDOVER "Reminders on the phone"). An older app shows only ordinary
// notifications, so it must keep getting those.
export const name = "phone_actions";

export async function up(client) {
  await client.query(`ALTER TABLE native_push_tokens ADD COLUMN IF NOT EXISTS actions BOOLEAN NOT NULL DEFAULT false`);
}

export async function down(client) {
  await client.query(`ALTER TABLE native_push_tokens DROP COLUMN IF EXISTS actions`);
}
