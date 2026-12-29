// What they told the brain about other days: "out tomorrow from 2 to 5", "never
// before 10 on Mondays" (lib/brainRules.js). One row per day or set of weekdays,
// so saying something new about the same days changes that row. Exactly one of
// `day` and `weekdays` (0 is Sunday) is set. `wish` holds times as minutes after
// midnight (frontend src/tellBrain.js toRule), so it fits any day.
export const name = "brain_rules";

export async function up(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS brain_rules (
      id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      day        DATE,
      weekdays   INTEGER[],
      wish       JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      CHECK ((day IS NULL) <> (weekdays IS NULL))
    )
  `);
  await client.query(`CREATE UNIQUE INDEX IF NOT EXISTS idx_brain_rules_day ON brain_rules (user_id, day) WHERE day IS NOT NULL`);
  await client.query(`CREATE UNIQUE INDEX IF NOT EXISTS idx_brain_rules_weekdays ON brain_rules (user_id, weekdays) WHERE weekdays IS NOT NULL`);
}

export async function down(client) {
  await client.query(`DROP TABLE IF EXISTS brain_rules`);
}
