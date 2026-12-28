import { ACCENTS } from "../hooks/useAccent.js";
import AccountSecurity from "./AccountSecurity.jsx";
import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { spring } from "../motion.js";
import TagManager from "./TagManager.jsx";
import BudgetManager from "./BudgetManager.jsx";
import ThemeToggle from "./ThemeToggle.jsx";
import Dropdown from "./Dropdown.jsx";
import { resetData, sessionsExportUrl, getGoogleAuthStatus, googleAuthStartUrl, disconnectGoogleAccount, updateProfile, accountExportUrl, getHabitPeaks, startGoogleCalendarLinkForApp } from "../api.js";
import { isNativeApp, onDeepLink, openInSystemBrowser } from "../native.js";
import { isPushSupported, getPushStatus, enablePush, disablePush } from "../push.js";
import { useDeviceName } from "../hooks/useDeviceName.js";
import { useToast } from "./Toast.jsx";
import { formatDuration, formatHour } from "../format.js";
import { NOTIFICATION_LEVELS, presetFor, currentLevel } from "../notificationLevels.js";
import FocusModeSetting from "./FocusModeSetting.jsx";
import DistractionSetting from "./DistractionSetting.jsx";
import PhoneSettings from "./PhoneSettings.jsx";
import Collapse from "./Collapse.jsx";

const THEME_LABEL = { system: "Auto", light: "Light", dark: "Dark" };

// Reusable pill switch. Controlled - the parent owns the value so a
// single settings object stays the source of truth for both this screen
// and the notification logic in App.
function Toggle({ checked, onChange, disabled, label }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      className={`fd-switch ${checked ? "fd-switch--on" : ""}`}
      onClick={() => onChange(!checked)}
    >
      <span className="fd-switch__knob" />
    </button>
  );
}

function Row({ title, desc, muted, children }) {
  return (
    <div className={`fd-set-row ${muted ? "fd-set-row--muted" : ""}`}>
      <div className="fd-set-row__text">
        <div className="fd-set-row__title">{title}</div>
        {desc && <div className="fd-set-row__desc">{desc}</div>}
      </div>
      <div className="fd-set-row__control">{children}</div>
    </div>
  );
}

// Presets for how often a still-due reminder/deadline toast repeats
// (see the repeating-toast effect in App.jsx). A dropdown rather than a
// free-typed number, same reasoning as the digest timing pickers below:
// nothing here needs a value in between these, and it can update on
// every change instead of needing a commit-on-blur buffer.
const DUE_TOAST_INTERVAL_OPTIONS = [
  { value: 15, label: "Every 15 minutes" },
  { value: 30, label: "Every 30 minutes" },
  { value: 60, label: "Every hour" },
  { value: 120, label: "Every 2 hours" },
  { value: 240, label: "Every 4 hours" },
  { value: 480, label: "Every 8 hours" },
  { value: 1440, label: "Once a day" },
];

// A single "aim for N hours today" number, separate from weekly Budgets
// (tag-scoped, week-long) -- this is unscoped and shown on the Today
// tab's hero card (see HeroCard.jsx). Local `hours` state buffers the
// text input while typing (committed on blur, not on every keystroke,
// same reasoning as any other free-typed numeric field) -- everything
// else in Settings is a toggle/dropdown that can update on every change
// without that concern.
function DailyGoalRow({ settings, onUpdateSetting }) {
  const enabled = settings?.daily_focus_goal_seconds != null;
  const [hours, setHours] = useState(enabled ? settings.daily_focus_goal_seconds / 3600 : 4);

  useEffect(() => {
    if (settings?.daily_focus_goal_seconds != null) setHours(settings.daily_focus_goal_seconds / 3600);
  }, [settings?.daily_focus_goal_seconds]);

  function commit(value) {
    const n = Number(value);
    if (!n || n <= 0) return;
    onUpdateSetting("daily_focus_goal_seconds", Math.round(n * 3600));
  }

  function handleToggle(v) {
    onUpdateSetting("daily_focus_goal_seconds", v ? Math.round((Number(hours) || 4) * 3600) : null);
  }

  return (
    <Row title="Daily focus goal" desc="A simple daily target on the Today tab, separate from weekly Budgets.">
      <div className="fd-daily-goal-row">
        <Toggle checked={enabled} onChange={handleToggle} label="Daily focus goal" />
        {enabled && (
          <>
            <input
              type="number"
              min="0.5"
              step="0.5"
              value={hours}
              onChange={(e) => setHours(e.target.value)}
              onBlur={(e) => commit(e.target.value)}
              className="fd-daily-goal-input"
            />
            <span className="fd-daily-goal-suffix">h/day</span>
          </>
        )}
      </div>
    </Row>
  );
}

// Purely local label (see hooks/useDeviceName.js) - this row doesn't
// touch the backend at all, it just lets someone override the guessed
// "Chrome on Mac"-style default with something more personal ("Work
// laptop"), so the multi-device conflict banner reads as something
// recognizable instead of a browser/OS guess. Same local-buffer-then-
// commit-on-blur shape as DailyGoalRow above, for the same reason: this
// is free text, not a value that should PATCH on every keystroke.
function DeviceNameRow({ deviceName, onDeviceNameChange }) {
  const [value, setValue] = useState(deviceName);

  useEffect(() => {
    setValue(deviceName);
  }, [deviceName]);

  function commit() {
    if (value.trim() && value.trim() !== deviceName) onDeviceNameChange(value);
    else setValue(deviceName);
  }

  return (
    <Row title="This device" desc="Shown to you if two devices ever try to run a timer at once.">
      <input
        type="text"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
        maxLength={40}
        className="fd-device-name-input"
      />
    </Row>
  );
}

const AUTOMATION_ROWS = [
  { key: "automation_reminders", title: "Reminders", desc: "Ping me when a reminder is due, even if the app is closed." },
  { key: "automation_deadline_pace", title: "Deadline pace changes", desc: "Warn me when a deadline slips to tight, behind, or overdue." },
  { key: "automation_risk_reminders", title: "Auto-create risk reminders", desc: "When a deadline goes behind/overdue or a budget falls behind late in the week, add a real reminder for it (not just a notification)." },
  { key: "automation_streak", title: "Streak at risk", desc: "Nudge me in the evening if I haven't logged a session yet." },
  { key: "automation_runaway_timer", title: "Runaway timer", desc: "Warn me if a running session goes past 4 hours, probably forgot to stop it." },
  { key: "automation_weekly_digest", title: "Weekly digest", desc: "Total hours logged and your best day, in one push. Timing is configurable below." },
  { key: "automation_category_nudge", title: "Category neglect nudge", desc: "Let me know when a category's gone quiet compared to its usual share of my time." },
];

const IDLE_NUDGE_OPTIONS = [
  { value: 60, label: "1 hour" },
  { value: 90, label: "1½ hours" },
  { value: 120, label: "2 hours" },
  { value: 180, label: "3 hours" },
  { value: 240, label: "4 hours" },
  { value: 360, label: "6 hours" },
];

const EVENT_ROWS = [
  { key: "notify_session_completed", title: "Session completed", desc: "Confirm when a focus session is logged." },
  { key: "notify_deadline_completed", title: "Deadline completed", desc: "Celebrate when a deadline reaches 100%." },
  { key: "notify_budget_reached", title: "Budget goal reached", desc: "Let me know when a weekly time budget hits its target." },
];

// Device push: browser permission + subscription for THIS device. This
// is separate from the master mute below - you subscribe once here, then
// the toggles decide what actually comes through.
function DevicePush({ onChange }) {
  const [status, setStatus] = useState("checking");
  const [error, setError] = useState(null);
  const toast = useToast();

  useEffect(() => {
    if (!isPushSupported()) return setStatus("unsupported");
    getPushStatus().then(setStatus);
  }, []);

  async function enable() {
    setError(null);
    try {
      await enablePush();
      setStatus("subscribed");
      onChange?.();
      toast({ title: "Push enabled", body: "This device will receive notifications.", tone: "success" });
    } catch (err) {
      setError(err.message);
    }
  }

  async function disable() {
    setError(null);
    try {
      await disablePush();
    } catch {
      // The server call failed (offline, session gone), but this device
      // has stopped receiving either way - same as before.
    }
    setStatus("not-subscribed");
    onChange?.();
    toast({ title: "Push disabled on this device", tone: "default" });
  }

  if (status === "unsupported") {
    return (
      <div className="fd-pace-note">
        {isNativeApp()
          ? "This version of the app can't get notifications yet. Update the FocusDial app to turn them on. Until then, alerts only show while the app is open."
          : "Push notifications aren't supported in this browser."}
      </div>
    );
  }
  if (status === "denied") {
    return (
      <div className="fd-pace-note">
        {isNativeApp()
          ? "Notifications are turned off for FocusDial. Turn them on in your phone's Settings → Apps → FocusDial → Notifications, then come back here."
          : "Notifications are blocked for this site. Turn them back on in your browser's site settings to receive push."}
      </div>
    );
  }

  return (
    <Row
      title="Push on this device"
      desc={
        isNativeApp()
          ? status === "subscribed"
            ? "This phone gets notifications, even when the app is closed."
            : "Get reminders and alerts on this phone, even when the app is closed."
          : status === "subscribed"
            ? "This browser is set up to receive push notifications."
            : "Allow this browser to receive push notifications when the app is closed."
      }
    >
      {status === "subscribed" ? (
        <button className="fd-btn fd-btn--stop fd-btn--sm" onClick={disable}>Turn off</button>
      ) : (
        <button className="fd-btn fd-btn--start fd-btn--sm" onClick={enable}>Enable</button>
      )}
      {error && <div className="fd-inline-error">{error}</div>}
    </Row>
  );
}

function ExportSection() {
  const [format, setFormat] = useState("csv");

  return (
    <div className="fd-export-group">
      <div className="fd-export">
        <div className="fd-trend-toggle">
          <button
            type="button"
            className={`fd-trend-toggle__btn ${format === "csv" ? "fd-trend-toggle__btn--active" : ""}`}
            onClick={() => setFormat("csv")}
          >
            CSV
          </button>
          <button
            type="button"
            className={`fd-trend-toggle__btn ${format === "json" ? "fd-trend-toggle__btn--active" : ""}`}
            onClick={() => setFormat("json")}
          >
            JSON
          </button>
        </div>
        <a className="fd-btn fd-btn--start fd-btn--sm" href={sessionsExportUrl(format)} download={`sessions.${format}`}>
          Download {format.toUpperCase()}
        </a>
      </div>
    </div>
  );
}

// Google Calendar two-way sync. Three states: not configured on this
// server (no OAuth client set up - see HANDOVER.md), configured but not
// connected (show a Connect button), or connected (show account +
// disconnect + the poll-side toggle). Mirrors DevicePush's
// fetch-status-on-mount shape above.
function GoogleCalendarSection({ settings, onUpdateSetting }) {
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(false);
  // Same reasoning as AuthGate's Google button -- this is a plain <a>
  // (real navigation, nothing to await), so this is purely a visual
  // "yes, that registered" cue set on click, not a request state.
  const [connectRedirecting, setConnectRedirecting] = useState(false);
  const toast = useToast();

  useEffect(() => {
    getGoogleAuthStatus()
      .then(setStatus)
      .catch(() => setStatus({ configured: false, connected: false }));
  }, []);

  // Android app: Calendar connect finished in the phone's browser and
  // came back as focusdial://calendar?result=connected|error.
  useEffect(() => {
    if (!isNativeApp()) return undefined;
    return onDeepLink((url) => {
      if (url.host !== "calendar") return;
      setConnectRedirecting(false);
      const ok = url.searchParams.get("result") === "connected";
      toast(
        ok
          ? { title: "Google Calendar connected", tone: "success" }
          : { title: "Couldn't connect Google Calendar", body: "Please try again.", tone: "danger" }
      );
      getGoogleAuthStatus().then(setStatus).catch(() => {});
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function connectInApp() {
    setConnectRedirecting(true);
    try {
      const { url } = await startGoogleCalendarLinkForApp();
      await openInSystemBrowser(url);
    } catch (err) {
      toast({
        title: "Couldn't start Google sign-in",
        body: err.status === 404 ? "Connecting Calendar from the app isn't enabled on the server yet - use the website for now." : err.message,
        tone: "danger",
      });
    } finally {
      setTimeout(() => setConnectRedirecting(false), 4000);
    }
  }

  async function disconnect() {
    setBusy(true);
    try {
      await disconnectGoogleAccount();
      setStatus({ configured: true, connected: false });
      toast({ title: "Google Calendar disconnected" });
    } catch (err) {
      toast({ title: "Couldn't disconnect", body: err.message, tone: "danger" });
    } finally {
      setBusy(false);
    }
  }

  if (!status) return null;

  if (!status.configured) {
    return (
      <div className="fd-pace-note">
        Not set up on this server yet. Needs a Google OAuth client configured first. See HANDOVER.md.
      </div>
    );
  }

  if (!status.connected) {
    return (
      <Row
        title="Connect Google Calendar"
        desc="Two-way sync: deadlines and reminders mirror to a real Google Calendar, and edits made there sync back on the next check."
      >
        <a
          className={`fd-btn fd-btn--start fd-btn--sm ${connectRedirecting ? "fd-btn--busy" : ""}`}
          href={googleAuthStartUrl()}
          onClick={(e) => {
            if (connectRedirecting) {
              e.preventDefault();
              return;
            }
            if (isNativeApp()) {
              // Google blocks sign-in inside app WebViews; see native.js.
              e.preventDefault();
              connectInApp();
              return;
            }
            setConnectRedirecting(true);
          }}
          aria-disabled={connectRedirecting}
        >
          {connectRedirecting && <span className="fd-btn-spinner fd-btn-spinner--dark" aria-hidden="true" />}
          {connectRedirecting ? "Redirecting…" : "Connect"}
        </a>
      </Row>
    );
  }

  return (
    <>
      <Row title="Google account" desc={status.email || "Connected"}>
        <button className="fd-btn fd-btn--stop fd-btn--sm" onClick={disconnect} disabled={busy}>
          {busy ? "Disconnecting…" : "Disconnect"}
        </button>
      </Row>
      <Row
        title="Sync changes from Google"
        desc="FocusDial always pushes its own changes out. If this is off, edits made directly in Google Calendar won't come back."
      >
        <Toggle
          checked={settings?.automation_google_sync !== false}
          onChange={(v) => onUpdateSetting("automation_google_sync", v)}
          label="Sync changes from Google"
        />
      </Row>
    </>
  );
}

const RESET_CATEGORIES = [
  { key: "sessions", label: "Focus sessions" },
  { key: "tags", label: "Tags" },
  { key: "budgets", label: "Budgets" },
  { key: "deadlines", label: "Deadlines" },
  { key: "reminders", label: "Reminders" },
  { key: "tasks", label: "Tasks" },
  { key: "preferences", label: "Notification preferences" },
];

function ResetSection({ onDataChanged }) {
  const [selected, setSelected] = useState({});
  const [confirming, setConfirming] = useState(false);
  const toast = useToast();
  const pendingTimer = useRef(null);

  const chosen = RESET_CATEGORIES.filter((c) => selected[c.key]).map((c) => c.key);

  function toggle(key) {
    setSelected((prev) => ({ ...prev, [key]: !prev[key] }));
    setConfirming(false);
  }

  function run() {
    const categories = chosen;
    const labels = RESET_CATEGORIES.filter((c) => categories.includes(c.key)).map((c) => c.label);
    setSelected({});
    setConfirming(false);

    // Same delay-then-commit pattern as every other delete in the app
    // (see hooks/useUndoableDelete.js) - not reused directly here since
    // that hook is built around hiding/restoring one item by id, and a
    // category wipe has no single item to hide (Settings doesn't render
    // the sessions/tags/etc. it's about to clear).
    const timer = setTimeout(async () => {
      pendingTimer.current = null;
      try {
        await resetData(categories);
        onDataChanged();
      } catch (err) {
        toast({ title: "Reset failed", body: err.message, tone: "danger" });
      }
    }, 3000);
    pendingTimer.current = timer;

    toast({
      title: "Data cleared",
      body: `Reset: ${labels.join(", ")}.`,
      tone: "warn",
      duration: 3000,
      actionLabel: "Undo",
      onAction: () => {
        if (pendingTimer.current) {
          clearTimeout(pendingTimer.current);
          pendingTimer.current = null;
        }
      },
    });
  }

  return (
    <div className="fd-reset">
      <div className="fd-reset__grid">
        {RESET_CATEGORIES.map((c) => (
          <label key={c.key} className={`fd-reset__item ${selected[c.key] ? "fd-reset__item--on" : ""}`}>
            <input type="checkbox" checked={!!selected[c.key]} onChange={() => toggle(c.key)} />
            {c.label}
          </label>
        ))}
      </div>
      {chosen.length > 0 && !confirming && (
        <button className="fd-btn fd-btn--danger fd-btn--sm" onClick={() => setConfirming(true)}>
          Clear selected ({chosen.length})
        </button>
      )}
      <AnimatePresence>
        {confirming && (
          <Collapse
            className="fd-reset__confirm"
          >
            <span>This deletes the selected data. You'll have a few seconds to undo after.</span>
            <div className="fd-reset__confirm-actions">
              <button className="fd-link-btn" onClick={() => setConfirming(false)}>Cancel</button>
              <button className="fd-btn fd-btn--danger fd-btn--sm" onClick={run}>
                Yes, delete
              </button>
            </div>
          </Collapse>
        )}
      </AnimatePresence>
    </div>
  );
}

// Inline display-name editor. Starts read-only (matches every other row
// on this screen); clicking "Edit" swaps in an input + Save/Cancel.
function AccountName({ user, onUserUpdated }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(user?.displayName || "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const toast = useToast();

  function startEditing() {
    setValue(user?.displayName || "");
    setError(null);
    setEditing(true);
  }

  async function save() {
    const trimmed = value.trim();
    if (!trimmed) {
      setError("Name can't be empty.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const updated = await updateProfile(trimmed);
      onUserUpdated(updated);
      setEditing(false);
      toast({ title: "Name updated" });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <AnimatePresence mode="wait" initial={false}>
      {!editing ? (
        <motion.div
          key="view"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18, ease: "easeOut" }}
        >
          <Row title={user?.email || "Signed in"} desc={user?.displayName || "FocusDial account"}>
            <button className="fd-link-btn" onClick={startEditing}>Edit name</button>
          </Row>
        </motion.div>
      ) : (
        <motion.div
          key="edit"
          className="fd-set-row fd-account-name-edit-row"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18, ease: "easeOut" }}
        >
          <div className="fd-set-row__text">
            <div className="fd-set-row__title">{user?.email || "Signed in"}</div>
            <div className="fd-set-row__desc">Editing name</div>
          </div>
          <div className="fd-account-name-edit">
            <input
              type="text"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              maxLength={80}
              autoFocus
              disabled={busy}
            />
            <div className="fd-account-name-edit__actions">
              <button className="fd-btn fd-btn--start fd-btn--sm" onClick={save} disabled={busy}>
                {busy ? "Saving…" : "Save"}
              </button>
              <button className="fd-link-btn" onClick={() => setEditing(false)} disabled={busy}>Cancel</button>
            </div>
          </div>
          {error && <div className="fd-inline-error">{error}</div>}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

// Which collapsible Settings sections are open, remembered per device.
const OPEN_SECTIONS_KEY = "fd-settings-open";
const WEEKDAY_NAMES = { 0: "Sunday", 1: "Monday", 2: "Tuesday", 3: "Wednesday", 4: "Thursday", 5: "Friday", 6: "Saturday" };

function readOpenSections() {
  try {
    const parsed = JSON.parse(localStorage.getItem(OPEN_SECTIONS_KEY) || "[]");
    return new Set(Array.isArray(parsed) ? parsed : []);
  } catch {
    return new Set();
  }
}

function Chevron() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6 9l6 6 6-6" />
    </svg>
  );
}

// A Settings card. With `collapsible`, the header is a button showing a
// live one-line summary, and the body only mounts while open - so the
// heavier sections (Account's security panels, the tag and budget
// managers) don't fetch or render until they're actually opened.
function SettingsSection({ id, title, summary, collapsible = true, open, onToggle, sectionRef, highlight, children }) {
  const bodyId = `fd-set-${id}`;
  if (!collapsible) {
    return (
      <section ref={sectionRef} className="fd-panel fd-set-card fd-set-section fd-set-section--static">
        <div className="fd-set-card__head">{title}</div>
        {children}
      </section>
    );
  }
  return (
    <section
      ref={sectionRef}
      className={`fd-panel fd-set-card fd-set-section${open ? " fd-set-section--open" : ""}${highlight ? " fd-set-card--highlight" : ""}`}
    >
      <button type="button" className="fd-set-section__header" onClick={onToggle} aria-expanded={open} aria-controls={bodyId}>
        <span className="fd-set-section__titles">
          <span className="fd-set-card__head">{title}</span>
          {summary && <span className="fd-set-section__summary">{summary}</span>}
        </span>
        <span className="fd-set-section__chevron">
          <Chevron />
        </span>
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <Collapse
            id={bodyId}
            className="fd-set-section__body"
          >
            <div className="fd-set-section__inner">{children}</div>
          </Collapse>
        )}
      </AnimatePresence>
    </section>
  );
}

// A collapsible group inside a section (the Notifications subgroups).
function SettingsGroup({ title, summary, open, onToggle, children }) {
  return (
    <div className={`fd-set-group${open ? " fd-set-group--open" : ""}`}>
      <button type="button" className="fd-set-group__header" onClick={onToggle} aria-expanded={open}>
        <span className="fd-set-group__titles">
          <span className="fd-set-group__title">{title}</span>
          {summary && <span className="fd-set-group__summary">{summary}</span>}
        </span>
        <span className="fd-set-section__chevron">
          <Chevron />
        </span>
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <Collapse
            className="fd-set-group__body"
          >
            {children}
          </Collapse>
        )}
      </AnimatePresence>
    </div>
  );
}

const AUTOMATION_BY_KEY = Object.fromEntries(AUTOMATION_ROWS.map((r) => [r.key, r]));
const NOTIFICATION_KEYS = [...AUTOMATION_ROWS.map((r) => r.key), "automation_idle_nudge", "automation_habit_nudge", "automation_comeback_nudge", ...EVENT_ROWS.map((r) => r.key)];

// Whether the come-back reminders work, once a few have had their chance.
function ComebackScore() {
  const [score, setScore] = useState(null);
  useEffect(() => {
    let live = true;
    getHabitPeaks(null)
      .then((d) => live && setScore(d.comeback || null))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  if (!score?.sent) return null;
  return (
    <p className="fd-set-row__desc">
      You came back within a day after {score.returned} of {score.sent} {score.sent === 1 ? "reminder" : "reminders"}.
    </p>
  );
}

// Read-only view of what the "your usual times" nudges have learned, so
// the feature isn't a black box and "why didn't it nudge me?" has an
// answer. Re-fetches when the selected tag changes.
function HabitPeaks({ tagId }) {
  const [data, setData] = useState(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let cancelled = false;
    setData(null);
    setFailed(false);
    getHabitPeaks(tagId)
      .then((d) => !cancelled && setData(d))
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
    };
  }, [tagId]);

  let text;
  if (failed) text = "Couldn't load what it has learned. Try again in a moment.";
  else if (!data) text = "Checking your history…";
  else if (data.days.length === 0) {
    text = `Still learning. It needs the same hour on ${data.minHits} separate days of the last ${data.lookbackWeeks} weeks before it picks a usual time.`;
  } else {
    text = data.days.map((d) => `${WEEKDAY_NAMES[d.weekday].slice(0, 3)} ${d.hours.map((h) => formatHour(h.hour)).join(" & ")}`).join(" · ");
  }
  // What the nudge timing has learned (backend lib/nudgeBandit.js): which
  // of these times a nudge actually helps at.
  let learned = null;
  if (data && data.days.length > 0 && data.nudgesJudged >= 6) {
    const rated = data.days.flatMap((d) => d.hours.filter((h) => h.responseRate != null).map((h) => ({ ...h, weekday: d.weekday })));
    const quiet = rated.filter((h) => h.responseRate < 0.3);
    learned =
      quiet.length > 0
        ? `Nudges at ${quiet
            .slice(0, 3)
            .map((h) => `${WEEKDAY_NAMES[h.weekday].slice(0, 3)} ${formatHour(h.hour)}`)
            .join(", ")} rarely get you started, so it sends those less often.`
        : "Your nudges usually get you started, so it keeps sending them.";
    if (data.skippedLast30Days > 0) learned += ` Held back ${data.skippedLast30Days} in the last 30 days.`;
  }
  return (
    <div className="fd-set-card__notice" aria-live="polite">
      <strong>Learned so far:</strong> {text}
      {learned && <span className="fd-set-card__learned"> {learned}</span>}
    </div>
  );
}

function onCount(settings, keys) {
  return keys.filter((k) => settings?.[k] !== false).length;
}

export default function SettingsView({
  settings,
  onUpdateSetting,
  onUpdateSettings,
  theme,
  onThemeChange,
  accent,
  onAccentChange,
  accentExtras,
  tags,
  budgets,
  onDataChanged,
  onTagsRefresh,
  user,
  onUserUpdated,
  onLogout,
  onSignedOut,
  scrollTarget,
  onScrollTargetConsumed,
}) {
  // Auto-detected timezone, shown read-only - the app already syncs the
  // offset to the server on load for the closed-app automations; this
  // just surfaces what it detected.
  const tz = typeof Intl !== "undefined" ? Intl.DateTimeFormat().resolvedOptions().timeZone : "Unknown";
  const offsetMin = -new Date().getTimezoneOffset();
  const sign = offsetMin >= 0 ? "+" : "-";
  const abs = Math.abs(offsetMin);
  const offsetLabel = `UTC${sign}${String(Math.floor(abs / 60)).padStart(2, "0")}:${String(abs % 60).padStart(2, "0")}`;

  // Independent hook call rather than a prop from App - safe because
  // TimerPanel (the other place this is read) fully unmounts/remounts on
  // every tab switch, so it always re-reads localStorage fresh next time
  // Today is opened.
  const [deviceName, setDeviceName] = useDeviceName();

  const pushOn = settings?.push_enabled !== false;

  // ---- Open/closed state -------------------------------------------
  const [openSections, setOpenSections] = useState(readOpenSections);
  useEffect(() => {
    try {
      localStorage.setItem(OPEN_SECTIONS_KEY, JSON.stringify([...openSections]));
    } catch {
      // Not persisted this time; the layout still works.
    }
  }, [openSections]);
  const isOpen = (id) => openSections.has(id);
  const toggle = (id) =>
    setOpenSections((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  // ---- Deep links (e.g. Plan's "+ Budget" / "Link tags") -------------
  // Opens the target section, then scrolls to it once it has rendered.
  const sectionRefs = { budgets: useRef(null), tags: useRef(null), notifications: useRef(null) };
  const [highlightSection, setHighlightSection] = useState(null);
  useEffect(() => {
    if (!scrollTarget || !sectionRefs[scrollTarget]) return undefined;
    const target = scrollTarget;
    setOpenSections((prev) => new Set(prev).add(target));
    const scrollTimer = setTimeout(() => {
      sectionRefs[target].current?.scrollIntoView({ behavior: "smooth", block: "start" });
      setHighlightSection(target);
      // Last: this changes scrollTarget, which runs the cleanup below. Done
      // first, it cancelled the scroll it was announcing.
      onScrollTargetConsumed?.();
    }, 60);
    return () => clearTimeout(scrollTimer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scrollTarget]);
  useEffect(() => {
    if (!highlightSection) return undefined;
    const t = setTimeout(() => setHighlightSection(null), 1650);
    return () => clearTimeout(t);
  }, [highlightSection]);

  // ---- One-line summaries -------------------------------------------
  const goalSeconds = settings?.daily_focus_goal_seconds;
  const goalsSummary = [
    goalSeconds ? `Goal ${formatDuration(goalSeconds)}` : "No daily goal",
    settings?.rest_day_of_week != null ? `Rest day ${WEEKDAY_NAMES[settings.rest_day_of_week]}` : "No rest day",
    settings?.streak_recovery_grace_enabled ? "Grace on" : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const tagsSummary =
    tags.length === 0 ? "No tags yet" : tags.length <= 3 ? tags.map((t) => t.name).join(", ") : `${tags.length} tags`;
  const budgetsSummary =
    budgets.length === 0
      ? "No budgets yet"
      : budgets.length === 1
        ? `${budgets[0].name} · ${formatDuration(budgets[0].weekly_target_seconds ?? budgets[0].targetSeconds ?? 0)} a week`
        : `${budgets.length} budgets`;
  const level = currentLevel(settings);
  const levelLabel = level === "custom" ? "Custom" : NOTIFICATION_LEVELS.find((l) => l.id === level).label;
  const notificationsSummary = `${pushOn ? "Push on" : "Push off"} · ${levelLabel} (${onCount(settings, NOTIFICATION_KEYS)} of ${
    NOTIFICATION_KEYS.length
  } alerts)`;
  const accountSummary = [user?.email, user?.mfaEnabled ? "2-step on" : "2-step off"].filter(Boolean).join(" · ");

  const refocusSummary =
    settings?.automation_idle_nudge === false
      ? "Off"
      : `After ${IDLE_NUDGE_OPTIONS.find((o) => o.value === (settings?.idle_nudge_minutes ?? 180))?.label || `${settings?.idle_nudge_minutes} min`}, ${formatHour(settings?.active_hours_start ?? 9)}–${
          (settings?.active_hours_end ?? 21) === 24 ? "midnight" : formatHour(settings?.active_hours_end ?? 21)
        }`;
  const habitSummary =
    settings?.automation_habit_nudge === false
      ? "Off"
      : settings?.habit_nudge_tag_id
        ? `Learns from ${tags.find((t) => t.id === settings.habit_nudge_tag_id)?.name || "one tag"}`
        : "Learns from all sessions";
  const reminderKeys = ["automation_reminders", "automation_deadline_pace", "automation_risk_reminders"];
  const habitKeys = ["automation_streak", "automation_category_nudge", "automation_runaway_timer"];
  const eventKeys = EVENT_ROWS.map((r) => r.key);
  const digestSummary =
    settings?.automation_weekly_digest === false
      ? "Off"
      : `${WEEKDAY_NAMES[settings?.weekly_digest_day_of_week ?? 0]}s at ${formatHour(settings?.weekly_digest_hour ?? 19)}`;

  function automationRow(key) {
    const r = AUTOMATION_BY_KEY[key];
    return (
      <Row key={key} title={r.title} desc={r.desc} muted={!pushOn}>
        <Toggle checked={settings?.[key] !== false} onChange={(v) => onUpdateSetting(key, v)} label={r.title} disabled={!pushOn} />
      </Row>
    );
  }

  return (
    <div className="fd-view fd-settings">
      <div className="fd-screen-head">
        <span className="fd-eyebrow">Settings</span>
      </div>
      <h1 className="fd-display">
        Make it
        <br />
        <em>yours.</em>
      </h1>

      <div className="fd-settings__list">
        {/* 1. Focus goals */}
        <SettingsSection id="goals" title="Focus goals" summary={goalsSummary} open={isOpen("goals")} onToggle={() => toggle("goals")}>
          <Row
            title="Let the brain run my day"
            desc="It sets a daily target, plans your day, reminds you when to start, and updates the plan when things change. It moves unfinished tasks to another day, which you can undo. It never changes your deadlines, goals or budgets."
          >
            <Toggle checked={settings?.brain_enabled === true} onChange={(v) => onUpdateSetting("brain_enabled", v)} label="Let the brain run my day" />
          </Row>
          <Row title="Morning check-in" desc="Two quick taps on Today: how you slept and your energy. After a few weeks, You shows if they go with your good days.">
            <Toggle checked={settings?.checkin_enabled !== false} onChange={(v) => onUpdateSetting("checkin_enabled", v)} label="Morning check-in" />
          </Row>
          <DailyGoalRow settings={settings} onUpdateSetting={onUpdateSetting} />
          <Row title="Rest day" desc="A day off that doesn't break your streak, even with nothing logged.">
            <Dropdown
              className="fd-select fd-select--inline"
              value={settings?.rest_day_of_week != null ? String(settings.rest_day_of_week) : ""}
              onChange={(e) => onUpdateSetting("rest_day_of_week", e.target.value === "" ? null : Number(e.target.value))}
            >
              <option value="">None</option>
              <option value="1">Mon</option>
              <option value="2">Tue</option>
              <option value="3">Wed</option>
              <option value="4">Thu</option>
              <option value="5">Fri</option>
              <option value="6">Sat</option>
              <option value="0">Sun</option>
            </Dropdown>
          </Row>
          <Row
            title="Recovery grace"
            desc="Forgive one missed day per week, whichever day it happens to be, so a single slip-up doesn't reset your streak."
          >
            <Toggle
              checked={settings?.streak_recovery_grace_enabled === true}
              onChange={(v) => onUpdateSetting("streak_recovery_grace_enabled", v)}
              label="Recovery grace"
            />
          </Row>
          <Row
            title="Skip breaks in stats"
            desc="If nothing is logged for 7 days or more, treat it as time away: averages, insights and nudges skip it instead of counting zero days. Your sessions are never deleted."
          >
            <Toggle
              checked={settings?.skip_breaks !== false}
              onChange={(v) => onUpdateSetting("skip_breaks", v)}
              label="Skip breaks in stats"
            />
          </Row>
        </SettingsSection>

        {/* Focus sessions: how a session behaves on this device. */}
        <SettingsSection
          id="focus"
          title="Focus sessions"
          summary="Do Not Disturb, distraction blocking"
          open={isOpen("focus")}
          onToggle={() => toggle("focus")}
        >
          <FocusModeSetting Row={Row} Toggle={Toggle} />
          <DistractionSetting Row={Row} Toggle={Toggle} />
        </SettingsSection>

        {/* This phone: widget, Quick Settings tile, fingerprint lock. */}
        <SettingsSection
          id="phone"
          title="This phone"
          summary="Widget, quick tile, fingerprint lock"
          open={isOpen("phone")}
          onToggle={() => toggle("phone")}
        >
          <PhoneSettings Row={Row} Toggle={Toggle} />
        </SettingsSection>

        {/* 2. Tags */}
        <SettingsSection
          id="tags"
          title="Tags"
          summary={tagsSummary}
          open={isOpen("tags")}
          onToggle={() => toggle("tags")}
          sectionRef={sectionRefs.tags}
          highlight={highlightSection === "tags"}
        >
          <TagManager tags={tags} onTagsChanged={onTagsRefresh} embedded />
        </SettingsSection>

        {/* 3. Weekly budgets */}
        <SettingsSection
          id="budgets"
          title="Weekly budgets"
          summary={budgetsSummary}
          open={isOpen("budgets")}
          onToggle={() => toggle("budgets")}
          sectionRef={sectionRefs.budgets}
          highlight={highlightSection === "budgets"}
        >
          <BudgetManager budgets={budgets} tags={tags} onDataChanged={onDataChanged} />
        </SettingsSection>

        {/* 4. Notifications */}
        <SettingsSection
          id="notifications"
          title="Notifications"
          summary={notificationsSummary}
          open={isOpen("notifications")}
          onToggle={() => toggle("notifications")}
          sectionRef={sectionRefs.notifications}
        >
          <DevicePush onChange={onDataChanged} />
          <Row
            title="Send push notifications"
            desc="Master switch for push across every device. In-app alerts still show while you're here."
          >
            <Toggle checked={pushOn} onChange={(v) => onUpdateSetting("push_enabled", v)} label="Send push notifications" />
          </Row>
          {!pushOn && (
            <div className="fd-set-card__notice">
              Push is off, so alerts that arrive while the app is closed are paused. In-app alerts aren&rsquo;t affected.
            </div>
          )}

          <div className="fd-notify-level">
            <div className="fd-notify-level__head">
              <span className="fd-notify-level__title">How much should FocusDial ping you?</span>
              {level === "custom" && <span className="fd-notify-level__custom">Custom</span>}
            </div>
            <div className="fd-segmented fd-notify-level__control" role="radiogroup" aria-label="Notification level">
              {NOTIFICATION_LEVELS.map((l) => (
                <button
                  key={l.id}
                  type="button"
                  role="radio"
                  aria-checked={level === l.id}
                  className={`fd-segmented__btn ${level === l.id ? "fd-segmented__btn--on" : ""}`}
                  onClick={() => onUpdateSettings(presetFor(l.id))}
                >
                  {l.label}
                </button>
              ))}
            </div>
            <p className="fd-notify-level__desc">
              {level === "custom"
                ? "You've tuned the alerts below by hand. Pick a level to reset them."
                : NOTIFICATION_LEVELS.find((l) => l.id === level).desc}
            </p>
          </div>

          <SettingsGroup title="Your usual times" summary={habitSummary} open={isOpen("n-habit")} onToggle={() => toggle("n-habit")}>
            <Row
              title="Remind me at my usual times"
              desc="Learns when you normally start working and nudges you then, with a catch-up if nothing got logged afterwards."
            >
              <Toggle
                checked={settings?.automation_habit_nudge !== false}
                onChange={(v) => onUpdateSetting("automation_habit_nudge", v)}
                label="Remind me at my usual times"
              />
            </Row>
            {settings?.automation_habit_nudge !== false && (
              <>
                <Row title="Learn from" desc="Count only sessions with this tag, e.g. your dev tag.">
                  <Dropdown
                    className="fd-select fd-select--inline"
                    value={settings?.habit_nudge_tag_id || ""}
                    onChange={(e) => onUpdateSetting("habit_nudge_tag_id", e.target.value || null)}
                  >
                    <option value="">All sessions</option>
                    {tags.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </Dropdown>
                </Row>
                <HabitPeaks tagId={settings?.habit_nudge_tag_id || null} />
              </>
            )}
            <Row
              title="Bring me back"
              desc="A reminder after 2 quiet days, again around day 5 and day 12, then once a week for a month. Then it stops."
            >
              <Toggle
                checked={settings?.automation_comeback_nudge !== false}
                onChange={(v) => onUpdateSetting("automation_comeback_nudge", v)}
                label="Bring me back after quiet days"
              />
            </Row>
            {settings?.automation_comeback_nudge !== false && <ComebackScore />}
          </SettingsGroup>

          <SettingsGroup title="Time to refocus" summary={refocusSummary} open={isOpen("n-refocus")} onToggle={() => toggle("n-refocus")}>
            {/* Not muted by the push switch: in the app this nudge shows
                regardless; push only carries it when the app is closed. */}
            <Row title="Nudge me when I drift" desc="If nothing's logged for a while during your active hours, get a nudge to start a session.">
              <Toggle
                checked={settings?.automation_idle_nudge !== false}
                onChange={(v) => onUpdateSetting("automation_idle_nudge", v)}
                label="Nudge me when I drift"
              />
            </Row>
            {settings?.automation_idle_nudge !== false && (
              <>
                <Row title="After" desc="How long without a session before the nudge.">
                  <Dropdown
                    className="fd-select fd-select--inline"
                    value={String(settings?.idle_nudge_minutes ?? 180)}
                    onChange={(e) => onUpdateSetting("idle_nudge_minutes", Number(e.target.value))}
                  >
                    {IDLE_NUDGE_OPTIONS.map((o) => (
                      <option key={o.value} value={String(o.value)}>
                        {o.label}
                      </option>
                    ))}
                  </Dropdown>
                </Row>
                <Row title="Active hours" desc="Nudges only go out between these times, in your local time.">
                  <div className="fd-digest-timing">
                    <Dropdown
                      className="fd-select fd-select--inline"
                      value={String(settings?.active_hours_start ?? 9)}
                      onChange={(e) => {
                        const start = Number(e.target.value);
                        const end = Math.max(start + 1, settings?.active_hours_end ?? 21);
                        onUpdateSettings({ active_hours_start: start, active_hours_end: Math.min(24, end) });
                      }}
                    >
                      {Array.from({ length: 23 }, (_, h) => (
                        <option key={h} value={String(h)}>
                          {formatHour(h)}
                        </option>
                      ))}
                    </Dropdown>
                    <Dropdown
                      className="fd-select fd-select--inline"
                      value={String(settings?.active_hours_end ?? 21)}
                      onChange={(e) => {
                        const end = Number(e.target.value);
                        const start = Math.min(end - 1, settings?.active_hours_start ?? 9);
                        onUpdateSettings({ active_hours_start: Math.max(0, start), active_hours_end: end });
                      }}
                    >
                      {Array.from({ length: 24 }, (_, i) => i + 1).map((h) => (
                        <option key={h} value={String(h)}>
                          {h === 24 ? "Midnight" : formatHour(h)}
                        </option>
                      ))}
                    </Dropdown>
                  </div>
                </Row>
              </>
            )}
          </SettingsGroup>

          <SettingsGroup
            title="Reminders and deadlines"
            summary={`${onCount(settings, reminderKeys)} of ${reminderKeys.length} on`}
            open={isOpen("n-reminders")}
            onToggle={() => toggle("n-reminders")}
          >
            {automationRow("automation_reminders")}
            {(settings?.automation_reminders !== false || settings?.automation_deadline_pace !== false) && (
              // Deliberately not muted by the push switch: these are
              // in-app alerts, which show whether or not push is on.
              <Row title="Repeat due alerts" desc="While a reminder or a deadline due today is still waiting, show its alert again this often.">
                <Dropdown
                  className="fd-select fd-select--inline"
                  value={String(settings?.due_toast_interval_minutes ?? 60)}
                  onChange={(e) => onUpdateSetting("due_toast_interval_minutes", Number(e.target.value))}
                >
                  {[
                    ...(DUE_TOAST_INTERVAL_OPTIONS.some((o) => o.value === settings?.due_toast_interval_minutes) ||
                    settings?.due_toast_interval_minutes == null
                      ? []
                      : [{ value: settings.due_toast_interval_minutes, label: `Every ${settings.due_toast_interval_minutes} min` }]),
                    ...DUE_TOAST_INTERVAL_OPTIONS,
                  ].map((o) => (
                    <option key={o.value} value={String(o.value)}>
                      {o.label}
                    </option>
                  ))}
                </Dropdown>
              </Row>
            )}
            {automationRow("automation_deadline_pace")}
            {automationRow("automation_risk_reminders")}
          </SettingsGroup>

          <SettingsGroup
            title="Streak and habits"
            summary={`${onCount(settings, habitKeys)} of ${habitKeys.length} on`}
            open={isOpen("n-habits")}
            onToggle={() => toggle("n-habits")}
          >
            {automationRow("automation_streak")}
            {automationRow("automation_category_nudge")}
            {automationRow("automation_runaway_timer")}
          </SettingsGroup>

          <SettingsGroup title="Weekly digest" summary={digestSummary} open={isOpen("n-digest")} onToggle={() => toggle("n-digest")}>
            {automationRow("automation_weekly_digest")}
            {settings?.automation_weekly_digest !== false && (
              <Row title="Digest timing" desc="Which day and hour it arrives, in your local time." muted={!pushOn}>
                <div className="fd-digest-timing">
                  <Dropdown
                    className="fd-select fd-select--inline"
                    value={String(settings?.weekly_digest_day_of_week ?? 0)}
                    onChange={(e) => onUpdateSetting("weekly_digest_day_of_week", Number(e.target.value))}
                    disabled={!pushOn}
                  >
                    <option value="1">Mon</option>
                    <option value="2">Tue</option>
                    <option value="3">Wed</option>
                    <option value="4">Thu</option>
                    <option value="5">Fri</option>
                    <option value="6">Sat</option>
                    <option value="0">Sun</option>
                  </Dropdown>
                  <Dropdown
                    className="fd-select fd-select--inline"
                    value={String(settings?.weekly_digest_hour ?? 19)}
                    onChange={(e) => onUpdateSetting("weekly_digest_hour", Number(e.target.value))}
                    disabled={!pushOn}
                  >
                    {Array.from({ length: 24 }, (_, h) => (
                      <option key={h} value={String(h)}>
                        {formatHour(h)}
                      </option>
                    ))}
                  </Dropdown>
                </div>
              </Row>
            )}
          </SettingsGroup>

          <SettingsGroup
            title="In-app alerts"
            summary={`${onCount(settings, eventKeys)} of ${eventKeys.length} on`}
            open={isOpen("n-events")}
            onToggle={() => toggle("n-events")}
          >
            {EVENT_ROWS.map((r) => (
              <Row key={r.key} title={r.title} desc={r.desc}>
                <Toggle checked={settings?.[r.key] !== false} onChange={(v) => onUpdateSetting(r.key, v)} label={r.title} />
              </Row>
            ))}
          </SettingsGroup>

          <Row title="Time zone" desc="Detected automatically. Nudges, streak checks and the digest use your local time.">
            <span className="fd-set-static">
              {tz} · {offsetLabel}
            </span>
          </Row>
        </SettingsSection>

        {/* 5. Appearance - always open: it's two rows of taps */}
        <SettingsSection id="appearance" title="Appearance" collapsible={false}>
          <Row title="Theme" desc={`Currently ${THEME_LABEL[theme] || "Auto"}. Tap to cycle Auto → Light → Dark.`}>
            <div className="fd-theme-row">
              <ThemeToggle theme={theme} onChange={onThemeChange} />
              <span className="fd-theme-row__label">{THEME_LABEL[theme] || "Auto"}</span>
            </div>
          </Row>
          <div className="fd-accent-picker">
            <div className="fd-accent-picker__head">
              <span className="fd-set-row__title">Accent colour</span>
              <span className="fd-set-row__desc">
                Buttons, highlights and the tint of every background. Any colour generates a full light and dark palette.
              </span>
            </div>
            <div className="fd-accent-picker__options" role="radiogroup" aria-label="Accent colour">
              <AccentOption
                id="system"
                name="System"
                swatch={accentExtras?.systemColor || "conic-gradient(from 200deg, #ff5a1f, #f2b640, #22a866, #3156f5, #7c4dff, #ff5a1f)"}
                on={accent === "system"}
                onSelect={() => onAccentChange?.("system")}
              />
              {ACCENTS.map((a) => (
                <AccentOption
                  key={a.id}
                  id={a.id}
                  name={a.name}
                  swatch={a.swatch}
                  on={accent === a.id}
                  onSelect={() => onAccentChange?.(a.id)}
                />
              ))}
              <label
                className={`fd-accent-option fd-accent-option--custom ${accent === "custom" ? "fd-accent-option--on" : ""}`}
                role="radio"
                aria-checked={accent === "custom"}
              >
                <span
                  className="fd-accent-option__swatch"
                  style={{ "--swatch": accent === "custom" ? accentExtras?.seed : "var(--chip)" }}
                  aria-hidden="true"
                >
                  {accent === "custom" ? <CheckGlyph /> : <span className="fd-accent-option__plus">+</span>}
                </span>
                <span className="fd-accent-option__name">Custom</span>
                <input
                  type="color"
                  className="fd-accent-option__input"
                  value={accentExtras?.seed || "#6750a4"}
                  onChange={(e) => accentExtras?.setSeed(e.target.value)}
                  aria-label="Pick a custom accent colour"
                />
              </label>
            </div>
            {accent === "system" && !accentExtras?.systemAvailable && (
              <div className="fd-accent-picker__note">
                This browser doesn&apos;t share your phone&apos;s accent colour with apps yet, so the default colours are
                showing. It will follow your system colour automatically wherever the browser allows it.
              </div>
            )}
          </div>
        </SettingsSection>

        {/* 6. Connected apps - always open: a single row */}
        <SettingsSection id="apps" title="Connected apps" collapsible={false}>
          <GoogleCalendarSection settings={settings} onUpdateSetting={onUpdateSetting} />
        </SettingsSection>

        {/* 7. Your data */}
        <SettingsSection id="data" title="Your data" summary="Export, download or reset" open={isOpen("data")} onToggle={() => toggle("data")}>
          <div className="fd-set-card__subhead" style={{ marginTop: 4 }}>
            Session history
          </div>
          <ExportSection />
          <Row title="Everything in your account" desc="Sessions, tags, budgets, deadlines, tasks, reminders and settings, as one JSON file.">
            <a className="fd-btn fd-btn--sm fd-btn--stop" href={accountExportUrl()} download>
              Download
            </a>
          </Row>
          <div className="fd-set-card__subhead">Reset data</div>
          <div className="fd-set-row__desc" style={{ marginBottom: 10 }}>
            Pick what to clear. Each category is deleted permanently.
          </div>
          <ResetSection onDataChanged={onDataChanged} />
        </SettingsSection>

        {/* 8. Account - last, with Delete account at the very bottom */}
        <SettingsSection id="account" title="Account" summary={accountSummary} open={isOpen("account")} onToggle={() => toggle("account")}>
          <AccountName user={user} onUserUpdated={onUserUpdated} />
          <DeviceNameRow deviceName={deviceName} onDeviceNameChange={setDeviceName} />
          <Row title="Sign out" desc="Sign out of this device.">
            <button className="fd-btn fd-btn--stop fd-btn--sm" onClick={onLogout}>
              Sign out
            </button>
          </Row>
          <div className="fd-set-card__subhead">Security</div>
          <AccountSecurity user={user} onSignedOut={onSignedOut || onLogout} showDataDownload={false} />
        </SettingsSection>
      </div>
    </div>
  );
}

function CheckGlyph() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </svg>
  );
}

function AccentOption({ name, swatch, on, onSelect }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      className={`fd-accent-option ${on ? "fd-accent-option--on" : ""}`}
      onClick={onSelect}
    >
      <span className="fd-accent-option__swatch" style={{ "--swatch": swatch }} aria-hidden="true">
        {on && <CheckGlyph />}
      </span>
      <span className="fd-accent-option__name">{name}</span>
    </button>
  );
}
