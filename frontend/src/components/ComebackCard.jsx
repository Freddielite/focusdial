const DAY_MS = 86400000;

/** Whole days without a session between the last one and today. */
export function quietDaysNow(history, now = new Date()) {
  const last = history.reduce((a, s) => (s.ended_at && new Date(s.ended_at) > a ? new Date(s.ended_at) : a), new Date(0));
  if (last.getTime() === 0) return 0;
  const day = (d) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY_MS;
  return Math.max(0, day(now) - day(last) - 1);
}

// Shown on Today after a few quiet days, where the come-back reminder lands
// (backend lib/comeback.js): start small, or add what the timer missed.
export default function ComebackCard({ days, onStart, onLog, busy = false }) {
  return (
    <section className="fd-card fd-comeback" aria-label="Pick it back up">
      <p className="fd-comeback__lead">
        Quiet for <em>{days} days</em>.
      </p>
      <p className="fd-comeback__body">Worked without the timer? Add it, so your odds and averages stay true. Or start small.</p>
      <div className="fd-comeback__actions">
        <button type="button" className="fd-btn fd-btn--start" onClick={onStart} disabled={busy}>
          {busy ? "Starting…" : "Start 25 minutes"}
        </button>
        <button type="button" className="fd-btn fd-btn--stop" onClick={onLog}>
          Add past work
        </button>
      </div>
    </section>
  );
}
