// One control for "how much should FocusDial ping me?", instead of
// asking people to reason about twelve separate switches. Each level is
// a preset over the existing per-alert settings (nothing new is stored);
// the individual switches stay below it for anyone who wants to tune,
// and the level reads "Custom" once they don't match a preset.
//
// Quiet keeps only alerts about things you'd be upset to miss. Balanced
// (the recommendation) adds a few that help without nagging. Everything
// is every alert the app has.

export const NOTIFICATION_LEVEL_KEYS = [
  "automation_reminders",
  "automation_deadline_pace",
  "automation_runaway_timer",
  "notify_deadline_completed",
  "automation_streak",
  "automation_weekly_digest",
  "notify_budget_reached",
  "automation_habit_nudge",
  "automation_comeback_nudge",
  "automation_risk_reminders",
  "automation_category_nudge",
  "automation_idle_nudge",
  "notify_session_completed",
];

const QUIET = new Set(["automation_reminders", "automation_deadline_pace", "automation_runaway_timer", "notify_deadline_completed"]);
const BALANCED = new Set([...QUIET, "automation_streak", "automation_weekly_digest", "notify_budget_reached", "automation_habit_nudge", "automation_comeback_nudge"]);

export const NOTIFICATION_LEVELS = [
  { id: "quiet", label: "Quiet", desc: "Only what you'd hate to miss: due reminders, deadlines slipping, a timer left running." },
  { id: "balanced", label: "Balanced", desc: "Recommended. Adds your streak, a weekly digest, goals reached and a nudge at your usual start time." },
  { id: "everything", label: "Everything", desc: "Every alert, including idle nudges, neglected categories and session confirmations." },
];

export function presetFor(levelId) {
  const on = levelId === "quiet" ? QUIET : levelId === "balanced" ? BALANCED : null;
  return Object.fromEntries(NOTIFICATION_LEVEL_KEYS.map((k) => [k, on ? on.has(k) : true]));
}

// Which preset the current settings match, or "custom". A missing key
// counts as on, the same default the Settings switches use.
export function currentLevel(settings) {
  for (const { id } of NOTIFICATION_LEVELS) {
    const preset = presetFor(id);
    if (NOTIFICATION_LEVEL_KEYS.every((k) => (settings?.[k] !== false) === preset[k])) return id;
  }
  return "custom";
}
