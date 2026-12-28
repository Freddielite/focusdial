import { useEffect, useRef } from "react";
import { computeAutomationTriggers } from "../analytics.js";
import { createReminder, getRunningSession } from "../api.js";
import { fireConfetti } from "../confetti.js";
import { formatDuration } from "../format.js";
import { haptic } from "../motion.js";
import { maybePushEvent } from "../push.js";

const WORSENING_PACE = new Set(["tight", "behind", "overdue"]);
const IDLE_NUDGE_KEY = "fd-idle-nudged-for";
const PACE_COPY = {
  tight: "Pace is getting tight, a bit more each day keeps this on track.",
  behind: "You've fallen behind pace on this deadline.",
  overdue: "This deadline is now overdue.",
};

// Everything the open app tells you by itself: toasts, the bell, confetti, and
// the reminders it makes when a deadline or budget falls behind.
export function useAlerts({ loaded, settings, summary, history, reminders, refreshReminders, deadlinesWithProgress, budgetsWithProgress, priorityRanking, streakAtRisk, runningSession, nowTick, notify, toast, setActiveTab }) {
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
}
