# FocusDial upgrade: what changed

## Round 27: it asks, answers and remembers (push + new APK)

- **It asks before giving up on the day.** After two missed sessions: "Still want 3h today,
  or should I make it smaller?" Once a day. The plan goes on if you don't answer.
- **Ask about your own data:** "How was last week?", "How long did I spend on Dev?", "When
  do I focus best?", your best day, longest session, daily average. In the same box.
- **Tell it about other days:** "out tomorrow from 2 to 5", "never before 10 on Mondays",
  "I'm off on Friday". It keeps to it; the list is in the box, with Remove.
- **Type a reply in a notification** (new APK): "Tell me…" takes the same sentences and
  questions, and what it changed can be undone there.
- What you told it can also be undone under "What I did".
- **Fixed:** after asking "Did you do it?", it could change the plan and say you had told it
  about your day.
- **Fixed:** GitHub's checks would have started failing at the end of January, because the
  tests have fixed dates. The app itself wasn't affected.
- Migration 032 runs by itself.

## Round 26: tell the brain about today (push only)

- **"Tell the brain about today"** on the now card. It understands five kinds of sentence,
  in any amount and many wordings: how long you have, nothing before or after a time, when
  you're away, go easy, and what comes first. Several can go in one sentence.
- **It says back what it understood** and what it didn't, and changes nothing until you
  agree. The newest of each kind counts, only for today, and Undo takes it back.
- **"Why this target?"** is answered on the spot.
- **What it doesn't understand is saved** and is in "Everything in your account", so it
  can be taught what you really say.
- A target you set yourself may go over the daily goal, and doesn't change the brain's
  next targets.
- **`zip-merge.sh` lists files left over** from older versions. Seven of those made
  GitHub's checks fail.
- Migration 031 runs by itself.

## Round 25: two fixes, and reminder answers are kept (push + new APK)

- **Fixed: swiping between tabs stopped after deleting a session.** The closed "All
  sessions" window stayed on the page, unseen, and still counted as open. It is now
  really removed, and a window that is closing no longer counts (`src/layers.js`).
- **"What's new" shows only what's new** to you since you last saw it, three things at
  most. A test stops the list from growing again.
- **What you answer on a reminder is kept:** Start, In 15 min, Can't now, Yes and No.
  No answer means you ignored it. Nothing uses this yet; it's there to learn from later,
  and it's in "Everything in your account".
- **The brain's stress test can imitate a phone with buttons** (`BUTTONS=1`), with a
  person who moves and skips sessions.
- **Fewer plan changes on a bad day.** The full stress test found a day with 11: short
  sessions in between reset the brain's patience. After five late starts in a day it now
  waits at least 45 minutes.
- Migration 030 runs by itself. **Start** is only kept with a new APK; the rest works
  without one.

## Round 24: a calmer Today, and safer releases (push only)

- **Today starts with one card: what to do now.** It joins the brain's card and Next up:
  target and progress, one task with Start, and the brain's question if it has one.
  Then the dial and tasks. "Start something else" is one tap away; the odds, the week,
  what the brain did and today's sessions are under "More about today".
- **GitHub now runs the 189 frontend tests** on every push.
- **`scripts/backup.sh`** saves a copy of the database on this computer and proves that
  it restores.
- **Opens with less to download:** the other tabs' code comes after Today, and libraries
  have their own file, so an update fetches only the app's own code.
- **One tab that can't load no longer takes the app down.** After an update it reloads
  once by itself; otherwise it says so.
- `App.jsx` is a third shorter: alerts, lock, widget, banners and findings have their own
  files.

## Round 23: reminders you can answer (push + new APK)

- **Buttons on the brain's messages** (Android): Start / In 15 min / Can't now on a
  session, Yes / No on "Did you do it?", Start on "One more?", and "How did you sleep?"
  on the morning message, which adds no message.
- **The phone sets the day's reminders itself**, so they come on time while the server
  sleeps or there's no connection. The server still sends each one as a backup; the
  phone shows whichever is first.
- **In 15 min** moves the session and what comes after it. **Can't now** plans it again an
  hour later at the earliest, and doesn't ask about it again.
- Sessions started from the widget, tile or a reminder now count as "phone" on You.
- Older apps and browsers get the same ordinary messages as before.
- Migration 029 runs by itself.

## Round 22: asking why (push; new APK only for the app names)

- **Morning check-in** on Today: sleep and energy, two taps, until 2 PM. Skip a day, or
  turn it off in Settings, Focus goals.
- **"What got in the way?"** after "No" to "Did you do Dev?": four answers, or skip.
- **"Great"**, a fourth rating above Focused. It counts as focused in every old number.
- **Tasks put off 3 times or more** are asked about: start smaller, drop it, or keep it.
- **New on You**, each correctable, only when it's clear: sleep or energy and what gets
  done, days with 2 hours of meetings, why sessions are missed, when great sessions
  come, phone or computer, and which app pulls you away most.
- **Android (new APK):** the "back to work" card also sends which app it was, always one
  picked in Settings.
- Migration 028 runs by itself.

## Round 21: the Week map (push only)

- **The Consistency card now zooms**: Week, 4 weeks, 12 weeks. Week shows each day by
  the hour: focus in tag colours, planned sessions that were missed, what's still
  planned, calendar events, and when you were pulled away (`weekMap.js`,
  `components/WeekMap.jsx`). Arrows go back 12 weeks. It's first under "When".
- **Tapping a day**, in any zoom, also shows task, rating, note, missed plans and calendar.
- **"Planned afternoon sessions rarely happen"**, said only when it's clear, with a
  button (brain on) that plans fewer then. It can be undone and wears off after 60 days.
- New: `GET /calendar/week-busy`. Read when the week is on screen, never stored.

## Round 20: the brain in plain words (push only)

- **Shorter, simpler sentences** in its card, log, messages and Sunday review.
  One word for each thing: "target" (was aim) and "session" (was block).
- Fewer percentages: "you'll probably miss it" instead of "20% chance".
- Only words changed. What the brain decides, and when, is the same.

## Round 19: the brain's weak spots (push only)

- **A new routine is noticed within days** (`routineChange`), and older hours stop
  counting. In simulation the first week after a switch went from 0% right hours to 63%.
- **Aims adjust themselves**: a little up after each one reached, down twice as far
  after a miss, but never far below a normal working day of the last two months.
- **Half the messages**: at most two while the day runs, the morning plan included, and
  one in the evening only if a task was moved or nothing was logged.

## Round 18: the brain, stress tested (push only)

33 lives of 2 to 8 weeks (`backend/scripts/stress-brain.mjs`): steady, chaotic, ill,
moving time zones, 40 overdue tasks, and the owner's real weeks. Fixed because of it:

- **Hours are learned better.** A block counts as done at an hour only if there was work
  *at that hour*. No more random tries, and old habits fade in 10 days, not 30.
- **It stops chasing.** After blocks missed in a row it waits longer each time: at most
  6 plan changes on a day nobody starts, instead of up to 20.
- **More due than fits in a day** no longer remakes the plan at every look.
- **Travel, or a new routine,** no longer shrinks the aim to almost nothing.
- **Aims nobody reaches** come down further. A goal under 30 minutes is never topped.
- **Work without a tag** counts for focus blocks without a tag.
- **Messages:** none before your day starts, none on a day you've just made a rest day,
  and the week's review waits until a session is over.

## Round 17: the brain plans the week (push only)

- **The week is planned.** What's left of your weekly budgets is shared over the days
  left, every day again. A bigger share raises the day's aim, up to a good day's worth.
  Seven bars on the brain card show it. From Wednesday it says, once, when the week is
  slipping; when it's out of reach it says that and stops pushing.
- **Rest days wake up.** Nothing happens until you've done a session of 10 minutes or
  more. Then you get a small plan in the app, and no reminders.
- **"What next?"** on the wrap-up screen: one more (tag and length filled in), a break,
  or stop. It starts from a simple rule and moves to what you tap.
- **Sunday review:** the week against the plan, what the brain got wrong, and what
  changes next week. One message, instead of the day-closed one and the weekly digest.
- Migration 027 (`brain_log.data`, `brain_events` kind `next`) runs by itself.

## Round 16: one card for the day (push only)

- **The running session is in the day card**, under the dial, instead of a card of its
  own further down. Tag and title aren't said twice.
- **Next up becomes "After this"** during a session: no greyed-out Start, and no
  suggestion to begin what you're already doing.
- **On a rest day you worked**, the brain says so instead of "I've planned nothing".

## Round 15: the brain learns by trial and error (push only)

- **Where blocks go is learned from what becomes of them.** It starts from your usual
  hours; each block done or missed shifts the odds a little, old results fade, and it
  still tries other hours now and then. A day with nothing done counts as one miss.
- **When to remind you** is tried out: 10 minutes before a block, on time, or 10
  minutes after. Still two a day at most, one in five held back.
- **"One more?"** once a day, 5, 15 or 30 minutes after a session, when the aim isn't
  reached and the next block is over an hour away. The timing is learned the same way.
- **What I've learned** in the brain's log: what it knows, from how much, and "That's
  not right" to start over on that part (can be undone). It names a difference only
  when luck would almost never make one as big.

## Round 14: slumps, forgotten sessions, and something to learn from (push only)

- **The brain notices a slump**: the last week under 60% of the three before it.
  It says so once, and plans smaller days until you're steady (`findSlump`).
- **"Did you do Dev from 2:00 to 2:50 PM?"** when a planned block passed in silence.
  Yes adds the session; it can be undone. One message a day at most.
- **False starts are left out of the learning**: sessions under 5 minutes no longer
  teach the focus models or usual lengths, or count in the score.
- **Work after midnight isn't an early start** any more. It still counts on the
  calendar day, like the goal and streak.
- **Recording for later** (migration 026 `brain_events`): what became of every
  planned block, and every message. One block reminder in five is held back, to
  learn whether they help.

## Round 13: the brain runs the day (push only; off until turned on)

- **Turn it on** from Today or Settings, Focus goals. The server then plans the
  morning, changes the plan as the day changes, reminds you as a block begins (two
  a day at most) and closes the evening (`backend/src/lib/brain.js`, migration 025).
- **The aim** is a little more than your usual working day, at most your goal, and
  gets easier or harder with how the last ones went (`frontend/src/brainPlan.js`).
- **Blocks sit at the hours you usually work**, around your calendar. Time with no
  task is planned as focus time.
- **The plan is redone** when a block is missed, something in the calendar is in
  the way, a task is finished early, one falls due, or a session changes the sums.
- **Unfinished tasks move to a day with room.** Never a deadline, a goal, a budget
  or a repeating task.
- **"What I did"** lists every action and why, with Undo for moved tasks, how often
  aims were reached, and "I'll run today myself".
- "Usual times" and "Time to refocus" messages stay off while the brain is on.

## Round 12: coming back, and a forecast that isn't blank (push only)

- **Come-back reminder** (`lib/comeback.js`, migration 024): after 2 quiet days,
  then about day 5 and 12, then weekly for a month, then none. Sent at the hour you
  most often start, inside your active hours, never on the rest day. Switch and
  score in Settings, "Your usual times".
- **Today shows a card after 2 quiet days** (`components/ComebackCard.jsx`): start
  25 minutes, or add past work.
- **Fixed: the forecast vanished without a word** once no hour was reliably better.
  It now shows when you usually work (`forecast.js buildRhythm`), with every busy
  stretch, and says that's what it is.

## Round 11: odds for today, the week and deadlines (push only)

- **Today** has a new card (`dayOdds.js`, `components/TodayOdds.jsx`): the likely
  range for the day, the chance of the daily goal, what one more hour changes, the
  week's budget, and why yesterday was a big or light day.
- **Plan and Deadlines** show a chance on each budget and deadline.
- **You** shows how often the day range held on the last 20 days, and whether days
  that start early hold more focus (correctable).
- **A length you rarely reach isn't a target** (`lengthIsTarget`): stopping early
  no longer counts as a bad sign, and "will you finish?" isn't asked.
- **One figure for the week's end** on Insights, You and the weekly note.
- **Fixed: "your focus now centres around 1AM"** for someone who works early
  mornings and late evenings. Hours that don't gather round one time no longer
  get a centre, and peak hours aren't re-learned from it.

## Fix: saved day plans never worked on the live server (push only)

- The live database had an older `day_plans` table with other columns, so 013 and
  020 skipped it and saving or reading plans failed quietly. Migration 023 sets
  the old table aside as `day_plans_before_023` and makes the right one. The
  evening review, week moves and the learned plan size start collecting from now.

## Fix: "Everything in your account" failing completely (push only)

- One part that can't be read no longer fails the whole download. It's left out,
  listed in the file under `not_included`, and logged with the cause.

## Fix: the session download never ended (push only)

- Settings, Your data, Session history repeated the last session forever when
  it was started with the timer (`routes/sessions.js exportRows`): paging lost
  the microseconds of its start time. "Everything in your account" was never
  affected. Cancelled downloads now also stop on the server.

## Fix: "short sessions are landing best" at 6% finished (push only)

- With no length you'd likely finish, the app called the shortest one best even
  at 6%. It now needs to be finished more often than not and clearly more often
  than a longer one, and the finish model must have passed its test first.
  Otherwise your usual length is used.
- A change of rhythm seen on only a few scattered days is now an "Early read",
  and one of about half a day is no longer called "later" or "earlier".

## Round 10: a brain that checks itself (push only)

- **Every session now gets a guess as it starts** (migration 022
  `session_predictions`, `lib/predictions.js`): will it feel focused, and will
  you finish the length. It is never changed afterwards, and it is scored by
  what happens (`lib/predictionScore.js`).
- **Insights, You shows the score** (`trackRecord.js`,
  `components/TrackRecord.jsx`): "I called 16 of your last 20 sessions right",
  always next to what guessing your usual result would get, with the latest
  guesses listed. Until 10 guesses are checked it shows a test on past sessions.
- **Models compete** (`lib/modelContest.js`): four small models against your
  usual result, tested on sessions later than the ones they learned from. One
  can see tags, one has a short memory for a new routine.
- **If nothing beats your usual result, the app says so** and stops using the
  model for Next up, session length and the forecast.
- **Fixed: the focus model learned from how long a session ran.** Sessions
  stopped early are short because they went badly, so it learned "short is
  bad". It now learns from the length you planned.
- Fits are exact instead of approximate, and local times are worked out faster.

## Round 9: swiping between tabs, typed tasks, and knowing when to stop (push only)

- **Swipe between tabs** (`components/TabPager.jsx`, `pagerMath.js`): pages lie
  side by side with a small gap and follow the finger 1:1; a flick or half-way
  goes on, with no bounce. The bar stays put and its highlight moves with the
  pages. Tabs keep their scroll position and state. Replaces `TabPanel`.
- **Typed tasks** (`taskParse.js`): "Fix login bug tomorrow 45m research" gives a
  date, length, repeat and tag, shown as chips; tapping one puts its words back.
- **Length from similar work** (`taskGuess.js`): shown while adding a task, and
  used by the day plan for tasks without an estimate.
- **When to stop** and **what pulls you away** (`focusLimits.js`): on You,
  correctable. The plan ends where focus usually dips and the wrap-up says so.
  Migration 021 stores the minute of each distraction (server side, no new APK).
- **Animations:** a saved session lands on the dial's ring; planned blocks glide
  to new times; a finished task shrinks into the dial and the next one rises;
  days and bars open into their details (`flyTo.js`, `components/GrowModal.jsx`).
- **Migrations are checked by name too** (`migrate.js`): if a number was already
  used by another change, the new one still runs, recorded under its file name.
- **Fixed: "+ Budget" on Plan** opened Settings without scrolling to the budgets.

## Fix: Pause failed on the live server

- Migration 013 didn't take effect on the live database ("column paused_at does
  not exist"), which broke Pause, +10 min, saved plans and loading history.
  `020_day_plans_repair.js` runs it again under an unused number; harmless where
  013 did run.

## Round 8: plans that look back, a week ahead, and the dial outside the app (push + new APK)

- **Evening review** (`dayReview.js`, `components/DayReview.jsx`): "Reflect on
  today" draws the plan as an outline around what really happened, says what
  became of each block, and moves unfinished tasks to tomorrow (with Undo).
- **Day plans are saved** (migration 013 `day_plans`, `routes/dayPlans.js`): the
  first plan Today shows for 12 seconds, or the one confirmed in "Plan my day".
- **The plan learns** (`learnPlanHabits`): from 6 planned days on, it stops at
  the number of blocks you finish and at the hour plans stop happening. Shown
  on You, correctable ("That's not right").
- **Next seven days** on Plan (`weekPlan.js`, `components/WeekPlanCard.jsx`):
  deadlines and budgets spread over the week by your usual day. Drag sideways,
  or tap and use the arrows. Moves are saved and steer the day plan.
- **+10 min, Pause, Resume** (`/sessions/:id/extend`, `/pause`, `/unpause`): a
  pause ends the session, Resume starts one for what was left.
- **Share this week** (`weekCard.js`, `components/ShareWeek.jsx`).
- **Android (new APK, untested on a device):** day dial widget
  (`FocusDialWidget.java`); +10 min / Pause / Stop on the running notification;
  Start break / +10 min / Stop on "time's up"; paused and break notifications
  with their own alerts; `ShareImagePlugin.java`.
- **Fixed: "Remind me at..." came back after reopening the app** and could set
  the reminder twice. It now checks the reminders you already have (Insights
  and the forecast).
- **Fixed: "best hours" that weren't.** The window is chosen mostly by time
  worked; it's called best only if sessions there are rated at least as well as
  the rest. Otherwise it's "main hours".
- **Fixed: session history left out which task each session was for,** so
  "Estimate accuracy" stayed empty and the plan forgot time already spent on a
  task after a reload.
- The plan no longer starts before your active hours begin.

## Round 7: the day dial, one plan, one answer (web only: push, no APK)

- **Day dial on Today** (`components/DayDial.jsx`, `styles/dial.css`): a
  24-hour ring with what you did, what's planned, calendar events, your best
  hours and now. Replaces the goal bar and the "Today so far" strip (the
  forecast curve and strip open from the line in Today's sessions). Tap a
  block for its details; planned ones have a Start. The focus room's dial
  grows out of it.
- **A plan with real times** (`dayPlan.js`): Next up's tasks placed into the
  time left today, by estimate (corrected by your track record), best hours,
  breaks, calendar gaps and the daily goal. A deadline with no task gets its
  share of the day. Rebuilt every minute, nothing stored. Also used by the
  "Plan my day" sheet.
- **What a session moved** (`sessionImpact.js`, `components/SessionImpact.jsx`):
  the wrap-up shows the deadline, weekly budget and daily goal before and after.
- **What if** on Deadlines (`whatIf.js`, `components/WhatIfCard.jsx`): sliders
  for hours a day and a later date; every status answers live. "Move it" saves,
  with Undo.
- **Shorter Insights**: one finding with one action (`insightLead.js`,
  `components/InsightLead.jsx`), then When / What / How well (`components/Fold.jsx`).
- **Fixed: two suggestions on Today.** The Start card now starts out matching
  Next up (tag and length), and "Not this one" moves the dial, plan and Start
  card together. Starting a task runs for its own estimate.
- **Fixed: the deadline warning contradicted itself** ("1h 50m needed vs 1h 52m
  usual"). It now shows what your usual hours on those days hold, the figure
  the status is judged on. The suggested new date counts light days as light.
- **Fixed: three different "best hours".** One window (`computePeakWindow`)
  everywhere, written one way, in the device's 12/24-hour format.
- **Fixed: the "usually takes longer than estimated" hint on new deadlines
  never appeared** (tag ids were read as numbers).
- **Fixed: "slots left today" always counted 25-minute sessions.**
- Tests: `day-plan`, `session-impact`, `what-if`, `insight-lead` in `frontend/test/`.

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
