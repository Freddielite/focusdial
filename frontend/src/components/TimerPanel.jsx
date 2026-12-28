import { extendSession, isNetworkError, pauseSession, unpauseSession } from "../api.js";
import { clearNativeBreak, getNativeBreak, showNativeBreak } from "../native.js";
import { isLocalId } from "../offline.js";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import { haptic, spring } from "../motion.js";
// Offline-aware versions (offline.js): with no connection a session can
// still be started, rated and stopped, and syncs when the phone is back.
import { getRunningSession, startSession, stopSession, updateSession, updateTask } from "../offline.js";
import { takeAppAction, onAppActionPosted } from "../appActions.js";
import { formatClock, formatDuration } from "../format.js";
import { showRunningSessionNotification, clearRunningSessionNotification, onSessionStoppedFromNotification } from "../push.js";
import { matchTagForText } from "../analytics.js";
import { useDeviceName } from "../hooks/useDeviceName.js";
import Dropdown from "./Dropdown.jsx";
import FocusRoom from "./FocusRoom.jsx";
import RollingClock from "./RollingClock.jsx";
import { LENGTH_PRESETS, readSessionPrefs, writeSessionPrefs, suggestedBreakMinutes, readBreak, writeBreak, effectivePlannedMinutes } from "../sessionPrefs.js";
import { playChime, primeAudio, startSoundscape, stopSoundscape, SOUNDSCAPES, createWakeLock } from "../focusAudio.js";
import { focusModeSupport, getFocusModeStatus, shouldOfferFocusMode, markFocusModeOffered, setFocusModeEnabled, openFocusModeSettings } from "../native.js";
import { useConfirm } from "./ConfirmDialog.jsx";
import Collapse from "./Collapse.jsx";

function PlayGlyph() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M7 4.5v15a1 1 0 0 0 1.5.86l12.4-7.5a1 1 0 0 0 0-1.72L8.5 3.64A1 1 0 0 0 7 4.5Z" />
    </svg>
  );
}

// Which running session the person last minimized the focus room for.
// Module-level rather than component state because TimerPanel unmounts
// on every tab switch - this is what stops the room from springing back
// open every time they return to Today mid-session after choosing to
// put it away. Cleared whenever a new session starts.
let minimizedSessionId = null;

// If the wrap-up sits open this long before Done, the stop time is
// written back as the moment Stop & save was tapped rather than "now".
const WRAP_BACKDATE_AFTER_MS = 5000;

// Same threshold the backend's cron runaway check uses (routes/cron.js)
// - kept as two separate constants rather than shared, since one lives
// in a browser bundle and the other in a Node process with no shared
// module between them.
const RUNAWAY_THRESHOLD_SECONDS = 4 * 60 * 60;

// How long the tab needs to have been hidden/backgrounded before coming
// back is treated as "away," not just a quick app-switch or screen
// check. Below this, the away-time prompt would just be noise.
const IDLE_THRESHOLD_MS = 5 * 60 * 1000;

// A system notification for the chime moments (time's up, break over),
// but only when the app isn't on screen - the room already shows it.
// Uses the service worker so it also works in the installed app.
function notifyIfHidden(title, body) {
  if (typeof document === "undefined" || !document.hidden) return;
  if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
  navigator.serviceWorker?.ready
    .then((reg) => reg.showNotification(title, { body, tag: "fd-focus-timer", icon: "/icons/icon-192.png" }))
    .catch(() => {});
}

export default function TimerPanel({
  tags,
  tasks,
  hourlyTagSuggestions,
  tagVocabulary,
  onSessionCompleted,
  onDataChanged,
  onRunningChange,
  todaySeconds = 0,
  todaySessionCount = 0,
  peakHour = null,
  peakLabel = "best hours",
  onToggleBackfill,
  // The running session App already knows about. This panel unmounts
  // whenever you leave Today; starting from null on the way back showed
  // the "Start a session" card for a moment until the server answered,
  // then swapped to the running card (the timer "went away"). Starting
  // from what App has means the running card is there from the first frame.
  initialRunning = null,
  // From the focus profile: the session length your focus holds best.
  sweetSpot = null,
  // Adaptive learning (learning.js suggestLengthToday): the longest length
  // you're likely to finish right now. Takes over from the sweet spot as
  // the default when there is one.
  lengthToday = null,
  // What Next up is showing ({ title, tagId, minutes }): this card starts
  // out matching it, so the two never suggest different things.
  next = null,
  getSessionImpact = null,
  // (session, endedAtMs) => a line when this is a good place to stop, or null.
  getStopNote = null,
  // What usually pulls you away (focusLimits.js).
  distractions = null,
  // The last session, if it was ended by Pause and can be picked up again.
  paused = null,
  // The brain's "What next?" (TodayView.jsx), or nothing while it's off.
  getNextMove = null,
  onNextMove,
  // Where the running session is drawn: a place in the day card (DayDial.jsx).
  slot = null,
  // Told when this card has something to say (a break, a session on another
  // device), because Today keeps it closed otherwise.
  onAttention,
  onSessionUpdated,
}) {
  const [running, setRunning] = useState(initialRunning); // the running session row, or null
  // Mirrors `running` for callbacks registered once at mount (the 60s
  // poll, the service-worker listener) - those closures otherwise only
  // ever see the initial null, which made every routine poll look like
  // the discovery of a brand-new session.
  const runningRef = useRef(initialRunning);
  // The full-screen focus room (see FocusRoom.jsx), and the wrap-up step
  // shown inside it after Stop & save: { stopAtMs, elapsed, todayAfter }.
  const [roomOpen, setRoomOpen] = useState(false);
  const [wrap, setWrap] = useState(null);
  const [editing, setEditing] = useState(false);
  const committingRef = useRef(false);
  const [deviceName] = useDeviceName();

  // ---- Planned length, breaks, sound (see sessionPrefs.js) ----
  const [prefs, setPrefs] = useState(readSessionPrefs);
  const [plannedMinutes, setPlannedMinutes] = useState(() => effectivePlannedMinutes());
  const [customOpen, setCustomOpen] = useState(false);
  const confirm = useConfirm();
  const [timeUp, setTimeUp] = useState(false);
  // Session ids that have already chimed, so a re-render, a refresh of
  // the running row or a reload doesn't chime twice.
  const chimedRef = useRef(new Set());
  const [breakState, setBreakState] = useState(readBreak); // { endsAt, minutes, tagId } | null
  const [breakNow, setBreakNow] = useState(() => Date.now());
  const breakChimedRef = useRef(false);
  const wakeLockRef = useRef(null);
  if (!wakeLockRef.current) wakeLockRef.current = createWakeLock();

  // Whether the Android app switched Do Not Disturb on for this session
  // (FocusDnd.java), for the label in the focus room. Asked shortly after
  // the session is reported, since that report is what switches it on.
  const [dndOn, setDndOn] = useState(false);
  useEffect(() => {
    if (!running || running.id == null || focusModeSupport() !== "native") {
      setDndOn(false);
      return undefined;
    }
    let cancelled = false;
    const t = setTimeout(() => {
      getFocusModeStatus().then((st) => {
        if (!cancelled) setDndOn(st.active);
      });
    }, 900);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [running?.id, roomOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  function pickLength(minutes) {
    haptic("tick");
    setPlannedMinutes(minutes);
    setPrefs(writeSessionPrefs({ plannedMinutes: minutes, lengthPicked: true }));
  }
  function cycleSound() {
    const ids = SOUNDSCAPES.map((x) => x.id);
    const next = ids[(ids.indexOf(prefs.sound) + 1) % ids.length];
    primeAudio();
    setPrefs(writeSessionPrefs({ sound: next }));
    startSoundscape(next);
  }

  // Reports the running session (or null) up to App.jsx so totals
  // elsewhere in the app - today's total, the current week's trend bar,
  // the heatmap's today cell, deadline pace - can reflect a session's
  // live elapsed time instead of staying frozen until it's stopped.
  // TimerPanel's own second-by-second `elapsed` display below is
  // unaffected either way - this is purely for everything *outside*
  // this panel.
  //
  // Deliberately NOT a useEffect watching `running` - this panel fully
  // unmounts/remounts every time the Today tab is switched away from
  // and back to (see App.jsx, activeTab === "today" && <TodayView .../>),
  // which resets `running` to its useState(null) initial value before
  // refreshRunning()'s async check below has had a chance to confirm
  // whether anything's actually running. A watching effect would report
  // that guess immediately, so switching back to Today while a session
  // was running would visibly dip today's total back to its pre-timer
  // value for a beat before correcting - confirmed this exact flash
  // happens before adding the guard below. Instead, only report at the
  // handful of points where `running` is being set to a value we're
  // actually sure of (a server response, a completed start/stop) - see
  // reportRunning below, used in place of setRunning at each of those.
  function reportRunning(value) {
    runningRef.current = value;
    setRunning(value);
    onRunningChange?.(value);
  }
  const [selectedTag, setSelectedTag] = useState(() => initialRunning?.tag_id || "");
  const [userPickedTag, setUserPickedTag] = useState(false);
  // Until you pick a length yourself: the planned length of the Next up
  // task while its tag is selected, else today's learned length, else the
  // sweet spot.
  const learnedMinutes = lengthToday?.minutes ?? sweetSpot?.minutes ?? null;
  const followsNext = !!next?.tagId && !userPickedTag && selectedTag === next.tagId;
  const defaultMinutes = (followsNext && next.minutes) || learnedMinutes;
  useEffect(() => {
    if (!prefs.lengthPicked && defaultMinutes) setPlannedMinutes(defaultMinutes);
  }, [defaultMinutes, prefs.lengthPicked]);
  const [quickStartText, setQuickStartText] = useState("");

  // Live-matches typed text against buildTagVocabulary's learned
  // per-tag words (see analytics.js) and pre-selects the tag on a
  // confident match - same "quietly pre-select, don't force it" spirit
  // as the hourly-suggestion effect further down, and deliberately
  // gated the same way: a manual dropdown pick (userPickedTag) always
  // wins and further typing won't override it. On no confident match,
  // this does nothing at all - selectedTag is left exactly as it was,
  // so the person picks manually from the dropdown below rather than
  // getting a guessed fallback.
  function handleQuickStartChange(e) {
    const text = e.target.value;
    setQuickStartText(text);
    if (userPickedTag) return;
    const matchedTagId = matchTagForText(text, tagVocabulary);
    if (matchedTagId) setSelectedTag(matchedTagId);
  }

  const [selectedTask, setSelectedTask] = useState(() => initialRunning?.task_id || "");
  // Defaults on whenever a task is linked -- most people linking a
  // session to a specific task are doing that task right now, so "yes,
  // mark it done" is the more common outcome than not; unchecking is
  // one click if that's wrong this time.
  const [markTaskDone, setMarkTaskDone] = useState(true);
  const [elapsed, setElapsed] = useState(() =>
    initialRunning ? Math.max(0, (Date.now() - new Date(initialRunning.started_at).getTime()) / 1000) : 0
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  // The running session returned by a 409 from POST /sessions/start --
  // i.e. another device (or another tab) already has a timer going.
  // Kept separate from `error` since it renders as its own warning
  // banner with actions (switch to it / dismiss), not a plain inline
  // error string -- see the backlog item this addresses: warn instead
  // of just failing silently or unhelpfully.
  const [conflict, setConflict] = useState(null);
  // What actually got done, captured while the timer is running rather
  // than after the fact - the backlog's ask was "captured when a session
  // is stopped," and having the field visible the whole time (instead of
  // only appearing in a post-stop prompt) means it can be jotted down
  // mid-session too, not just recalled after.
  // Seeded from the running session for the same reason as `running`
  // above, and it matters more here: the note and quality effects below
  // save to the server as soon as there's a running session, so starting
  // them empty would overwrite the session's real note and rating.
  const [note, setNote] = useState(() => initialRunning?.note || "");
  // Separate from the tag (topic) - a quick self-rating of how the
  // session actually went, captured the same way as the note: inline
  // while running, not a separate post-stop step.
  const [quality, setQuality] = useState(() => initialRunning?.quality || null);
  // App's copy of the running row isn't updated as you type a note, so a
  // seeded note can be older than the server's. Until the first refresh
  // brings the real note and rating back (see refreshRunning), the save
  // effects below stay quiet instead of writing the older values back.
  const hydratingRef = useRef(!!initialRunning);
  // { awayMs } while the "you were away" prompt is showing, else null.
  const [awayPrompt, setAwayPrompt] = useState(null);
  // Whether the "change tag" control is expanded while a session is
  // running. Separate from selectedTag, which is what pre-selects the
  // *next* session's tag -- reusing that same dropdown for the running
  // session's tag would conflate two different things (what to start
  // next vs. what's running right now), so this gets its own small
  // inline control instead.
  const [, setRetagging] = useState(false);
  const [retagBusy, setRetagBusy] = useState(false);
  const tickRef = useRef(null);
  const hiddenAtRef = useRef(null);

  // Pre-selects the tag Next up is suggesting, or with nothing suggested the
  // one you most often work on at this hour. Only until you pick one
  // yourself, and never while a session is running.
  const usualNow = hourlyTagSuggestions?.[new Date().getHours()];
  const presetTagId = [next?.tagId, usualNow?.tagId].find((id) => id && tags.some((t) => t.id === id)) || null;
  useEffect(() => {
    if (userPickedTag || running || !presetTagId) return;
    setSelectedTag(presetTagId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [presetTagId, userPickedTag, !!running]);
  const presetHint =
    userPickedTag || !presetTagId || selectedTag !== presetTagId
      ? null
      : next?.tagId === presetTagId
        ? next.title
          ? `Set up to match Next up: ${next.title}`
          : null
        : "Picked because it\u2019s what you usually work on at this hour";

  const openTasks = (tasks || []).filter((t) => t.status === "open");
  // Looked up fresh on every render (not stored) so a title edited or a
  // task deleted elsewhere while this timer is running is still shown
  // correctly rather than a stale snapshot from whenever it was linked.
  const linkedTask = running?.task_id ? tasks?.find((t) => t.id === running.task_id) : null;

  // On load, check whether a session is already running (e.g. the page
  // was refreshed mid-session) so the timer picks back up rather than
  // silently losing track of it - see the comment on GET /sessions/running
  // in the backend for why this is persisted server-side at all.
  function refreshRunning() {
    return getRunningSession()
      .then((s) => {
        // Whether this call is discovering a session this component
        // didn't already know about - a fresh mount recovering state
        // after being backgrounded/reloaded, or a remote switch to a
        // different session entirely - as opposed to the routine 60s
        // poll or a visibility-change re-check on a session it's had
        // running the whole time. Only the former should restore
        // note/quality below; on the latter, this device's own in-memory
        // values (including anything typed in the last 800ms that
        // hasn't been PATCHed yet - see the debounced-note effect) are
        // newer than whatever the server has and shouldn't be clobbered
        // by re-applying them on every routine poll.
        const known = runningRef.current;
        const isNewSession = !known || known.id !== s?.id;
        reportRunning(s || null);
        if (s) {
          setSelectedTag(s.tag_id || "");
          setSelectedTask(s.task_id || "");
          // Note and quality are captured while the session is running
          // (see the debounced-note and quality-click effects below,
          // which PATCH them to the server as they're set) specifically
          // so they survive this refetch - without this, a remount
          // triggered by the tab being backgrounded/reloaded (very
          // common on mobile: the OS suspends or kills a background
          // PWA's JS context) would reset both fields to their useState
          // defaults even though the person had already filled them in,
          // since neither one otherwise has anywhere to come back from.
          // Also restored on the first refresh after coming back to Today
          // (hydratingRef): the seeded values may be older than the server's.
          if (isNewSession || hydratingRef.current) {
            setNote(s.note || "");
            setQuality(s.quality || null);
          }
          if (isNewSession && s.id !== minimizedSessionId) setRoomOpen(true);
          showRunningSessionNotification(s);
          // Whatever's actually running now (this poll is the source of
          // truth) supersedes any stale conflict banner from an earlier
          // failed start attempt -- the timer display below takes over
          // that job instead.
          setConflict(null);
        } else {
          clearRunningSessionNotification();
        }
        hydratingRef.current = false;
      })
      .catch(() => {
        hydratingRef.current = false;
      });
  }

  useEffect(() => {
    refreshRunning();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Light periodic re-check on top of the load/visibility/service-worker
  // triggers above -- those only catch a remote change when *this* tab
  // gets backgrounded and refocused, or when this tab itself tries to
  // start/stop something. A tab left open and focused the whole time
  // (the exact case where someone might not think to check another
  // device) would otherwise never learn a session was started or
  // stopped elsewhere until something else happened to trigger a
  // refresh. One GET every minute is cheap and keeps both this tab's
  // timer and the conflict banner below honest without needing a
  // websocket for something this infrequent.
  useEffect(() => {
    const interval = setInterval(refreshRunning, 60000);
    return () => clearInterval(interval);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Two unrelated jobs share this listener since they're both keyed off
  // the same event: (1) idle/away detection - record when the tab went
  // hidden while a session was running, and if it's been long enough by
  // the time it's visible again, offer to trim the away time out of the
  // session; (2) catching a session stopped remotely (the running-session
  // notification's Stop action, tapped while this tab was backgrounded)
  // - re-checking on every return to foreground means the UI doesn't
  // keep showing a timer that's actually already stopped.
  useEffect(() => {
    function handleVisibility() {
      if (document.hidden) {
        if (running) hiddenAtRef.current = Date.now();
        return;
      }
      const hiddenAt = hiddenAtRef.current;
      hiddenAtRef.current = null;
      refreshRunning();
      if (hiddenAt && running) {
        const awayMs = Date.now() - hiddenAt;
        if (awayMs > IDLE_THRESHOLD_MS) setAwayPrompt({ awayMs });
      }
    }
    document.addEventListener("visibilitychange", handleVisibility);
    return () => document.removeEventListener("visibilitychange", handleVisibility);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running]);

  // The service worker posts this after handling the notification's Stop
  // action - same refresh as the visibility-change case above, but for
  // when the tab is actually visible/foregrounded when it happens (rare,
  // but possible on a device with the app open in one window and the
  // notification tapped from another).
  useEffect(() => {
    function handleMessage(event) {
      if (event.data?.type === "session-stopped-remotely") refreshRunning();
    }
    navigator.serviceWorker?.addEventListener("message", handleMessage);
    return () => navigator.serviceWorker?.removeEventListener("message", handleMessage);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Android app: Stop (or a rating) tapped on the native session
  // notification while the app is open.
  useEffect(() => {
    return onSessionStoppedFromNotification(() => {
      refreshRunning();
      adoptNativeBreak();
      // Stopped, paused or extended outside the page: reload what it changed.
      onDataChangedRef.current?.();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onDataChangedRef = useRef(onDataChanged);
  onDataChangedRef.current = onDataChanged;
  // A break started from the notification, picked up when the app opens.
  function adoptNativeBreak() {
    getNativeBreak().then((b) => {
      if (!b || runningRef.current || readBreak()) return;
      breakChimedRef.current = false;
      writeBreak(b);
      setBreakState({ ...b, tagId: null });
      setBreakNow(Date.now());
    });
  }
  useEffect(() => {
    adoptNativeBreak();
    const onShow = () => !document.hidden && adoptNativeBreak();
    document.addEventListener("visibilitychange", onShow);
    return () => document.removeEventListener("visibilitychange", onShow);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Same idea as the service-worker message above, but for a session
  // started from elsewhere in the same tab rather than stopped from a
  // different one - the priority engine's "Do This Next" and Suggestion
  // cards (PriorityCard.jsx, SuggestionCard.jsx) call startSession()
  // directly rather than going through this component, so without this
  // listener this panel wouldn't know a session had started until its
  // next scheduled refreshRunning() (every 60s, or on the next
  // visibility change) - the timer would look like it hadn't reacted to
  // the tap at all for up to a minute.
  useEffect(() => {
    window.addEventListener("fd-session-started-elsewhere", refreshRunning);
    return () => window.removeEventListener("fd-session-started-elsewhere", refreshRunning);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!running) {
      clearInterval(tickRef.current);
      return undefined;
    }
    const update = () => {
      setElapsed((Date.now() - new Date(running.started_at).getTime()) / 1000);
    };
    update();
    tickRef.current = setInterval(update, 1000);
    return () => clearInterval(tickRef.current);
  }, [running]);

  // Ticks the "started X ago" text in the multi-device conflict banner
  // below while it's showing -- without this, that elapsed time was
  // computed once from Date.now() at render and then frozen for as long
  // as the banner stayed open, unlike every other live-elapsed display
  // in this app. A separate 1s interval from the running-timer one
  // above rather than reusing it, since this needs to tick specifically
  // while `conflict` is set and `running` is not -- the two states are
  // mutually exclusive (see the render guard below).
  const [conflictNowMs, setConflictNowMs] = useState(() => Date.now());
  useEffect(() => {
    if (!conflict) return undefined;
    setConflictNowMs(Date.now());
    const id = setInterval(() => setConflictNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [conflict]);

  // Persists the in-progress note to the server so it survives a remount
  // (see refreshRunning's restore above) instead of only being written
  // once, at Stop. Debounced rather than firing on every keystroke -
  // note is free text, so a PATCH per character would be wasteful and
  // could easily out-of-order themselves on a slow connection. 800ms
  // is long enough to not fire mid-word for normal typing speed, short
  // enough that backgrounding the app moments after typing still has a
  // saved copy to come back to. Skipped while nothing's really running
  // yet (id == null, the optimistic placeholder from handleStart) since
  // there's no session id to PATCH until the server confirms.
  useEffect(() => {
    if (!running || running.id == null || hydratingRef.current) return undefined;
    const timeout = setTimeout(() => {
      updateSession(running.id, { note: note.trim() || null }).catch(() => {});
    }, 800);
    return () => clearTimeout(timeout);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [note, running?.id]);

  // Same reasoning as the note effect above, but quality only changes on
  // a button click (never continuous typing), so it's saved immediately
  // rather than debounced.
  useEffect(() => {
    if (!running || running.id == null || hydratingRef.current) return undefined;
    updateSession(running.id, { quality }).catch(() => {});
    // The Android notification shows the current rating; keep it in step.
    showRunningSessionNotification({ ...running, quality });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quality, running?.id]);

  // minutesOverride: a length chosen from outside the panel (the "Focus
  // 25m" launcher shortcut), used for this session only.
  async function handleStart(tagIdOverride, minutesOverride) {
    // First session on this phone: offer to silence notifications while
    // focusing. Asked once, here, because this is when it makes sense.
    if (await shouldOfferFocusMode()) {
      markFocusModeOffered();
      const yes = await confirm({
        title: "Silence your phone while you focus?",
        body: "FocusDial can switch on Do Not Disturb for the length of each session and restore it when you stop. Android will ask you to allow it. You can change this any time in Settings → Focus sessions.",
        confirmLabel: "Set it up",
        cancelLabel: "Not now",
        danger: false,
      });
      if (yes) {
        await setFocusModeEnabled(true);
        // Open Android's access page just after the session has started.
        setTimeout(() => openFocusModeSettings(), 1200);
      }
    }
    const minutesToUse = minutesOverride || plannedMinutes;
    setBusy(true);
    setError(null);
    setConflict(null);
    setAwayPrompt(null);
    const tagToUse = tagIdOverride !== undefined ? tagIdOverride : selectedTag || null;
    const initialNote = quickStartText.trim() || null;
    // Shows the timer running from the instant of this click rather than
    // waiting on the round trip - meaningful given how long that trip
    // can be against a cold-started backend (up to 45s, see api.js's
    // REQUEST_TIMEOUT_MS/"waking up" banner). `id: null` is how the rest
    // of this component tells this apart from a real running session
    // (see the "Change tag" guard and handleRetag/handleStop below) -
    // there's nothing to PATCH or stop yet. Deliberately NOT passed to
    // showRunningSessionNotification below - that needs a real id to
    // build a working "Stop" action, so the OS notification still only
    // appears once the server actually confirms.
    const optimistic = {
      id: null,
      tag_id: tagToUse,
      task_id: selectedTask || null,
      started_at: new Date().toISOString(),
      note: initialNote,
      source: "timer",
    };
    optimistic.planned_minutes = minutesToUse;
    reportRunning(optimistic);
    minimizedSessionId = null;
    haptic("medium");
    // Unlock audio inside this click so the end-of-session chime is
    // allowed to play later, and start the soundscape if one is chosen.
    primeAudio();
    if (prefs.sound !== "off") startSoundscape(prefs.sound);
    endBreak();
    setTimeUp(false);
    setRoomOpen(true);
    setEditing(false);
    try {
      const tagRow = (tags || []).find((t) => t.id === tagToUse) || null;
      const taskRow = selectedTask ? (tasks || []).find((t) => t.id === selectedTask) : null;
      const s = await startSession(tagToUse, initialNote, selectedTask || null, deviceName, minutesToUse, {
        tag_name: tagRow?.name || null,
        tag_color: tagRow?.color || null,
        task_title: taskRow?.title || null,
      });
      setSelectedTag(tagToUse || "");
      setUserPickedTag(true);
      // Whatever was typed into quick-start already saved as the
      // session's note above - also seeds the stop-time note field
      // (below, in handleStop) so if the person adds more detail when
      // they stop, it's an edit to what they already said, not a blank
      // field that silently drops it.
      setNote(quickStartText.trim());
      setQuickStartText("");
      reportRunning(s);
      showRunningSessionNotification(s);
    } catch (err) {
      // Nothing actually started (or, for a 409, something already was
      // running elsewhere and the optimistic guess above was simply
      // wrong) - roll it back rather than leave the UI claiming a
      // session is running that the server never created.
      reportRunning(null);
      setRoomOpen(false);
      // A 409 here means this device's own view was stale: it thought
      // nothing was running, but another device (or another tab) already
      // has a session going -- started after this device last checked,
      // or started here before this refresh landed. Showing the actual
      // running session (what it's tagged, when it started) instead of
      // a generic error string is the point -- see the backend's
      // fetchRunningSessionRow, which is what puts `err.body.running`
      // here.
      if (err.status === 409 && err.body?.running) {
        setConflict(err.body.running);
      } else {
        setError(err.message);
      }
    } finally {
      setBusy(false);
    }
  }

  // "Switch to it" on the conflict banner -- rather than re-fetching,
  // just adopt the session object the 409 already handed us: same data
  // GET /sessions/running would return, one fewer round trip, and it
  // also sets up the tag/task dropdowns and notification exactly like
  // refreshRunning() does on load.
  function handleAdoptConflict() {
    if (!conflict) return;
    reportRunning(conflict);
    minimizedSessionId = null;
    setRoomOpen(true);
    setSelectedTag(conflict.tag_id || "");
    setSelectedTask(conflict.task_id || "");
    showRunningSessionNotification(conflict);
    setConflict(null);
  }

  // Changes the tag of the session that's already running, without
  // stopping it -- a plain PATCH (the same endpoint the session-edit
  // form already uses), so the elapsed time so far stays intact instead
  // of being lost to a stop-and-restart. Useful on its own, and it's
  // also what a Deadline card's "Switch running timer to X" action
  // relies on when it's the one initiating the change instead.
  // "Focus 25m" from the launcher shortcut (appActions.js): start right
  // away, unless something is already running (then just show it). Through
  // a ref so it uses this render's tag and task, not the first render's.
  const handleStartRef = useRef(handleStart);
  handleStartRef.current = handleStart;
  useEffect(() => {
    function run() {
      const action = takeAppAction("start");
      if (!action) return;
      if (runningRef.current) {
        setRoomOpen(true);
        return;
      }
      handleStartRef.current(undefined, action.minutes || undefined);
    }
    run();
    return onAppActionPosted((type) => type === "start" && run());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleRetag(newTagId) {
    if (!running || running.id == null) return;
    setRetagBusy(true);
    setError(null);
    try {
      const updated = await updateSession(running.id, { tag_id: newTagId || null });
      runningRef.current = updated;
      reportRunning(updated);
      setSelectedTag(newTagId || "");
      setRetagging(false);
      showRunningSessionNotification(updated);
      onDataChanged?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setRetagBusy(false);
    }
  }

  // `stopAtMs` is when Stop & save was tapped. The stop endpoint always
  // ends a session at the server's now(), so if the wrap-up screen sat
  // open for more than a few seconds before Done, the end time is
  // written back to that tap with a follow-up PATCH - otherwise the
  // seconds spent rating the session would count as focus time.
  async function handleStop(stopAtMs = null) {
    if (!running || running.id == null) return false;
    setBusy(true);
    setError(null);
    try {
      let completed = await stopSession(running.id, note.trim() || null, quality, { session: running, endedAt: stopAtMs });
      // A stop saved offline already carries the real stop time.
      if (!completed.local && !completed.queued && stopAtMs && Date.now() - stopAtMs > WRAP_BACKDATE_AFTER_MS) {
        const minEnd = new Date(running.started_at).getTime() + 1000;
        const endedAt = new Date(Math.max(stopAtMs, minEnd)).toISOString();
        completed = (await updateSession(running.id, { ended_at: endedAt }).catch(() => null)) || completed;
      }
      // Closes the loop the other direction from a Deadline's "add as
      // task" -- finishing work linked to a Task can now mark it done
      // right from the stop action, instead of that being a second,
      // easy-to-forget trip to the Tasks list.
      if (running.task_id && markTaskDone) {
        await updateTask(running.task_id, { status: "done" }).catch(() => {});
        onDataChanged?.();
      }
      reportRunning(null);
      setElapsed(0);
      setNote("");
      setQuality(null);
      setSelectedTask("");
      // The next session starts from Next up again, not from this one's tag.
      setUserPickedTag(false);
      setMarkTaskDone(true);
      setRetagging(false);
      setEditing(false);
      clearRunningSessionNotification();
      stopSoundscape();
      setTimeUp(false);
      haptic("success");
      onSessionCompleted(completed);
      return true;
    } catch (err) {
      setError(err.message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  // ---- +10 min, Pause, Resume ----
  // Both need the server (a pause has to end the session there), so without a
  // connection they say so; Stop & save still works offline.
  const canAdjust = !!running && running.id != null && !isLocalId(running.id);
  async function adjust(fn, failure) {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(isNetworkError(err) ? "That needs a connection. Stop & save works offline." : err.message || failure);
    } finally {
      setBusy(false);
    }
  }
  const handleExtend = () =>
    adjust(async () => {
      const s = await extendSession(running.id, 10);
      chimedRef.current.delete(s.id); // chime again at the new end
      setTimeUp(false);
      reportRunning(s);
      showRunningSessionNotification(s);
      haptic("medium");
    }, "Couldn't add time.");
  const handlePause = () =>
    adjust(async () => {
      const s = await pauseSession(running.id, { note: note.trim() || null, quality });
      reportRunning(null);
      setRoomOpen(false);
      setElapsed(0);
      setNote("");
      setQuality(null);
      setSelectedTask("");
      setUserPickedTag(false);
      setEditing(false);
      setTimeUp(false);
      clearRunningSessionNotification();
      stopSoundscape();
      haptic("medium");
      onSessionCompleted(s);
    }, "Couldn't pause.");
  const handleResume = () =>
    adjust(async () => {
      primeAudio();
      const s = await startSession(paused.tag_id || null, paused.note || null, paused.task_id || null, deviceName, paused.paused_left ?? null, {
        tag_name: paused.tag_name,
        tag_color: paused.tag_color,
        task_title: paused.task_title,
      });
      endBreak();
      minimizedSessionId = null;
      setSelectedTag(s.tag_id || "");
      setSelectedTask(s.task_id || "");
      setNote(s.note || "");
      if (prefs.sound !== "off") startSoundscape(prefs.sound);
      reportRunning(s);
      showRunningSessionNotification(s);
      setRoomOpen(true);
      haptic("medium");
    }, "Couldn't resume.");
  const handleForgetPause = () => adjust(async () => onSessionUpdated?.(await unpauseSession(paused.id)), "Couldn't do that.");

  function beginWrap() {
    if (!running || running.id == null) return;
    setEditing(false);
    setRoomOpen(true);
    const stopAtMs = Date.now();
    const stopNote = getStopNote?.(running, stopAtMs) || null;
    // Worked out once, so the offer doesn't change under someone's finger.
    const move = (taskStays) => getNextMove?.({ session: running, elapsed, dip: !!stopNote, taskStays }) || null;
    setWrap({ stopAtMs, elapsed, todayAfter: todaySeconds, impact: getSessionImpact?.(running, stopAtMs) || [], stopNote, move: move(false), moveOn: move(true) });
  }

  // choice: "go", "break" or "stop", when it was picked at "What next?".
  async function commitWrap(withBreakMinutes = null, choice = null) {
    if (!wrap || committingRef.current) return;
    committingRef.current = true;
    const tagForNext = running?.tag_id || null;
    const session = running;
    const move = wrapMove;
    const ok = await handleStop(wrap.stopAtMs);
    committingRef.current = false;
    if (ok) {
      if (choice && move) onNextMove?.(session, move, choice);
      setWrap(null);
      setRoomOpen(false);
      if (withBreakMinutes) beginBreak(withBreakMinutes, tagForNext);
      if (choice === "go" && move?.next) await startNext(move.next);
    }
  }

  // Straight into the next one.
  const startNext = (next) =>
    adjust(async () => {
      primeAudio();
      const tagRow = (tags || []).find((t) => t.id === next.tagId) || null;
      const s = await startSession(next.tagId || null, null, next.taskId || null, deviceName, next.minutes, {
        tag_name: tagRow?.name || null,
        tag_color: tagRow?.color || null,
        task_title: next.taskId ? next.title : null,
      });
      minimizedSessionId = null;
      setSelectedTag(s.tag_id || "");
      setSelectedTask(s.task_id || "");
      if (prefs.sound !== "off") startSoundscape(prefs.sound);
      reportRunning(s);
      showRunningSessionNotification(s);
      setRoomOpen(true);
    }, "Couldn't start the next one.");

  // ---- Breaks ----
  function beginBreak(minutes, tagId) {
    const b = { endsAt: Date.now() + minutes * 60000, minutes, tagId };
    showNativeBreak(b);
    breakChimedRef.current = false;
    writeBreak(b);
    setBreakState(b);
    setBreakNow(Date.now());
  }
  function endBreak() {
    clearNativeBreak();
    writeBreak(null);
    setBreakState(null);
  }
  useEffect(() => {
    if (!breakState) return undefined;
    const id = setInterval(() => setBreakNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [breakState]);
  const needsYou = Boolean(breakState || conflict);
  useEffect(() => {
    onAttention?.(needsYou);
  }, [needsYou, onAttention]);
  const breakLeftMs = breakState ? breakState.endsAt - breakNow : 0;
  const breakOver = !!breakState && breakLeftMs <= 0;
  useEffect(() => {
    if (!breakOver || breakChimedRef.current) return;
    breakChimedRef.current = true;
    // Only chime for a break that ended just now, not one found already
    // over after a reload.
    if (breakNow - breakState.endsAt < 5000) {
      playChime("break");
      haptic("medium");
      notifyIfHidden("Break's over", "Ready for the next block?");
    }
  }, [breakOver]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- Planned length reached ----
  const targetMinutes = running?.planned_minutes || null;
  useEffect(() => {
    if (!running || running.id == null || !targetMinutes) return;
    const targetSec = targetMinutes * 60;
    // Given more time (here or from the notification): not up any more.
    if (elapsed < targetSec) setTimeUp(false);
    if (elapsed < targetSec || chimedRef.current.has(running.id)) return;
    chimedRef.current.add(running.id);
    // Found already past the plan on load (reopened the app much later):
    // show the state, but don't chime for something long gone.
    if (elapsed - targetSec > 60) {
      setTimeUp(true);
      return;
    }
    setTimeUp(true);
    playChime("end");
    haptic("success");
    notifyIfHidden(`${formatDuration(targetSec)} done`, "Take a break, or keep going if you're in the zone.");
  }, [elapsed, targetMinutes, running?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- Screen stays on while the room is open ----
  useEffect(() => {
    const lock = wakeLockRef.current;
    if (roomOpen && running) lock.on();
    else lock.off();
    return () => lock.off();
  }, [roomOpen, !!running]); // eslint-disable-line react-hooks/exhaustive-deps

  // Resume the soundscape after a reload with a session still running
  // (needs a gesture first, so it waits for the first tap anywhere).
  useEffect(() => {
    if (!running || running.id == null || prefs.sound === "off") return undefined;
    function resume() {
      startSoundscape(prefs.sound);
    }
    window.addEventListener("pointerdown", resume, { once: true });
    return () => window.removeEventListener("pointerdown", resume);
  }, [running?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Leaving the app on the wrap-up screen still saves the session (with
  // the end time pinned to when Stop & save was tapped) rather than
  // leaving it quietly running in the background.
  useEffect(() => {
    if (!wrap) return undefined;
    function onHide() {
      if (document.hidden) commitWrap();
    }
    document.addEventListener("visibilitychange", onHide);
    return () => document.removeEventListener("visibilitychange", onHide);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wrap, note, quality, markTaskDone]);

  function minimizeRoom() {
    minimizedSessionId = running?.id ?? null;
    setEditing(false);
    setRoomOpen(false);
  }

  function openRoom() {
    minimizedSessionId = null;
    setRoomOpen(true);
  }

  async function handleTrimAway() {
    if (!running || !awayPrompt) return;
    const newStart = new Date(new Date(running.started_at).getTime() + awayPrompt.awayMs).toISOString();
    setAwayPrompt(null);
    try {
      await updateSession(running.id, { started_at: newStart });
      setRunning((r) => {
        const next = r ? { ...r, started_at: newStart } : r;
        runningRef.current = next;
        onRunningChange?.(next);
        return next;
      });
    } catch (err) {
      setError(err.message);
    }
  }

  const runningTag = running ? tags.find((t) => t.id === running.tag_id) || null : null;
  const estimateMinutes = linkedTask?.estimate_minutes || null;
  // The ring and countdown fill toward the planned length; a linked
  // task's estimate is the fallback for an open-ended session.
  const ringTargetMinutes = targetMinutes || estimateMinutes;
  const ringTargetKind = targetMinutes ? "plan" : estimateMinutes ? "estimate" : null;
  const lengthLabel = plannedMinutes ? `${plannedMinutes}-min` : null;
  const breakClock = (() => {
    const s2 = Math.max(0, Math.ceil(breakLeftMs / 1000));
    return `${Math.floor(s2 / 60)}:${String(s2 % 60).padStart(2, "0")}`;
  })();
  const wrapMove = wrap ? (linkedTask && !markTaskDone ? wrap.moveOn : wrap.move) : null;
  const roomTitle =
    linkedTask?.title || (running?.note || note || "").trim() || runningTag?.name || "Deep work";
  // The tag only when the title isn't the tag already.
  const runningMeta = [
    runningTag && runningTag.name !== roomTitle ? runningTag.name : null,
    ringTargetMinutes ? `${formatDuration(ringTargetMinutes * 60)} ${ringTargetKind === "plan" ? "planned" : "estimate"}` : null,
    timeUp ? "time's up" : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const conflictBanner = (
    <AnimatePresence>
      {conflict && !running && (
        <Collapse
          className="fd-timer-conflict"
        >
          <span className="fd-timer-conflict__text">
            Already running on {conflict.device_name ? <strong>{conflict.device_name}</strong> : "another device"}:{" "}
            <strong>{conflict.tag_name || "No tag"}</strong>, started{" "}
            {formatDuration((conflictNowMs - new Date(conflict.started_at).getTime()) / 1000)} ago.
          </span>
          <div className="fd-timer-conflict__actions">
            <button type="button" className="fd-link-btn" onClick={handleAdoptConflict}>
              Switch to it here
            </button>
            <button type="button" className="fd-icon-btn" onClick={() => setConflict(null)} aria-label="Dismiss">
              ✕
            </button>
          </div>
        </Collapse>
      )}
    </AnimatePresence>
  );

  return (
    <>
      {!running ? (
        <section className="fd-session-card" aria-label="Start a session">
          <div className="fd-session-card__head">
            <h2 className="fd-session-card__title">
              <em>Start</em> a session
            </h2>
            <span className="fd-session-card__clock">{formatClock((plannedMinutes || 0) * 60)}</span>
          </div>
          {conflictBanner}
          <AnimatePresence initial={false}>
            {paused && (
              <Collapse key="paused" className="fd-break fd-paused" role="status">
                <div className="fd-break__text">
                  <span className="fd-break__label">Paused</span>
                  <span className="fd-break__clock">
                    {paused.task_title || paused.note || paused.tag_name || "Focus session"}
                    {paused.paused_left ? `, ${paused.paused_left}m left` : ""}
                  </span>
                </div>
                <div className="fd-break__actions">
                  <button type="button" className="fd-break__go" onClick={handleResume} disabled={busy}>
                    <PlayGlyph /> Resume
                  </button>
                  <button type="button" className="fd-break__skip" onClick={handleForgetPause} disabled={busy} aria-label="Finish, don't resume">
                    ✕
                  </button>
                </div>
              </Collapse>
            )}
          </AnimatePresence>
          <AnimatePresence initial={false}>
            {breakState && (
              <Collapse
                className={`fd-break ${breakOver ? "fd-break--over" : ""}`}
                role="status"
              >
                <div className="fd-break__text">
                  <span className="fd-break__label">{breakOver ? "Break's over" : "On a break"}</span>
                  <span className="fd-break__clock">
                    {breakOver ? "Ready when you are" : `${breakClock} left of ${breakState.minutes} min`}
                  </span>
                </div>
                {breakOver ? (
                  <div className="fd-break__actions">
                    <button type="button" className="fd-break__go" onClick={() => handleStart(breakState.tagId ?? undefined)} disabled={busy}>
                      <PlayGlyph /> Next block
                    </button>
                    <button type="button" className="fd-break__skip" onClick={endBreak} aria-label="Dismiss">
                      ✕
                    </button>
                  </div>
                ) : (
                  <button type="button" className="fd-break__skip-text" onClick={endBreak}>
                    Skip
                  </button>
                )}
                {!breakOver && (
                  <div className="fd-break__bar" aria-hidden="true">
                    <div style={{ width: `${Math.min(1, 1 - breakLeftMs / (breakState.minutes * 60000)) * 100}%` }} />
                  </div>
                )}
              </Collapse>
            )}
          </AnimatePresence>
          <input
            type="text"
            className="fd-session-card__input"
            placeholder="What are you working on?"
            value={quickStartText}
            onChange={handleQuickStartChange}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !busy) handleStart();
            }}
            aria-label="What are you working on?"
          />
          {tags.length > 0 && (
            <div className="fd-chip-row" role="group" aria-label="Tag">
              {tags.map((t) => {
                const on = selectedTag === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    className={`fd-chip ${on ? "fd-chip--on" : ""}`}
                    aria-pressed={on}
                    onClick={() => {
                      setSelectedTag(on ? "" : t.id);
                      setUserPickedTag(true);
                    }}
                  >
                    <span className="fd-tag-dot" style={{ background: t.color }} />
                    {t.name}
                  </button>
                );
              })}
            </div>
          )}
          {presetHint && <div className="fd-session-card__hint">{presetHint}</div>}
          {openTasks.length > 0 && (
            <div className="fd-session-card__task">
              <span className="fd-session-card__task-label">Task</span>
              <Dropdown
                className="fd-select fd-session-card__task-select"
                value={selectedTask}
                onChange={(e) => {
                  const id = e.target.value;
                  setSelectedTask(id);
                  // A task usually implies its tag - fill it in unless a
                  // tag was picked by hand already.
                  const task = openTasks.find((t) => String(t.id) === String(id));
                  if (task?.tag_id && !userPickedTag) setSelectedTag(task.tag_id);
                }}
              >
                <option value="">None</option>
                {openTasks.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title}
                  </option>
                ))}
              </Dropdown>
            </div>
          )}
          <div className="fd-length" role="group" aria-label="Session length">
            <div className="fd-length__chips">
              {LENGTH_PRESETS.map((p) => {
                const on = plannedMinutes === p.minutes;
                return (
                  <button
                    key={p.label}
                    type="button"
                    className={`fd-length__chip ${on ? "fd-length__chip--on" : ""}`}
                    aria-pressed={on}
                    onClick={() => {
                      setCustomOpen(false);
                      pickLength(p.minutes);
                    }}
                  >
                    {p.label}
                  </button>
                );
              })}
              {customOpen || (plannedMinutes && !LENGTH_PRESETS.some((p) => p.minutes === plannedMinutes)) ? (
                <label className="fd-length__custom">
                  <input
                    type="number"
                    inputMode="numeric"
                    min="1"
                    max="600"
                    aria-label="Custom length in minutes"
                    value={plannedMinutes ?? ""}
                    autoFocus={customOpen}
                    onChange={(e) => {
                      const n = Math.round(Number(e.target.value));
                      pickLength(Number.isFinite(n) && n >= 1 ? Math.min(600, n) : null);
                    }}
                  />
                  <span>m</span>
                </label>
              ) : (
                <button type="button" className="fd-length__chip" onClick={() => setCustomOpen(true)}>
                  Custom
                </button>
              )}
            </div>
          </div>
          {followsNext && next.minutes && plannedMinutes === next.minutes ? null : lengthToday ? (
            <div className="fd-length__hint">
              {lengthToday.shortDay
                ? `Short sessions are landing best right now. You finish about ${Math.round(lengthToday.probability * 100)}% of ${lengthToday.minutes}-minute ones at this point in the day.`
                : `Today looks like a ${lengthToday.minutes}-minute day: you finish about ${Math.round(lengthToday.probability * 100)}% of sessions like this right now.`}
              {plannedMinutes !== lengthToday.minutes && (
                <button type="button" onClick={() => pickLength(lengthToday.minutes)}>
                  Use {lengthToday.minutes}m
                </button>
              )}
            </div>
          ) : distractions?.minute?.suggest && (!plannedMinutes || plannedMinutes >= distractions.minute.at) ? (
            <div className="fd-length__hint">
              You usually get pulled away around minute {distractions.minute.at}. A {distractions.minute.suggest}-minute session ends before that.
              <button type="button" onClick={() => pickLength(distractions.minute.suggest)}>
                Use {distractions.minute.suggest}m
              </button>
            </div>
          ) : sweetSpot && (
            <div className="fd-length__hint">
              {sweetSpot.basis === "ratings"
                ? `Your focus holds best around ${sweetSpot.minutes} min.`
                : `Your sessions usually run about ${sweetSpot.minutes} min.`}
              {plannedMinutes !== sweetSpot.minutes && (
                <button type="button" onClick={() => pickLength(sweetSpot.minutes)}>
                  Use {sweetSpot.minutes}m
                </button>
              )}
            </div>
          )}
          <button type="button" className="fd-session-card__start" onClick={() => handleStart()} disabled={busy}>
            <PlayGlyph />
            {lengthLabel ? `Start ${lengthLabel} focus` : "Start focus"}
          </button>
          {error && <div className="fd-inline-error">{error}</div>}
          {onToggleBackfill && (
            <button type="button" className="fd-session-card__backfill" onClick={onToggleBackfill}>
              Backfill a past session
            </button>
          )}
        </section>
      ) : (
        slot &&
        createPortal(
          <section className="fd-session-card fd-session-card--running" aria-label="Session in progress">
            <div className="fd-session-card__head">
              <span className="fd-session-card__now">
                <span className="fd-room__live-dot" style={runningTag ? { background: runningTag.color } : undefined} />
                <strong>{roomTitle}</strong>
              </span>
              <RollingClock className="fd-session-card__clock fd-session-card__clock--live" value={formatClock(elapsed)} />
            </div>
            {runningMeta && <div className="fd-session-card__running-meta">{runningMeta}</div>}
            {ringTargetMinutes && (
              <div className={`fd-session-card__bar ${timeUp ? "fd-session-card__bar--done" : ""}`}>
                <div style={{ width: `${Math.min(1, elapsed / (ringTargetMinutes * 60)) * 100}%` }} />
              </div>
            )}
            <div className="fd-session-card__running-actions">
              <button type="button" className="fd-session-card__start" onClick={openRoom}>
                Open focus room
              </button>
              <button type="button" className="fd-session-card__ghost" onClick={beginWrap} disabled={busy || running.id == null}>
                Stop &amp; save
              </button>
            </div>
            {error && <div className="fd-inline-error">{error}</div>}
          </section>,
          slot
        )
      )}

      <FocusRoom
        open={roomOpen && (!!running || !!wrap)}
        title={roomTitle}
        tag={runningTag}
        estimateMinutes={estimateMinutes}
        targetMinutes={ringTargetMinutes}
        targetKind={ringTargetKind}
        timeUp={timeUp}
        dndOn={dndOn}
        onKeepGoing={() => setTimeUp(false)}
        sound={prefs.sound}
        onCycleSound={cycleSound}
        breakMinutes={suggestedBreakMinutes(wrap ? wrap.elapsed : elapsed, prefs)}
        onDoneWithBreak={(minutes) => commitWrap(minutes)}
        startedAt={running?.started_at || new Date().toISOString()}
        elapsed={elapsed}
        beforeThisSeconds={todaySeconds - elapsed}
        sessionOrdinal={todaySessionCount}
        peakHour={peakHour}
        peakLabel={peakLabel}
        wrap={wrap}
        todayAfterSeconds={wrap?.todayAfter ?? todaySeconds}
        quality={quality}
        onQuality={setQuality}
        note={note}
        onNote={setNote}
        linkedTask={linkedTask}
        markTaskDone={markTaskDone}
        onMarkTaskDone={setMarkTaskDone}
        editing={editing}
        onToggleEdit={() => setEditing((v) => !v)}
        tags={tags}
        onRetag={handleRetag}
        retagBusy={retagBusy || running?.id == null}
        awayPrompt={awayPrompt}
        onKeepAway={() => setAwayPrompt(null)}
        onTrimAway={handleTrimAway}
        runaway={!!running && elapsed > RUNAWAY_THRESHOLD_SECONDS}
        error={error}
        busy={busy}
        onMinimize={minimizeRoom}
        onStop={beginWrap}
        onExtend={canAdjust ? handleExtend : null}
        onPause={canAdjust ? handlePause : null}
        onDone={() => commitWrap()}
        nextMove={wrapMove}
        onMove={(choice) => commitWrap(choice === "break" ? suggestedBreakMinutes(wrap ? wrap.elapsed : elapsed, prefs) : null, choice)}
        onBackToTimer={() => setWrap(null)}
      />
    </>
  );
}
