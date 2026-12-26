import { motion } from "framer-motion";
import { spring } from "../motion.js";
import { formatDuration } from "../format.js";
import { oddsLine, rangeText, whyText } from "../oddsText.js";

// Where today is heading: a range from past days that looked like this one at
// this hour (dayOdds.js), the chance of the goal, the week's budget, and why
// yesterday stood out. Hidden until there are two weeks of days to go by.
export default function TodayOdds({ odds, week = null, why = null }) {
  if (!odds) return null;
  const { done, goal } = odds;
  const met = goal > 0 && done >= goal;
  const range = rangeText(odds);
  const scale = Math.max(goal || 0, range.high, done, 30) * 1.08;
  const at = (m) => `${Math.min(100, (m / scale) * 100)}%`;
  const lines = [
    goal > 0 && {
      key: "goal",
      label: "Today's goal",
      text: met ? `Reached. ${formatDuration(goal * 60)} is done.` : oddsLine(odds, `of reaching ${formatDuration(goal * 60)}`),
    },
    week && {
      key: "week",
      label: `This week · ${week.name}`,
      text:
        week.actualSeconds >= week.targetSeconds
          ? `Reached ${formatDuration(week.targetSeconds)}.`
          : oddsLine(week, `of ${formatDuration(week.targetSeconds)} by Sunday night`),
    },
    why && { key: "why", label: "Yesterday", text: whyText(why) },
  ].filter(Boolean);
  return (
    <section className="fd-card fd-odds" aria-label="Where today is heading">
      <p className="fd-odds__range">
        Likely <em>{range.text}</em> today.
      </p>
      <div className="fd-odds__bar" aria-hidden="true">
        {!range.single && <span className="fd-odds__band" style={{ left: at(Math.max(0, range.low - scale * 0.03)), right: `calc(100% - ${at(range.high)})` }} />}
        <motion.span className="fd-odds__done" initial={false} animate={{ width: at(done) }} transition={spring.fill} />
        {goal > 0 && <span className="fd-odds__goal" style={{ left: at(goal) }} />}
      </div>
      <div className="fd-odds__scale">
        <span>{formatDuration(done * 60)} done</span>
        {goal > 0 && <span>Goal {formatDuration(goal * 60)}</span>}
      </div>
      {lines.length > 0 && (
        <ul className="fd-odds__lines">
          {lines.map((l) => (
            <li key={l.key}>
              <span>{l.label}</span>
              {l.text}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
