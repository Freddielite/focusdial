import { useMemo, useState } from "react";
import { startSession } from "../offline.js";
import { useDeviceName } from "../hooks/useDeviceName.js";
import { formatDuration } from "../format.js";
import { buildDayPlan } from "../dayPlan.js";
import { reviewDay } from "../dayReview.js";
import DayReview from "./DayReview.jsx";
import Sheet from "./Sheet.jsx";

function formatTime(iso) {
  return new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

// The one guided touchpoint at each end of the day - as opposed to
// everything else on Today (PriorityCard, OpenSlotsCard, insight cards),
// which are all always-visible and ambient. This is shown once per
// local day (see useDailyRitual.js) automatically, and can also be
// reopened manually from TodayView's "Plan my day"/"Reflect on today"
// links. Same component for both `mode`s since the shell (greeting,
// dismiss) is identical - only the body differs.
export default function DailyPlanModal({
  mode, // 'morning' | 'evening'
  displayName,
  onClose,
  dailyGoalSeconds,
  todaySeconds,
  todaySessions,
  googleConnected,
  busyBlocks,
  planInputs,
  ranked,
  onSessionStarted,
  savedPlan = null,
  openTasks = [],
  tags = [],
  onConfirmPlan,
  onDataChanged,
}) {
  const [deviceName] = useDeviceName();
  const [startingId, setStartingId] = useState(null);
  const [error, setError] = useState("");

  // The same plan the day dial draws (dayPlan.js), with real times.
  const plan = useMemo(() => buildDayPlan({ ...planInputs, ranked: ranked || [] }), [planInputs, ranked]);
  const picks = plan.blocks;
  // Frozen when the sheet opens, so carrying a task over doesn't rewrite the
  // row it was on.
  const [openAtStart] = useState(openTasks);
  const review = useMemo(
    () => reviewDay({ blocks: savedPlan?.blocks || [], sessions: todaySessions || [], openTasks: openAtStart, now: new Date() }),
    [savedPlan, todaySessions, openAtStart]
  );

  const todayQuality = useMemo(() => {
    const counts = { focused: 0, neutral: 0, distracted: 0 };
    for (const s of todaySessions || []) {
      if (s.quality && counts[s.quality] != null) counts[s.quality] += 1;
    }
    return counts;
  }, [todaySessions]);

  async function handleStart(entry) {
    setError("");
    setStartingId(entry.id);
    try {
      await startSession(entry.tagId, null, entry.taskId, deviceName, entry.startMinutes);
      window.dispatchEvent(new Event("fd-session-started-elsewhere"));
      onSessionStarted?.();
      onClose();
    } catch (err) {
      setError(err.message || "Could not start a session for this task.");
    } finally {
      setStartingId(null);
    }
  }

  const greetingName = displayName ? `, ${displayName}` : "";

  return (
    <Sheet onClose={onClose} className="fd-confirm-panel fd-daily-plan-modal">
        <div className="fd-panel__label">
          {mode === "morning" ? `${new Date().getHours() < 12 ? "Good morning" : "Good afternoon"}${greetingName}` : `How did today go${greetingName}?`}
        </div>

        {mode === "morning" ? (
          <>
            {googleConnected && (
              <div className="fd-daily-plan-modal__section">
                <div className="fd-daily-plan-modal__section-title">On your calendar today</div>
                {busyBlocks.length === 0 ? (
                  <div className="fd-empty">Nothing on your calendar - the day's wide open.</div>
                ) : (
                  <div className="fd-daily-plan-modal__events">
                    {busyBlocks.map((b, i) => (
                      <div key={i} className="fd-daily-plan-modal__event">
                        <span className="fd-daily-plan-modal__event-time">
                          {formatTime(b.start)}-{formatTime(b.end)}
                        </span>
                        <span className="fd-daily-plan-modal__event-title">{b.title}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {dailyGoalSeconds > 0 && (
              <div className="fd-daily-plan-modal__section">
                <div className="fd-daily-plan-modal__section-title">Today's goal</div>
                <div className="fd-confirm-body">
                  {formatDuration(todaySeconds)} logged so far, toward {formatDuration(dailyGoalSeconds)}.
                </div>
              </div>
            )}

            {picks.length > 0 && (
              <div className="fd-daily-plan-modal__section">
                <div className="fd-daily-plan-modal__section-title">A plan for today</div>
                {error && <div className="fd-inline-error">{error}</div>}
                <div className="fd-daily-plan-modal__events">
                  {picks.map((entry) => (
                    <div key={entry.id} className="fd-daily-plan-modal__event">
                      <span className="fd-daily-plan-modal__event-time">{formatTime(entry.start)}</span>
                      <span className="fd-daily-plan-modal__event-title">
                        {entry.title} ({entry.minutes}m)
                      </span>
                      <button
                        type="button"
                        className="fd-link-btn"
                        onClick={() => handleStart(entry)}
                        disabled={startingId != null}
                      >
                        {startingId === entry.id ? "Starting…" : "Start"}
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        ) : (
          <>
            <DayReview
              review={review}
              blocks={savedPlan?.blocks || []}
              sessions={todaySessions || []}
              tags={tags}
              todaySeconds={todaySeconds}
              dailyGoalSeconds={dailyGoalSeconds}
              now={new Date()}
              onDataChanged={onDataChanged}
            />
            <div className="fd-daily-plan-modal__section">
              {(todayQuality.focused || todayQuality.neutral || todayQuality.distracted) > 0 && (
                <div className="fd-confirm-body">
                  {todayQuality.focused} focused · {todayQuality.neutral} neutral · {todayQuality.distracted}{" "}
                  distracted
                </div>
              )}
            </div>
          </>
        )}

        <div className="fd-confirm-actions">
          <button
            type="button"
            className="fd-btn fd-btn--start"
            onClick={() => {
              if (mode === "morning") onConfirmPlan?.(picks);
              onClose();
            }}
          >
            {mode === "morning" ? "Let's go" : "Done"}
          </button>
        </div>
      </Sheet>
  );
}
