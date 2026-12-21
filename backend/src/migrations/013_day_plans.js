// Game Plan: the day's schedule built on the Today screen. One row per user
// per local day; `blocks` is the list of focus blocks (id, start, end, title,
// kind, task/tag, reason). A plan only sends notifications once it is
// "locked" (the person pressed "Lock and notify me").
//
// day_plan_notified makes every notification exactly-once: the cron tick
// claims (plan, block, kind) by inserting here before it sends, so two
// overlapping ticks can't both notify.
export const name = "day_plans";

export async function up(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS day_plans (
      id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      plan_date   DATE NOT NULL,
      blocks      JSONB NOT NULL DEFAULT '[]'::jsonb,
      locked_at   TIMESTAMPTZ,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
      UNIQUE (user_id, plan_date)
    )
  `);
  await client.query(`
    CREATE TABLE IF NOT EXISTS day_plan_notified (
      plan_id   UUID NOT NULL REFERENCES day_plans(id) ON DELETE CASCADE,
      block_id  TEXT NOT NULL,
      kind      TEXT NOT NULL CHECK (kind IN ('soon', 'start')),
      sent_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (plan_id, block_id, kind)
    )
  `);
}

export async function down(client) {
  await client.query(`DROP TABLE IF EXISTS day_plan_notified`);
  await client.query(`DROP TABLE IF EXISTS day_plans`);
}
