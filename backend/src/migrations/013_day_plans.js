// Day plans, and pausing or extending a running session (see HANDOVER "Plans
// that look back").
//
// - day_plans: one row per person per local day.
//     blocks: the plan as it stood when the day was planned, so the evening
//       review and the learned plan size can compare it with what happened.
//       The live plan is still worked out in the browser and never stored.
//     pins: work moved by hand on the Plan tab's week view, as
//       { "deadline:<id>" | "budget:<id>": minutes on this day }.
// - sessions.extended_minutes: minutes added with "+10 min", already
//   included in planned_minutes. Kept apart so finishing the length you
//   first planned still counts as finishing.
// - sessions.paused_at / paused_left: set when a session was ended by Pause.
//   A pause is an ended session (so no break time is ever counted as
//   focus); these two say it can be resumed, and with how many minutes
//   (null = open-ended).
//
// Constant defaults: metadata-only in Postgres, no table rewrite.
export const name = "day_plans";

export async function up(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS day_plans (
      user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      day        DATE NOT NULL,
      blocks     JSONB NOT NULL DEFAULT '[]'::jsonb,
      planned_at TIMESTAMPTZ,
      pins       JSONB NOT NULL DEFAULT '{}'::jsonb,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (user_id, day)
    )
  `);
  await client.query(`ALTER TABLE sessions ADD COLUMN IF NOT EXISTS extended_minutes INTEGER NOT NULL DEFAULT 0`);
  await client.query(`ALTER TABLE sessions ADD COLUMN IF NOT EXISTS paused_at TIMESTAMPTZ`);
  await client.query(`ALTER TABLE sessions ADD COLUMN IF NOT EXISTS paused_left INTEGER`);
}

export async function down(client) {
  await client.query(`ALTER TABLE sessions DROP COLUMN IF EXISTS paused_left`);
  await client.query(`ALTER TABLE sessions DROP COLUMN IF EXISTS paused_at`);
  await client.query(`ALTER TABLE sessions DROP COLUMN IF EXISTS extended_minutes`);
  await client.query(`DROP TABLE IF EXISTS day_plans`);
}
