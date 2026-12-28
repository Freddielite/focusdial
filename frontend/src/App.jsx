import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import Splash from "./components/Splash.jsx";
import TopLoadingBar from "./components/TopLoadingBar.jsx";
import PullToRefresh from "./components/PullToRefresh.jsx";
import TabNav, { TABS } from "./components/TabNav.jsx";
import { haptic } from "./motion.js";
import { fireConfetti } from "./confetti.js";
import { useNotifications } from "./hooks/useNotifications.js";
import FocusMark from "./components/FocusMark.jsx";
import NotificationBell from "./components/NotificationBell.jsx";
import { useTheme } from "./hooks/useTheme.js";
import { useAccent, useStatusBarColor } from "./hooks/useAccent.js";
import { useToast } from "./components/Toast.jsx";
import TodayView from "./components/TodayView.jsx";
import TodaySkeleton from "./components/TodaySkeleton.jsx";
import InsightsView from "./components/InsightsView.jsx";
import DeadlinesView from "./components/DeadlinesView.jsx";
import PlanView from "./components/PlanView.jsx";
import SettingsView from "./components/SettingsView.jsx";
import NamePromptModal from "./components/NamePromptModal.jsx";
import { WhatsNewSheet, FirstRunSheet } from "./components/WelcomeSheets.jsx";
import { WHATS_NEW, whatsNewSeen, markWhatsNewSeen } from "./whatsNew.js";

const WHATS_NEW_ID = WHATS_NEW.id;
import { isNativeApp } from "./native.js";
import DailyPlanModal from "./components/DailyPlanModal.jsx";
import { maybePushEvent, initNativePush } from "./push.js";
import { formatDuration, firstName, ordinal } from "./format.js";
import {
  listTags,
  getSessionHistory,
  listBudgets,
  listDeadlines,
  listReminders,
  listTasks,
  listCompletedTasks,
  getSettings,
  getQualityModel,
  getLearning,
  getBrain,
  pauseBrain,
  undoBrain,
  answerBrain,
  listDayPlans,
  listCheckins,
  saveCheckin,
  explainMissed,
  getCalendarLoad,
  saveDayPlan,
  saveDayPins,
  correctFinding,
  undoCorrection,
  updateSettings,
  setSlowRequestHandler,
  getTodayBusyBlocks,
  createReminder,
  getRunningSession,
} from "./api.js";
import { computeSummary, computeMonthlyReview, computeBudgetProgress, computeDeadlineProgress, computeInsightOfTheDay, computeRiskDigest, computeWeeklyReview, computeDeadlineTrackRecord, computeGoalProjection, computeAutomationTriggers, buildTagVocabulary } from "./analytics.js";
import { computePriorityRanking, computeUnscheduledSuggestion } from "./priorityEngine.js";
import { computeWeekCommitment } from "./capacity.js";
import { computeProfile, computeWeekdayProfile } from "./profile.js";
import { aheadOdds, checkDays, daysLeftInWeek, prepareDays, startEffect, todayOdds, whyDay } from "./dayOdds.js";
import { effectiveWeights, isCorrected, signatureFor, suggestLengthToday, usableCompletionModel, usableQualityModel, localDayKey } from "./learning.js";
import { setSuggestedLength } from "./sessionPrefs.js";
import { isNetworkError, API_BASE_URL } from "./api.js";
import { effectivePlannedMinutes, readSessionPrefs } from "./sessionPrefs.js";
import { computeSessionImpact } from "./sessionImpact.js";
import { learnPlanHabits, matchBlocks, mergePlan, toSavedBlocks } from "./dayReview.js";
import { buildWeekPlan } from "./weekPlan.js";
import { buildDayPlan } from "./dayPlan.js";
import { brainToPlan } from "./brainPlan.js";
import { MIN_CHECKINS, MIN_REASONS, appFinding, checkinFinding, deviceFinding, greatFinding, meetingFinding, reasonFinding } from "./whys.js";
import { minuteOfDay } from "./dialGeometry.js";
import {
  initBackGesture,
  syncHomeWidget,
  syncPlanReminders,
  homeWidgetSupported,
  onAppAction,
  isAppLockEnabled,
  unlockApp,
  appLockAfterSeconds,
  lockSuppressed,
  endLockSuppression,
  lockOnLeave,
  lockOnReturn,
  onAppActiveChange,
  maybeAskForReview,
  sharedToTaskTitle,
} from "./native.js";
import { postAppAction } from "./appActions.js";
import { freezeScroll } from "./scrollLock.js";
import {
  saveSnapshot,
  loadSnapshot,
  pendingOps,
  applyPending,
  flushOutbox,
  onOutboxChange,
  refreshOutboxCount,
  onSyncConflict,
} from "./offline.js";
import { useSuggestionDismissals } from "./hooks/useSuggestionDismissals.js";
import { useDailyRitualSeen } from "./hooks/useDailyRitual.js";
import Collapse from "./components/Collapse.jsx";
import { learnDistractions, learnStopPoint, countSessions, MIN_COUNTED_SECONDS } from "./focusLimits.js";
import { buildWorkLog, guessMinutes } from "./taskGuess.js";
import TabPager from "./components/TabPager.jsx";

const DEFAULT_SETTINGS = {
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

const WORSENING_PACE = new Set(["tight", "behind", "overdue"]);
const IDLE_NUDGE_KEY = "fd-idle-nudged-for";
const PACE_COPY = {
  tight: "Pace is getting tight, a bit more each day keeps this on track.",
  behind: "You've fallen behind pace on this deadline.",
  overdue: "This deadline is now overdue.",
};

const VALID_TABS = new Set(["today", "insights", "deadlines", "plan", "settings"]);
// Budgets and Reminders used to be two tabs of their own; both now live
// on Plan. Old home-screen shortcuts and links (?tab=reminders) still land
// somewhere sensible instead of silently falling back to Today.
const LEGACY_TABS = { budgets: "plan", reminders: "plan" };

const TAB_ORDER = TABS.map((t) => t.id);

const BREAK_DISMISSED_KEY = "focusdial-break-dismissed";


function startOfToday() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}

function shortDate(d) {
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

// Fingerprint lock (Settings → This phone): covers the app until the
// phone's own fingerprint / face / PIN prompt succeeds. Asks once on its
// own; the button asks again.
// Asks on mount, each time the app comes back to the front (askSignal),
// and on every Unlock tap. Never blocks on an earlier request: the native
// side (AppLockPlugin) keeps only the newest, shows it once the app is in
// front, and answers "superseded" / "busy" for the ones it set aside,
// which aren't failures. (An earlier version waited for the first request
// to finish; Android had silently dropped it, so Unlock did nothing.)
function AppLockScreen({ onUnlocked, askSignal }) {
  const [failed, setFailed] = useState(false);
  const ask = useCallback(() => {
    setFailed(false);
    unlockApp()
      .then(onUnlocked)
      .catch((err) => {
        if (err?.code === "superseded" || err?.code === "busy") return;
        setFailed(true);
      });
  }, [onUnlocked]);
  useEffect(() => {
    ask();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [askSignal]);
  // Nothing behind the lock screen scrolls while it's up (shared counter,
  // scrollLock.js, so it can't leave scrolling off when the focus room is
  // also open).
  useEffect(() => freezeScroll(), []);
  return (
    <div className="fd-lock" role="dialog" aria-modal="true" aria-label="FocusDial is locked">
      <FocusMark />
      <p className="fd-lock__title">FocusDial is locked</p>
      {failed && <p className="fd-lock__hint">Not unlocked. Try again when you&apos;re ready.</p>}
      <button type="button" className="fd-btn fd-btn--start" onClick={ask}>
        Unlock
      </button>
    </div>
  );
}

export default function App({ user, onLogout, onUserUpdated }) {
  // Every place this app addresses someone by name (greeting, weekly
  // review title, streak message, push notifications) wants just the
  // first word of whatever's in `displayName` - see firstName's own
  // comment in format.js. Computed once here rather than at each call
  // site so there's one place, not several, doing that reduction.
  const userFirstName = user?.displayName ? firstName(user.displayName) : null;
  // The in-app splash. Skipped in an Android app that has its own native
  // launch screen (MainActivity holds it until the page is ready): two
  // splashes back to back would undo the instant open.
  const [showSplash, setShowSplash] = useState(() => !homeWidgetSupported());
  // Local-only, not persisted - "Skip for now" means "not this session,"
  // not "never ask again." See NamePromptModal for why that's the
  // deliberate choice rather than a stored dismissal flag.
  const [namePromptDismissed, setNamePromptDismissed] = useState(false);
  // "firstrun" (new to the Android app) or "whatsnew" (updated), decided once
  // the app has loaded and nothing else is asking for attention.
  const [welcome, setWelcome] = useState(null);
  const welcomeDecided = useRef(false);
  // Home-screen shortcuts (see manifest.webmanifest's `shortcuts`) deep
  // link via ?tab=... - read once at mount rather than defaulting to
  // "today" and switching in an effect, so there's no visible flash of
  // the wrong tab before the switch happens.
  const [activeTab, setTab] = useState(() => {
    const raw = new URLSearchParams(window.location.search).get("tab");
    const tab = LEGACY_TABS[raw] || raw;
    return VALID_TABS.has(tab) ? tab : "today";
  });
  // The pages slide (TabPager.jsx) and report back once one has taken over.
  // A link or a notification opens a tab at its top; the tab bar and swipes
  // bring it back where you left it.
  const pagerRef = useRef(null);
  const navRef = useRef(null);
  const setActiveTab = useCallback((next) => {
    if (pagerRef.current) pagerRef.current.goTo(next, { top: true });
    else setTab(next);
  }, []);
  // Set when a link elsewhere (e.g. Budgets tab's "Manage budgets")
  // wants Settings to open scrolled to and highlighting a specific
  // section, instead of just landing at the top. SettingsView consumes
  // and clears it once it's scrolled there.
  const [settingsScrollTarget, setSettingsScrollTarget] = useState(null);
  const [theme, setTheme] = useTheme();
  const [accent, setAccent, accentExtras] = useAccent();
  useStatusBarColor(theme, accent, accentExtras.seed + (accentExtras.systemColor || ""));
  const [nowTick, setNowTick] = useState(Date.now());
  const toast = useToast();
  const notifications = useNotifications();
  // Every event that's worth a toast is also worth a line in the bell
  // panel - one call keeps both in sync instead of duplicating the
  // payload at each of the six call sites below.
  const notify = useCallback(
    (payload) => {
      toast(payload);
      notifications.push(payload);
    },
    [toast, notifications]
  );

  const [tags, setTags] = useState([]);
  // Active + archived, fetched in parallel with the active-only `tags`
  // above. Only threaded to SessionLog (see below) - the one place that
  // needs to correctly display/edit a past session that already
  // references a tag someone's since archived, without surfacing
  // archived tags in every other "pick a tag" picker in the app.
  const [allTags, setAllTags] = useState([]);
  const [history, setHistory] = useState([]);
  const [budgets, setBudgets] = useState([]);
  const [deadlines, setDeadlines] = useState([]);
  const [reminders, setReminders] = useState([]);
  const [tasks, setTasks] = useState([]);
  // Real calendar events for the rest of today (see fetchTodaysBusyBlocks,
  // backend lib/google.js) - only ever set from a successful loadAll,
  // and only used to sharpen Open Slots' count; nothing downstream
  // treats an empty array here as "definitely free," since it's just as
  // likely to mean "not connected" as "no meetings today."
  const [todayBusyBlocks, setTodayBusyBlocks] = useState([]);
  const [googleConnected, setGoogleConnected] = useState(false);
  // Completed tasks with both a tag and an estimate, for the priority
  // engine's estimate-learning feature (Feature 2) - see GET
  // /tasks/completed for why this is fetched separately from the open
  // `tasks` list above rather than one combined endpoint.
  const [completedTasks, setCompletedTasks] = useState([]);
  const [settings, setSettings] = useState(DEFAULT_SETTINGS);
  // Null until enough labeled sessions exist to have trained one (see
  // routes/cron.js's checkQualityModelTraining) - priorityEngine.js's
  // predictedQualityScore already treats null as "no prediction, fall
  // back to the existing energy-fit heuristic alone."
  const [qualityModel, setQualityModel] = useState(null);
  // P(you finish the length you planned), same source; drives "today
  // looks like a 25-minute day" (learning.js suggestLengthToday).
  const [completionModel, setCompletionModel] = useState(null);
  // How the predictions made at the start of each session turned out.
  const [predictionScore, setPredictionScore] = useState(null);
  // What the app learned from your reactions (backend routes/learning.js):
  // { nextup: { theta, picks, skips }, corrections }. Null until loaded.
  const [learning, setLearning] = useState(null);
  // Bumped whenever a session is started/stopped or manually added
  // elsewhere on the Today tab (Timer, Manual entry) -- SessionLog fetches
  // its own paginated data independently (see its own component), so
  // this is the one signal it needs from outside itself: "something new
  // landed, go back to page 1 and reload."
  const [sessionsVersion, setSessionsVersion] = useState(0);

  // The currently-running timer session (or null), reported up from
  // TimerPanel via onRunningChange. Used below to build `liveSessions` -
  // `history` with this session's live elapsed time appended as a
  // virtual entry, so today's total/this week's bar/streak/heatmap
  // reflect an active session instead of staying frozen until it's
  // stopped and actually lands in `history`.
  const [runningSession, setRunningSession] = useState(null);

  const [waking, setWaking] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState(null);

  // Puts one loaded data set on screen (fresh from the server, or the
  // saved copy from offline.js, with any unsynced actions laid over it).
  // Saved plans and week moves, one row per day (backend routes/dayPlans.js).
  const [dayPlans, setDayPlans] = useState([]);
  // Morning check-ins, and when there were meetings (whys.js).
  const [checkins, setCheckins] = useState([]);
  const [meetings, setMeetings] = useState([]);
  // The brain: { on, today, log, record }. It lives on the server; this is what it last said.
  const [brain, setBrain] = useState(null);
  function upsertDayPlan(row) {
    if (row?.day) setDayPlans((prev) => [...prev.filter((p) => p.day !== row.day), row].sort((a, b) => (a.day < b.day ? -1 : 1)));
  }

  function applyData(d) {
    setTags(d.tags);
    setAllTags(d.allTags);
    setHistory(d.history);
    setBudgets(d.budgets);
    setDeadlines(d.deadlines);
    setReminders(d.reminders);
    setTasks(d.tasks);
    setCompletedTasks(d.completedTasks);
    if (d.settings) setSettings({ ...DEFAULT_SETTINGS, ...d.settings });
    setTodayBusyBlocks(d.busy?.blocks || []);
    setGoogleConnected(Boolean(d.busy?.connected));
    setQualityModel(usableQualityModel(d.qualityModel?.model));
    setCompletionModel(usableCompletionModel(d.qualityModel?.completionModel));
    setPredictionScore(d.qualityModel?.score || null);
    if (d.learning) setLearning(d.learning);
    if (d.dayPlans) setDayPlans(d.dayPlans);
    if (d.checkins) setCheckins(d.checkins);
    if (d.brain) setBrain(d.brain);
  }

  // Offline / instant open (offline.js): whether what's on screen is the
  // saved copy because the server can't be reached, and how many actions
  // are waiting to sync.
  const [offlineMode, setOfflineMode] = useState(false);
  const [pendingCount, setPendingCount] = useState(0);
  const freshRef = useRef(false);

  // The saved copy, with unsynced actions over it. Returns false if
  // there's none for this person.
  async function showSavedCopy() {
    const snap = await loadSnapshot(user?.id);
    if (!snap) return false;
    applyData(applyPending(snap.data, await pendingOps()));
    setError(null);
    setLoaded(true);
    return true;
  }

  async function loadAll() {
    // Anything done offline goes first, so the fresh load includes it.
    if ((await pendingOps()).length > 0) await flushOutbox().catch(() => {});
    // Up to 3 attempts with a short, increasing delay - absorbs a
    // transient blip (spotty wifi, a mobile network handoff) rather than
    // showing an error banner for what's usually a half-second hiccup.
    // apiFetch already retries a single request once internally (see its
    // own comment), but that doesn't help here - a Promise.all of many
    // requests only needs ONE unlucky one to fail the whole batch.
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const [
          tagData,
          allTagData,
          hist,
          budgetData,
          deadlineData,
          reminderData,
          taskData,
          completedTaskData,
          settingsData,
          busyData,
          qualityModelData,
          learningData,
          dayPlanData,
          brainData,
          checkinData,
        ] = await Promise.all([
          listTags(),
          listTags(true),
          getSessionHistory(),
          listBudgets(),
          listDeadlines(),
          listReminders(),
          listTasks(),
          listCompletedTasks(),
          getSettings().catch((err) => (isNetworkError(err) ? Promise.reject(err) : DEFAULT_SETTINGS)),
          // The route itself already degrades gracefully (returns
          // connected:false or an empty blocks array rather than
          // erroring) if Google isn't connected or is briefly
          // unreachable - this catch is only for this one request
          // failing to reach FocusDial's own backend at all, same as
          // settings' catch just above.
          getTodayBusyBlocks().catch(() => ({ connected: false, blocks: [] })),
          // Same reasoning as settings/busy-blocks above - a failed
          // fetch here degrades to "no prediction," never blocks the
          // rest of the screen from loading.
          getQualityModel().catch(() => ({ model: null })),
          // Same: nothing learned yet just means default behaviour.
          getLearning().catch(() => null),
          // Past plans and week moves: without them the plan still works, it
          // just has nothing to look back on.
          listDayPlans().catch(() => null),
          // Without it the app plans the day itself, as before.
          getBrain().catch(() => null),
          listCheckins().catch(() => null),
        ]);
        const data = {
          tags: tagData,
          allTags: allTagData,
          history: hist,
          budgets: budgetData,
          deadlines: deadlineData,
          reminders: reminderData,
          tasks: taskData,
          completedTasks: completedTaskData,
          settings: settingsData,
          busy: busyData,
          qualityModel: qualityModelData,
          learning: learningData,
          dayPlans: dayPlanData,
          brain: brainData,
          checkins: checkinData,
        };
        freshRef.current = true;
        // What the server said, as the next saved copy; on screen, with
        // anything still unsynced laid over it.
        saveSnapshot(user?.id, data);
        applyData(applyPending(data, await pendingOps()));
        setOfflineMode(false);
        setError(null);
        setLoaded(true);
        return;
      } catch (err) {
        // No connection: the saved copy is the app until it's back.
        if (isNetworkError(err) && (await showSavedCopy())) {
          setOfflineMode(true);
          return;
        }
        if (attempt === 2) {
          setError(err.message);
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 1000 * (attempt + 1)));
      }
    }
  }

  // Instant open: the saved copy goes on screen at once, unless fresh data
  // somehow beat it there.
  useEffect(() => {
    loadSnapshot(user?.id).then((snap) => {
      if (snap && !freshRef.current) showSavedCopy();
    });
    refreshOutboxCount();
    const offCount = onOutboxChange(setPendingCount);
    const offConflict = onSyncConflict(() =>
      toast({
        title: "Saved your offline session",
        body: "Another device already had a session running, so yours was saved as finished at the time it synced.",
      })
    );
    // Back online: sync and refresh. While offline, check every 30s too,
    // since phones don't always announce it.
    const onOnline = () => loadAll();
    window.addEventListener("online", onOnline);
    return () => {
      offCount();
      offConflict();
      window.removeEventListener("online", onOnline);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // ---- App round: native behaviour (native.js) ----
  // The app lock: on at start-up and after a minute in the background.
  const [locked, setLocked] = useState(() => isAppLockEnabled());
  const [lockAsk, setLockAsk] = useState(0);
  const lockedRef = useRef(locked);
  lockedRef.current = locked;
  const activeTabRef = useRef(activeTab);
  activeTabRef.current = activeTab;
  useEffect(() => {
    initBackGesture({
      isLocked: () => lockedRef.current,
      notOnHome: () => activeTabRef.current !== "today",
      goHome: () => setActiveTab("today"),
    });
    // Lock after the chosen time away (Settings → This phone → Lock
    // after; default immediately). With "Immediately" the lock screen goes
    // up as the app leaves, so the app switcher's preview shows it too.
    // A quick trip to one of the app's own system screens (fingerprint
    // prompt, add widget/tile, Do Not Disturb access, Google sign-in)
    // doesn't count as leaving (native.js lockSuppressed).
    let wentAwayAt = null;
    let quickTrip = false;
    const offActive = onAppActiveChange((background) => {
      if (!isAppLockEnabled()) return;
      if (background) {
        wentAwayAt = Date.now();
        quickTrip = lockSuppressed();
        if (lockOnLeave({ afterSeconds: appLockAfterSeconds(), quickTrip })) setLocked(true);
        return;
      }
      const awayMs = wentAwayAt == null ? 0 : Date.now() - wentAwayAt;
      const lock = lockOnReturn({ awayMs, afterSeconds: appLockAfterSeconds(), quickTrip, authSettling: lockSuppressed() && !quickTrip });
      wentAwayAt = null;
      quickTrip = false;
      endLockSuppression();
      if (lock) setLocked(true);
      // Back in the app: the lock screen (if up) asks for the fingerprint now.
      setLockAsk((n) => n + 1);
    });
    // Shortcuts, shares and links from outside: switch to Today and let
    // the right component carry it out (appActions.js).
    const offActions = onAppAction((action) => {
      setActiveTab("today");
      postAppAction(action);
    });
    // Installed web app: the system share sheet opens /?title=…&text=…&url=…
    // (manifest.webmanifest share_target; the browser replaces the query
    // with the shared fields, so their presence is the signal).
    const params = new URLSearchParams(window.location.search);
    // Installed web app shortcuts (manifest.webmanifest "shortcuts").
    if (params.get("start")) postAppAction({ type: "start", minutes: Number(params.get("start")) || null });
    if (params.get("addtask") === "1") postAppAction({ type: "task", title: "" });
    const isShare = params.has("title") || params.has("text") || params.has("url");
    if (isShare) {
      const title = sharedToTaskTitle({ title: params.get("title"), text: params.get("text"), url: params.get("url") });
      if (title) postAppAction({ type: "task", title });
    }
    if (isShare || params.has("start") || params.has("addtask")) {
      window.history.replaceState(null, "", window.location.pathname);
    }
    return () => {
      offActive();
      offActions();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!offlineMode) return undefined;
    const id = setInterval(() => loadAll(), 30000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [offlineMode]);


  // TagManager's create/delete/archive/unarchive only ever change the
  // tags table - nothing about sessions, budgets, deadlines, reminders,
  // tasks, or settings. Refetching all of those (loadAll's 7 parallel
  // calls, including the full session history - potentially thousands
  // of rows) just to reflect a tag edit was real, measurable overhead,
  // not just a feeling: archiving a tag visibly took as long as the
  // slowest of those 7 requests instead of the one PATCH it actually
  // needed. This refetches only what TagManager can actually change.
  async function refreshTags() {
    const [tagData, allTagData] = await Promise.all([listTags(), listTags(true)]);
    setTags(tagData);
    setAllTags(allTagData);
  }

  // Same "just refetch the one thing that changed" reasoning as
  // refreshTags above - the risk-reminder automation effect below only
  // ever touches reminders, so a full loadAll() (9 parallel requests,
  // including the whole session history) would be a lot of unrelated
  // work just to show one new reminder.
  async function refreshReminders() {
    setReminders(await listReminders());
  }

  // After a session is saved, the only server data that can have changed
  // is the session itself (we have it - the API returns the row) and
  // tasks (one may have been marked done, and starting touches its
  // staleness clock). Deadline and budget progress are computed here from
  // `history`, so they update from the upsert alone. This replaced a full
  // loadAll() - 11 requests including the entire session history - after
  // every stop, start and manual entry.
  async function refreshTasks() {
    try {
      const [taskData, completedTaskData] = await Promise.all([listTasks(), listCompletedTasks()]);
      setTasks(taskData);
      setCompletedTasks(completedTaskData);
    } catch {
      // Not worth an error banner: the next full refresh catches up.
    }
  }

  function upsertHistory(session) {
    if (!session?.id || !session.started_at || !session.ended_at) return false;
    setHistory((prev) => {
      const i = prev.findIndex((s) => s.id === session.id);
      if (i === -1) return [...prev, session].sort((a, b) => new Date(a.started_at) - new Date(b.started_at));
      const next = prev.slice();
      next[i] = { ...prev[i], ...session };
      return next;
    });
    return true;
  }

  useEffect(() => {
    setSlowRequestHandler(setWaking);
    loadAll();

    // Registers the browser's real UTC offset with the backend once per
    // load, so the cron job (see backend/src/routes/cron.js) can
    // approximate "what day/hour is it for this person" for streak and
    // deadline checks made while the app itself is closed. Sign is
    // flipped because JS's getTimezoneOffset() is backwards from the
    // usual +N convention (returns -60 for UTC+1, not +60).
    //
    // Also registers the real IANA zone name (e.g. "Africa/Lagos") when
    // the browser exposes one (universally supported in evergreen
    // browsers at this point) -- cron.js prefers this over the raw
    // offset, since a fixed offset alone can't account for DST
    // transitions. Both are sent; the offset stays as a fallback for
    // whatever cron.js can't resolve the zone name for.
    let resolvedTimezone = null;
    try {
      resolvedTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone || null;
    } catch {
      // Intl unavailable/misconfigured -- offset-only fallback below.
    }
    updateSettings({
      timezone_offset_minutes: -new Date().getTimezoneOffset(),
      timezone: resolvedTimezone,
    }).catch(() => {});

    // Android app: notification taps + keeping the FCM token current.
    initNativePush();

    // Backend's OAuth callback (routes/googleAuth.js) redirects back
    // here with this query param rather than the frontend polling for
    // connection state - the handshake itself happens entirely on
    // Google's + the backend's side, so this is just picking up the
    // result. history.replaceState strips the param afterward so a
    // refresh doesn't re-show the toast.
    const params = new URLSearchParams(window.location.search);
    const googleAuthResult = params.get("googleAuth");
    const authResult = params.get("authResult");
    if (googleAuthResult === "connected") {
      toast({ title: "Google Calendar connected", body: "Deadlines and reminders will now sync." });
    } else if (googleAuthResult === "error") {
      toast({ title: "Couldn't connect Google Calendar", body: "Please try again.", tone: "danger" });
    } else if (authResult === "success") {
      // The failure case (authResult=error) is handled in AuthGate.jsx
      // instead - a failed sign-in never reaches this component at all,
      // since AuthRoot only renders App once there's an authenticated
      // user.
      toast({ title: "Signed in with Google" });
    }
    if (googleAuthResult) {
      params.delete("googleAuth");
    }
    if (authResult) {
      params.delete("authResult");
    }
    if (params.has("tab")) {
      params.delete("tab");
    }
    if (googleAuthResult || authResult || window.location.search.includes("tab=")) {
      const cleaned = `${window.location.pathname}${params.toString() ? `?${params}` : ""}`;
      window.history.replaceState({}, "", cleaned);
    }

    // Drives the streak-at-risk check and the in-app reminder toasts
    // without needing fresh server data - just re-evaluates the current
    // time every minute.
    const tickTimer = setInterval(() => setNowTick(Date.now()), 60000);

    return () => {
      setSlowRequestHandler(null);
      clearInterval(tickTimer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Optimistic settings update: flip the toggle immediately, persist in
  // the background, and roll back if the server rejects it. Keeps the
  // Settings switches feeling instant while staying the single source of
  // truth the notification logic below reads from.
  async function updateSetting(key, value) {
    const prev = settings;
    setSettings((s) => ({ ...s, [key]: value }));
    try {
      await updateSettings({ [key]: value });
    } catch (err) {
      setSettings(prev);
      toast({ title: "Couldn't save that setting", body: err.message, tone: "danger" });
    }
  }

  // Several settings that must change together (the active-hours pair).
  async function updateSettingsBatch(patch) {
    const prev = settings;
    setSettings((s) => ({ ...s, ...patch }));
    try {
      await updateSettings(patch);
    } catch (err) {
      setSettings(prev);
      toast({ title: "Couldn't save that setting", body: err.message, tone: "danger" });
    }
  }

  // `history` plus the running session's live elapsed time, if one is
  // active - clamped so the very first tick after starting a timer
  // (before nowTick has caught up) can't produce a negative duration.
  // Everything that should feel "live" (today's total, this week's/
  // month's current bar, the heatmap's today cell, streak, deadline
  // pace) is derived from this instead of raw `history`. Deliberately
  // NOT used for the Session Log or the day-detail modal's session
  // list - those are meant to show actual completed records, the same
  // way they never showed an in-progress session before this existed.
  const liveSessions = useMemo(() => {
    if (!runningSession) return history;
    const startedAtMs = new Date(runningSession.started_at).getTime();
    const endedAt = new Date(Math.max(nowTick, startedAtMs));
    return [...history, { ...runningSession, ended_at: endedAt.toISOString() }];
  }, [history, runningSession, nowTick]);

  const summary = useMemo(
    () =>
      computeSummary(
        liveSessions,
        settings.rest_day_of_week ?? null,
        settings.streak_recovery_grace_enabled ?? false,
        settings.skip_breaks !== false
      ),
    [liveSessions, settings.rest_day_of_week, settings.streak_recovery_grace_enabled, settings.skip_breaks]
  );

  // "Welcome back" after a break (7+ days with nothing logged, see
  // analytics.js "Breaks"): shown while you're still away and for 3 days
  // after you return, until dismissed. Dismissal is remembered per break.
  const [dismissedBreak, setDismissedBreak] = useState(() => {
    try {
      return localStorage.getItem(BREAK_DISMISSED_KEY);
    } catch {
      return null;
    }
  });
  const breakNote = useMemo(() => {
    const b = summary.latestBreak;
    if (!b || settings.skip_breaks === false) return null;
    const key = b.from.toISOString();
    if (key === dismissedBreak) return null;
    const daysSinceReturn = (startOfToday().getTime() - b.to.getTime()) / 86400000 - 1;
    if (!b.ongoing && daysSinceReturn > 3) return null;
    return { ...b, key };
  }, [summary.latestBreak, settings.skip_breaks, dismissedBreak]);

  function dismissBreakNote(countIt) {
    if (!breakNote) return;
    try {
      localStorage.setItem(BREAK_DISMISSED_KEY, breakNote.key);
    } catch {
      // storage unavailable: it just shows again next load
    }
    setDismissedBreak(breakNote.key);
    if (countIt) {
      updateSetting("skip_breaks", false);
      toast({ title: "Breaks now count as zero days", body: "Turn it back on any time in Settings → Streak.", tone: "default" });
    }
  }
  // Learned from completed history only, deliberately not liveSessions -
  // the running session (if any) has no note/task yet to learn from, and
  // even if it did, using words from the session you're *currently*
  // trying to match against to also help decide its own match would be
  // circular.
  const tagVocabulary = useMemo(() => buildTagVocabulary(history), [history]);
  // Your usual hours per weekday (profile.js). Computed ahead of the
  // rest of the profile because the planner needs it, and the profile in
  // turn reads finished deadlines. Keyed on the calendar day so it isn't
  // redone every minute; history only changes when a session is saved.
  const dayKey = new Date(nowTick).toDateString();
  const weekdayProfile = useMemo(
    () => computeWeekdayProfile(history, new Date(), { skipBreaks: settings.skip_breaks !== false }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [history, settings.skip_breaks, dayKey]
  );
  const weekdayHours = weekdayProfile?.hours || null;
  const budgetsWithProgress = useMemo(
    () => computeBudgetProgress(budgets, liveSessions),
    [budgets, liveSessions]
  );
  const deadlinesWithProgress = useMemo(
    () =>
      computeDeadlineProgress(deadlines, liveSessions, summary.avgDailyFocusSeconds, {
        restDayOfWeek: settings.rest_day_of_week ?? null,
        weekdayHours,
      }),
    [deadlines, liveSessions, summary.avgDailyFocusSeconds, settings.rest_day_of_week, weekdayHours]
  );
  // ---- Odds for today, the week and each deadline (dayOdds.js) ----
  // Past days change only with the history; "now" moves once a minute.
  const pastDays = useMemo(
    () => prepareDays(history, new Date(), { skipBreaks: settings.skip_breaks !== false }).days,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [history, settings.skip_breaks, dayKey]
  );
  const budgetDays = useMemo(
    () =>
      new Map(
        budgets.map((b) => [
          b.id,
          prepareDays(history, new Date(), { skipBreaks: settings.skip_breaks !== false, tagIds: new Set((b.tags || []).map((t) => t.id)) }).days,
        ])
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [history, budgets, settings.skip_breaks, dayKey]
  );
  const oddsMinute = Math.floor((nowTick - new Date(nowTick).setHours(0, 0, 0, 0)) / 60000);
  const doneMinutes = Math.floor(summary.todaySeconds / 60);
  const odds = useMemo(() => {
    const now = new Date(nowTick);
    const state = { days: pastDays, minute: oddsMinute, done: doneMinutes };
    const goalMinutes = settings.daily_focus_goal_seconds ? settings.daily_focus_goal_seconds / 60 : null;
    const left = daysLeftInWeek(now);
    const budgetOdds = new Map();
    for (const b of budgetsWithProgress) {
      if (!(b.tags || []).length || !(b.targetSeconds > 0)) continue;
      const done = (b.dayTotals?.[(now.getDay() + 6) % 7] || 0) / 60;
      const o = aheadOdds({ days: budgetDays.get(b.id) || [], minute: oddsMinute, done }, b.remainingSeconds / 60, left);
      if (o) budgetOdds.set(b.id, o);
    }
    // Deadlines share the day: each needs its own hours and those of the ones
    // due before it, the same rule as their status (capacity.js).
    const deadlineOdds = new Map();
    let need = 0;
    const open = deadlinesWithProgress.filter((d) => d.status !== "done" && d.status !== "archived" && d.dueAt.getTime() > now.getTime());
    for (const d of [...open].sort((a, b) => a.dueAt - b.dueAt)) {
      need += d.remainingHours * 60;
      const dueDay = new Date(d.dueAt.getFullYear(), d.dueAt.getMonth(), d.dueAt.getDate());
      const whole = Math.round((dueDay - new Date(now.getFullYear(), now.getMonth(), now.getDate())) / 86400000);
      const dueMinute = Math.min(1440, Math.ceil((d.dueAt - dueDay) / 60000));
      const o = aheadOdds(state, need, whole === 0 ? 0 : whole - 1 + dueMinute / 1440, whole === 0 ? { untilMinute: dueMinute } : {});
      if (o && d.remainingHours > 0) deadlineOdds.set(d.id, o);
    }
    const week = aheadOdds(state, 0, left);
    return {
      today: todayOdds(pastDays, { minute: oddsMinute, done: doneMinutes, goalMinutes }),
      weekEndHours: week ? summary.weekSeconds / 3600 + week.expected / 60 : null,
      budgets: budgetOdds,
      deadlines: deadlineOdds,
    };
    // Once a minute is enough: nowTick itself ticks every second.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pastDays, budgetDays, oddsMinute, doneMinutes, dayKey, budgets, deadlines, settings.daily_focus_goal_seconds]);
  // The biggest budget still open stands for "this week" on Today.
  const mainBudget = budgetsWithProgress.filter((b) => odds.budgets.has(b.id)).sort((a, b) => b.targetSeconds - a.targetSeconds)[0];
  const mainBudgetOdds = mainBudget ? { name: mainBudget.name, targetSeconds: mainBudget.targetSeconds, actualSeconds: mainBudget.actualSeconds, ...odds.budgets.get(mainBudget.id) } : null;
  const weekEndBucket = odds.weekEndHours == null ? null : Math.round(odds.weekEndHours * 4) / 4;
  // Yesterday explained, how these odds have done, and whether early days hold more.
  const dayInsight = useMemo(() => {
    const y = pastDays[0];
    const isYesterday = y && Math.round((startOfToday().getTime() - y.date.getTime()) / 86400000) === 1;
    return {
      why: isYesterday ? whyDay(pastDays, 0) : null,
      check: checkDays(pastDays, settings.daily_focus_goal_seconds ? settings.daily_focus_goal_seconds / 60 : null),
      start: startEffect(pastDays),
    };
  }, [pastDays, settings.daily_focus_goal_seconds]);

  // This week's promises (budgets + deadline work) against your pace -
  // see computeWeekCommitment in capacity.js. Shown on Plan.
  const weekCommitment = useMemo(() => {
    const now = new Date(nowTick);
    const weekEnd = new Date(now);
    weekEnd.setHours(0, 0, 0, 0);
    // Monday-start weeks (same as budgets): end of this Sunday.
    weekEnd.setDate(weekEnd.getDate() + ((7 - weekEnd.getDay()) % 7) + 1);
    return computeWeekCommitment({
      budgets: budgetsWithProgress.map((b) => ({
        id: b.id,
        name: b.name,
        targetHours: (b.targetSeconds || 0) / 3600,
        remainingHours: Math.max(0, (b.targetSeconds || 0) - (b.actualSeconds || 0)) / 3600,
        tagIds: new Set((b.tags || []).map((t) => t.id)),
      })),
      deadlines: deadlinesWithProgress
        .filter((d) => d.status !== "done" && d.status !== "archived")
        .map((d) => ({
          id: d.id,
          tagId: d.tag_id ?? null,
          remainingHours: d.remainingHours,
          ownHoursPerDay: d.ownHoursPerDayNeeded,
          dueMs: d.dueAt.getTime(),
        })),
      avgDailyHours: summary.avgDailyFocusSeconds / 3600,
      nowMs: now.getTime(),
      weekEndMs: weekEnd.getTime(),
      restDayOfWeek: settings.rest_day_of_week ?? null,
      weekdayOf: (ms) => new Date(ms).getDay(),
      weekdayHours,
    });
  }, [budgetsWithProgress, deadlinesWithProgress, summary.avgDailyFocusSeconds, settings.rest_day_of_week, nowTick, weekdayHours]);
  const riskDigest = useMemo(
    () => computeRiskDigest({ budgetsProgress: budgetsWithProgress, deadlinesProgress: deadlinesWithProgress }),
    [budgetsWithProgress, deadlinesWithProgress]
  );
  const weeklyReview = useMemo(
    () => computeWeeklyReview({ sessions: liveSessions, deadlinesProgress: deadlinesWithProgress, reminders }),
    [liveSessions, deadlinesWithProgress, reminders]
  );
  const monthlyReview = useMemo(() => computeMonthlyReview({ sessions: liveSessions }), [liveSessions]);
  const deadlineTrackRecord = useMemo(
    () => computeDeadlineTrackRecord(deadlinesWithProgress),
    [deadlinesWithProgress]
  );

  // The focus profile (profile.js): how this person works, compiled from
  // everything logged. Built from completed history only (a running
  // session has no rating or final length yet). The live totals it uses
  // for forecasts are rounded to 10 minutes so a running timer doesn't
  // rebuild it every tick.
  const doneDeadlines = useMemo(
    () => deadlinesWithProgress.filter((d) => d.status === "done"),
    // Only finished deadlines matter, and they don't change while a timer runs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [deadlines, history]
  );
  const tenMin = (sec) => Math.floor(sec / 600) * 600;
  // A rhythm shift the person said is wrong (You page) isn't re-learned from.
  const ignoreShiftSignature = learning?.corrections?.rhythmShift?.signature ?? null;
  const weekSoFarBucket = tenMin(summary.weekSeconds);
  
  const todayBucket = tenMin(summary.todaySeconds);
  const allTimeBucket = tenMin(summary.allTimeSeconds);
  const profile = useMemo(
    () =>
      computeProfile({
        sessions: history,
        completedTasks,
        deadlinesProgress: doneDeadlines,
        deadlineTrackRecord,
        tags: allTags,
        restDayOfWeek: settings.rest_day_of_week ?? null,
        skipBreaks: settings.skip_breaks !== false,
        weekSoFarSeconds: weekSoFarBucket,
        todaySeconds: todayBucket,
        allTimeSeconds: allTimeBucket,
        now: new Date(),
        ignoreShiftSignature,
        weekEndHours: weekEndBucket,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [history, completedTasks, doneDeadlines, allTags, settings.rest_day_of_week, settings.skip_breaks, weekSoFarBucket, todayBucket, allTimeBucket, dayKey, ignoreShiftSignature, weekEndBucket]
  );

  // ---- Adaptive learning (learning.js; HANDOVER "Adaptive learning") ----
  // Corrections from the You page switch off what they correct: a peak
  // window you said is wrong stops steering Next up, a sweet spot you said
  // is wrong stops setting the default length.
  const corrections = learning?.corrections || null;
  const rankingPeak = useMemo(
    () => (isCorrected(corrections, "peakWindow", signatureFor.peakWindow(profile.peakWindow)) ? null : profile.peakWindow),
    [corrections, profile.peakWindow]
  );
  const insightOfTheDay = useMemo(
    () =>
      computeInsightOfTheDay({
        summary,
        budgetsProgress: budgetsWithProgress,
        deadlinesProgress: deadlinesWithProgress,
        displayName: userFirstName,
        peakWindow: rankingPeak,
      }),
    [summary, budgetsWithProgress, deadlinesWithProgress, userFirstName, rankingPeak]
  );
  // Next up weights tuned by what you actually pick.
  const rankingWeights = useMemo(() => effectiveWeights(learning?.nextup?.theta), [learning?.nextup?.theta]);
  const sweetSpotTrusted = profile.sweetSpot && !isCorrected(corrections, "sweetSpot", signatureFor.sweetSpot(profile.sweetSpot));
  // Today's length, from the completion model. Recomputed on the ten-
  // minute live-total buckets so it follows the day without ticking.
  const lengthToday = useMemo(() => {
    const l = suggestLengthToday(completionModel, {
      sessions: history,
      now: new Date(),
      sweetSpotMinutes: sweetSpotTrusted ? profile.sweetSpot.minutes : null,
    });
    return l && !isCorrected(corrections, "lengthToday", signatureFor.lengthToday(l)) ? l : null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [completionModel, history, todayBucket, sweetSpotTrusted, corrections, dayKey]);

  async function handleCorrect(key, signature) {
    try {
      setLearning(await correctFinding(key, signature));
    } catch {
      toast({ title: "Couldn't save that", body: "Try again in a moment.", tone: "danger" });
    }
  }
  async function handleUndoCorrection(key) {
    try {
      setLearning(await undoCorrection(key));
    } catch {
      toast({ title: "Couldn't undo that", body: "Try again in a moment.", tone: "danger" });
    }
  }
  // After which session your focus drops, and what pulls you away.
  const { stopPoint, distractions, limits } = useMemo(() => {
    const now = new Date();
    const stop = learnStopPoint(history, now);
    const away = learnDistractions(history, allTags, now);
    const ok = (key, v) => (v && !isCorrected(corrections, key, signatureFor[key](v)) ? v : null);
    return { stopPoint: ok("stopPoint", stop), distractions: ok("distractions", away), limits: { stop, away } };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [history, allTags, corrections, dayKey]);
  // What goes with good and bad days (whys.js), as found; You leaves out what
  // was corrected. The calendar is asked once a day, when Insights is opened.
  useEffect(() => {
    if (activeTab !== "insights" || !googleConnected || offlineMode) return;
    getCalendarLoad()
      .then((d) => d.events && setMeetings(d.events))
      .catch(() => {});
  }, [activeTab === "insights", googleConnected, offlineMode, dayKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const reasons = brain?.reasons;
  const whys = useMemo(() => {
    const now = new Date();
    const base = { history, now, restDay: settings.rest_day_of_week ?? null, skipBreaks: settings.skip_breaks !== false };
    const waiting = [];
    if (checkins.length > 0 && checkins.length < MIN_CHECKINS) waiting.push(`${checkins.length} of ${MIN_CHECKINS} mornings answered`);
    if (reasons?.length > 0 && reasons.length < MIN_REASONS) waiting.push(`${reasons.length} of ${MIN_REASONS} missed sessions explained`);
    return {
      checkins: checkinFinding({ ...base, checkins }),
      meetings: meetingFinding({ ...base, events: meetings, activeStart: settings.active_hours_start ?? 9, activeEnd: settings.active_hours_end ?? 21 }),
      device: deviceFinding(base),
      greatPart: greatFinding(base),
      pullApps: appFinding(base),
      missReason: reasonFinding(reasons),
      waiting,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [history, checkins, meetings, reasons, settings.rest_day_of_week, settings.skip_breaks, settings.active_hours_start, settings.active_hours_end, dayKey]);
  async function handleCheckin(day, answer) {
    try {
      const row = await saveCheckin(day, answer);
      setCheckins((list) => [...list.filter((c) => c.day !== row.day), row]);
      return true;
    } catch {
      toast({ title: "Couldn't save that", body: "Try again in a moment.", tone: "danger" });
      return false;
    }
  }
  // Finished work to compare a new task with (taskGuess.js).
  const workLog = useMemo(() => buildWorkLog(history, tasks), [history, tasks]);
  const guessByTask = useMemo(() => {
    const m = new Map();
    for (const t of tasks) {
      if (t.estimate_minutes) continue;
      const g = guessMinutes(t.title, t.tag_id, workLog);
      if (g) m.set(t.id, g.minutes);
    }
    return m;
  }, [tasks, workLog]);
  // Everything learned, in one prop for the views that show or use it.
  const learned = {
    weights: rankingWeights,
    nextup: learning?.nextup || null,
    corrections,
    lengthToday,
    sweetSpot: sweetSpotTrusted ? profile.sweetSpot : null,
    qualityModel,
    completionModel,
    predictionScore,
    dayInsight,
    peakWindow: rankingPeak,
    onReaction: setLearning,
    stopPoint, // set aside if corrected; `limits` has them as found, for You
    distractions,
    limits,
    whys,
    planHabits: null, // filled in below, once past plans are read
    onCorrect: handleCorrect,
    onUndoCorrection: handleUndoCorrection,
  };

  // Priority engine (Features 1-6, priorityEngine.js). `allTags` rather
  // than the active-only `tags` - a session logged under a tag that's
  // since been archived should still count toward that tag's historical
  // share in computeCategoryBalance and its typical-length in
  // computeTagTypicalSeconds, the same reason SessionLog below already
  // needs allTags rather than tags for displaying past sessions
  // correctly. Recomputed on nowTick like goalProjection above, so the
  // ranking's urgency/staleness/energy-fit factors (all time-dependent)
  // don't quietly go stale while the tab just sits open.
  const priorityRanking = useMemo(
    () => computePriorityRanking(tasks, history, completedTasks, allTags, new Date(nowTick), qualityModel, rankingPeak, rankingWeights),
    [tasks, history, completedTasks, allTags, nowTick, qualityModel, rankingPeak, rankingWeights]
  );
  const [suggestionDismissedAt, dismissSuggestion] = useSuggestionDismissals();
  const suggestion = useMemo(
    () =>
      computeUnscheduledSuggestion({
        categoryBalance: priorityRanking.categoryBalance,
        typeHourStrength: priorityRanking.typeHourStrength,
        tagTypicalSeconds: priorityRanking.tagTypicalSeconds,
        hourlyTagSuggestions: summary.hourlyTagSuggestions,
        topRankedScore: priorityRanking.ranked[0]?.score ?? null,
        dismissedAt: suggestionDismissedAt,
        now: new Date(nowTick),
      }),
    [priorityRanking, summary.hourlyTagSuggestions, suggestionDismissedAt, nowTick]
  );
  // Every "Start" in the app uses your sweet spot as the default length
  // until you choose one (sessionPrefs.js).
  // Since adaptive learning: today's learned length when there is one,
  // else the sweet spot, unless you said that's wrong.
  const defaultLength = lengthToday?.minutes ?? (sweetSpotTrusted ? profile.sweetSpot.minutes : null);
  useEffect(() => {
    setSuggestedLength(defaultLength);
  }, [defaultLength]);

  // The models refit a few seconds after sessions change (backend
  // lib/modelTraining.js). Pick up the new fit shortly after, so what the
  // app suggests follows what you just did without a reload.
  const historyLen = history.length;
  const ratedLen = useMemo(() => history.filter((s) => s.quality).length, [history]);
  useEffect(() => {
    if (!loaded) return undefined;
    const t = setTimeout(() => {
      getQualityModel()
        .then((d) => {
          setQualityModel(usableQualityModel(d?.model));
          setCompletionModel(usableCompletionModel(d?.completionModel));
          setPredictionScore(d?.score || null);
        })
        .catch(() => {});
    }, 8000);
    return () => clearTimeout(t);
  }, [historyLen, ratedLen, loaded]);


  // In-app version of the same "streak at risk" check the backend cron
  // job does for push notifications - this one only needs to run while
  // the app is actually open. A configured rest day is never "at risk"
  // since it doesn't break the streak either way (see analytics.js).
  // Same for a still-available recovery grace: if this week's one
  // protected miss hasn't been spent yet, missing today would just
  // consume it rather than actually break the streak, so it's not
  // "at risk" in the sense this banner is warning about.
  const streakAtRisk = useMemo(() => {
    const nowDate = new Date(nowTick);
    const hour = nowDate.getHours();
    const isRestDay = settings.rest_day_of_week != null && nowDate.getDay() === settings.rest_day_of_week;
    const graceCovers = settings.streak_recovery_grace_enabled && summary.streakGraceAvailable;
    return hour >= 19 && summary.todaySeconds === 0 && summary.streakDays > 0 && !isRestDay && !graceCovers;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    nowTick,
    summary.todaySeconds,
    summary.streakDays,
    summary.streakGraceAvailable,
    settings.rest_day_of_week,
    settings.streak_recovery_grace_enabled,
  ]);

  // Same-pace "will I hit today's goal" projection, only worth surfacing
  // once enough of the day has actually happened to extrapolate from
  // (see computeGoalProjection) and only shown in the evening window - // an 11am reminder about tonight's goal is noise, not signal.
  const goalProjection = useMemo(() => {
    const nowDate = new Date(nowTick);
    if (nowDate.getHours() < 18) return null;
    return computeGoalProjection({
      todaySeconds: summary.todaySeconds,
      dailyGoalSeconds: settings.daily_focus_goal_seconds,
      now: nowDate,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nowTick, summary.todaySeconds, settings.daily_focus_goal_seconds]);

  // ---- Plans that look back (dayReview.js) and ahead (weekPlan.js) ----
  const todayPlan = useMemo(() => dayPlans.find((p) => p.day === localDayKey(new Date(nowTick))) || null, [dayPlans, nowTick]);
  // What past plans say about how much to plan; corrected findings are left out.
  const planHabits = useMemo(() => {
    const h = learnPlanHabits(dayPlans, history, new Date());
    return {
      load: h.load && !isCorrected(corrections, "planLoad", signatureFor.planLoad(h.load)) ? h.load : null,
      late: h.late && !isCorrected(corrections, "planLate", signatureFor.planLate(h.late)) ? h.late : null,
      raw: h,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dayPlans, history, corrections, dayKey]);
  learned.planHabits = planHabits.raw;
  const todaySessionsForPlan = useMemo(() => {
    const key = new Date(nowTick).toDateString();
    return liveSessions.filter((s) => new Date(s.started_at).toDateString() === key);
  }, [liveSessions, nowTick]);
  const loggedTodayByTag = useMemo(() => {
    const m = new Map();
    const midnight = startOfToday().getTime();
    for (const s of liveSessions) {
      const sec = (new Date(s.ended_at).getTime() - Math.max(midnight, new Date(s.started_at).getTime())) / 1000;
      if (s.tag_id && sec > 0) m.set(s.tag_id, (m.get(s.tag_id) || 0) + sec);
    }
    return m;
  }, [liveSessions]);
  const pinsByDay = useMemo(() => Object.fromEntries(dayPlans.filter((p) => p.pins && Object.keys(p.pins).length).map((p) => [p.day, p.pins])), [dayPlans]);
  const weekPlan = useMemo(
    () =>
      buildWeekPlan({
        deadlines: deadlinesWithProgress,
        budgets: budgetsWithProgress,
        avgDailyHours: summary.avgDailyFocusSeconds / 3600,
        weekdayHours,
        restDayOfWeek: settings.rest_day_of_week ?? null,
        todayLoggedSeconds: summary.todaySeconds,
        loggedTodayByTag,
        pinsByDay,
        now: new Date(nowTick),
      }),
    [deadlinesWithProgress, budgetsWithProgress, summary.avgDailyFocusSeconds, weekdayHours, settings.rest_day_of_week, summary.todaySeconds, loggedTodayByTag, pinsByDay, nowTick]
  );
  const hasWeekPins = weekPlan.days.some((d) => pinsByDay[d.key] && Object.keys(pinsByDay[d.key]).length > 0);
  // Moves show at once and are saved behind; a failed save puts them back.
  async function applyPins(changes) {
    const before = dayPlans;
    const rows = Object.entries(changes).map(([day, patch]) => {
      const old = dayPlans.find((p) => p.day === day);
      return { ...(old || { day, blocks: [], planned_at: null }), pins: patch === null ? {} : { ...(old?.pins || {}), ...patch } };
    });
    rows.forEach(upsertDayPlan);
    try {
      await Promise.all(rows.map((r) => saveDayPins(r.day, r.pins)));
    } catch {
      setDayPlans(before);
      toast({ title: "Couldn't save that move", body: "Check your connection and try again.", tone: "danger" });
    }
  }
  const clearWeekPins = () => applyPins(Object.fromEntries(weekPlan.days.filter((d) => pinsByDay[d.key]).map((d) => [d.key, null])));

  // The day's plan is kept once Today has shown it for a little while (the
  // first one stands), or when it's confirmed in the morning sheet, which
  // replaces what hasn't started yet.
  async function rememberPlan(blocks, confirmed = false) {
    if (!blocks.length || (!confirmed && todayPlan?.planned_at)) return;
    const now = new Date();
    const next = toSavedBlocks(blocks);
    try {
      upsertDayPlan(await saveDayPlan(localDayKey(now), confirmed ? mergePlan(todayPlan?.blocks, next, now) : next, confirmed));
    } catch {
      // Offline or refused: there's just no look back for today.
    }
  }

  // Everything the day plan (dayPlan.js) is built from. The order of the
  // tasks is added where it's shown, because Next up can rotate it.
  const planInputs = useMemo(() => {
    const loggedByTask = new Map();
    for (const s of history) {
      if (s.task_id) loggedByTask.set(s.task_id, (loggedByTask.get(s.task_id) || 0) + (new Date(s.ended_at) - new Date(s.started_at)) / 1000);
    }
    // Blocks already finished today count toward the learned limit.
    const done = todayPlan?.blocks?.length ? matchBlocks(todayPlan.blocks, todaySessionsForPlan) : null;
    const blocksDoneToday = done ? todayPlan.blocks.filter((b, i) => done.logged[i] >= b.minutes * 48).length : 0;
    const prefs = readSessionPrefs();
    return {
      deadlines: deadlinesWithProgress,
      tags: allTags,
      tagTypicalSeconds: priorityRanking.tagTypicalSeconds,
      tagEstimateStats: priorityRanking.tagEstimateStats,
      loggedByTask,
      guessByTask,
      loggedTodayByTag,
      todaySeconds: summary.todaySeconds,
      dailyGoalSeconds: settings.daily_focus_goal_seconds,
      busyBlocks: todayBusyBlocks || [],
      now: new Date(Math.max(nowTick, Date.now() - 60000)),
      dayStartHour: settings.active_hours_start ?? 9,
      dayEndHour: settings.active_hours_end ?? 21,
      maxBlocks: planHabits.load?.max ?? null,
      lateHour: planHabits.late?.hour ?? null,
      blocksDone: planHabits.load ? blocksDoneToday : 0,
      // The running one counts: planning starts after it.
      sessionsBeforeDip: stopPoint ? Math.max(0, stopPoint.after - countSessions(todaySessionsForPlan, runningSession)) : null,
      todayShares: new Map((weekPlan.days[0]?.items || []).filter((i) => i.kind === "deadline").map((i) => [i.id, i.minutes])),
      peakWindow: rankingPeak,
      preferredMinutes: prefs.lengthPicked ? prefs.plannedMinutes : null,
      openEnded: prefs.lengthPicked && !prefs.plannedMinutes,
      running: runningSession,
    };
  }, [history, liveSessions, deadlinesWithProgress, allTags, priorityRanking.tagTypicalSeconds, priorityRanking.tagEstimateStats, summary.todaySeconds, settings.daily_focus_goal_seconds, settings.active_hours_end, todayBusyBlocks, nowTick, rankingPeak, runningSession, settings.active_hours_start, planHabits, weekPlan, loggedTodayByTag, todayPlan, todaySessionsForPlan, guessByTask, stopPoint]);

  // ---- The brain runs the day (backend lib/brain.js) ----
  // It looks again after anything that could change the plan, and every few
  // minutes while the app is open. It answers with the day as it now stands.
  const planKey = useMemo(() => tasks.map((t) => `${t.id}${t.due_date}${t.estimate_minutes}`).join() + (runningSession?.id || ""), [tasks, runningSession?.id]);
  // The switch decides at once; the server's answer follows.
  const brainWanted = settings.brain_enabled === true;
  const brainOn = brainWanted && Boolean(brain?.on);
  // On the phone: today's reminders, set there too (native.js).
  const phoneReminders = brain?.phone;
  useEffect(() => {
    if (loaded && !offlineMode) syncPlanReminders(phoneReminders);
  }, [loaded, offlineMode, phoneReminders]);
  const brainShown = useMemo(() => brain && { ...brain, on: brainOn }, [brain, brainOn]);
  useEffect(() => {
    if (!loaded || !brainWanted || offlineMode) return undefined;
    const look = () => document.visibilityState === "visible" && getBrain().then(setBrain).catch(() => {});
    const soon = setTimeout(look, 1500);
    const often = setInterval(look, 4 * 60000);
    return () => {
      clearTimeout(soon);
      clearInterval(often);
    };
  }, [loaded, brainWanted, offlineMode, historyLen, planKey]);
  const brainToday = brainOn && brain.day === localDayKey(new Date(nowTick)) && brain.today && !brain.today.paused && !brain.today.closed ? brain.today : null;
  // The one plan everything draws: the brain's if it's in charge, else dayPlan.js.
  const planFor = useMemo(
    () => (ranked, { own = false } = {}) => {
      const local = buildDayPlan({ ...planInputs, ranked });
      if (!brainToday || own) return local;
      return brainToPlan({
        brain: brainToday,
        local,
        ranked,
        tags: allTags,
        sessions: todaySessionsForPlan,
        openTasks: tasks,
        now: planInputs.now,
        goalSeconds: settings.daily_focus_goal_seconds,
        todaySeconds: summary.todaySeconds,
      });
    },
    [planInputs, brainToday, allTags, todaySessionsForPlan, tasks, settings.daily_focus_goal_seconds, summary.todaySeconds]
  );
  async function brainAction(run, failed) {
    try {
      setBrain(await run());
      return true;
    } catch (err) {
      toast({ title: failed, body: err.message, tone: "danger" });
      return false;
    }
  }
  const brainActions = {
    turnOn: async () => {
      await updateSetting("brain_enabled", true);
      await brainAction(getBrain, "Couldn't reach the brain");
    },
    pause: (paused) => brainAction(() => pauseBrain(paused), "Couldn't change that"),
    undo: async (id) => {
      if (await brainAction(() => undoBrain(id), "Couldn't undo that")) loadAll();
    },
    // "That's not right": what it learned before now no longer counts.
    forget: async (key) => {
      await handleCorrect(key, null);
      await brainAction(getBrain, "Couldn't refresh that");
    },
    remember: async (key) => {
      await handleUndoCorrection(key);
      await brainAction(getBrain, "Couldn't refresh that");
    },
    // "Did you do it without the timer?" Yes adds the session.
    answer: async (start, yes) => {
      const ok = await brainAction(() => answerBrain(start, yes), "Couldn't save that");
      if (ok && yes) loadAll();
      return ok;
    },
    explain: (start, reason) => brainAction(() => explainMissed(start, reason), "Couldn't save that"),
  };

  // The home-screen widget and Quick Settings tile (native.js): today's
  // total, what's next, and what a one-tap Start should use (the tag of
  // your last session, today's length). Sent only when it changes;
  // rounded to the minute so a running timer doesn't resend every second.
  const lastTagId = useMemo(() => {
    for (let i = history.length - 1; i >= 0; i--) if (history[i].tag_id) return history[i].tag_id;
    return null;
  }, [history]);
  const nextUpTitle = priorityRanking.ranked[0]?.task?.title || null;
  const todayMinuteBucket = Math.floor(summary.todaySeconds / 60) * 60;
  // The day dial widget: [from minute, to minute, colour, 1 if planned], as
  // a string so it's only resent when a block really moves.
  const widgetDial = useMemo(() => {
    const plan = planFor(priorityRanking.ranked);
    const seg = (a, b, c, p) => [Math.round(minuteOfDay(a, planInputs.now)), Math.round(minuteOfDay(b, planInputs.now)), c || "#a39b8e", p];
    return JSON.stringify({
      segments: [
        ...plan.blocks.map((b) => seg(b.start, b.end, b.color, 1)),
        ...todaySessionsForPlan
          .filter((s) => s.id !== runningSession?.id)
          .map((s) => seg(new Date(s.started_at).getTime(), new Date(s.ended_at).getTime(), s.tag_color, 0)),
      ],
      peak: rankingPeak ? [rankingPeak.startHour, rankingPeak.endHour] : null,
    });
  }, [planFor, planInputs, priorityRanking.ranked, todaySessionsForPlan, runningSession, rankingPeak]);
  useEffect(() => {
    if (!loaded) return;
    const tag = allTags.find((t) => t.id === lastTagId) || null;
    syncHomeWidget(
      {
        signedIn: true,
        tagId: tag?.id || null,
        tagName: tag?.name || null,
        plannedMinutes: defaultLength || effectivePlannedMinutes() || null,
        todaySeconds: todayMinuteBucket,
        dayKey: localDayKey(new Date()),
        nextUpTitle,
        goalSeconds: settings.daily_focus_goal_seconds || 0,
        dial: widgetDial,
      },
      API_BASE_URL
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, lastTagId, allTags, defaultLength, todayMinuteBucket, nextUpTitle, dayKey, widgetDial, settings.daily_focus_goal_seconds]);

  // On the wrap-up: is this the session after which your focus usually dips?
  const getStopNote = (session, endedAtMs) => {
    if (!stopPoint) return null;
    const seconds = (endedAtMs - new Date(session.started_at).getTime()) / 1000;
    const n = countSessions(todaySessionsForPlan.filter((x) => x.id !== session.id), null) + (seconds >= MIN_COUNTED_SECONDS ? 1 : 0);
    return n >= stopPoint.after && seconds >= MIN_COUNTED_SECONDS
      ? n === stopPoint.after
        ? `Your focus usually dips after the ${ordinal(n)} session. Good place to finish.`
        : `That's ${n} today. Your focus usually dips after the ${ordinal(stopPoint.after)}, so you may get more from a rest.`
      : null;
  };

  // What the session being saved moved (sessionImpact.js), for the wrap-up.
  const getSessionImpact = (session, endedAtMs) => {
    const midnight = startOfToday().getTime();
    const todayBefore = history.reduce(
      (sum, s) => (s.id === session.id ? sum : sum + Math.max(0, new Date(s.ended_at).getTime() - Math.max(midnight, new Date(s.started_at).getTime())) / 1000),
      0
    );
    return computeSessionImpact({
      session,
      endedAtMs,
      history,
      deadlines,
      budgets,
      avgDailyFocusSeconds: summary.avgDailyFocusSeconds,
      paceOptions: { restDayOfWeek: settings.rest_day_of_week ?? null, weekdayHours },
      todayBeforeSeconds: todayBefore,
      dailyGoalSeconds: settings.daily_focus_goal_seconds,
    });
  };

  // ---- Guided daily ritual ----------------------------------------
  // A morning plan and an evening reflection - see DailyPlanModal.jsx -
  // each shown automatically once per local day (useDailyRitualSeen,
  // localStorage-backed) and reopenable any time via TodayView's
  // "Plan my day"/"Reflect on today" links (see dailyRitualMode's setter
  // being passed down there). EVENING_HOUR is the one cutoff deciding
  // which of the two auto-shows first on a given day - deliberately not
  // configurable in Settings for v1, since either can still be opened
  // manually regardless of the time.
  const EVENING_HOUR = 17;
  const { morningSeenToday, eveningSeenToday, markMorningSeen, markEveningSeen } = useDailyRitualSeen();
  const [dailyRitualMode, setDailyRitualMode] = useState(null);

  // Welcome sheets: once, after an update ("What's new") or on a brand-new
  // Android install (first-run setup). Waits until the app is loaded and
  // nothing else (name prompt, daily plan) is asking for attention.
  useEffect(() => {
    if (welcomeDecided.current) return;
    if (showSplash || !loaded || dailyRitualMode || locked) return;
    if (!user?.displayName && !namePromptDismissed) return;
    welcomeDecided.current = true;
    const seen = whatsNewSeen();
    if (seen === WHATS_NEW_ID) return;
    const brandNew = history.length === 0;
    markWhatsNewSeen();
    if (brandNew) {
      if (isNativeApp()) setWelcome("firstrun");
      return; // a new web visitor has nothing to catch up on
    }
    setWelcome("whatsnew");
  }, [showSplash, loaded, dailyRitualMode, locked, user, namePromptDismissed, history]);
  useEffect(() => {
    if (!loaded || dailyRitualMode) return;
    const hour = new Date(nowTick).getHours();
    // With the brain on the day is already planned; the sheet stays one tap away.
    if (hour < EVENING_HOUR && !morningSeenToday && !settings.brain_enabled) setDailyRitualMode("morning");
    else if (hour >= EVENING_HOUR && !eveningSeenToday) setDailyRitualMode("evening");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded]);
  function closeDailyRitual() {
    if (dailyRitualMode === "morning") markMorningSeen();
    else if (dailyRitualMode === "evening") markEveningSeen();
    setDailyRitualMode(null);
  }
  // Sunsama-style "how much did I actually get done today" - filters
  // liveSessions (which already includes the in-progress session as a
  // live-updating entry, see its own comment above) down to sessions
  // that started on today's local calendar day.
  const todaySessions = useMemo(() => {
    const key = new Date(nowTick).toDateString();
    return liveSessions.filter((s) => new Date(s.started_at).toDateString() === key);
  }, [liveSessions, nowTick]);

  // ---- Notification orchestration --------------------------------
  // Every event shows an in-app toast. The three "in-app events"
  // (session/deadline/budget) additionally fire a push, but only when
  // the app is backgrounded (see maybePushEvent). The three cron-driven
  // automations (reminders/pace/streak) already push from the server, so
  // here they only surface a toast when the app is open. Each is gated
  // by its own Settings toggle so a toggle silences both channels.
  const paceStatusRef = useRef(new Map());
  const budgetMetRef = useRef(new Set());
  // "reminder:<id>" / "deadline:<id>" -> epoch ms of the last time this
  // item's due toast was shown. Drives the repeating "still due" nag
  // below - see that effect for why this replaced the old one-shot set.
  const dueToastLastRef = useRef(new Map());
  const prevStreakRef = useRef(false);
  // Feature 4's distinct "you've neglected X" notice - separate from the
  // categoryBalance boost that already feeds into the priority score
  // itself (categoryBalanceScore in priorityEngine.js). Same
  // seed-on-load / notify-on-transition shape as paceStatusRef and
  // budgetMetRef just above, so a category that's already been
  // neglected since before this feature existed doesn't fire a notice
  // the moment someone opens the app.
  const neglectedTagsRef = useRef(new Set());
  // "type:id" strings this session has already attempted an auto-reminder
  // create for - see the automation effect below for why this matters:
  // deadlinesWithProgress/budgetsWithProgress recompute every second
  // while a timer's running (they derive from liveSessions, which ticks
  // with the clock), so without this the effect would re-fire every
  // second and race the backend's own dedup check (reminders won't have
  // refetched yet by the next tick), spamming duplicate reminders. This
  // ref makes each source a same-session one-shot regardless of how
  // often the effect re-runs; the backend check (via computeAutomationTriggers
  // reading `reminders`) is what protects across reloads instead.
  const autoReminderFiredRef = useRef(new Set());
  const initRef = useRef(false);

  // Seed the "previous state" refs on the first populated load so we
  // don't toast a backlog of already-true conditions on startup.
  useEffect(() => {
    if (!loaded || initRef.current) return;
    for (const d of deadlinesWithProgress) paceStatusRef.current.set(d.id, d.status);
    for (const b of budgetsWithProgress) if (b.pct >= 1) budgetMetRef.current.add(b.id);
    for (const info of priorityRanking.categoryBalance.values()) {
      if (info.neglected) neglectedTagsRef.current.add(info.tagId);
    }
    prevStreakRef.current = streakAtRisk;
    initRef.current = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded]);

  // Deadlines: completion + worsening pace.
  useEffect(() => {
    if (!initRef.current) return;
    for (const d of deadlinesWithProgress) {
      const prev = paceStatusRef.current.get(d.id);
      if (prev === d.status) continue;

      if (d.status === "done" && prev !== "done") {
        if (settings.notify_deadline_completed) {
          notify({ title: "Deadline complete", body: `“${d.title}” is done.`, tone: "success", tab: "deadlines" });
          maybePushEvent("deadline_completed", "Deadline complete", `“${d.title}” is done.`);
        }
      } else if (WORSENING_PACE.has(d.status) && !WORSENING_PACE.has(prev)) {
        if (settings.automation_deadline_pace) {
          notify({ title: `Pace change: ${d.title}`, body: PACE_COPY[d.status], tone: "warn", tab: "deadlines" });
        }
      }
      paceStatusRef.current.set(d.id, d.status);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deadlinesWithProgress]);

  // Budgets: crossing the weekly target.
  useEffect(() => {
    if (!initRef.current) return;
    for (const b of budgetsWithProgress) {
      const wasMet = budgetMetRef.current.has(b.id);
      if (b.pct >= 1 && !wasMet) {
        budgetMetRef.current.add(b.id);
        if (settings.notify_budget_reached) {
          notify({ title: "Budget goal reached", body: `“${b.name}” hit its weekly target.`, tone: "success", tab: "plan" });
          maybePushEvent("budget_reached", "Budget goal reached", `“${b.name}” hit its weekly target.`);
        }
      } else if (b.pct < 1 && wasMet) {
        // New week / target raised - allow it to fire again later.
        budgetMetRef.current.delete(b.id);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [budgetsWithProgress]);

  // Category balance (Feature 4): a category newly crossing into
  // "neglected" gets its own distinct notice, separate from the
  // priority-score boost the same data already feeds elsewhere. No
  // maybePushEvent call here, unlike the deadline/budget notices above -
  // this one has no closed-app cron counterpart (see
  // automation_category_nudge's own comment in db.js), it's purely a
  // foreground check like automation_streak's.
  useEffect(() => {
    if (!initRef.current) return;
    for (const info of priorityRanking.categoryBalance.values()) {
      const wasNeglected = neglectedTagsRef.current.has(info.tagId);
      if (info.neglected && !wasNeglected) {
        neglectedTagsRef.current.add(info.tagId);
        if (settings.automation_category_nudge) {
          notify({ title: "Category neglected", body: `You've neglected ${info.tagName} lately.`, tone: "warn", tab: "insights" });
        }
      } else if (!info.neglected && wasNeglected) {
        // Recovered since - allow the notice to fire again if it slips
        // back into neglect later, same "allow it to fire again later"
        // reasoning as the budget effect just above.
        neglectedTagsRef.current.delete(info.tagId);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [priorityRanking.categoryBalance]);

  // Rule-based automation (as distinct from every notify() above, which
  // only ever fires a transient toast/push): creates a real, persistent
  // Reminder when a deadline slips to behind/overdue or a budget falls
  // behind late in the week. computeAutomationTriggers (analytics.js)
  // checks `reminders` for an existing pending one on the same source,
  // but that alone isn't enough here - see autoReminderFiredRef's own
  // comment above for why this effect can re-run many times a second
  // while a timer's running, faster than a create-then-refetch round
  // trip can keep `reminders` current. The ref makes each source a
  // same-session one-shot on top of that check, so the two together
  // guard both within-session races and across-reload duplicates.
  // Runs after `initRef.current` is set (same as the effects above) so
  // it never fires retroactively for something that was already behind
  // before this session opened the app; only genuine changes create a
  // reminder.
  useEffect(() => {
    if (!initRef.current) return;
    if (!settings.automation_risk_reminders) return;
    const triggers = computeAutomationTriggers({
      deadlinesProgress: deadlinesWithProgress,
      budgetsProgress: budgetsWithProgress,
      existingReminders: reminders,
      now: new Date(),
    });
    for (const t of triggers) {
      const key = `${t.auto_source_type}:${t.auto_source_id}`;
      if (autoReminderFiredRef.current.has(key)) continue;
      autoReminderFiredRef.current.add(key);
      createReminder(t)
        .then((created) => {
          // The server answers { deduped: true } when this warning was
          // already raised recently (see routes/reminders.js). Keep the
          // key set so this session doesn't ask again every second.
          if (created?.deduped) return "deduped";
          // Clears the guard once `reminders` reflects the new row -
          // from here on, computeAutomationTriggers' own check against
          // real reminder state is what prevents a duplicate, so this
          // key is free to re-arm. That matters if the person dismisses
          // this reminder later while the deadline/budget is still
          // behind - without clearing it, a second one could never be
          // created for the rest of this session even though it should be.
          return refreshReminders();
        })
        .then((outcome) => {
          if (outcome !== "deduped") autoReminderFiredRef.current.delete(key);
        })
        .catch(() => {
          // Also clears on failure - let a future re-evaluation retry
          // rather than getting permanently stuck on one failed attempt
          // (e.g. a transient network error).
          autoReminderFiredRef.current.delete(key);
        });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deadlinesWithProgress, budgetsWithProgress, settings.automation_risk_reminders]);

  // Due reminders and due-today/overdue deadlines toast when the app
  // opens with them already due, and again every
  // settings.due_toast_interval_minutes for as long as they stay due.
  // This used to be a one-shot: a reminder toasted once when it flipped
  // to due, and anything already due at load was deliberately seeded as
  // "already toasted" - so if you weren't looking at that exact moment,
  // or the reminder came due while the app was closed, nothing on
  // screen ever told you it was there (it just sat on the Reminders
  // tab). A repeat is the fix for that, and dueToastLastRef is what
  // keeps this effect - which re-runs every minute, and every second
  // while a timer is running - from firing more than once per interval.
  //
  // The first show for an item goes through notify() (toast + a line
  // in the bell panel); repeats are toast-only so the bell doesn't pile
  // up an identical entry every hour.
  useEffect(() => {
    if (!loaded) return;
    const nowMs = Date.now();
    const intervalMs = Math.max(1, settings.due_toast_interval_minutes || 60) * 60000;
    const endOfToday = new Date(nowMs);
    endOfToday.setHours(23, 59, 59, 999);

    const due = [];
    if (settings.automation_reminders) {
      for (const r of reminders) {
        if (r.status === "pending" && new Date(r.remind_at).getTime() <= nowMs) {
          due.push({
            key: `reminder:${r.id}`,
            title: "Reminder",
            body: r.title,
            tone: "default",
            tab: "plan",
          });
        }
      }
    }
    if (settings.automation_deadline_pace) {
      for (const d of deadlinesWithProgress) {
        if (d.status === "done" || d.status === "archived") continue;
        if (d.dueAt <= endOfToday) {
          const overdue = d.dueAt.getTime() < nowMs;
          due.push({
            key: `deadline:${d.id}`,
            title: overdue ? "Deadline overdue" : "Deadline due today",
            body: d.title,
            tone: "warn",
            tab: "deadlines",
          });
        }
      }
    }

    const stillDue = new Set(due.map((item) => item.key));
    // Forget anything no longer due (dismissed, completed, rescheduled),
    // so if it comes due again later it starts a fresh cycle instead of
    // inheriting a stale "last shown" time.
    for (const key of dueToastLastRef.current.keys()) {
      if (!stillDue.has(key)) dueToastLastRef.current.delete(key);
    }

    const toFire = [];
    for (const item of due) {
      const last = dueToastLastRef.current.get(item.key);
      if (last != null && nowMs - last < intervalMs) continue;
      dueToastLastRef.current.set(item.key, nowMs);
      toFire.push({ ...item, isRepeat: last != null });
    }
    if (toFire.length === 0) return;

    // A handful of separate toasts is fine; a pile (say, opening the app
    // after a few days away with a stack of overdue items) would cover
    // the screen, so past this many they collapse into one summary that
    // still jumps to the right tab.
    const MAX_SEPARATE_TOASTS = 3;
    if (toFire.length > MAX_SEPARATE_TOASTS) {
      const names = toFire.slice(0, 2).map((item) => item.body).join(", ");
      const payload = {
        title: `${toFire.length} items need attention`,
        body: `${names} and ${toFire.length - 2} more`,
        tone: "warn",
        tab: toFire[0].tab,
        actionLabel: "View",
        onAction: () => setActiveTab(toFire[0].tab),
      };
      if (toFire.every((item) => item.isRepeat)) toast(payload);
      else notify(payload);
      return;
    }

    for (const item of toFire) {
      const payload = {
        title: item.title,
        body: item.body,
        tone: item.tone,
        tab: item.tab,
        actionLabel: "View",
        onAction: () => setActiveTab(item.tab),
      };
      if (item.isRepeat) toast(payload);
      else notify(payload);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    loaded,
    reminders,
    deadlinesWithProgress,
    nowTick,
    settings.due_toast_interval_minutes,
    settings.automation_reminders,
    settings.automation_deadline_pace,
  ]);

  // "Time to refocus" while the app is open - the in-app twin of the
  // cron job's checkIdleNudge (routes/cron.js), same rules: inside active
  // hours, nothing running, idle for idle_nudge_minutes since the later
  // of the last session's end and the start of today's window, once per
  // idle stretch. The stretch key lives in localStorage so a reload
  // doesn't repeat it.
  useEffect(() => {
    if (!loaded || !settings.automation_idle_nudge || runningSession) return;
    const now = new Date(nowTick);
    const start = settings.active_hours_start ?? 9;
    const end = settings.active_hours_end ?? 21;
    if (now.getHours() < start || now.getHours() >= end) return;
    if (settings.rest_day_of_week != null && now.getDay() === settings.rest_day_of_week) return;
    let lastEnded = 0;
    for (const s of history) {
      const t = new Date(s.ended_at).getTime();
      if (t > lastEnded) lastEnded = t;
    }
    if (lastEnded < nowTick - 14 * 24 * 60 * 60 * 1000) return;
    const windowStart = new Date(now);
    windowStart.setHours(start, 0, 0, 0);
    const idleSince = Math.max(lastEnded, windowStart.getTime());
    const idleMinutes = (nowTick - idleSince) / 60000;
    if (idleMinutes < (settings.idle_nudge_minutes ?? 180)) return;
    const stretchKey = String(idleSince);
    try {
      if (localStorage.getItem(IDLE_NUDGE_KEY) === stretchKey) return;
    } catch {
      // Storage unavailable: still nudge, just without reload-dedupe.
    }
    const idleText = idleMinutes >= 60 ? `${Math.floor(idleMinutes / 60)}h` : `${Math.round(idleMinutes)}m`;
    // `runningSession` is only known once TimerPanel has checked (and
    // only while Today is mounted), so confirm with the server that
    // nothing is running - otherwise opening the app mid-session, or on
    // another tab, could nudge someone who's already focusing.
    let cancelled = false;
    getRunningSession()
      .then((running) => {
        if (cancelled || running) return;
        try {
          localStorage.setItem(IDLE_NUDGE_KEY, stretchKey);
        } catch {
          // see above
        }
        notifyIdle(idleText);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    loaded,
    nowTick,
    runningSession,
    history,
    settings.automation_idle_nudge,
    settings.idle_nudge_minutes,
    settings.active_hours_start,
    settings.active_hours_end,
    settings.rest_day_of_week,
  ]);

  function notifyIdle(idleText) {
    notify({
      title: "Time to refocus",
      body:
        summary.todaySeconds > 0
          ? `It's been ${idleText} since your last session. You're at ${formatDuration(summary.todaySeconds)} today. One more block?`
          : "Nothing logged yet today. Even a 25-minute session keeps the day moving.",
      tone: "default",
      tab: "today",
      actionLabel: "Start",
      onAction: () => setActiveTab("today"),
    });
  }

  // Streak flipping into "at risk".
  useEffect(() => {
    if (!initRef.current) return;
    if (streakAtRisk && !prevStreakRef.current && settings.automation_streak) {
      notify({
        title: "Streak at risk",
        body: `Log a session before midnight to keep your ${summary.streakDays}-day streak.`,
        tone: "warn",
        tab: "today",
      });
    }
    prevStreakRef.current = streakAtRisk;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [streakAtRisk]);

  // Milestone celebrations: confetti + a success haptic the moment the
  // daily goal is crossed or the streak grows. Only on a change seen
  // while the app is open (never on first load), and at most once per
  // kind per day, remembered across reloads.
  const milestoneRef = useRef(null);
  useEffect(() => {
    if (!loaded) return;
    const goal = settings.daily_focus_goal_seconds;
    const now = { today: summary.todaySeconds, streak: summary.streakDays };
    const prev = milestoneRef.current;
    milestoneRef.current = now;
    if (!prev) return;

    const dayKey = new Date().toDateString();
    const once = (kind) => {
      try {
        const key = `focusdial-celebrated-${kind}`;
        if (localStorage.getItem(key) === dayKey) return false;
        localStorage.setItem(key, dayKey);
      } catch {
        // Storage unavailable - celebrate anyway.
      }
      return true;
    };

    let message = null;
    if (goal > 0 && prev.today < goal && now.today >= goal && once("goal")) {
      message = { title: "Daily goal reached", body: `${formatDuration(goal)} of focus today. Nicely done.` };
    } else if (now.streak > prev.streak && prev.streak >= 0 && now.streak >= 2 && once("streak")) {
      message = { title: `${now.streak}-day streak`, body: "Another day kept. Keep it rolling." };
    }
    if (message) {
      haptic("success");
      fireConfetti();
      notify({ ...message, tone: "success", tab: "today" });
    }
  }, [loaded, summary.todaySeconds, summary.streakDays, settings.daily_focus_goal_seconds]); // eslint-disable-line react-hooks/exhaustive-deps

  function handleSessionCompleted(completed) {
    if (completed?.started_at && completed?.ended_at && settings.notify_session_completed) {
      const secs = (new Date(completed.ended_at) - new Date(completed.started_at)) / 1000;
      const body = `${formatDuration(secs)} logged.`;
      // No toast: the wrap-up screen you just tapped through already said
      // this. It still lands in the bell, and pushes if the app is in the
      // background (e.g. stopped from the notification).
      notifications.push({ title: "Session complete", body, tone: "success", tab: "today" });
      maybePushEvent("session_completed", "Session complete", body);
    }
    // Fall back to a full reload only if we didn't get a usable row back.
    if (upsertHistory(completed)) refreshTasks();
    else loadAll();
    setSessionsVersion((v) => v + 1);
    // A good moment to ask for a Play Store review: just finished a
    // session in a strong week, after at least two weeks of use.
    const firstMs = history[0] ? new Date(history[0].started_at).getTime() : Date.now();
    maybeAskForReview({
      goodWeek: Date.now() - firstMs > 14 * 24 * 60 * 60 * 1000 && (summary.streakDays >= 5 || summary.weekSeconds >= 5 * 3600),
    });
  }
  function handleSessionCreated(created) {
    if (upsertHistory(created)) refreshTasks();
    else loadAll();
    setSessionsVersion((v) => v + 1);
  }
  // A start creates a running session (TimerPanel tracks that itself);
  // history doesn't change until it stops.
  function handleSessionStarted() {
    refreshTasks();
  }
  function handleSessionUpdated(updated) {
    if (!upsertHistory(updated)) loadAll();
  }
  // SessionLog owns its own paginated fetch of the raw session list now
  // (see that component), so this only needs to keep the *analytics*
  // copy (`history`, from GET /sessions/history) in sync -- everything
  // derived from it (today's total, streaks, tag-linked deadline
  // progress, etc.) would otherwise stay stale until the next full
  // reload.
  function handleSessionDeleted(id) {
    setHistory((prev) => prev.filter((s) => s.id !== id));
  }

  // Pages waiting off screen don't follow every render, only real changes,
  // a moment after they happen.
  const [pageRev, setPageRev] = useState(0);
  useEffect(() => {
    if (!loaded) return undefined;
    const t = setTimeout(() => setPageRev((n) => n + 1), 700);
    return () => clearTimeout(t);
  }, [loaded, history, tasks, deadlines, budgets, reminders, allTags, settings, learning, dayPlans, whys, runningSession?.id, dayKey, theme, accent, waking, offlineMode, error]);

  // One tab as a whole page: the brand bar (Today), banners and content, so
  // all of it moves together when swiping.
  const renderPage = (id, isActive) => (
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
            <NotificationBell notifications={notifications} onNavigate={setActiveTab} />
            <button
              type="button"
              className="fd-avatar"
              onClick={() => setActiveTab("settings")}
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
              <button type="button" className="fd-banner__btn" onClick={() => dismissBreakNote(false)}>
                Got it
              </button>
              <button type="button" className="fd-banner__btn fd-banner__btn--quiet" onClick={() => dismissBreakNote(true)}>
                Count it anyway
              </button>
            </span>
          </Collapse>
        )}
        {!waking && !error && streakAtRisk && (
          <Collapse
            className="fd-banner fd-banner--streak"
          >
            Your {summary.streakDays}-day streak is at risk. Log a session before midnight to
            keep it going.
          </Collapse>
        )}
      </AnimatePresence>

      <main className="fd-main">
        <PullToRefresh onRefresh={loadAll} enabled={isActive}>
        {!loaded ? (
          <TodaySkeleton />
        ) : (
          <>
            {id === "today" && (
              <TodayView
                key="today"
                tags={tags}
                allTags={allTags}
                summary={summary}
                streakAtRisk={streakAtRisk}
                sessionsVersion={sessionsVersion}
                tasks={tasks}
                insightOfTheDay={insightOfTheDay}
                dailyGoalSeconds={settings.daily_focus_goal_seconds}
                goalProjection={goalProjection}
                odds={odds.today}
                weekOdds={mainBudgetOdds}
                whyYesterday={dayInsight.why}
                graceEnabled={settings.streak_recovery_grace_enabled}
                tagVocabulary={tagVocabulary}
                userName={userFirstName}
                todaySessionCount={todaySessions.length}
                priorityRanking={priorityRanking}
                planInputs={planInputs}
                planFor={planFor}
                checkin={settings.checkin_enabled !== false && !offlineMode && loaded ? { entry: checkins.find((c) => c.day === localDayKey(new Date(nowTick))) || null, onSave: handleCheckin } : null}
                brain={brainShown}
                brainInCharge={!!brainToday}
                brainActions={brainActions}
                getSessionImpact={getSessionImpact}
                getStopNote={getStopNote}
                workLog={workLog}
                onPlanShown={rememberPlan}
                planSaved={!!todayPlan?.planned_at}
                reminders={reminders}
                onReminderCreated={refreshReminders}
                onOpenDailyPlan={setDailyRitualMode}
                suggestion={suggestion}
                hasRunningSession={!!runningSession}
                todaySessions={todaySessions}
                history={history}
                runningSessionId={runningSession?.id ?? null}
                runningSession={runningSession?.id != null ? runningSession : null}
                profile={profile}
                learned={learned}
                activeHoursStart={settings.active_hours_start ?? 9}
                activeHoursEnd={settings.active_hours_end ?? 21}
                onRunningChange={setRunningSession}
                onSessionCompleted={handleSessionCompleted}
                onSessionCreated={handleSessionCreated}
                onSessionStarted={handleSessionStarted}
                onSessionUpdated={handleSessionUpdated}
                onDismissSuggestion={dismissSuggestion}
                onSessionDeleted={handleSessionDeleted}
                onDataChanged={loadAll}
              />
            )}
            {id === "insights" && (
              <InsightsView
                key="insights"
                summary={summary}
                riskDigest={riskDigest}
                weeklyReview={weeklyReview}
                monthlyReview={monthlyReview}
                deadlineTrackRecord={deadlineTrackRecord}
                history={history}
                userName={userFirstName}
                tagEstimateStats={priorityRanking.tagEstimateStats}
                allTags={allTags}
                profile={profile}
                learned={learned}
                deadlines={deadlinesWithProgress}
                lengthInUse={effectivePlannedMinutes()}
                onNavigate={setActiveTab}
                reminders={reminders}
                onReminderCreated={refreshReminders}
                weekMap={{
                  plans: dayPlans,
                  todayBlocks: brainToday ? brainToday.blocks.filter((b) => !b.dropped) : null,
                  running: runningSession,
                  calendar: googleConnected && !offlineMode,
                  activeStart: settings.active_hours_start ?? 9,
                  activeEnd: settings.active_hours_end ?? 21,
                  brainOn,
                  avoid: corrections?.avoidHours && isCorrected(corrections, "avoidHours") ? corrections.avoidHours.signature : null,
                  onAvoid: (hours) => handleCorrect("avoidHours", hours),
                  onUndoAvoid: () => handleUndoCorrection("avoidHours"),
                }}
              />
            )}
            {id === "deadlines" && (
              <DeadlinesView
                key="deadlines"
                odds={odds.deadlines}
                deadlines={deadlinesWithProgress}
                tags={tags}
                avgDailyFocusSeconds={summary.avgDailyFocusSeconds}
                avgDailyFocusWindowDays={summary.avgDailyFocusWindowDays}
                restDayOfWeek={settings.rest_day_of_week ?? null}
                weekdayProfile={weekdayProfile}
                profile={profile}
                onDataChanged={loadAll}
                onSessionStarted={() => {
                  // The session is running now; Today is where the
                  // focus room lives, and TimerPanel picks the new
                  // session up on mount and opens the room.
                  refreshTasks();
                  setActiveTab("today");
                  window.dispatchEvent(new Event("fd-session-started-elsewhere"));
                }}
              />
            )}
            {id === "plan" && (
              <PlanView
                key="plan"
                budgetOdds={odds.budgets}
                budgets={budgetsWithProgress}
                weekCommitment={weekCommitment}
                weekPlan={weekPlan}
                hasWeekPins={hasWeekPins}
                onMoveWork={applyPins}
                onResetWeek={clearWeekPins}
                reminders={reminders}
                tags={tags}
                onDataChanged={loadAll}
                onManageBudgets={() => {
                  setSettingsScrollTarget("budgets");
                  setActiveTab("settings");
                }}
              />
            )}
            {id === "settings" && (
              <SettingsView
                key="settings"
                settings={settings}
                onUpdateSetting={updateSetting}
                onUpdateSettings={updateSettingsBatch}
                theme={theme}
                onThemeChange={setTheme}
                accent={accent}
                onAccentChange={setAccent}
                accentExtras={accentExtras}
                tags={tags}
                budgets={budgetsWithProgress}
                onDataChanged={loadAll}
                onTagsRefresh={refreshTags}
                user={user}
                onUserUpdated={onUserUpdated}
                onLogout={onLogout}
                scrollTarget={isActive ? settingsScrollTarget : null}
                onScrollTargetConsumed={() => setSettingsScrollTarget(null)}
              />
            )}
          </>
        )}
        </PullToRefresh>
      </main>
    </>
  );

  return (
    <div className="fd-app">
      {locked && <AppLockScreen askSignal={lockAsk} onUnlocked={() => setLocked(false)} />}
      <AnimatePresence>{showSplash && <Splash onComplete={() => setShowSplash(false)} />}</AnimatePresence>

      {!showSplash && (
        <motion.div
          className="fd-shell"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.18, ease: "easeOut" }}
        >
          <TopLoadingBar active={!loaded || waking} />

          <TabPager
            ref={pagerRef}
            order={TAB_ORDER}
            active={activeTab}
            onActive={setTab}
            renderPage={renderPage}
            nav={navRef}
            warm={loaded}
            rev={pageRev}
          />

          <TabNav
            ref={navRef}
            active={activeTab}
            onChange={(id) => {
              // Re-tapping the tab you're already on scrolls back to the
              // top (standard tab-bar behaviour) instead of doing nothing.
              haptic("tick");
              if (id === activeTab) window.scrollTo({ top: 0, behavior: "smooth" });
              else pagerRef.current?.goTo(id);
            }}
          />
        </motion.div>
      )}

      <AnimatePresence>
        {welcome === "firstrun" && <FirstRunSheet onClose={() => setWelcome(null)} />}
        {welcome === "whatsnew" && <WhatsNewSheet onClose={() => setWelcome(null)} />}
      </AnimatePresence>

      <AnimatePresence>
        {!showSplash && loaded && !user?.displayName && !namePromptDismissed && (
          <NamePromptModal onUserUpdated={onUserUpdated} onDismiss={() => setNamePromptDismissed(true)} />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {!showSplash && loaded && dailyRitualMode && (
          <DailyPlanModal
            mode={dailyRitualMode}
            displayName={userFirstName}
            onClose={closeDailyRitual}
            dailyGoalSeconds={settings.daily_focus_goal_seconds}
            todaySeconds={summary.todaySeconds}
            todaySessions={todaySessions}
            googleConnected={googleConnected}
            busyBlocks={todayBusyBlocks}
            planFor={planFor}
            ranked={priorityRanking.ranked}
            savedPlan={todayPlan}
            openTasks={tasks}
            tags={allTags}
            onConfirmPlan={(blocks) => rememberPlan(blocks, true)}
            onDataChanged={refreshTasks}
            onSessionStarted={handleSessionStarted}
          />
        )}
      </AnimatePresence>
    </div>
  );
}
