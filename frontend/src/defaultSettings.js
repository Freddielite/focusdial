// What the app assumes until your settings have loaded, or if loading them fails.
export const DEFAULT_SETTINGS = {
  push_enabled: true,
  automation_reminders: true,
  automation_deadline_pace: true,
  automation_streak: true,
  automation_runaway_timer: true,
  automation_weekly_digest: true,
  // Not previously in this fallback object even though the column has
  // existed for a while (used elsewhere via `settings.automation_google_sync`) -
  // left alone rather than "fixed" here, since that's a pre-existing gap
  // unrelated to this session's task and only matters if getSettings()
  // itself fails (the .catch below), which already falls back to
  // this whole object rather than a live server value in that case.
  // Off by default since migration 010 ("Balanced" level, see
  // notificationLevels.js); only used if loading settings fails.
  automation_category_nudge: false,
  automation_risk_reminders: false,
  automation_idle_nudge: false,
  automation_habit_nudge: true,
  automation_comeback_nudge: true,
  habit_nudge_tag_id: null,
  idle_nudge_minutes: 180,
  active_hours_start: 9,
  active_hours_end: 21,
  notify_session_completed: false,
  notify_deadline_completed: true,
  notify_budget_reached: true,
  rest_day_of_week: null,
  streak_recovery_grace_enabled: false,
  daily_focus_goal_seconds: null,
  weekly_digest_day_of_week: 0,
  weekly_digest_hour: 19,
  due_toast_interval_minutes: 60,
};
