// New accounts start on the "Balanced" notification level (see the
// frontend's notificationLevels.js) instead of every alert switched on.
// Only column defaults change: existing users keep exactly the settings
// they have. Changing a default is a catalog-only change; no rows are
// rewritten.
export const name = "balanced_notification_defaults";

const QUIETER = ["automation_category_nudge", "automation_risk_reminders", "automation_idle_nudge", "notify_session_completed"];

export async function up(client) {
  for (const col of QUIETER) {
    await client.query(`ALTER TABLE settings ALTER COLUMN ${col} SET DEFAULT false`);
  }
}

export async function down(client) {
  for (const col of QUIETER) {
    await client.query(`ALTER TABLE settings ALTER COLUMN ${col} SET DEFAULT true`);
  }
}
