import { AnimatePresence } from "framer-motion";
import Collapse from "./Collapse.jsx";
import FocusMark from "./FocusMark.jsx";
import NotificationBell from "./NotificationBell.jsx";

function shortDate(d) {
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

// The top of every tab: the brand bar (Today only) and the banners.
export default function PageTop({ id, user, userFirstName, notifications, onNavigate, offlineMode, pendingCount, waking, loaded, error, breakNote, onDismissBreak, streakAtRisk, streakDays }) {
  return (
    <>
      {/* The brand bar (logo, notifications, account) belongs to
          Today only - every other tab opens on its own editorial
          headline instead, per the redesign. Notifications that
          arrive elsewhere still toast; the bell is where they're
          collected. */}
      {id === "today" && (
        <header className="fd-header">
          <div className="fd-header__brand">
            <FocusMark size={30} strokeWidth={2.1} className="fd-header__mark" />
            FocusDial
          </div>
          <div className="fd-header__actions">
            <NotificationBell notifications={notifications} onNavigate={onNavigate} />
            <button
              type="button"
              className="fd-avatar"
              onClick={() => onNavigate("settings")}
              aria-label="Account and settings"
              title={user?.email || "Account"}
            >
              {(userFirstName || user?.email || "?").trim().charAt(0).toUpperCase()}
            </button>
          </div>
        </header>
      )}

      <AnimatePresence initial={false}>
        {offlineMode && (
          <Collapse className="fd-banner fd-banner--offline" role="status">
            You&apos;re offline, showing what&apos;s saved on this device.
            {pendingCount > 0
              ? ` ${pendingCount} change${pendingCount === 1 ? "" : "s"} will sync when you're back.`
              : " Sessions and tasks you add now will sync when you're back."}
          </Collapse>
        )}
        {!offlineMode && pendingCount > 0 && (
          <Collapse className="fd-banner" role="status">
            Syncing {pendingCount} change{pendingCount === 1 ? "" : "s"} made offline…
          </Collapse>
        )}
        {waking && !offlineMode && (
          <Collapse
            className="fd-banner"
          >
            {loaded ? "Updating…" : "Loading. Please wait, this can take a moment."}
          </Collapse>
        )}
        {!waking && !offlineMode && error && (
          <Collapse
            className="fd-banner fd-banner--error"
          >
            {error}
          </Collapse>
        )}
        {!waking && !error && breakNote && (
          <Collapse
            className="fd-banner fd-banner--welcome"
          >
            <span>
              {breakNote.ongoing
                ? `Welcome back! You've been away ${breakNote.days} days. `
                : `Welcome back! You were away ${breakNote.days} days (${shortDate(breakNote.from)} – ${shortDate(breakNote.to)}). `}
              Your stats skip that time, so averages pick up where you left off.
            </span>
            <span className="fd-banner__actions">
              <button type="button" className="fd-banner__btn" onClick={() => onDismissBreak(false)}>
                Got it
              </button>
              <button type="button" className="fd-banner__btn fd-banner__btn--quiet" onClick={() => onDismissBreak(true)}>
                Count it anyway
              </button>
            </span>
          </Collapse>
        )}
        {!waking && !error && streakAtRisk && (
          <Collapse
            className="fd-banner fd-banner--streak"
          >
            Your {streakDays}-day streak is at risk. Log a session before midnight to
            keep it going.
          </Collapse>
        )}
      </AnimatePresence>
    </>
  );
}
