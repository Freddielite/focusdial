// "A brain that checks itself": what the app expected of a session, saved as
// it started and never changed afterwards (see HANDOVER). Whether it was right
// is worked out when read, from the session itself, so rating or correcting a
// session later is always taken into account.
//
// - p_*:     the app's own prediction (0..1). focus = would feel focused,
//            finish = would run the planned length (null for open-ended ones).
// - usual_*: what always guessing the person's usual result said then.
// - *_kind:  which model made the prediction (lib/modelContest.js KINDS).
export const name = "session_predictions";

export async function up(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS session_predictions (
      session_id      UUID PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
      user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      made_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
      planned_minutes INTEGER,
      p_focus         REAL,
      usual_focus     REAL,
      focus_kind      TEXT,
      p_finish        REAL,
      usual_finish    REAL,
      finish_kind     TEXT
    )
  `);
  await client.query(`CREATE INDEX IF NOT EXISTS idx_session_predictions_user ON session_predictions (user_id, made_at DESC)`);
}

export async function down(client) {
  await client.query(`DROP TABLE IF EXISTS session_predictions`);
}
