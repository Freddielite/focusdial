import { motion } from "framer-motion";
import { spring } from "../motion.js";
import { formatDuration } from "../format.js";

// "What this moved", on the wrap-up screen: each deadline, budget and goal
// the session counted toward, with the bar growing from where it was to
// where it is (sessionImpact.js).
export default function SessionImpact({ rows, color = "var(--orange)" }) {
  if (!rows || rows.length === 0) return null;
  return (
    <div className="fd-impact" role="group" aria-label="What this session moved">
      {rows.map((r, i) => {
        const pct = (v) => `${Math.min(1, Math.max(0, v / r.total)) * 100}%`;
        return (
          <div key={r.key} className="fd-impact__row">
            <div className="fd-impact__head">
              <span className="fd-impact__label">{r.label}</span>
              <span className="fd-impact__nums">
                {formatDuration(r.before)} → <strong>{formatDuration(r.after)}</strong> of {formatDuration(r.total)}
              </span>
            </div>
            <div className="fd-impact__line">
              <div className="fd-impact__track" aria-hidden="true">
                <motion.span
                  className="fd-impact__gain"
                  style={{ background: color }}
                  initial={{ width: pct(r.before) }}
                  animate={{ width: pct(r.after) }}
                  transition={{ ...spring.fill, delay: 0.35 + i * 0.15 }}
                />
                <span className="fd-impact__before" style={{ width: pct(r.before) }} />
              </div>
              {r.note && (
                <motion.span
                  className="fd-impact__note"
                  initial={{ opacity: 0, scale: 0.7 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={{ ...spring.bouncy, delay: 0.9 + i * 0.15 }}
                >
                  {r.note}
                </motion.span>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
