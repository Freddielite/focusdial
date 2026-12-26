// Runs 013_day_plans again under a number nothing else has used.
//
// Applied migrations are remembered by number only. On the live database 013
// didn't take effect although the server started (Dec 26 2026: "column
// paused_at does not exist"), which is what happens when the number was
// already recorded. Everything in 013 is IF NOT EXISTS, so where it did run
// this changes nothing.
import { up as dayPlansUp } from "./013_day_plans.js";

export const name = "day_plans_repair";

export const up = dayPlansUp;

// 013's own down removes the table and columns.
export async function down() {}
