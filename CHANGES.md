# FocusDial upgrade: what changed

## Missed blocks carry over; morning "plan your day" nudge (web + backend, no APK)

- **Carry-over.** Yesterday's locked plan, blocks that weren't done: a task block
  comes back today if the task is still open; a budget/deadline block bumps the
  matching item (priority 0.97, reason "Carried over from yesterday") if today
  still needs that work, so finished or satisfied work isn't resurrected. Carried
  once only (a block already carried isn't carried again). `applyCarryOver` in
  `gamePlan.js`.
- **Morning nudge.** New setting `automation_plan_nudge` (migration
  `014_plan_nudge.js`, default on; people already on the Quiet level get it off;
  part of the Balanced/Everything levels and a row in Settings). Within the first
  90 minutes of the person's active hours, one push "Plan your day" that opens the
  Game Plan builder (`/?tab=today&plan=1`). Only if they've focused in the last 14
  days, haven't built a plan today, haven't started working today, and not twice
  in a day (`last_plan_nudge_date`, claimed before sending). `checkPlanNudge` in
  `routes/cron.js`; tests in `backend/test/game-plan.test.js`.


## Game Plan round 2, week card, notification that clears itself (needs a new APK)

- **Notification no longer outlives its session.** Native: while a session runs,
  `SessionTimerService` now asks the server every 30 s (`GET /sessions/running`,
  first check after 15 s) and, if that session is no longer running (ended on
  another device, or a stop that never reached the phone), clears the
  notification, the timer service and Do Not Disturb. Before, this only happened
  when the app was next opened. Offline or signed out: it does nothing, since not
  knowing is no reason to drop a timer. (`SessionApi.get`,
  `SessionTimerService.verifyStillRunning`.)
- **Game Plan sheet.** "Rebuild" gave the same plan every time (same inputs), so
  it looked dead; the sheet now has "How full should today be?" (Lighter /
  Balanced / Fuller) which rebuilds at once, and the buttons are one clear stack:
  Lock and notify me, Save without notifications, Close. Blocks are sized from
  the all-day sweet spot (`planBlockMinutes`), not "right now" (that gave three
  25-minute "Dev work" blocks at 5 AM); split work says "part 1 of 2".
- **Start from the plan.** The current (or next, within 45 min) block gets a
  Start button that begins a session on its task/tag for its length.
- **The plan learns.** `GET /api/plans?from=&to=` returns past plans;
  `followThrough` measures how many locked blocks were really done. Under 8
  blocks of history nothing changes; after that the day grows (x1.1 at 85%+) or
  shrinks (x0.85 / x0.7 below 60% / 40%), hours the person follows through in get
  a small bounded nudge, and one line says why ("You've missed the 2 PM block 3
  times this week. Try an earlier slot." / "...today's plan is lighter."). A
  finished day says "Day over: 3 of 4 blocks done".
- **Share my week.** The existing "Your best hours" dial gets a button that draws
  the last seven days (dial, peak hour, total, sessions, longest, top tag,
  streak) as a 1080x1350 picture and opens the phone's share sheet, or shows it
  to save. `src/weekCard.js`. (The dial itself already existed, so no second
  dial was added.)


## Focus Forecast shows small differences too (web only)

- A real but small gap between the best and worst window (2 to 6 points of
  good-session probability) is now shown, labelled "(slight)", with a note in
  the details ("your hours differ only a little, about N points ... a gentle
  guide, not a rule"). Strength: slight (>= 2), clear (>= 6), strong (>= 10).
  Under 2 points is still "no hour stands out yet". The curve is stretched to
  the day's range only when that range is >= 15 points; a smaller range is
  drawn proportionally flatter, so a 4-point gap doesn't look like a 20-point
  one. (`forecast.js`: `strength`, `spread`, `MIN_SPREAD` 0.06 -> 0.02.)

## Game Plan: today's schedule, with notifications (web + backend, no APK)

- **What it does.** "Build my plan" on Today turns what the app knows into
  ordered focus blocks: WHAT (budgets/deadlines that are behind, top of Next
  up), HOW LONG (corrected estimates, the person's usual session length, a
  realistic day: the daily goal or ~115% of their average day, less what's done),
  WHEN (the Focus Forecast: hard work in the peak, light work in the dip, and
  free time around Google Calendar events). Planned blocks also show as
  dashed outlines on the Today strip; each row shows Done / Now / Next / Missed.
- **Notifications with the app closed.** "Lock and notify me" saves the plan
  as locked. The cron tick (`checkPlanBlocks` in `routes/cron.js`) then sends a
  push 10 minutes before each block ("Up next at 10:00") and one when it starts
  ("Time to focus"), through the existing web/FCM push. Exactly once per block
  (claim in `day_plan_notified` before sending), a start is never sent more than
  20 minutes late, and it's skipped when a session is already running. Tapping
  it opens Today with the plan (`/?tab=today&plan=1`). Gated by the same
  switch as reminders (`automation_reminders`). How punctual it is depends on
  how often the cron job calls `/api/cron/tick` (see OPERATIONS.md).
- **Where.** `frontend/src/gamePlan.js` (pure scheduler + tests),
  `components/GamePlan.jsx` (card, sheet, hook), `backend/src/routes/plans.js`
  (`GET/PUT/DELETE /api/plans/:date`), migration `013_day_plans.js` (runs on
  boot), data reset category `plans`. Tests: `frontend/test/gamePlan.test.js`,
  `backend/test/game-plan.test.js`.
- **Not built:** rolling unfinished blocks to tomorrow (tomorrow's plan is
  simply built fresh from budgets/deadlines/tasks), per-block snooze, and
  notification buttons.

## Project moved to ~/Projects; merge from the terminal

- The repo now lives in `/home/freddielite/Projects/focus-tracker-fixed/focus-tracker`
  (was `~/Downloads/...`); Claude's zips still download to `~/Downloads`.
- New `scripts/zip-merge.sh`: one command merges the newest
  `focus-tracker-full*.zip` from `~/Downloads` into the repo (rsync, never
  deletes, leaves `.git`, `node_modules`, `google-services.json` alone), prints
  `git status` for the check, and renames the used zip so it can't be merged
  twice. It commits and pushes nothing. `CLAUDE.md` has the new paths and steps.

## Round 6: Live Update, first run, polish (needs a new APK for the native parts)

- **Android 16 Live Update (native, untested on a device).** The running
  session is posted as a standard ongoing notification with
  `Notification.ProgressStyle` (progress bar to the planned length, a dimmer
  break segment, a finish marker) and asks to be promoted
  (`POST_PROMOTED_NOTIFICATIONS`, lock screen + status-bar chip).
  `SessionTimerService` re-posts it once a minute so the bar moves. Built in
  `SessionNotifier.buildLiveUpdate`; ProgressStyle is called by reflection
  and any failure falls back to the old custom-layout notification (which
  is still what Android 15 and older get). Planned minutes now travel from
  the web app (`planned_minutes`) into the saved native session.
- **First-run setup (Android app, brand-new install):** three short screens
  (notifications, widget + tile, what Do Not Disturb will do).
- **Do Not Disturb is offered right before the first session**, once, and
  only if access isn't already granted.
- **"What's new" sheet** after an update (`src/whatsNew.js`: bump `id` and
  edit the items each release).
- **Fixed:** the ⋯ menu was clipped by the row; the page behind sheets
  scrolled; taps on the bottom bar were swallowed (pull-to-refresh, gesture
  zone); the budget ring's number overflowed; the custom length field had a
  square focus box; the bar covered the field while typing; a stuck scroll
  lock now heals itself.
- **Gentle distraction blocking (native, untested on a device; needs a new
  APK).** Settings -> Focus sessions -> "Gentle distraction blocking": pick
  apps; while a session runs, opening one shows a full-screen card ("You're
  18 minutes into Deep Work", Back to work / Take 5 minutes). Take 5 minutes
  snoozes it for five minutes, then it checks again if you're still in the
  app. Uses Usage Access (`UsageStatsManager`) to see the app in front and
  "Display over other apps" to draw the card; no accessibility service.
  `DistractionGuard.java` (watcher + card, started/stopped by
  `SessionTimerService` so nothing runs outside a session),
  `DistractionPlugin.java` (Settings bridge), `DistractionSetting.jsx`
  (toggle, permission steps, app picker). Next step, not built: record how
  often someone is pulled away and feed it to the quality model.
  The card follows you out: it checks every 150 ms while shown (500 ms while a
  picked app is in front, 1.5 s otherwise) and hides as soon as the app
  starts closing, not once the next app is up.
- **Native "time's up" alert (needs a new APK; untested on a device).** The
  in-app chime runs on WebView timers, which Android pauses with the app in
  the background. `SessionEndAlarm` now arms an exact alarm (AlarmManager,
  `setExactAndAllowWhileIdle`) for startedAt + planned minutes when a
  session starts; `SessionEndReceiver` posts "50m done - Take a break, or keep
  going" with a Stop button on its own channel (`focus_session_end`, alarm
  audio usage so it still sounds under the Do Not Disturb a session can turn
  on). Skipped when the app is on screen (`MainActivity.isInForeground`), and
  cancelled when the session stops. Manifest: `SCHEDULE_EXACT_ALARM`
  (<= Android 12L) + `USE_EXACT_ALARM`; if this app is ever put on Google
  Play, drop `USE_EXACT_ALARM` (the alert then fires slightly late, not never).
- **Focus Forecast, inside "Today so far" (web only, no APK).** The model's
  hour-by-hour guess is part of the Today card rather than a card of its
  own: a soft shape behind the day's strip (stretched to the day's lowest
  and highest hour), the peak and dip as tinted windows, one line under the
  title ("Peak 9 to 11 AM · Dip 2 to 3 PM") and, on tap, the advice per
  window plus "Remind me at 9 AM tomorrow" (a reminder for the next
  upcoming peak). With nothing to say (model too young: a hint line; no hour
  stands out: nothing) the card is just the strip. `src/forecast.js` (pure
  logic): a median-length session, 2 h gap, minutes logged so far today; peak
  = best 2-hour window inside active hours and dip = worst non-overlapping
  one, **judged on the model's own probability (`raw`)**, flat below a 0.06
  spread; the blended-by-confidence value (`p`) is only used for wording like
  "8 in 10". `components/FocusForecast.jsx` has the hook and the details
  panel; `components/TodayTimeline.jsx` draws the rest.
  `test/forecast.test.js`. Only draws what the existing model says.
  The forecast has its own chart panel above the sessions lane (same hours,
  one rounded panel): a curve with gradient fill, labelled Peak/Dip bands, a
  dot on the best hour and a "now" line (`ForecastChart` in
  `TodayTimeline.jsx`); the sessions strip underneath is back to its normal
  look.
  The advice for each window depends on its time of day (`partOfDay`,
  `peakAdvice`, `dipAdvice` in `forecast.js`): a dip at 12 AM says rest, one at
  1 PM says keep it light or take a break, one at 7 PM says plan tomorrow;
  every dip points at the person's own peak for the hard work, and a late-night
  peak adds a nudge about sleep. No more "take a walk" at 2 AM.
  Peak and dip are only searched in hours the person has history in
  (`MIN_HOUR_SESSIONS` = 3 session starts each), not in "active hours": the
  model can extrapolate to an hour nobody works, and that isn't a peak. A day
  with no peak says why in one muted line ("No hour stands out yet: your best
  and worst hours differ by N points" / "too few hours to compare yet"), so the
  card is never silently empty.
- **Pulled-away count feeds the quality model (needs a new APK + a backend
  deploy; migration 012 runs on boot).** Each time the distraction card
  fires, the app POSTs `/api/sessions/:id/pulled-away` (+1, owner only,
  capped at 1000; `sessions.pulled_away`, default 0). It is evidence about how
  a session went, not something known at its start, so it is not a model
  feature: `qualityLabel` treats a session pulled away `PULLED_AWAY_BAD` (2)
  or more times, with no rating, as an implicit "distracted" label (weight
  `IMPLICIT_LABEL_WEIGHT`), checked before the finished-the-plan rule. Zero
  says nothing (the feature is opt-in), so it never produces a "good" label.
  The session list shows "pulled away 2x". Native: `DistractionGuard.reportPulledAway`
  (best effort, 3 tries). Tests: `backend/test/pulled-away.test.js`.
- **CI flake fixed (tests only):** `habit-nudge` and `idle-nudge` tests failed
  when CI ran between 00:00 and 00:30 UTC. The idle nudge starts its idle
  clock when the active window opens (local midnight), so "idle 2 hours"
  counted as ~20 minutes, under the 30-minute threshold. The app logic is
  right; the tests now use `middayZone()` (test/helpers.js), a fixed-offset
  zone where it is about midday. Verified with the clock set to 23:50, 00:01
  and 00:25 UTC. (The earlier habit-nudge flake was an unseeded random draw.)
- **Already existed, not rebuilt:** estimate accuracy (EstimateAccuracyCard,
  the deadline planner's "usually takes X% longer" hint, per-tag multipliers).
- **Not done yet:** +10 min / Pause / Start break buttons on the notification,
  break countdown as its own notification, soundscapes through a native audio
  service, three more widgets, Play in-app updates, Assistant voice start.


## Round 5: feels like an app (needs a new APK)

- **Opens instantly, works offline.** The app shows what's saved on the
  phone at once instead of waiting for the server (or showing sign-in
  when there's no signal). Sessions and tasks can be started, rated,
  stopped and added offline, and sync, in order and never twice, when the
  connection is back. In the Android app a full copy is built into the
  APK, so it opens even in airplane mode.
- **Home-screen widget:** today's total, what's next, Start / Stop
  without opening the app.
- **Quick Settings tile:** start or stop focus from the pull-down shade.
- **Long-press shortcuts:** Focus 25m, Focus 50m, Log session, Add task.
- **Share → FocusDial** from any app makes a task (also in the installed
  web app).
- **Back gesture** closes sheets and popups like a native app.
- **Proper launch screen** held until the app is ready; no double splash.
- **Optional fingerprint lock**, and a well-timed Play Store review ask.
- Settings → **This phone** to add the widget and tile in one tap; shows
  "Added" once they're there.
- **Lock after:** immediately (default), 1, 5 or 15 minutes.
- **Focus room always fits the screen** and can't be scrolled: the dial
  shrinks to fit instead. The time-up card, the stats and Stop & save have
  equal spacing.
- **Fixed: nothing in the app scrolled** after unlocking with a session
  running.
- **Wrap-up:** "Save & take a break" uses the accent colour (its text was
  unreadable).
- **Fixed: Unlock did nothing** when the lock was set to Immediately; the
  fingerprint prompt now appears as soon as you're back in the app.
- **Fixed: the lock screen and focus room could be dragged up and down**
  with a scrollbar showing.
- **Fixed: the focus room flickered every second** (the rolling clock's
  animation made the phone redraw the cards below it on every tick).

## Round 4: the app learns you (adaptive learning)

- **Fixed: the quality model learned the wrong hours.** It trained in UTC
  on the server but predicted in local time. Now trained in your zone;
  old models are discarded and retrained automatically.
- **Next up learns what you go for.** Picks and "Not this one" tune your
  own ranking weights (within safe limits); "Why this?" uses them.
- **Nudges learn which times help.** Usual-time nudges that keep getting
  ignored are sent less often (and still tried now and then); Settings
  says which.
- **Learns from every timer session,** not only ratings: finishing or
  stopping early counts. New: "Today looks like a 50-minute day", the
  length you're likely to finish right now, used as the default.
- **Learns from day one and keeps up:** models start earlier, weigh recent
  weeks most, and refit seconds after each session instead of weekly.
- **Notices when your rhythm changes** (new hours, more or less work) and
  re-learns your peak hours from the new pattern.
- **"That's not right"** on You findings: it stops using that finding,
  with Undo. New "What I'm picking up" section on You.
- **Fixed: Today tab crash** when a task was due 2+ days away
  (TasksWidget). Lint now actually checks `.jsx` files.

## Round 3: Do Not Disturb, headings

- **Do Not Disturb while focusing** (Android app; needs a new APK).
  Settings → Focus sessions. Native `FocusDnd.java` switches Do Not
  Disturb to priority-only when a session starts and restores it when the
  session ends, including Stop from the notification with the app closed
  (hooked into `SessionNotificationPlugin.show/clear` and
  `SessionNotifier.cancelRunning`). It never touches a phone that was
  already quiet, and a change the person makes mid-session wins.
  `FocusModePlugin.java` exposes status / setEnabled / openSettings;
  manifest gains `ACCESS_NOTIFICATION_POLICY`. The person grants "Do Not
  Disturb access" once in system settings. Browsers can't do this, so the
  web shows an explanation instead.
- **Headings never cut off:** screen headings wrap instead of ending in
  "…", and the Insights Week / Month / You switch has its own row.

## Round 2: the focus profile, smoother motion, alignment

- **Focus profile** (`frontend/src/profile.js`): one picture of how the
  person works, compiled from data already collected, each finding gated
  on enough data. Usual hours per weekday, sweet-spot session length
  (from focus ratings), real peak hours, estimate accuracy per tag,
  follow-through (planned blocks finished, deadlines met), warning signs
  (more hours but less focus, late nights, big-day-then-nothing, very long
  days), forecasts (end of week, next hours milestone), what changed this
  month, and a weekly note. Tests: `frontend/test/profile.test.js`
  (`npm test` in frontend/).
- **The profile drives the app:** deadlines, the week check and the cron
  pace alerts use usual hours per weekday (`computeWeekdayCapacity` and
  `capacityHoursBetween` in `capacity.js`, still identical front and back);
  new sessions default to the sweet spot until you pick a length; Next up
  ranks deep work into your peak window (new `peakFit` weight) and has a
  "Why this?" breakdown; new deadlines warn when a tag usually runs over
  its estimate.
- **"You" page:** Insights → You. Field notes with evidence and
  confidence, this week's note, warning signs, what changed this month.
- **Smoother motion:** toasts slide fully off screen (and can be swiped
  away) instead of nudging and blinking out; every expand/collapse uses
  one `Collapse` wrapper so panels with padding no longer snap shut; the
  running timer stays put when you switch tabs (TimerPanel starts from
  the session App already has, and holds back note/rating saves until
  the server's latest values arrive).
- **Alignment pass:** settings sections no longer start flush against
  their divider; full-width tag rows with a "…" menu; full-width form
  fields; consistent pill buttons; inside focus rings; equal reset tiles;
  sentence-case card titles.


## Fixes

- **Deadlines and tasks were due a day early west of UTC.** Date-only
  values (`2026-12-27`) were parsed as midnight UTC, which in the Americas
  is still the previous local day. New `parseLocalDate` / `endOfLocalDate`
  in `format.js`, used by deadlines, task "overdue", task day labels and
  the priority engine.
- **"Due tomorrow" for tasks due today.** The priority engine rounded up
  the hours left until midnight. It now counts calendar days, and says
  "overdue" and "due today" separately.
- **Any missing number printed "NaNh NaNm".** `formatDuration` now shows
  "—" for missing or broken values.

## Smarter logic

- **Deadlines judged together** (`capacity.js`, identical copies in
  `frontend/src` and `backend/src/lib`). Each deadline's pace includes
  everything due before it, rest days don't count as working time, and
  the cron job's push alerts use the same logic. The Deadlines screen
  gets an honest headline, an "your hours don't stretch that far" card
  with concrete fixes, per-card "includes N deadlines due before this
  one", and a note when a deadline needs far more than you usually give
  its tag. The new-deadline preview accounts for existing load too.
- **Week overbooked check** on Plan: open budget targets plus this week's
  deadline work against what your pace fits, with a suggestion.
- **Peak hour** splits each session across the hours it covered and
  gives rated sessions a gentle weight.
- **Session lengths**: open, 25, 50, 90 or custom minutes. Countdown,
  chime, background notification, break sized to the session, end-of-
  break chime, all reload-safe. Stored as `sessions.planned_minutes`
  (migration 009, validated 1–600).
- **Calmer notifications**: Quiet / Balanced / Everything presets over the
  existing switches; new accounts default to Balanced (migration 010,
  column defaults only); no duplicate "Session complete" toast.

## Design

- **Today** went from ~4,460px to ~2,250px tall on a phone. The four
  suggestion cards (Do this next, Suggestion, Open slots, Insight) are
  now one **Next up** card; the full session log moved into a sheet
  behind **All sessions**; a new **Today so far** strip shows when you
  worked.
- **Session log**: grouped by day with daily totals, full tag names,
  readable time ranges, tap to edit, a "…" menu for Edit/Delete, and the
  filters collapse behind a Filters button.
- **Focus room**: countdown for planned sessions, green breathing ring
  when done, "time's up" prompt, background sound (rain, deep noise,
  waves, made with Web Audio, no files), screen stays awake, break choice
  on wrap-up.
- **One number style**: Inter with tabular figures for every quantity;
  mono only for live clocks; serif stays for headlines and words.
- **Deadline cards**: one primary "Mark done", with Edit/Delete in a "…"
  menu; the hours input no longer clips.
- **Stats wait for enough data**: focus rates need 3 ratings before they
  show a percentage.
- New styles live in `frontend/src/styles/upgrade.css`, loaded after
  `App.css`.

## Speed

- Saving, starting or backfilling a session no longer reloads all 11
  data sets (including the full history). The saved row is merged into
  history and only tasks are refetched.

## New and removed files

- New: `capacity.js` (x2), `focusAudio.js`, `sessionPrefs.js`,
  `notificationLevels.js`, `components/NextUpCard.jsx`,
  `components/TodayTimeline.jsx`, `components/OverflowMenu.jsx`,
  `styles/upgrade.css`, migrations `009`, `010`,
  `backend/test/capacity.test.js`.
- Removed (replaced by Next up): `PriorityCard.jsx`, `SuggestionCard.jsx`,
  `OpenSlotsCard.jsx`, `InsightCard.jsx`.

## Not changed

- `App.jsx` (≈1,500 lines) and `App.css` (≈10,000 lines) were not split up. It's a refactor
  with no visible effect and the frontend has no tests to catch a slip, so it's
  better done as its own change.

## Deploying

Run `npm run migrate` on the backend before (or with) the frontend
deploy: the frontend sends `planned_minutes`, which the old backend
ignores, so the order is forgiving, but the column must exist for
planned lengths to persist.

## Checked

- Backend: 99/99 tests pass (3 new: capacity, planned length, Balanced
  defaults; one existing test updated for the new default), migrations
  down/up/down cleanly.
- Frontend: lint clean, production build OK, every tab rendered in light
  and dark with no console errors.
