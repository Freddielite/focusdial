// What one session changed: the same deadline and budget maths the rest of
// the app uses (analytics.js), run once without the session and once with
// it. Shown after Stop & save, so an hour of work visibly moves something.
// Pure. Tests: test/session-impact.test.js.

import { computeBudgetProgress, computeDeadlineProgress } from "./analytics.js";

export const IMPACT_MIN_SECONDS = 60;
const MAX_DEADLINES = 2;
const STATUS_LABEL = { overdue: "Overdue", behind: "Behind", tight: "Tight", onTrack: "On track", ahead: "Ahead", unknown: null, done: "Done" };
const RANK = { overdue: 0, behind: 1, tight: 2, onTrack: 3, ahead: 4, done: 5 };

/**
 * @param session  the session being saved ({ tag_id, started_at, ... })
 * @param history  finished sessions, not including this one
 * @returns rows [{ key, kind, label, before, after, total (seconds), note }]
 *   `note` is set only when something tipped over ("Tight to On track").
 */
export function computeSessionImpact({
  session,
  endedAtMs,
  history = [],
  deadlines = [],
  budgets = [],
  avgDailyFocusSeconds = 0,
  paceOptions = {},
  todayBeforeSeconds = 0,
  dailyGoalSeconds = null,
}) {
  const seconds = (endedAtMs - new Date(session.started_at).getTime()) / 1000;
  if (!(seconds >= IMPACT_MIN_SECONDS)) return [];
  const without = history.filter((s) => s.id == null || s.id !== session.id);
  const withIt = [...without, { ...session, ended_at: new Date(endedAtMs).toISOString() }];
  const rows = [];

  if (session.tag_id) {
    const open = deadlines.filter((d) => d.tag_id === session.tag_id && d.status !== "done" && d.status !== "archived");
    if (open.length) {
      const run = (s) => new Map(computeDeadlineProgress(deadlines, s, avgDailyFocusSeconds, paceOptions).map((d) => [d.id, d]));
      const a = run(without);
      const b = run(withIt);
      const moved = open
        .map((d) => ({ before: a.get(d.id), after: b.get(d.id) }))
        .filter((x) => x.after.completedHours > x.before.completedHours && Number(x.after.estimated_hours) > 0)
        .sort((x, y) => x.after.dueAt - y.after.dueAt)
        .slice(0, MAX_DEADLINES);
      for (const { before, after } of moved) {
        const finished = after.remainingHours <= 0 && before.remainingHours > 0;
        const better = (RANK[after.status] ?? -1) > (RANK[before.status] ?? 99);
        rows.push({
          key: `deadline-${after.id}`,
          kind: "deadline",
          label: after.title,
          before: before.completedHours * 3600,
          after: after.completedHours * 3600,
          total: Number(after.estimated_hours) * 3600,
          note: finished ? "All the time is in" : better && STATUS_LABEL[before.status] ? `${STATUS_LABEL[before.status]} → ${STATUS_LABEL[after.status]}` : null,
        });
      }
    }
    const mine = budgets.filter((b) => (b.tags || []).some((t) => t.id === session.tag_id));
    if (mine.length) {
      const [before] = computeBudgetProgress(mine, without);
      const [after] = computeBudgetProgress(mine, withIt);
      if (after.targetSeconds > 0 && after.actualSeconds > before.actualSeconds) {
        rows.push({
          key: `budget-${after.id}`,
          kind: "budget",
          label: `${after.name} this week`,
          before: before.actualSeconds,
          after: after.actualSeconds,
          total: after.targetSeconds,
          note: before.pct < 1 && after.pct >= 1 ? "Target reached" : null,
        });
      }
    }
  }
  if (dailyGoalSeconds > 0) {
    const after = todayBeforeSeconds + seconds;
    rows.push({
      key: "goal",
      kind: "goal",
      label: "Today's goal",
      before: todayBeforeSeconds,
      after,
      total: dailyGoalSeconds,
      note: todayBeforeSeconds < dailyGoalSeconds && after >= dailyGoalSeconds ? "Goal met" : null,
    });
  }
  return rows;
}
