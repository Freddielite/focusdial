import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import Splash from "./components/Splash.jsx";
import TopLoadingBar from "./components/TopLoadingBar.jsx";
import PullToRefresh from "./components/PullToRefresh.jsx";
import TabNav, { TABS } from "./components/TabNav.jsx";
import { haptic } from "./motion.js";
import { useNotifications } from "./hooks/useNotifications.js";
import { useTheme } from "./hooks/useTheme.js";
import { useAccent, useStatusBarColor } from "./hooks/useAccent.js";
import { useToast } from "./components/Toast.jsx";
import TodayView from "./components/TodayView.jsx";
import TodaySkeleton from "./components/TodaySkeleton.jsx";
import NamePromptModal from "./components/NamePromptModal.jsx";
import { WhatsNewSheet, FirstRunSheet } from "./components/WelcomeSheets.jsx";
import { newSince, whatsNewSeen, markWhatsNewSeen } from "./whatsNew.js";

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
  forgetBrainRule, shrinkDay, tellBrain, undoBrain,
  answerBrain,
  listDayPlans,
  listCheckins,
  explainMissed,
  saveDayPlan,
  saveDayPins,
  correctFinding,
  undoCorrection,
  updateSettings,
  setSlowRequestHandler,
  getTodayBusyBlocks,
} from "./api.js";
import { computeSummary, computeMonthlyReview, computeBudgetProgress, computeDeadlineProgress, computeInsightOfTheDay, computeRiskDigest, computeWeeklyReview, computeDeadlineTrackRecord, computeGoalProjection, buildTagVocabulary } from "./analytics.js";
import { computePriorityRanking, computeUnscheduledSuggestion } from "./priorityEngine.js";
import { computeWeekCommitment } from "./capacity.js";
import { computeProfile, computeWeekdayProfile } from "./profile.js";
import { aheadOdds, checkDays, daysLeftInWeek, prepareDays, startEffect, todayOdds, whyDay } from "./dayOdds.js";
import { effectiveWeights, isCorrected, signatureFor, suggestLengthToday, usableCompletionModel, usableQualityModel, localDayKey } from "./learning.js";
import { setSuggestedLength } from "./sessionPrefs.js";
import { isNetworkError } from "./api.js";
import { effectivePlannedMinutes, readSessionPrefs } from "./sessionPrefs.js";
import { computeSessionImpact } from "./sessionImpact.js";
import { learnPlanHabits, matchBlocks, mergePlan, toSavedBlocks } from "./dayReview.js";
import { buildWeekPlan } from "./weekPlan.js";
import { buildDayPlan } from "./dayPlan.js";
import { brainToPlan } from "./brainPlan.js";
import {
  syncPlanReminders,
  homeWidgetSupported,
  maybeAskForReview,
} from "./native.js";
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
import { learnDistractions, learnStopPoint, countSessions, MIN_COUNTED_SECONDS } from "./focusLimits.js";
import { buildWorkLog, guessMinutes } from "./taskGuess.js";
import TabPager from "./components/TabPager.jsx";
import AppLockScreen from "./components/AppLockScreen.jsx";
import PageBoundary from "./components/PageBoundary.jsx";
import PageTop from "./components/PageTop.jsx";
import { DEFAULT_SETTINGS } from "./defaultSettings.js";
import { useAlerts } from "./hooks/useAlerts.js";
import { useHomeWidget } from "./hooks/useHomeWidget.js";
import { useNativeShell } from "./hooks/useNativeShell.js";
import { useWhys } from "./hooks/useWhys.js";
import { lazyPage, preloadPages } from "./lazyPage.js";

// Today opens first; the other tabs' code comes right after it (lazyPage.js).
const InsightsView = lazyPage(() => import("./components/InsightsView.jsx"));
const DeadlinesView = lazyPage(() => import("./components/DeadlinesView.jsx"));
const PlanView = lazyPage(() => import("./components/PlanView.jsx"));
const SettingsView = lazyPage(() => import("./components/SettingsView.jsx"));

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
  // "firstrun" (new to the Android app) or { whatsNew: items } (updated), decided once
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
  const [loadedCheckins, setLoadedCheckins] = useState([]); // see useWhys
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
    if (d.checkins) setLoadedCheckins(d.checkins);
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
  const { locked, setLocked, lockAsk } = useNativeShell({ activeTab, setActiveTab });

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
  const { whys, checkins, handleCheckin } = useWhys({ history, settings, brain, loadedCheckins, insightsOpen: activeTab === "insights", calendar: googleConnected && !offlineMode, dayKey, toast });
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
    // "Still want 3h today, or should I make it smaller?"
    shrink: (smaller) => brainAction(() => shrinkDay(smaller), "Couldn't change today"),
    forgetRule: (id) => brainAction(() => forgetBrainRule(id), "Couldn't remove that"),
    // What was said about today or other days. The new state, or null when it
    // didn't work.
    tell: async (body, { quiet = false } = {}) => {
      try {
        const state = await tellBrain(body);
        setBrain(state);
        return state;
      } catch (err) {
        if (!quiet) toast({ title: "Couldn't change that", body: err.message, tone: "danger" });
        return null;
      }
    },
  };

  useHomeWidget({ loaded, history, allTags, ranked: priorityRanking.ranked, planFor, planInputs, todaySessions: todaySessionsForPlan, runningSession, peak: rankingPeak, defaultLength, todaySeconds: summary.todaySeconds, goalSeconds: settings.daily_focus_goal_seconds, dayKey });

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
    const items = newSince(whatsNewSeen());
    if (!items.length) return;
    const brandNew = history.length === 0;
    markWhatsNewSeen();
    if (brandNew) {
      if (isNativeApp()) setWelcome("firstrun");
      return; // a new web visitor has nothing to catch up on
    }
    setWelcome({ whatsNew: items });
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

  useAlerts({ loaded, settings, summary, history, reminders, refreshReminders, deadlinesWithProgress, budgetsWithProgress, priorityRanking, streakAtRisk, runningSession, nowTick, notify, toast, setActiveTab });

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
  // The other tabs' code, once this one is up (lazyPage.js). Without all of it
  // they aren't prepared behind the scenes, only when one is opened.
  const [pagesReady, setPagesReady] = useState(false);
  useEffect(() => {
    if (loaded) preloadPages().then(setPagesReady);
  }, [loaded]);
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
      <PageTop
        id={id}
        user={user}
        userFirstName={userFirstName}
        notifications={notifications}
        onNavigate={setActiveTab}
        offlineMode={offlineMode}
        pendingCount={pendingCount}
        waking={waking}
        loaded={loaded}
        error={error}
        breakNote={breakNote}
        onDismissBreak={dismissBreakNote}
        streakAtRisk={streakAtRisk}
        streakDays={summary.streakDays}
      />

      <main className="fd-main">
        <PullToRefresh onRefresh={loadAll} enabled={isActive}>
        {!loaded ? (
          <TodaySkeleton />
        ) : (
          <PageBoundary>
          <Suspense fallback={<TodaySkeleton />}>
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
          </Suspense>
          </PageBoundary>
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
            warm={loaded && pagesReady}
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
        {welcome?.whatsNew && <WhatsNewSheet items={welcome.whatsNew} onClose={() => setWelcome(null)} />}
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
