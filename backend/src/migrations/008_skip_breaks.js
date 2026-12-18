// Settings → "Skip breaks in stats". On by default: a run of 7+ days with
// nothing logged is treated as time away from the app, not as zero-focus
// days (see lib/breaks.js and frontend src/analytics.js).
export const name = "skip_breaks";

export async function up(client) {
  await client.query(`ALTER TABLE settings ADD COLUMN IF NOT EXISTS skip_breaks BOOLEAN NOT NULL DEFAULT true`);
}

export async function down(client) {
  await client.query(`ALTER TABLE settings DROP COLUMN IF EXISTS skip_breaks`);
}
