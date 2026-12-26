// The live database already had a day_plans table with other columns, from a
// change that isn't in this repo. 013 and 020 create the table only IF NOT
// EXISTS, so they left that one in place and every read or write of a saved
// plan failed ("column does not exist", 42703; found Dec 26 2026).
//
// Where the columns don't match, the old table is set aside under another name
// (nothing is deleted) and the right one is made. Elsewhere this does nothing.
import { up as dayPlansUp } from "./013_day_plans.js";

export const name = "day_plans_rebuild";

const NEEDED = ["user_id", "day", "blocks", "planned_at", "pins", "updated_at"];

export async function up(client) {
  const { rows } = await client.query(
    `SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'day_plans'`
  );
  const have = new Set(rows.map((r) => r.column_name));
  if (rows.length > 0 && NEEDED.some((c) => !have.has(c))) {
    await client.query(`ALTER TABLE day_plans RENAME TO day_plans_before_023`);
  }
  await dayPlansUp(client);
}

// Nothing to undo: 013's down removes the table.
export async function down() {}
