// "Plan your day" nudge: one push at the start of the person's active hours
// on a day they haven't built a Game Plan yet (checkPlanNudge in
// routes/cron.js). last_plan_nudge_date makes it once a day.
export const name = "plan_nudge";

export async function up(client) {
  await client.query(`ALTER TABLE settings ADD COLUMN IF NOT EXISTS automation_plan_nudge BOOLEAN NOT NULL DEFAULT true`);
  await client.query(`ALTER TABLE settings ADD COLUMN IF NOT EXISTS last_plan_nudge_date DATE`);
  // Anyone already on the Quiet notification level (none of the Balanced
  // extras on) stays on it: a new push shouldn't appear for them.
  await client.query(`
    UPDATE settings SET automation_plan_nudge = false
    WHERE NOT automation_streak AND NOT automation_weekly_digest AND NOT notify_budget_reached AND NOT automation_habit_nudge
  `);
}

export async function down(client) {
  await client.query(`ALTER TABLE settings DROP COLUMN IF EXISTS last_plan_nudge_date`);
  await client.query(`ALTER TABLE settings DROP COLUMN IF EXISTS automation_plan_nudge`);
}
