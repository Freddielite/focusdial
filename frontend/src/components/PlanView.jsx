import { formatDuration } from "../format.js";
import BudgetsView from "./BudgetsView.jsx";
import RemindersView from "./RemindersView.jsx";
import WeekPlanCard from "./WeekPlanCard.jsx";

// "Plan": weekly time budgets and reminders on one screen - both answer
// "where should my hours go this week", and used to be two tabs.

function weekRangeLabel() {
  const today = new Date();
  const monday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - ((today.getDay() + 6) % 7));
  const sunday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 6);
  const fmt = (d) => `${d.toLocaleDateString(undefined, { weekday: "short" })} ${d.getDate()}`;
  return `This week · ${fmt(monday)} – ${fmt(sunday)}`;
}

function hoursText(h) {
  return formatDuration(Math.max(0, h) * 3600);
}

// The week-level version of the Deadlines overload card: every budget
// target still open plus the deadline work due this week, against what
// your usual pace fits into the days left. Only shown when it doesn't fit.
function WeekCommitmentCard({ c }) {
  const lowerBy = c.biggestBudget ? Math.min(c.biggestBudget.remainingHours, c.overByHours) : 0;
  return (
    <div className="fd-card fd-overload" role="status">
      <span className="fd-eyebrow fd-overload__eyebrow">This week is overbooked</span>
      <div className="fd-overload__compare">
        <div>
          <span className="fd-num fd-overload__big">{hoursText(c.committedHours)}</span>
          <span className="fd-overload__label">promised</span>
        </div>
        <span className="fd-overload__vs" aria-hidden="true">vs</span>
        <div>
          <span className="fd-num fd-overload__big fd-overload__big--dim">{hoursText(c.capacityHours)}</span>
          <span className="fd-overload__label">your pace fits</span>
        </div>
      </div>
      <p className="fd-overload__body">
        Budgets still need <strong>{hoursText(c.budgetHours)}</strong>
        {c.deadlineHours > 0 && (
          <>
            {" "}and deadlines due this week need <strong>{hoursText(c.deadlineHours)}</strong>
          </>
        )}
        , with {c.daysLeft < 1.5 ? "about a day" : `about ${Math.round(c.daysLeft)} days`} left. That&apos;s{" "}
        <strong>{hoursText(c.overByHours)}</strong> more than you usually manage.
      </p>
      <ul className="fd-overload__options">
        {c.biggestBudget && lowerBy >= 0.5 && c.biggestBudget.remainingHours >= c.overByHours && (
          <li>
            Ease “{c.biggestBudget.name}” to <strong>{hoursText(Math.max(0, c.biggestBudget.targetHours - lowerBy))}</strong> this week
          </li>
        )}
        {c.biggestBudget && c.biggestBudget.remainingHours < c.overByHours && (
          <li>
            Even pausing “{c.biggestBudget.name}” for the week leaves{" "}
            <strong>{hoursText(c.overByHours - c.biggestBudget.remainingHours)}</strong> too much. Move a deadline too
          </li>
        )}
        <li>Or plan for longer days until Sunday</li>
      </ul>
    </div>
  );
}

export default function PlanView({ budgets, budgetOdds = null, weekPlan = null, hasWeekPins = false, onMoveWork, onResetWeek, weekCommitment = null, reminders, tags, onDataChanged, onManageBudgets }) {
  return (
    <div className="fd-view fd-view--plan">
      <div className="fd-screen-head">
        <span className="fd-eyebrow">{weekRangeLabel()}</span>
        {onManageBudgets && (
          <button type="button" className="fd-ink-btn" onClick={onManageBudgets}>
            <span aria-hidden="true">+</span> Budget
          </button>
        )}
      </div>

      <h1 className="fd-display">
        Where your
        <br />
        <em>hours should go.</em>
      </h1>

      {weekCommitment?.overcommitted && <WeekCommitmentCard c={weekCommitment} />}

      {weekPlan && <WeekPlanCard plan={weekPlan} hasPins={hasWeekPins} onMove={onMoveWork} onReset={onResetWeek} />}

      <BudgetsView budgets={budgets} odds={budgetOdds} onManageBudgets={onManageBudgets} />

      <RemindersView reminders={reminders} tags={tags} onDataChanged={onDataChanged} />
    </div>
  );
}
