import BudgetsView from "./BudgetsView.jsx";
import RemindersView from "./RemindersView.jsx";

// "Plan": weekly time budgets and reminders on one screen - both answer
// "where should my hours go this week", and used to be two tabs.

function weekRangeLabel() {
  const today = new Date();
  const monday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - ((today.getDay() + 6) % 7));
  const sunday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 6);
  const fmt = (d) => `${d.toLocaleDateString(undefined, { weekday: "short" })} ${d.getDate()}`;
  return `This week · ${fmt(monday)} – ${fmt(sunday)}`;
}

export default function PlanView({ budgets, reminders, tags, onDataChanged, onManageBudgets }) {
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

      <BudgetsView budgets={budgets} onManageBudgets={onManageBudgets} />

      <RemindersView reminders={reminders} tags={tags} onDataChanged={onDataChanged} />
    </div>
  );
}
