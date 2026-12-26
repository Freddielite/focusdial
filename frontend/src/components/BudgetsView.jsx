import { motion, AnimatePresence } from "framer-motion";
import { spring } from "../motion.js";
import { formatDuration } from "../format.js";
import { oddsLine } from "../oddsText.js";

// Weekly time budgets as dark cards: a ring for progress against the
// week's target, a plain-language read of what's needed for the rest of
// the week, and one bar per weekday (days still to come are dashed).
// Budgets themselves are created and edited in Settings; this is the
// read-only progress view (see HANDOVER.md, "Budgets tab").

const DAY_LETTERS = ["M", "T", "W", "T", "F", "S", "S"];
const RING_R = 64;
const RING_C = 2 * Math.PI * RING_R;

function statusFor(b) {
  if (b.pct >= 1) return { label: "Goal met", tone: "good" };
  // Same "am I on pace" comparison the per-day number already implies:
  // the share of the target done vs. the share of the week gone.
  const weekGone = Math.min(1, Math.max(0, 1 - b.hoursLeftInWeek / (7 * 24)));
  if (b.pct + 0.05 >= weekGone) return { label: "On track", tone: "ok" };
  return { label: "Behind", tone: "risk" };
}

function TagIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M20.59 13.41 11 3.83A2 2 0 0 0 9.59 3.24L4 3a1 1 0 0 0-1 1l.24 5.59a2 2 0 0 0 .59 1.41l9.58 9.59a2 2 0 0 0 2.83 0l4.35-4.35a2 2 0 0 0 0-2.83Z" />
      <circle cx="7.5" cy="7.5" r="1.3" fill="currentColor" stroke="none" />
    </svg>
  );
}

function Ring({ pct }) {
  const p = Math.min(1, Math.max(0, pct));
  const angle = (p * 360 - 90) * (Math.PI / 180);
  return (
    <svg className="fd-budget-ring__svg" viewBox="0 0 160 160" aria-hidden="true">
      <circle cx="80" cy="80" r={RING_R} className="fd-budget-ring__track" />
      <circle cx="80" cy="80" r={RING_R} className="fd-budget-ring__ticks" />
      {p > 0 && (
        <motion.circle
          cx="80"
          cy="80"
          r={RING_R}
          className="fd-budget-ring__fill"
          strokeDasharray={RING_C}
          initial={{ strokeDashoffset: RING_C }}
          animate={{ strokeDashoffset: RING_C * (1 - p) }}
          transition={spring.fill}
          transform="rotate(-90 80 80)"
        />
      )}
      <circle cx={80 + RING_R * Math.cos(angle)} cy={80 + RING_R * Math.sin(angle)} r="9" className="fd-budget-ring__dot" />
    </svg>
  );
}

export default function BudgetsView({ budgets, odds = null, onManageBudgets }) {
  const todayIdx = (new Date().getDay() + 6) % 7;

  if (budgets.length === 0) {
    return (
      <div className="fd-dark-card fd-budget-empty">
        <p>No weekly budgets yet. A budget sets a weekly target for one or more tags, like 15h of Deep Work.</p>
        {onManageBudgets && (
          <button type="button" className="fd-cream-btn" onClick={onManageBudgets}>
            Create a budget
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="fd-budget-grid">
      <AnimatePresence initial={false}>
        {budgets.map((b) => {
          const status = statusFor(b);
          const days = b.dayTotals || [0, 0, 0, 0, 0, 0, 0];
          const scale = Math.max(b.targetSeconds / 7, ...days, 1);
          const tags = b.tags || [];
          return (
            <motion.section
              key={b.id}
              layout
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.97 }}
              transition={spring.smooth}
              className="fd-dark-card fd-budget-card"
              style={{ "--budget-color": b.color || "var(--orange)" }}
            >
              <div className="fd-budget-card__top">
                <div className="fd-budget-ring">
                  <Ring pct={b.pct} />
                  <div className="fd-budget-ring__center">
                    <span className="fd-budget-ring__value">{formatDuration(b.actualSeconds)}</span>
                    <span className="fd-budget-ring__of">of {formatDuration(b.targetSeconds)}</span>
                  </div>
                </div>
                <div className="fd-budget-card__info">
                  <span className={`fd-status-pill fd-status-pill--solid-${status.tone}`}>{status.label}</span>
                  <h2 className="fd-budget-card__name">{b.name}</h2>
                  <p className="fd-budget-card__need">
                    {b.remainingSeconds <= 0 ? (
                      <>
                        Done for the week
                        {b.actualSeconds > b.targetSeconds && <>, {formatDuration(b.actualSeconds - b.targetSeconds)} over</>}.
                      </>
                    ) : b.hoursLeftInWeek < 24 ? (
                      <>
                        Needs <strong>{formatDuration(b.remainingSeconds)}</strong> today to hit it.
                      </>
                    ) : (
                      <>
                        Needs <strong>{formatDuration(b.secondsPerDayNeeded)} a day</strong> for the rest of the week.
                      </>
                    )}
                  </p>
                  {b.remainingSeconds > 0 && odds?.get(b.id) && <p className="fd-budget-card__odds">{oddsLine(odds.get(b.id), "of getting there")}</p>}
                </div>
              </div>

              <div className="fd-budget-days" role="img" aria-label="Time logged each day this week">
                {days.map((secs, i) => {
                  const future = i > todayIdx;
                  return (
                    <div key={i} className="fd-budget-days__col">
                      <div className="fd-budget-days__slot">
                        {future ? (
                          <div className="fd-budget-days__future" />
                        ) : (
                          <motion.div
                            className={`fd-budget-days__bar ${i === todayIdx ? "fd-budget-days__bar--today" : ""}`}
                            initial={{ height: "0%" }}
                            animate={{ height: `${Math.min(1, secs / scale) * 100}%` }}
                            transition={spring.fill}
                            title={formatDuration(secs)}
                          />
                        )}
                      </div>
                      <span className={`fd-budget-days__letter ${i === todayIdx ? "fd-budget-days__letter--today" : ""}`}>
                        {DAY_LETTERS[i]}
                      </span>
                    </div>
                  );
                })}
              </div>

              {tags.length === 0 ? (
                <div className="fd-budget-card__notice">
                  <span className="fd-budget-card__notice-icon">
                    <TagIcon />
                  </span>
                  <span>No tags count toward this yet.</span>
                  {onManageBudgets && (
                    <button type="button" className="fd-cream-btn" onClick={onManageBudgets}>
                      Link tags
                    </button>
                  )}
                </div>
              ) : (
                <div className="fd-budget-card__tags">
                  {tags.map((t) => (
                    <span key={t.id} className="fd-chip fd-chip--static">
                      <span className="fd-tag-dot" style={{ background: t.color }} />
                      {t.name}
                    </span>
                  ))}
                </div>
              )}
            </motion.section>
          );
        })}
      </AnimatePresence>
    </div>
  );
}
