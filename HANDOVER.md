# FocusDial handover

> **Building, pushing and deploying:** see `CLAUDE.md` in the repo root.
> It has the exact directories, the push/build/install commands, when an
> APK rebuild is needed, and the Java/Gradle version pins. Follow it after
> every change.

# Handover notes

Running log for whoever picks this up next, same convention as the other
projects in this series. README.md is "what this is and how to run it";
this file is "why it's built this way and what to watch for."

## START HERE: where we continue (written Dec 29, 2026, after Round 27)

Round 27 ("It asks, answers and remembers") was the last thing built: all four of the
"more interactive" list (sections "It asks before giving up on the day", "Questions about
your own data", "Other days and rules", "Replies in a notification"). **The plan now is to
leave the app alone until the end of January 2027**, then look at his data and pick from B.
No paid AI: he turned it down for good.

**Look at first, with his next export:** `said` rows with `understood: false`, and the ones
with `asked`; `answer` rows with a key `shrink:<day>` (smaller or keep; a `shrink` message
row without one was ignored); `brain_rules`.

**B. More intelligent. Wait for data: end of January 2027.**

He sends "Everything in your account" around then. Look at it before writing anything,
and guard every claim with `clearDifference`, so luck isn't taken for a habit.

5. **What he says against what he does:** "You said 4 hours, but on days like this you
   usually do 2h 40m. Plan 3?" From `brain_events` kind `said`, `brain.wish` and the
   day's `closed`.
6. **Sleep and energy in the target:** smaller after a bad night, only if his own days
   show that it matters. From `day_checkins`; nothing uses them for planning yet.
7. **Learning from reminder answers:** stop planning at an hour where he always taps
   "Can't now". From kind `answer`; saved since Round 25.
8. **New kinds of sentence** for the box: whatever `said` rows with `understood: false`
   show he really types.

**Still open:** asked on Dec 29 about Rounds 23 to 26, he said "Nothing broke". Not
confirmed in so many words: a backup of his real database with `scripts/backup.sh`. Not yet
seen: the Round 27 APK (replies) on his phone. The three stress-test lives that
replay his real export haven't been run lately. The "chaos" life slips now and then (a
late evening message; a plan that needs a second look to settle). It uses SQL `random()`,
so it differs each run. The cause wasn't looked into.

## Session 1 — full build (backend + frontend)

Built end-to-end in one session, applying lessons already learned from
two earlier projects (expense tracker, logistics dashboard) rather than
rediscovering them:

- **Local-vs-remote SSL handling in `db.js`** was written correctly from
  the start this time (conditional on whether `DATABASE_URL` points at
  localhost), instead of needing a follow-up fix like the logistics
  dashboard did.
- **`frontend/.env.example` has `VITE_API_URL` commented out**, not set to
  a live-looking placeholder value. On the logistics dashboard, a
  realistic-looking placeholder (`https://your-backend.onrender.com`) got
  copied verbatim into `.env` and silently broke local dev for a while
  before anyone noticed — commenting it out by default means copying the
  file as-is just leaves it unset, which is the correct default for local
  dev.
- **PORT handling** in `index.js` reads `process.env.PORT` with a
  fallback, matching what Render (and most PaaS hosts) require —
  correct from the start, not a post-deploy fix.

**Design direction:** a warm "instrument/journal" feel — deep walnut
background, brass for the timer/primary actions, muted sage-green for
"productive" signals (streaks, best-hour highlight). Deliberately
different from the other two projects in this series (not the cream
tracker, not the navy ops-dashboard) — see the token list at the top of
`App.css` if extending the palette.

**Files of note:**
- `backend/src/routes/sessions.js` — the running-session-persisted-to-DB
  design (rather than only tracking it in frontend state) is the one
  piece of real engineering care here: it means a browser crash or
  refresh mid-session doesn't silently lose that the timer was running.
  `GET /sessions/running` is how the frontend recovers it on load.
- `frontend/src/analytics.js` — all the actual "insights" logic. See the
  README's "Why analytics are computed in the browser" section for the
  timezone reasoning; don't move this to a server-side aggregate without
  re-solving that problem first.
- `frontend/src/components/HourDial.jsx` — hand-rolled SVG radial dial,
  no charting library. Kept dependency-free deliberately, since this
  project's whole pitch (vs. the logistics dashboard) is "smaller and
  more real," not "more impressive tech stack."

**Not built:**
- No auth — intentional, see README. Revisit if this is ever exposed
  somewhere less private.
- No frontend edit UI for a manual session after creation — only delete
  is wired up in the UI, though the backend's PATCH endpoint already
  supports full edits if a form gets built for it later.
- Not deployed anywhere yet as of this session — local-only, verified via
  `npm run build` (frontend) and `node --check` on every backend file
  (both clean).

## Session 2 — trend chart

Added `frontend/src/components/TrendChart.jsx`: a Week/Month toggle bar
chart, hand-rolled (still no chart library, consistent with the rest of
this project). Backed by two new analytics functions in `analytics.js`:
`computeWeeklyTotals` and `computeMonthlyTotals`, both zero-filling gaps
so the chart shows a continuous timeline rather than only periods with
logged data.

Two deliberate choices worth knowing about if this gets extended:
- **Weeks start Monday** (`mondayOf()` in `analytics.js`) — an arbitrary
  but explicit convention; change it there if Sunday-start is preferred.
- **The current in-progress period is excluded from the average line**
  and drawn with a dashed outline instead of solid fill, since comparing
  a half-finished week against completed ones would understate it
  misleadingly.

## Session 3 — Budgets, Deadlines, full UI overhaul, PWA

Major expansion, turning this from "a tracker" into "a personal daily-use
tool." Three big pieces:

### Time Budgets

`budgets` is a new table, deliberately **separate from tags** (per an
explicit choice, not an oversight) rather than just adding a
weekly-target field onto tags directly. A tag has an optional
`budget_id` (added via `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`, since
earlier deployments of this app already had a `tags` table without it —
this is the first schema change since initial release, and this
if-not-exists pattern is how to handle the next one too, absent a real
migration framework). A budget belongs to no tags, one tag, or several —
`computeBudgetProgress` in `analytics.js` sums real session time across
whichever tags are assigned, for the current Monday-start week.

### Deadline Planner

`deadlines` links optionally to a tag. If linked, `computeDeadlineProgress`
sums real session seconds on that tag **logged since the deadline's
`created_at`** — deliberately not all-time, so a deadline created today
for a tag you've used for months doesn't start "already 80% done" from
unrelated past work. If not linked, `manual_hours_logged` is a plain
running total incremented via `POST /deadlines/:id/log` (atomic SQL
increment, not read-modify-write in JS, to avoid a race if logged twice
quickly).

The feasibility read (Ahead/On Track/Tight/Behind) compares the required
daily pace against `computeAvgDailyFocusSeconds` — averaged over *every*
day in the last 30 (or since your first session), including zero-session
days. That was a deliberate choice: averaging only over days you actually
worked would give an optimistic best-case number, not a realistic
sustainable one, and a deadline plan is exactly the context where you
want the honest number.

### Full UI overhaul

- **Framer Motion** added as a real dependency (unlike the logistics
  dashboard and this project's own earlier sessions, which stayed
  animation-library-free by choice) — the "nothing static" brief needed
  more than hand-rolled CSS transitions could deliver cleanly, especially
  for the tab-switch crossfades and `AnimatePresence` list exit
  animations (budget/deadline cards animate out on delete, not just
  disappear).
- **Tabbed layout** (`TabNav.jsx`) replaced the single long scrolling
  page — Today / Insights / Budgets / Deadlines, with a `layoutId`-based
  sliding indicator. `TodayView.jsx` and `InsightsView.jsx` are thin
  wrappers around components that already existed, just regrouped and
  given the same animation treatment as the two new views for
  consistency.
- **Splash screen** (`Splash.jsx`): typewriter-animates "Focus." on load
  (character-by-character via `setInterval`, not a CSS-only trick, since
  the exact reveal timing needed to be controllable), holds briefly, then
  the component unmounts and Framer Motion's `exit` animation on it
  handles the fade-out — the main app is mounted underneath the whole
  time, so there's no additional loading flash after the splash clears.

### PWA / Chrome install

Three files make this installable: `public/manifest.webmanifest`,
`public/sw.js`, and the icon set in `public/icons/` (generated from a
single source SVG, `public/favicon.svg`, rasterized with `sharp` — the
source SVG itself is just two circles and a wedge, matching the header's
"◐" brand mark). The service worker is intentionally minimal — network
bypass for `/api/*`, cache-first for everything else — see the comment at
the top of `sw.js` for why it doesn't try to be a full offline-first
implementation. Verified Chrome's current installability criteria (valid
manifest + registered service worker with a fetch handler + HTTPS or
localhost) via search before building this, since the requirements have
changed over the years and building against stale assumptions here would
have wasted the effort.

**Not verified this session:** actually installing the app in a real
Chrome browser and confirming the install prompt appears — built to spec
and confirmed the manifest/service worker/icons all land correctly in
the `dist/` build output, but the sandbox this was built in has no
browser to click "Install" in. Worth an explicit check the first time
this runs somewhere with a real Chrome window.

## Session 4 — gradients + light/dark theme

Restructured the color tokens in `App.css` into a dark-default set in
`:root`, overridden entirely inside `@media (prefers-color-scheme:
light)`. Every component still references the same variable *names*
(`--walnut`, `--brass`, `--grad-panel`, etc.) — nothing downstream needed
to change, only the token definitions themselves. Light mode intentionally
keeps the same warm "journal" character, just inverted (light parchment
background, dark ink text), rather than a different palette.

**No manual light/dark toggle was built** — this was an explicit choice
(asked, not assumed): the app always follows the OS/browser's
`prefers-color-scheme`, with no override UI and nothing stored in
`localStorage`. If a manual toggle is wanted later, it's a small addition
(a button that sets a `data-theme` attribute on `<html>` and a matching
CSS override block), but as of this session there isn't one.

Gradients were added fairly thoroughly ("everywhere" was the brief):
page background, header, all panels/cards, inputs, buttons, the running
timer's digits (via `background-clip: text`), the header brand mark, the
tab indicator, and progress bars (via a `--sheen` diagonal highlight
layered on top of each bar's own color, rather than replacing the color —
since progress bar colors are user-chosen per tag/budget, they can't be
hardcoded into a single gradient).

One implementation detail worth knowing if extending this further: the
sheen overlay on `.fd-panel` is applied as a **second background layer on
the element itself** (`background: var(--sheen), var(--grad-panel);`),
not a `::before` pseudo-element. An earlier draft used a `::before` with
`position: absolute; inset: 0`, which is a real bug to avoid — positioned
pseudo-elements with `z-index: auto` paint *after* a parent's normal-flow
in-content children in some stacking scenarios, meaning the sheen would
render on top of the panel's own text instead of behind it. Multiple CSS
background layers on the same element don't have this problem, since an
element's own backgrounds always paint before any of its children/content,
positioned or not.

## Session 5 — manual theme toggle added after all

Session 4 deliberately shipped without a manual light/dark toggle (an
explicit choice at the time — see above). That was reversed this session
based on direct follow-up feedback: a toggle was wanted after all, even
though "always follow system" was the original answer.

Added `hooks/useTheme.js` (three states: `system` / `light` / `dark`,
persisted to `localStorage` under `focusdial-theme`) and
`components/ThemeToggle.jsx` (a segmented control reusing the same
`.fd-trend-toggle` styling as the Weekly/Monthly toggle, for visual
consistency rather than inventing a new control style).

CSS-side: `App.css` now has two `:root[data-theme="..."]` blocks
(duplicating the token values already defined in the `:root` /
`prefers-color-scheme: light` blocks) that win via specificity
(an attribute selector on `:root` outranks the plain `:root` the media
query targets) regardless of the system setting. When `theme === 'system'`,
the hook removes the `data-theme` attribute entirely, so the original
`prefers-color-scheme` media query takes back over with zero JS involved
— "Auto" isn't a third hardcoded palette, it's just "no override present."

## Session 6 — reminders, tasks, real push notifications, automation

The biggest single addition so far. Went with the harder option at every
decision point per explicit confirmation (real push over in-app-only;
both Deadline and Task as conversion targets; all four automations) —
worth knowing that was a deliberate scope choice, not scope creep.

### New tables

`reminders`, `tasks`, `push_subscriptions`, `settings` (singleton config
row), plus `deadlines.last_notified_status` (added via the same `ALTER
TABLE ... ADD COLUMN IF NOT EXISTS` pattern as `tags.budget_id` before
it — this is now a proven, repeatable approach for schema evolution
without a real migration framework, worth continuing to use).

A reminder converts into *either* a Deadline or a Task via two nullable
FKs (`converted_deadline_id`, `converted_task_id`), never both — a
polymorphic reference would be cleaner in principle but Postgres has no
first-class support for "FK against one of two tables," and this is
simple enough to just leave as two nullable columns.

### Real push notifications — the actual hard part

`backend/src/lib/push.js` wraps the `web-push` npm library. Requires
`VAPID_PUBLIC_KEY`/`VAPID_PRIVATE_KEY` env vars (generate with `npx
web-push generate-vapid-keys`) — **not committed anywhere**, has to be
generated fresh per deployment. Without them set, `pushConfigured` is
`false` and every push call becomes a silent no-op; the frontend checks
`GET /api/push/public-key`'s `configured` field and shows an honest
message rather than a broken "Enable" button.

`frontend/src/push.js` handles the browser side: request Notification
permission (must be from a user gesture — a click handler — or browsers
silently ignore/reject it), subscribe via `PushManager`, POST the
subscription to the backend. `frontend/public/sw.js` got a `push` event
handler (shows the actual system notification) and a `notificationclick`
handler (focuses an existing tab or opens a new one).

### The cron job — and its real limitation

`backend/src/routes/cron.js` is what makes "notifications even when the
app is closed" actually true — nothing else in this stack runs on a
schedule by itself. **This endpoint does nothing unless something
external calls it periodically.** Render's free tier has no built-in
cron; the documented approach (README.md) is pointing a free service like
cron-job.org at `/api/cron/tick?secret=...` every few minutes.
`CRON_SECRET` gates it so it can't be triggered by anyone who finds the
URL.

The cron job needs to reason about "what day/hour is it for the user"
server-side, with zero knowledge of their actual timezone — solved with a
single stored UTC-offset number (`settings.timezone_offset_minutes`,
registered automatically from the browser via `PUT /api/settings` on
every app load) rather than a real IANA timezone database. **This is a
real, documented limitation, not an oversight**: it doesn't shift for
daylight saving time, so streak/deadline timing checks can be off by an
hour part of the year in DST-observing regions. A proper fix would mean
pulling in a timezone library (`luxon` or `date-fns-tz`) and storing an
actual IANA zone name (e.g. `Africa/Lagos`) instead of a raw offset —
worth doing if this ever matters enough to fix, not worth the added
dependency weight for a first cut.

One consequence of this design worth knowing: `checkDeadlinePaceChanges`
in `cron.js` is a **deliberate duplicate** of
`frontend/analytics.js:computeDeadlineProgress`'s core logic, not shared
code — the frontend uses the browser's real timezone (accurate), the
cron job uses the stored offset approximation (slightly less accurate).
Keeping them separate means neither has to compromise its own accuracy
to stay byte-identical to the other. If the pace-status logic ever
changes, **both places need updating** — there's no single source of
truth for this one calculation, unlike almost everything else in this
app (which is a fair trade for two ~40-line functions, not worth
introducing a shared package between two otherwise-independent npm
projects over).

### Automations

- **Smart tag suggestion** (`analytics.js:computeHourlyTagSuggestions`,
  wired into `TimerPanel.jsx`): purely client-side, no cron/push
  involved. Only pre-selects if the person hasn't already touched the
  tag dropdown themselves this session (`userPickedTag` state) — it's a
  suggestion, not something that should fight the user's own choice.
- **Streak-at-risk**: exists in *two* places on purpose. An in-app banner
  in `App.jsx` (pure client-side, re-evaluated every 60s via a plain
  `setInterval` tick, no server round-trip) covers "app is open." The
  cron job's `checkStreakAtRisk` covers "app is closed," using the same
  UTC-offset approximation as the deadline check above, with its own
  once-per-local-day guard (`settings.last_streak_nudge_date`, stored as
  **plain TEXT in `YYYY-MM-DD` format**, not a native Postgres `DATE` —
  deliberately, to sidestep `pg`'s default DATE-to-JS-Date parsing
  (which parses at UTC midnight and is a well-known source of
  off-by-one-day bugs when compared against locally-computed date
  strings). Worth remembering if this column is ever queried directly.
- **Deadline pace-change alerts**: cron-only (see above) — only pushes
  for a shift *into* `tight`/`behind`/`overdue`, not every check, and not
  for shifts into `ahead`/`onTrack` (not worth interrupting someone for
  good news).
- **Recurring reminders**: `nextOccurrence()` in `cron.js` just adds a
  day/week/month via plain `Date` arithmetic — no complex recurrence
  rule engine (no "every 2nd Tuesday" support, just daily/weekly/monthly
  from whenever it was created).

### Not done / explicitly deferred

- No timezone-change handling — if someone travels and their offset
  changes, the next page load re-registers it (`PUT /api/settings` runs
  on every load), but there's no mid-session adjustment.
- No notification history/log in the UI — a push either lands or it
  doesn't; there's no in-app record of "what was sent when" to check
  back on.
- Didn't test the actual push delivery end-to-end in a live browser this
  session (no browser available in the build sandbox) — the
  subscribe/send/service-worker-display code paths are all written to
  spec and syntax-verified, but worth an explicit real-world test (click
  "Enable," background the tab, hit `/api/cron/tick` manually, confirm a
  system notification actually appears) the first time this runs
  somewhere with a real browser.

## Anticipated gotchas (same ones hit on earlier projects in this series)

- **Local Postgres on Linux uses peer authentication** for socket
  connections — `createdb` as your own Linux user will fail with "role
  does not exist" unless a matching Postgres role exists. Use `sudo -u
  postgres createdb <name>`, and set a password on the `postgres` role
  (`ALTER USER postgres PASSWORD '...'`) before the app can connect over
  TCP with a password-based `DATABASE_URL`.
- **Supabase direct connections default to IPv6.** Use the session pooler
  connection string (port 5432, `*.pooler.supabase.com`), not the direct
  one, if/when this deploys to Supabase.
- **Render assigns `PORT` dynamically** — already handled correctly in
  `index.js`, just confirm the boot log shows Render's assigned port, not
  a hardcoded one, after deploying.
- **Vite env vars are baked in at build time.** If `VITE_API_URL` gets
  added/changed in Vercel after a deploy already happened, a fresh
  deploy is required — the existing build won't pick it up retroactively.
- **Free Render instances spin down after ~15 min idle** — first request
  after that can take 30-60s. No cold-start banner is wired into this
  frontend yet (unlike the expense tracker's), since it wasn't deployed
  during this session — add `setSlowRequestHandler` wiring in `App.jsx`
  if/when this actually goes on a free host, following the same pattern
  already used in `api.js`.

## Open questions for whoever continues this

- Streak logic currently has no concept of a "planned rest day" — a
  single missed day fully resets it. Fine for a first version; revisit
  if that ever feels too punishing in practice.
- The hour-dial's "attribute whole session to its start hour" 
  simplification could matter more once someone has many long (2h+)
  sessions — worth revisiting with proportional splitting if that starts
  looking wrong in practice, but not worth the complexity up front.

---

## Redesign update (Aug 2026): notifications, Settings tab, mobile nav

A visual + functional pass that adopts the "ledger" design language (gradient hero card, glassy backdrop-blur panels) while keeping FocusDial's brass/green/serif identity.

**New Settings tab** (`components/SettingsView.jsx`) consolidates: push controls, per-event notification toggles, appearance (theme + detected timezone), tag management (moved out of the header), budget management (moved out of the Budgets tab, which is now a read-only progress dashboard), and a per-category data reset.

**Dual notifications.** Every notifiable event shows an in-app toast (`components/Toast.jsx`, `ToastProvider` wraps the app in `main.jsx`). The three cron-driven automations (reminders, deadline pace, streak-at-risk) also push from the server as before. The three app-driven events (session completed, deadline completed, budget goal reached) additionally push, but only when the app is backgrounded — see `maybePushEvent` in `push.js` (guards on `document.visibilityState`). Orchestration lives in `App.jsx` (transition-detection effects gated by the settings toggles).

**New backend surface:**
- `settings` table gained `push_enabled` + six `automation_*`/`notify_*` BOOLEAN columns (auto-migrated via `ADD COLUMN IF NOT EXISTS` in `db.js`).
- `PUT /api/settings` now does partial updates over an allowlist (still serves the on-load timezone sync).
- `POST /api/notify` — app-driven push, gated per-event + master switch.
- `POST /api/data/reset` — `{ categories: [...] }`, one transaction.
- `lib/push.js` `sendPushToAll` checks the `push_enabled` master switch; `cron.js` skips any disabled automation.

**Mobile:** the tab bar becomes a fixed bottom nav (icon-over-label, safe-area aware); the header stays sticky with brand + a single cycling icon theme button (Auto → Light → Dark). No new dependencies — icons are inline SVG.

## Bug-fix pass (Aug 2026)

Found and fixed while investigating a reported bottom-nav indicator misalignment + general mobile jank:

- **Indicator misalignment (the actual reported bug)**: `.fd-tabnav__indicator` used
  `left: 50%; transform: translateX(-50%)` to center itself under the active tab on
  mobile. Framer Motion's `layoutId` shared-element animation takes over that same
  element's `transform` style every frame (that's the mechanism behind the slide
  animation) — it silently overwrote the CSS `translateX(-50%)`, so the bar sat at
  its raw `left` position instead of centered, drifting away from whichever tab was
  active. Fixed by centering with `left: calc(50% - 13px)` (half the 26px width)
  instead of a transform, which doesn't conflict with Framer Motion's ownership of
  that property. **If this indicator (or any other `layoutId`-animated element) ever
  needs repositioning again, don't reach for `transform` in the CSS — use plain
  left/right/top/bottom math instead.**
- **`--rust: var(--rust)`** in the base `:root` block was a self-reference — invalid
  per the CSS spec, so it silently computed to nothing. This is the *fallback* used
  when there's no `data-theme` override and the OS is in dark mode (i.e. the default,
  most common case) — meaning every rust-colored element (overdue-deadline status,
  danger toasts, the Settings "Reset all data" button, error borders using
  `color-mix()` with it) was rendering with an invalid color instead of the intended
  peachy-rust dark-mode tone. The correct value was already duplicated correctly
  under `:root[data-theme="dark"]`; the base block's copy just never got it. Fixed.
- **Mobile smoothness pass**: `viewport-fit=cover` was missing from the viewport
  meta tag, so `env(safe-area-inset-bottom)` — used by the bottom nav's padding —
  was silently resolving to `0` on notched phones. Added. Also: `background-attachment:
  fixed` on `body` is a known scroll-jank cause on mobile Safari (forces a repaint of
  the whole gradient every scroll frame) — now switched to `scroll` below 720px, no
  parallax effect was relying on `fixed` anyway. Added `100dvh` alongside the existing
  `100vh` fallbacks (`100vh` alone freezes to the tallest viewport state and can crop
  content as the address bar shows/hides). Added `-webkit-tap-highlight-color:
  transparent` and `touch-action: manipulation` globally — the former kills the gray
  flash on tap, the latter cuts the ~300ms tap-response delay some mobile browsers
  still apply without it.
- **Tap targets**: the Reminders "Due Now" card's action row (`.fd-reminder-actions`)
  had no `flex-wrap`, so on narrow phones the convert/dismiss/delete links could run
  right up against the card edge with no room to grow; added wrap + minimum
  height/padding on each link so they're not sub-30px hit targets. Same fix for the
  toast's close button, which was ~20×20px.

Not investigated further this session: didn't get to profile actual frame timing on
a real device (no browser in the build sandbox, same limitation as prior sessions) —
worth confirming these fixes actually resolve the "not fluid" feeling on a real phone,
since some of it may also just be inherent to the amount of `backdrop-filter: blur()`
now in use (header/panels/bottom-nav/toasts) on lower-end Android GPUs; if it's still
janky after this pass, dropping blur radius or blur entirely on `prefers-reduced-motion`
would be the next thing to try.
## Chart + animation pass (Aug 2026)

Two more reported issues:

- **Charts too compressed on mobile.** `TrendChart.jsx` rendered a text label under
  every bar (12 for the weekly view) with no thinning — on a narrow panel each label
  is wider than its own column, so they visually merged into unreadable overlapping
  text. Fixed by capping to ~6 evenly-spaced labels (`labelStep =
  Math.ceil(data.length / 6)`), always including the most recent bar; the bars
  themselves are unaffected, only some lose their caption. Separately, `HourDial.jsx`
  had its 12AM/6AM/12PM/6PM labels positioned only 2px from the SVG viewBox edge —
  `text-anchor="middle"` on labels that close to the boundary clips off whichever half
  extends past it (visible in the screenshot as "6A" and "PM" instead of "6AM"/"6PM").
  Fixed by widening the viewBox with a 28px margin on each side without changing any
  of the drawing math (just recomputed `CENTER` from the wider box).
- **Entrance animations feeling web-like, not app-like.** Every view
  (Today/Insights/Budgets/Deadlines/Reminders/Settings) had a 250ms fade+12px-slide-up
  on mount, AND every list item inside Budgets/Deadlines/Reminders/Tasks had its own
  fade+scale/slide-in — all of which replayed in full every time you switched to that
  tab, since switching tabs fully unmounts/remounts the view. If you scrolled down
  right after opening a tab, you'd catch cards still fading/scaling in and progress
  bars still growing from empty — reads as a website's scroll-reveal, not a native
  app where content is just there. Two changes: (1) the per-view mount transition is
  now a fast 120ms opacity-only fade, no slide; (2) added `initial={false}` to every
  list-level `AnimatePresence` (budget cards, deadline cards, both reminder lists,
  tasks) — this is the standard Framer Motion pattern for "don't animate in what was
  already there when this mounted, but still animate genuine adds/removals during the
  session" (creating a new budget while already on that tab still animates in fine;
  reopening the tab later won't replay it). Also added `initial={false}` to the
  top-level tab-switch `AnimatePresence` in `App.jsx` so the very first view shown
  after the splash screen doesn't fade in either.

## Feature ideas (not started — backlog for whoever picks this up)

Suggested Aug 2026, not implemented. Roughly ordered by value-for-effort;
the top three are the recommended starting point.

- **Day-of-week breakdown** — alongside the existing hour-of-day dial.
  Best hour is known (10PM), but not best *day*. Same shape of analytics
  work as `computeSummary`'s hourly bucketing, just bucketed by
  `getDay()` instead of `getHours()`.
- **Session notes** — optional one-line note captured when a session is
  stopped (what actually got done), stored alongside the session row.
  Turns the session log into a work journal, not just durations. Cheap:
  one new nullable column + a text input in the stop flow.
- **CSV/JSON export** — of session history, from Settings, ideally right
  next to the "Reset all data" button as the before-you-nuke-it option.
  No dependency needed, just a `GET /api/sessions/export` that streams
  the existing rows in the target format.
- **Week-over-week comparison** on Insights ("+18% vs last week") instead
  of only the flat trend bars — derivable from `weeklyTotals`, no new
  data needed.
- **Runaway-timer nudge** — if a running session has gone past some
  unreasonable length (forgot to stop it), skews `todaySeconds`/streak.
  Push + in-app nudge after e.g. 4h running.
- **Planned rest day for streaks** — flagged as an open question back in
  Session 1: currently a single missed day fully resets the streak, with
  no concept of a day off. Revisit if that ever feels too punishing.
- **ICS export** for deadlines/reminders, so they show up in a real
  calendar app instead of only inside FocusDial.
- **Weekly digest push** (e.g. Sunday night: "you logged 14h, best day
  was Wednesday") — infrastructure for this already exists (`lib/push.js`,
  `cron.js`), just a new scheduled check alongside the existing three.
- **Session quality tag** — separate from the topic tag, a quick
  1–5 or focused/distracted rating, to eventually see whether the
  longest sessions are actually the best ones or just the longest.
- **Nested tags/projects** — tags are flat today. Only worth it once
  there are enough tags that e.g. "Dev work" vs "Dev work: Client X"
  becomes useful — premature before that.

## Swipe-to-switch-tabs (Aug 2026)

Added `hooks/useSwipeTabs.js`, wired up in `App.jsx` against a ref on
`<main className="fd-main">` (the content area between the fixed header
and bottom nav — swiping there, not at the screen edges, was the ask).

Built on raw `touchstart`/`touchend` rather than framer-motion's
pan/drag gesture on purpose: a live drag recognizer competes with the
browser's own vertical-scroll recognition on a page that's mostly meant
to scroll, which is how you get scrolls that occasionally get eaten by
the gesture recognizer. Instead this just records the start point, then
judges the *finished* gesture against three thresholds (`MIN_DISTANCE`
horizontal, `MAX_VERTICAL` rejects anything that also moved a lot
vertically — i.e. was actually a scroll, `MAX_DURATION` rejects slow
drags) — all via `{ passive: true }` listeners, so scrolling is never
touched. Tab order comes from `TabNav.jsx`'s now-exported `TABS` array,
so adding/reordering tabs there is the only thing that needs to change
for swipe order to follow.

Two deliberate guards: touches starting within 24px of the screen edge
are ignored (that's OS back-gesture territory in a PWA/WebView, not
worth fighting with); touches starting inside an `input`/`textarea`/
`select` are ignored too (dragging to select text shouldn't trigger a
tab change).

Not done: no visual feedback during the drag itself (no
follow-the-finger tracking) — it's binary, swipe past the threshold and
release, or it doesn't count. Worth revisiting if it ever feels
unresponsive in practice, but adds real complexity (would need to
coordinate with the existing opacity-only tab-switch transition rather
than just firing `onChange` at touchend).

## Theme-switch cross-fade

Switching Auto/Light/Dark used to snap colors instantly. Added a
universal transition (`*, *::before, *::after` in `App.css`, wrapped in
`@media (prefers-reduced-motion: no-preference)` so it's skipped
entirely for anyone with that OS preference) covering
`background`/`background-color`/`color`/`border-color`/`box-shadow`/
`fill`/`stroke` at 0.35s.

**The non-obvious part, worth remembering if this ever regresses:** a
universal selector's `transition` is completely overridden — not
merged — by any more-specific selector that declares its own
`transition` property, since `transition` isn't additive across rules.
This codebase had 9 existing component-level `transition:` declarations
(buttons, cards, progress bars, hover rows) that would otherwise have
silently kept switching themes with an instant snap on exactly those
elements, while everything else faded. Fixed by appending the missing
color-related terms into each of those 7 (2 already covered
background+color adequately) rather than relying on the universal rule
alone. **If a new component adds its own `transition:` declaration in
the future, it needs to include `background`/`color`/`border-color`
terms itself (or extend the existing ones) to keep participating in the
theme fade** — the universal rule at the top of the file won't reach it
once it has its own.

View Transitions API (the fancier "circular wipe from the button"
effect) was considered and explicitly not built — asked, and a plain
cross-fade was preferred for broader/simpler browser behavior. Revisit
if a more dramatic transition is ever wanted; current support (Chrome/
Edge 111+, Safari 18+, Firefox 144+ as of the last check) would make it
viable with a safe instant-switch fallback for anything older.

## Day-of-week breakdown, notes-loop closed, session edit, export (Aug 2026)

Picked the top three backlog items plus an explicit ask for a session edit
UI. All four together, one session:

- **Day-of-week breakdown**: `computeSummary` now buckets by `getDay()`
  alongside the existing hourly buckets (`weekdayByGetDay`), then reorders
  to Monday-first for display (`weekday`/`bestWeekday`) — same convention
  as `mondayOf()`. Rendered as a new `WeekdayBreakdown.jsx`, a hand-rolled
  bar chart (still no chart library) placed full-width in Insights rather
  than as an awkward 4th tile in the existing 3-column grid. Best day uses
  the same sage-green (`--grad-green`) as HourDial's best-hour wedge.
- **Session notes, closing the loop**: the `note` column, backend
  accept/store logic, and `ManualEntryForm`'s note field already existed
  from earlier work — what was actually missing was capturing a note when
  *stopping* a running timer session, and displaying notes anywhere.
  Added an inline note field to `TimerPanel` (visible only while running),
  extended `POST /sessions/:id/stop` to accept an optional `note`, and
  `SessionLog` now shows the note under each entry.
- **Session edit modal**: `PATCH /sessions/:id` and `updateSession()` in
  `api.js` already existed with no frontend caller. Added
  `SessionEditModal.jsx` (tag/start/end/note, same field set as
  `ManualEntryForm`) as a centered modal, opened via a new ✎ button next
  to the existing delete ✕ on each `SessionLog` row. Factored the
  `toLocalInputValue` datetime-local formatter out of `ManualEntryForm`
  into `format.js` so both forms share it instead of duplicating it.
- **CSV/JSON export**: `GET /sessions/export?format=csv|json` streams the
  full completed-session history with `Content-Disposition: attachment`.
  CSV cells guard against formula injection (leading `=`/`+`/`-`/`@` gets
  a quote prefix) since `note` is free text the user controls — same
  concern as any user-input CSV export. Settings has a new "Export data"
  card, placed directly above Reset per the backlog's own suggestion,
  with a CSV/JSON toggle reusing `TrendChart`'s pill-toggle style.

Verified: `node --check` clean on every backend file, `npm run build`
clean on the frontend. **Not verified this session:** no browser in this
sandbox, so the note field, edit modal, and export download were checked
by reading the code and the build output, not by clicking through them —
worth a quick manual pass the first time this runs somewhere with a real
browser.

Not done: the remaining backlog items (week-over-week comparison,
runaway-timer nudge, planned rest day, ICS export, weekly digest push,
session quality tag, nested tags) are all still open — see the
"Feature ideas" list above.

## Dropdown and trend-chart rework (Aug 2026, done outside this log)

Freddie reworked `Dropdown.jsx` and `TrendChart.jsx` directly (not
through this assistant), landing in a version that's a genuine
improvement on what was here before — noted here since it wasn't logged
at the time it happened:

- `Dropdown.jsx` is now a true drop-in for `<select>` (`<option>`
  children, `onChange` gives `e.target.value`), portaled to
  `document.body` with real viewport measurement — flips above the
  trigger when there's no room below, recalculates on scroll/resize.
  Also added keyboard nav (arrows/enter/escape/tab). This is what every
  `Dropdown` usage below assumes.
- `TrendChart.jsx`'s label-collision bug (see the previous entry) was
  fixed at the root instead of patched: fixed-width columns with
  horizontal scroll, so every bar gets its own label with guaranteed
  space — the whole "which bars get a label" thinning logic is gone.
- `SettingsView.jsx`: in-app event toggles no longer gray out when push
  is off, with a note explaining they're independent of it.

## Six backlog items in one pass (Aug 2026)

Freddie said to just implement the rest of the backlog. Did six of the
seven — nested tags/projects was deliberately skipped (see below).

- **Week-over-week comparison**: `analytics.js` returns `weekOverWeek`
  — compares "this week so far" (Monday through today) against the
  *same day-span* last week, not full 7-day totals. Comparing a partial
  current week against a complete previous one would always show a
  misleading drop, worse early in the week — so both sides only ever
  cover the same number of days. Shown as a badge (▲/▼ %) in
  `TrendChart`'s header, only on the weekly view, only when there's a
  non-zero prior-week baseline to compare against (a percentage against
  zero is meaningless, not "infinitely up" — `deltaPct` is `null` in
  that case and the badge just doesn't render).
- **Planned rest day for streaks**: new `settings.rest_day_of_week`
  (0-6, nullable, picked via a Dropdown in a new "Streak" settings
  card). `computeSummary`'s streak walk now takes it as a param and
  skips that weekday when nothing was logged — neither breaks nor
  extends the streak, just neutral. Threaded through in three places
  that all needed to agree: the streak calc itself (`analytics.js`), the
  in-app "streak at risk" banner (`App.jsx`), and the backend's
  independent push-based version of the same check (`checkStreakAtRisk`
  in `cron.js`) — all three now skip the rest day the same way.
- **Runaway-timer nudge**: new `sessions.runaway_nudged_at` column.
  `checkRunawayTimer()` in `cron.js` finds any session that's been
  running past 4h with no nudge sent yet, pushes once, and stamps the
  column so it won't nudge again for that same session. Mirrored in-app:
  `TimerPanel` shows an inline warning past the same 4h mark (the two
  thresholds are separate constants, not shared, since one lives in the
  browser bundle and the other in the Node process).
- **Weekly digest push**: `checkWeeklyDigest()` in `cron.js`, fires
  Sunday evening (same local-time-shift pattern as the other cron
  checks), reports total hours + best day over the past 7 days, deduped
  per-calendar-week via `settings.last_weekly_digest_week`.
- **Session quality tag**: new `sessions.quality` column — a closed set
  (`focused`/`neutral`/`distracted`), not a 1-5 scale, so it's a single
  tap rather than something that needs thought. Captured the same way
  notes are: inline while the timer's running, via three pill buttons
  (`TimerPanel`), also available in `ManualEntryForm` and
  `SessionEditModal` for consistency, and shown as a small colored dot
  next to the duration in `SessionLog`. No analytics built on top of it
  yet ("eventually see whether the longest sessions are the best ones"
  per the original backlog note) — that's future work once there's
  enough rated data to make it meaningful.
- **ICS export**: new `GET /api/calendar/export.ics` (`calendar.js`),
  combining active deadlines and pending reminders into one downloadable
  feed — RFC 5545 CRLF line endings, text escaping, `RRULE` for
  recurring reminders. Linked from Settings, next to the CSV/JSON
  session export.
- **Bonus fix, found while touching `PATCH /sessions/:id` for quality**:
  the existing `COALESCE(new_value, old_value)` pattern for `tag_id` and
  `note` couldn't distinguish "field omitted" from "field explicitly
  cleared" — so removing a session's tag or note via the edit modal was
  a silent no-op. Fixed with `hasOwnProperty` presence checks (same
  pattern `routes/deadlines.js` already used for its own `tag_id`).
- **Not done — nested tags/projects**: skipped on purpose. The
  backlog's own note says this is "premature before there are enough
  tags to need it," and there's currently only one tag in the data.
  Building it now would be speculative complexity against the backlog's
  own advice. Worth revisiting once tag count actually grows.

Verified: `node --check` clean on every backend file, `npm run build`
clean on the frontend. **Not verified this session:** no browser in this
sandbox — the quality pills, rest-day dropdown, runaway warning timing,
ICS file (does it actually import cleanly into Google/Apple Calendar),
and week-over-week badge math are all unverified by actually clicking
through them. Worth a manual pass, especially the ICS file against a
real calendar app since that's the part most likely to have a subtle
formatting issue that only shows up on import.

## Google Calendar two-way sync (Aug 2026)

Freddie's planning to deploy to free hosting soon, so this was built
out ahead of that — real OAuth account linking, two-way, via polling
rather than webhooks (a webhook needs a permanently-reachable endpoint
and Google's watch channels expire every ~7 days needing renewal, which
fights a free-tier host that sleeps on idle; polling piggybacks on the
cron tick this app already has running).

**New backend pieces:**
- `google_account` table (singleton, `id = 1`, same pattern as
  `settings`) — stores tokens, connected email, calendar ID, and the
  incremental-sync cursor (`sync_token`).
- `google_event_links` table — maps a FocusDial deadline/reminder to the
  Google Calendar event mirroring it. Used by both directions: push
  uses it to decide create-vs-update, pull uses it to map a
  changed/deleted Google event back to the local row.
- `lib/google.js` — OAuth client setup (`googleConfigured` gates the
  whole feature off gracefully if `GOOGLE_CLIENT_ID`/`_SECRET`/
  `_REDIRECT_URI` aren't set, same shape as `push.js`'s VAPID check),
  token-refresh persistence (googleapis' client refreshes access tokens
  internally but doesn't save the new one anywhere — a `tokens` event
  listener here writes it back to the DB), and the shared
  `pushItemToGoogle`/`deleteItemFromGoogle` helpers.
- `routes/googleAuth.js` — `/api/auth/google/{status,start,callback,disconnect}`.
  The callback backfills every currently-active deadline and pending
  reminder to the newly-connected calendar (so it has immediate parity
  instead of only showing things from now on), *then* establishes the
  sync-token baseline — in that order, so the items just pushed aren't
  immediately misread as remote-side changes on the first poll.
- **Push side** (FocusDial → Google): hooked directly into
  `routes/deadlines.js` and `routes/reminders.js` — create, update,
  delete, dismiss, and both convert-to-deadline/convert-to-task all call
  the shared helpers. Best-effort: every helper swallows its own errors
  (logs, doesn't throw), since the local write has already succeeded by
  the time these run — a Google-side hiccup shouldn't fail the user's
  actual request, just leave that one item's mirror lagging until its
  next edit.
- **Pull side** (Google → FocusDial): `checkGoogleCalendarSync()` in
  `routes/cron.js`, wired into the existing tick alongside the other
  automations, gated by `settings.automation_google_sync`. Uses Google
  Calendar API's `syncToken` mechanism for incremental diffs rather than
  listing everything every tick. An event with no row in
  `google_event_links` is deliberately left alone — this only syncs
  items FocusDial itself created, never imports pre-existing or
  manually-added Google Calendar events as new deadlines/reminders.

**Conflict handling — the one thing worth understanding before relying
on this**: last-edit-wins, nothing fancier. Each event's Google-side
`updated` timestamp is compared against `google_updated` (the value
recorded the last time *this app* touched that event, in either
direction); if they match, it's just an echo of FocusDial's own last
push and is skipped, not a real remote edit. If the same item gets
edited in FocusDial and in Google within the same poll window, whichever
write actually lands on Google's servers last simply wins — no merge,
no per-field diff, no conflict prompt. Fine for a single-user personal
app; would need real operational-transform-style handling for anything
more demanding.

**Other known limitations, on purpose, not by oversight:**
- Recurrence edits made *on the Google side* aren't parsed back into
  FocusDial's daily/weekly/monthly enum — only title/note/time changes
  sync back for reminders. Recurrence only flows FocusDial → Google.
- If Google reports the stored `sync_token` as expired (`410 Gone`),
  the recovery is to drop it and re-baseline — any Google-side changes
  made between the last successful poll and the re-baseline are missed.
  A full historical reconciliation wasn't built; out of scope for a
  periodic personal-app sync.
- Tasks aren't synced (only deadlines + reminders) — consistent with
  the ICS export's scope from the previous session.
- The googleapis Node client (`^174.0.0`) was added as a new backend
  dependency.

**Setup, once deployed:** `backend/.env.example` has the new
`GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET`/`GOOGLE_REDIRECT_URI`/
`FRONTEND_URL` vars, all blank with setup instructions in the comments
— left blank rather than a realistic-looking placeholder, same reasoning
as the VITE_API_URL mistake noted earlier in this file. "Testing" mode
on the OAuth consent screen (add your own account as a test user) avoids
Google's full app-verification process, which isn't needed for a
single-user app.

Verified: `node --check` clean on every backend file (caught one real
bug this way — a stray pair of backticks inside a SQL comment in
`db.js` was closing the template literal early and corrupting the whole
schema string), `npm run build` clean on the frontend. **Not verified,
and can't be from this sandbox at all:** none of this has touched a real
Google account or a real Calendar API call — no network access to
Google's endpoints here, and no OAuth credentials exist yet regardless.
Everything above is correct per Google's documented API behavior as I
understand it, but the whole flow (consent screen, token exchange,
backfill, the sync-token baseline timing, and especially the 410-retry
path) needs an actual end-to-end run once this is deployed and a real
OAuth client is configured.

## Dropdown option-list width bug (Aug 2026)

Found via a real-phone screenshot: the rest-day dropdown's option list
("None"/"Mon"/"Tue"/...) was showing every option clipped mid-word
("Tu…", "W…") even though the labels were already the short 3-letter
form — the labels were never the problem. `Dropdown.jsx`'s portaled
list was locked to `width: coords.width` (the trigger's own measured
width), and a trigger showing a short selected value like "None"
shrink-wraps narrow — so the *list* inherited that same narrow width
and clipped every option, including ones that would've fit fine on
their own. Fixed by using `minWidth` instead of a fixed `width` (list
is never narrower than the trigger, but grows to fit its widest
option), with a `maxWidth` cap so it can't run off narrow viewports.

Also worth a permanent note since it came up during testing: **Google
Calendar's Connect flow only works from the same machine running the
backend** (`localhost:5173` in the browser, not the phone's LAN-IP
address) until this is actually deployed. Google's redirect after
consent goes straight to whatever's registered as
`GOOGLE_REDIRECT_URI` — `http://localhost:4000/...` during local
dev — and "localhost" resolves per-device, so a phone hitting that
URL gets `ERR_CONNECTION_REFUSED` since it's not the same machine as
the backend. This isn't a bug to fix; Google explicitly disallows
registering a raw LAN IP (like `192.168.x.x`) as a redirect URI at
all, so there's no code-side fix available pre-deployment — either
test this one feature from the laptop itself, or use a tool like
ngrok for a temporary public HTTPS tunnel if phone testing is needed
before deploying for real.

Verified: `npm run build` clean.

## Multi-user accounts (Aug 2026)

The single biggest change to this app so far — went from "one person, no
login" to real accounts, because Freddie wants to share it with other
people (Ledger already does this; this follows the same instinct).
Touched every table and every route file.

**Auth model:**
- Email/password (bcryptjs, 12 rounds) and "Sign in with Google" both
  work, registration is open (anyone can create an account). An account
  can have either or both auth methods — signing in with Google links
  automatically to an existing password account with the same email,
  rather than creating a duplicate.
- **Two separate Google OAuth flows, deliberately not sharing scopes**:
  `/auth/google/login/*` (signing in — narrow `userinfo.email`/`profile`
  scope, `access_type: online`, no refresh token needed) is completely
  separate from `/auth/google/*` (linking *your own* calendar for sync —
  the existing `calendar.events` scope, `access_type: offline`). Signing
  in with Google shouldn't require granting calendar access. Same OAuth
  client, two different registered redirect URIs — see
  `GOOGLE_LOGIN_REDIRECT_URI` vs `GOOGLE_REDIRECT_URI` in `.env.example`.
- Sessions are cookie-based (`express-session` + `connect-pg-simple`,
  Postgres-backed rather than in-memory so it survives a restart/redeploy),
  not JWT — simpler, well-trodden, and this app has no need for
  stateless/cross-service auth.
- `SESSION_SECRET` is now a **required** env var — the app refuses to
  boot without it (same pattern as the existing `DATABASE_URL` check),
  since a missing/default secret would mean anyone could forge a session.

**Data model:** every table (`sessions`, `tags`, `budgets`, `deadlines`,
`reminders`, `tasks`, `push_subscriptions`) got a `user_id` column.
`settings` and `google_account` — previously singleton tables (`id`
always `1`, one row for the whole app) — became one row per user
instead; the old `CHECK (id = 1)` constraints are dropped, `user_id` is
now what's looked up by. `tags`/`budgets`' name-uniqueness went from
global to per-user (`UNIQUE(user_id, name)`) — two different people are
now allowed to both have a "Deep work" tag. `google_event_links` is the
one table that deliberately has **no** `user_id` column — every lookup
already goes through `item_type`+`item_id`, and that item already
belongs to somebody, so adding it would just be redundant.

**Every route file now filters by `req.userId`** (set by the new
`requireAuth` middleware in `lib/auth.js`, applied to every router in
`index.js` except `authRouter` itself, `cronRouter` — secret-protected,
hit by an external scheduler that can't log in — and `calendarRouter`'s
ICS export, which needed its own fix: it used to have **zero** filtering
at all, meaning every user's deadlines/reminders would have exported
into one shared calendar file. Fixed with a separate per-user
`ics_token` (a bearer secret in the URL's query string, generated lazily
via `GET /calendar/ics-token`) — necessary because calendar apps
"subscribing by URL" poll that endpoint directly with no cookies
attached at all, so session-cookie auth genuinely can't work there.

**`cron.js`** went from "check one global settings row" to "loop over
every user with a settings row, running their own checks against their
own timezone offset and their own dedupe bookkeeping." Every automation
(reminders, deadline pace, streak-at-risk, runaway timer, weekly digest,
Google Calendar poll) is now per-user.

**`lib/google.js` / `lib/push.js`**: `pushItemToGoogle`/
`deleteItemFromGoogle`/`getAuthedClient` all now take a `userId` as
their first argument. `sendPushToAll` was renamed `sendPushToUser` and
takes a `userId` — pushes only ever go to one person's devices now, not
broadcast to everyone's.

**A real bug caught mid-retrofit, worth flagging in case the pattern
recurs**: the Google Calendar OAuth callback's backfill step (mirrors
existing active deadlines/pending reminders to a newly-connected
calendar) originally queried `WHERE status = 'active'` with no user
filter at all — on a single-user app that was harmless, but multi-user
it would have pushed *every* user's deadlines onto whoever just
connected their calendar. Caught by deliberately re-reading every query
in every file being touched rather than just adding `user_id` where it
was "obviously" needed — worth being similarly paranoid on any future
retrofit like this one.

**Migration for pre-existing (single-user era) data**: since `user_id`
was added as a nullable column rather than something auto-migrated
during schema init (safer, but leaves old rows ownerless), there's a
new one-time script: `backend/scripts/migrate-legacy-data.js
you@example.com` — register your account first through the normal
signup flow, then run this once to claim all the previously-ownerless
rows. Idempotent to re-run (only touches rows where `user_id IS NULL`).

**Frontend**: new `AuthGate.jsx` (login/register/Google-sign-in screen)
and `AuthRoot.jsx` (checks `/auth/me` on load, shows `AuthGate` or the
app). `main.jsx` now renders `AuthRoot` instead of `App` directly.
`api.js`'s `apiFetch` sends `credentials: "include"` on every request
now — required for the session cookie to actually be sent, especially
once frontend/backend are split across Vercel/Render (different
origins). A 401 anywhere now calls a registered `unauthorizedHandler`
(wired up in `AuthRoot`) that drops straight back to the login screen,
rather than every affected component separately showing its own
confusing "failed to load" error. Settings has a new "Account" card
(email + sign-out).

Verified: `node --check` clean on every backend file (including the new
`scripts/migrate-legacy-data.js`), `npm run build` clean on the
frontend. **Not verified this session:** no way to actually exercise the
login flow, registration, or Google sign-in end-to-end from this
sandbox (no browser, and the Google OAuth piece specifically needs a
real deployed callback URL to test properly — same limitation as the
calendar-linking OAuth from the previous session). This is a big enough
change that I'd genuinely test the basics by hand before trusting it:
register, log out, log back in, register a second account and confirm
it can't see the first account's data, and — importantly — actually run
`scripts/migrate-legacy-data.js` against existing local data and confirm
nothing that used to be visible disappeared.

## Mobile-first backlog (Aug 2026, not started)

FocusDial's audience is a mix of Android and iPhone users, and this is a
browser-based PWA, not a native app — worth internalizing before picking
up any of these, since two of them are genuinely Android-only due to
WebKit limitations, not an oversight or something fixable here:

- **One-tap resume last tag** — Today screen, skip reopening the tag
  dropdown for back-to-back sessions on the same tag. Plain UI, no
  browser API involved, works identically everywhere.
- **Idle/away detection** — Page Visibility API (`visibilitychange`),
  works on all platforms including iOS Safari/PWA. Record a timestamp on
  hide, compare on show; past some threshold, prompt "you were away Nm —
  keep or trim?" instead of silently counting locked/backgrounded time
  as focused time.
- **Persistent "session running" notification with a Stop action** —
  full support (tappable Stop button via service worker
  `notificationclick`, same pattern already used for push) on Android
  Chrome. On iOS, WebKit doesn't support notification action buttons at
  all — build the notification itself for both, but the Stop button
  only renders/works on Android; iOS gets a plain "session still
  running" notification with no action, tap opens the app instead.
- **Per-tag home-screen shortcuts** — Android/Chrome only, via the
  manifest's `shortcuts` member (already have a manifest from the PWA
  work). **iOS ignores this manifest field entirely** — no equivalent,
  not a bug to chase.
- **Haptic feedback** (`navigator.vibrate()` on start/stop/streak
  milestones) — Android/Chrome only. **Apple has never implemented the
  Vibration API in WebKit, on any iOS browser** — this one has no iOS
  path at all, ever, short of wrapping the PWA in a native shell later.

Building all five despite the Android-only gaps on two of them — a
mixed user base still gets real value from the other three, and the
Android-only ones degrade to "does nothing" on iOS rather than breaking
anything.

## Mobile-first backlog, implemented (Aug 2026)

All five items from the backlog above, with one scoped down from what
was written there — flagged clearly rather than silently built
different from what was asked.

- **One-tap resume last tag**: `TimerPanel` now remembers the tag from
  whatever session was last stopped (`localStorage`, survives reloads)
  and shows a "↻ Resume: {tag}" button right under Start once idle —
  skips the dropdown entirely for back-to-back sessions on the same
  thing.
- **Idle/away detection**: `visibilitychange` listener records when the
  tab goes hidden while a session is running; if it's been away more
  than 5 minutes by the time it's visible again, a prompt offers "Keep
  it" or "Trim {duration}" — trimming pushes the session's `started_at`
  forward by the away time via the existing `PATCH /sessions/:id`, no
  new backend endpoint needed. The same visibility listener also
  re-checks `GET /sessions/running` on every return to foreground, which
  turned out to double as the fix for a gap the notification feature
  below would've otherwise had (see next item).
- **Persistent "session running" notification with Stop**: shown via
  `registration.showNotification` on session start (and on recovering an
  already-running session on load), `tag: "running-session"` so it
  replaces itself rather than stacking. The Stop action calls the stop
  endpoint **directly from the service worker** (`sw.js`'s
  `notificationclick` handler) — works even if the app isn't open at
  all, which is the actual point of a persistent notification. Since the
  SW runs outside the Vite bundle and has no access to `api.js`'s
  `BASE_URL` resolution, the full stop URL is baked into the
  notification's `data` when it's created (`API_BASE_URL`, newly
  exported from `api.js`, specifically for this). After the SW stops a
  session, it `postMessage`s any open tabs so they refresh their timer
  state instead of showing a "running" timer that's actually already
  stopped — this is what the visibility-listener's re-check above
  covers for the backgrounded-tab case; a `message` listener covers the
  rarer case where a tab is open and foregrounded when the notification
  is tapped from elsewhere. **Android/Chrome only for the Stop button
  itself** — WebKit has never implemented the Notification actions API,
  so iOS still gets the notification, just without a working button;
  tapping it opens the app instead, same as any other notification.
  Best-effort throughout: only shows at all if push permission was
  already granted through Settings, never prompts for it on its own.
- **Per-tag home-screen shortcuts — scoped down, worth reading before
  extending this**: the backlog asked for shortcuts specific to each
  user's actual tags. That's not practical as written: `manifest.webmanifest`
  is a single static file, this is a shared multi-tenant app (not
  everyone has the same tags, or any), and the frontend is a static
  Vercel deploy with no per-request manifest generation. A genuinely
  dynamic per-user manifest would need either a backend-served manifest
  route (complicated by frontend/backend being different origins) or a
  client-side Blob-URL swap of the manifest link (real, but unreliable
  for shortcuts specifically, which most browsers only read at install
  time, not on every launch) — both meaningfully bigger and shakier than
  what got built instead: three **static** shortcuts (Start a session,
  Deadlines, Reminders), deep-linking via a new `?tab=` query param
  `App.jsx` now reads on load. Genuinely useful, just not what
  "per-tag" implied. iOS ignores the whole `shortcuts` manifest field
  regardless, same as noted in the original backlog entry.
- **Haptic feedback**: `haptics.js` (new, shared — `TimerPanel` and
  `App.jsx` both needed it) wraps `navigator.vibrate()`, silently a
  no-op where it doesn't exist (iOS, always). Wired to start (short
  pulse), stop (a small pattern), and — genuinely new, this app had no
  streak-milestone concept at all before now — crossing a streak
  milestone (3/7/14/30/60/100/200/365 days, a fixed round-number list
  rather than "every N days") now fires both a toast and a longer
  celebratory vibration pattern.

Verified: `node --check` clean on every backend file and `sw.js`,
`npm run build` clean on the frontend, `manifest.webmanifest` is valid
JSON. **Not verified, and mostly can't be from this sandbox at all**:
none of the five have been exercised on an actual phone. The
notification Stop action specifically needs a real Android/Chrome device
with push permission already granted to test meaningfully — the
happy-path logic is straightforward, but service-worker notification
handling has enough real-device-only edge cases (backgrounding
behavior, notification grouping, OS-level battery/doze restrictions)
that "it should work" is a genuinely different claim from "it works."
Worth a deliberate phone pass through all five before trusting them,
same as every other client-facing feature built in this sandbox so far.

## authResult URL param — cleanup + a real silent-failure fix (Aug 2026)

Spotted from a screenshot: `?authResult=success` was sitting unstripped
in the URL bar after a Google sign-in. While fixing that, found the more
important half of the same gap — `authResult=error` (a *failed* Google
sign-in) was never read anywhere at all. Since `App.jsx` only renders
once `AuthRoot` has a real authenticated user, a failed sign-in never
reaches it — the failure was only ever visible back on `AuthGate.jsx`,
which didn't check for it. Net effect: a failed Google sign-in
previously gave literally no feedback, just silently dumped back on the
same login screen with nothing explaining why. Fixed in `AuthGate.jsx`
(shows the error, strips the param) and `App.jsx` now also strips/toasts
the success case, matching how `googleAuth=`/`tab=` were already handled.

Verified: `npm run build` clean.

## Removed: resume-last-tag and haptic feedback (Aug 2026)

Freddie's call — didn't need them. Pulled cleanly, not just hidden:

- `TimerPanel.jsx`: removed the `lastTag` state, its `localStorage`
  persistence, the resume button, and `handleStart`/`handleStop`'s
  `vibrate()` calls. Idle/away detection and the notification stuff
  stay — those weren't part of this ask.
- `App.jsx`: removed the whole streak-milestone block (detection +
  toast + vibration) — this was built specifically to give the haptic
  feature something to fire on, wasn't a pre-existing or separately
  requested feature, so it went with it rather than leaving a
  toast-only remnant of a feature that's otherwise gone.
- Deleted `haptics.js` entirely (nothing else used it) and the now-dead
  `.fd-timer-resume` CSS.

Verified: `npm run build` clean, grepped for stray `vibrate`/`haptics`
references afterward — none left.

## Deleted: ICS export (Aug 2026)

Redundant now that real two-way Google Calendar sync exists — the ICS
export was the lighter-weight, one-way, poll-interval-limited version of
the same idea, built before the OAuth sync existed. First pass removed
just the Settings buttons; Freddie asked for the rest gone too, so this
is now a full deletion:

- `backend/src/routes/calendar.js` — deleted entirely (`GET
  /api/calendar/export.ics`, `GET /api/calendar/ics-token`).
- `index.js` — router import and mounting removed.
- `api.js` — `calendarExportUrl`/`getIcsToken` removed.
- `SettingsView.jsx` — `ExportSection` back down to just CSV/JSON.

Left in place, deliberately, rather than a destructive migration for
zero functional gain: `settings.ics_token` (the column that backed the
per-user secret token) stays in the schema as a harmless unused nullable
column — `DROP COLUMN` wasn't worth the risk for cleaning up something
that was never going to be queried again anyway. Comment on that column
in `db.js` updated to say so, so it doesn't look orphaned/mysterious to
whoever reads it next.

Verified: `node --check` clean on every backend file, `npm run build`
clean on the frontend, grepped for any remaining reference to
`calendar.js`/`ics-token`/`export.ics` across both — none left except
this note and the explanatory comment on the unused column.

## Undo for every delete/reset (Aug 2026)

Confirm first (custom-styled, not the browser's native `confirm()`),
then delete happens immediately with a 3-second undo window surfaced as
an action button in the toast — not a soft-delete/restore-on-the-server
system, something simpler: the confirmed delete doesn't actually reach
the backend until the window closes with no Undo tap. Tapping Undo just
cancels the pending request; there's nothing to reverse because nothing
was sent yet. Real consequence worth knowing: closing the tab or
reloading during those 3 seconds cancels the pending delete rather than
letting it complete in the background — under-deleting felt like the
safer default than a delete silently finishing after the page that
triggered it is gone.

**New shared pieces:**
- `components/ConfirmDialog.jsx` — `ConfirmProvider` + `useConfirm()`,
  an imperative `await confirm({ title, body })` returning a boolean.
  Reuses the same `.fd-modal-overlay`/`.fd-modal-panel` chrome
  `SessionEditModal` already established, so it's visually consistent
  with the rest of the app rather than another one-off dialog style.
  Wired into `main.jsx` alongside `ToastProvider`.
- `hooks/useUndoableDelete.js` — the actual delay/undo mechanics
  (`requestDelete({ id, label, onHide, onRestore, deleteFn,
  afterCommit })`). Deliberately owns no list state of its own — every
  component holds its items differently (some local state, some props
  re-fetched from `App.jsx`), so the caller supplies its own
  hide/restore, and the hook only owns the timing + toast + undo
  wiring, which is identical everywhere.
- `Toast.jsx` — toasts can now carry an `actionLabel`/`onAction` (the
  Undo button itself), and `useToast()`'s returned function gained a
  `.dismiss(id)` — attached to the existing function rather than
  changing what `useToast()` returns, so none of the ~10 existing
  `const toast = useToast(); toast({...})` call sites needed touching.

**Retrofitted:** `SessionLog`, `TagManager`, `BudgetManager` (budget
delete only — removing a tag *from* a budget stays instant, it's an
unassignment, not a delete), `DeadlinesView`, `RemindersView` (both the
"due now" and "upcoming" delete paths, which previously had separately
duplicated delete logic — now share one handler in the parent),
`TasksWidget`, and Settings' Reset Data section. Status-change actions
(mark deadline done, dismiss a reminder, toggle a task complete) were
deliberately left alone — those aren't deletes.

Reset Data specifically doesn't reuse `useUndoableDelete` directly — that
hook's shape (`onHide`/`onRestore` for one item by id) doesn't fit a
bulk category wipe with nothing to visually hide (Settings doesn't
render the sessions/tags/etc. it's about to clear). Same delay+toast+undo
mechanics, hand-written inline in `ResetSection` instead.

Verified: `npm run build` clean, grepped for any remaining
un-retrofitted direct delete call across every component — none found.
**Not verified this session:** no browser here — the actual undo
interaction (tap delete, see the toast, tap Undo before it closes, item
reappears) needs a real click-through, same as everything else built in
this sandbox.

## Date/time input mobile overflow fix

Every paired date/time field in the app (Start+End in
`ManualEntryForm.jsx`/`SessionEditModal.jsx`, Due-date+Hours in
`DeadlinesView.jsx`/`RemindersView.jsx`, Remind-at+Repeat in
`RemindersView.jsx`) was overflowing/clipping on narrow phones. Root
cause: native `date`/`datetime-local` inputs render several fixed-width
internal segments (month/day/year, hour/minute, AM/PM, the calendar-icon
button) that don't compress — two of them side-by-side in a flex row
simply don't have room on a ~360-390px phone. `color-scheme` was already
set correctly (so the native picker *popup* itself was already themed
right), the bug was purely the closed-state field's layout.

Fix: `width: 100%` on `.fd-manual-form__row input`/`select` (they had no
explicit width before, relying on browser intrinsic sizing), plus a new
`.fd-manual-form__row--dates` modifier class (added to the JSX of each
of those specific rows, not applied blanket to
`.fd-manual-form__row`) that stacks the pair vertically on screens
≤480px instead of forcing them side-by-side. Scoped to a modifier rather
than the base row class so short-field rows elsewhere (Tag, Note, etc.)
keep their normal wrapping behavior.

**Worth knowing for anyone extending date/time UI further:** this
codebase already solved the equivalent problem for `<select>` properly —
`Dropdown.jsx` is a fully custom-built replacement (portaled option
list, positioned/flipped to avoid clipping, styled to match the rest of
the app) rather than a CSS patch on the native element. Native
`date`/`datetime-local` inputs don't have an equivalent custom
replacement here yet — this fix keeps the native browser picker (now
just correctly *sized*), it doesn't rebuild it. If pixel-perfect
cross-device consistency for the picker *popup* itself (not just the
closed field) is ever wanted, a custom calendar/time-select component
following the same pattern as `Dropdown.jsx` would be the natural next
step — flagged, not built, this session.

## Real bug: cron endpoint was unreachable — Express middleware ordering

Live symptom: the external cron trigger (`/api/cron/tick`) returned
`401 {"error":"not signed in"}` on every request, even with the correct
`CRON_SECRET`. Root cause had nothing to do with the secret, or with a
stale deploy (there's only ever been one backend-affecting commit — this
was live from day one and never noticed until the cron trigger was
actually wired up).

**The actual bug:** `app.use("/api", requireAuth, someRouter)` mounts
`requireAuth` at the `/api` *prefix*, not scoped to `someRouter`'s own
paths. Express runs middleware in registration order and doesn't peek
ahead to check whether a later-mounted router would've matched — it just
runs each `app.use()` chain in sequence for anything matching the
prefix. `cronRouter` was registered *after* eight `requireAuth`-gated
routers (`app.use("/api", requireAuth, tagsRouter)` etc.), so the very
first one of those unconditionally intercepted **every** unauthenticated
`/api/*` request — including `/api/cron/tick` — and returned 401 before
`cronRouter` ever got a turn. The code's own comment ("Not
session-protected...") shows the *intent* was always right; only the
registration order was backwards.

**Fix:** moved `app.use("/api", cronRouter)` to immediately after
`authRouter` (the only other unauthenticated router), before any of the
`requireAuth`-gated ones. Order in `index.js` now is: health check →
`authRouter` (unauthenticated) → `cronRouter` (unauthenticated, its own
secret check) → everything else (`requireAuth`-gated).

**General lesson for this codebase going forward:** any future route
meant to be reachable without a session (a webhook, another external
trigger, a public status page, etc.) needs the same treatment — register
it *before* the `requireAuth` block, not after, regardless of how far
down the list feels logical by topic. Grouping by "requires auth or
not," not by feature area, is what actually matters for correctness
here.


## Session 7 — deadline countdown + live tag-linked hours

Two additions to the Deadline Planner, both requested together since
they're related: a real countdown, and having the hours-worked number
actually move while you're mid-session, not just after you stop the
timer.

**Optional due time.** `deadlines.due_time` (nullable `TIME`) added via
the same idempotent `ALTER TABLE ADD COLUMN IF NOT EXISTS` pattern
already used for `last_notified_status` — no separate migration file,
consistent with how this project has always evolved the schema in
`db.js`. `routes/deadlines.js`'s PATCH handler treats it like `tag_id`
(a `hasOwnProperty` check + `CASE WHEN`, not `COALESCE`), since a request
needs to be able to explicitly clear a due time back to "just a date" by
sending `due_time: null` — `COALESCE` would silently ignore that and
keep the old value. `computeDeadlineProgress` (`analytics.js`) derives a
new `dueAt` (exact `Date`) per deadline: `due_time` present → that exact
moment on `due_date`; absent → end-of-day, so a deadline with no time set
behaves exactly like it did before this feature existed (not "overdue"
until the day has actually fully passed). The pre-existing `daysLeft`
(whole-day granularity, used for the Ahead/On Track/Tight/Behind pace
read) is deliberately untouched — `dueAt` is only for the new countdown
display, not for feasibility math, so this doesn't change how any
existing deadline was already being judged.

**Live countdown.** `DeadlinesView.jsx` has its own 1-second ticker
(`useLiveNow`) feeding a small `Countdown` component that formats
`dueAt - now` into `Nd hh:mm:ss` (`formatCountdown` in `format.js`). One
shared interval for the whole list, not one per card.

**Live hours while a timer runs.** This is the part worth understanding
before touching it again: `DeadlinesView` polls `GET /sessions/running`
itself (`useRunningSession`, every 15s + on `visibilitychange`) rather
than trying to read `TimerPanel`'s local `running` state. That's a
deliberate choice, not an oversight — `TimerPanel` only exists while the
Today tab is mounted (the tab switcher in `App.jsx` conditionally renders
exactly one tab at a time), so a session could easily be running while
someone's sitting on the Deadlines tab with `TimerPanel` nowhere in the
tree. Polling from `DeadlinesView` directly means the live number works
regardless of which tab started the timer or which tab is open now.

For a deadline with a linked tag, if the currently-running session's
`tag_id` matches, the elapsed time since `started_at` is added on top of
`d.completedHours` (which only reflects sessions already stopped and
saved — see the original `analytics.js` comment on why running sessions
aren't in `history` at all) purely for that render — `completedHours`,
`remainingHours`, and the progress bar's `pct` are all recomputed
locally in the card from that live total. **Nothing is written back
anywhere from this** — it's a display-only projection that self-corrects
the moment the real session is stopped and `onDataChanged`/`loadAll`
refetches actual history. A small pulsing dot (`.fd-countdown__live-dot`)
next to the countdown is the only UI cue that a number is currently
"live" vs. a stable saved value — worth keeping if this is touched again,
since without it there's no way to tell the two apart at a glance.

**Known rough edge, not fixed this session:** the progress bar's
`motion.div` re-runs its `0.6s` width transition on every 1-second tick
while a matching session is running (since `pct` changes slightly each
second). It reads as smooth continuous motion in practice, not as
visibly restarting, but if a future pass wants it perfectly smooth, the
real fix is a CSS-driven fill (`transition: width 1s linear` with no
framer-motion `animate` re-trigger) rather than tuning the current
approach further.

## Session 8 — pagination on Recent Sessions

`GET /api/sessions` was "give me up to `limit` sessions, newest first,"
with no way to reach anything past that. Added `offset` and changed the
response shape from a bare array to `{ sessions, total }` — `total` is a
`COUNT(*)` over the same `WHERE user_id = $1 AND ended_at IS NOT NULL`
run alongside the page query (`Promise.all`, one round trip), so the
frontend can render "Page X of Y" and disable Next without a second
request. This is the only response-shape change in the app's REST API
so far; the only caller was `listRecentSessions` in `api.js`, updated in
the same commit, so nothing else broke.

**Why SessionLog now fetches its own data instead of getting a prop.**
Before this, `App.jsx`'s `loadAll()` fetched 50 sessions up front as part
of its one big `Promise.all`, stored in `recentSessions` state, and
`SessionLog` just rendered whatever slice of that it was handed — fine
for a flat list, not workable for real pagination (you can't "go to page
6" of a list that was only ever fetched 50-deep). `SessionLog` now calls
`listRecentSessions(10, offset)` itself, owns its own `page`/`total`
state, and re-fetches on page change. `loadAll()` no longer touches the
raw session list at all — it still fetches `/sessions/history` (5000-cap,
used for analytics: streaks, tag breakdowns, deadline pace, etc.), which
is a genuinely different endpoint/purpose and was correctly left alone.

**The one thing SessionLog can't know by itself: a new session showing
up.** Starting/stopping the timer and the manual-entry form both live as
separate components on the same tab, not inside `SessionLog` — so
`App.jsx` still needs to tell it "something new landed." That's the
`sessionsVersion` counter: bumped in `handleSessionCompleted` and
`handleSessionCreated`, passed down as a prop, and `SessionLog` resets to
page 1 and re-fetches whenever it changes (same "land on page 1 to see
the new thing" behavior most apps default to). Edits and deletes don't
need this — both are triggered from *inside* `SessionLog` itself (the
edit modal, the delete button), so they just call `load(page)` directly
after committing, no cross-component signal required.

**Why `history` (the analytics copy) still gets patched locally on
delete, in `App.jsx`.** `handleSessionDeleted` used to strip the deleted
session out of both `recentSessions` and `history`. `recentSessions` is
gone now (see above), but `history` still needs that same optimistic
local removal — it's a separate fetch from a separate endpoint
(`/sessions/history`), and without patching it directly, today's total /
streak / deadline progress would all show stale numbers for anything
derived from the deleted session until the next unrelated `loadAll()`
happened to run.

**Page-boundary edge case handled:** deleting the only item on a page
past page 1 (or the last remaining item overall) recomputes the new last
page from `total - 1` and lands there instead of leaving the view on a
now-empty page with nothing but a Prev button to escape with.

**Not extended to Reminders/Tasks this session.** Both are naturally
bounded lists (open tasks, active/upcoming reminders) that don't grow
into the hundreds the way session history does, so they were left as
plain unpaginated lists — flagged here in case that assumption stops
holding and one of them needs the same treatment later.

### Follow-up: skip the recount on plain page turns

Caught right after the pagination above shipped: `GET /api/sessions` ran
a `COUNT(*)` on *every* request, including a plain Prev/Next click where
the total can't possibly have changed — pure wasted work, worse the more
sessions someone has.

Fixed with a `count=0|1` query param (default `1`, so nothing calling
the old shape breaks): `count=0` skips the COUNT query server-side and
returns `total: null`, which the frontend reads as "unchanged, keep what
you already have" rather than something to act on. `SessionLog`'s
`load(pageNum, { withTotal })` defaults to `true`, and only plain
Prev/Next (`goToPage`) and post-edit refetches pass `withTotal: false` —
initial load and post-delete refetches still pass `true`, since those
are exactly the two moments the total can genuinely change (a session
was added or removed).

## Session 9 — inline editing everywhere + custom date/time pickers

Budgets, Deadlines, and Reminders could be created and deleted but not
edited from the UI, even though Budgets' and Deadlines' PATCH endpoints
already existed server-side (Reminders' didn't — added
`PATCH /reminders/:id` in `routes/reminders.js` this session, matching
the same `hasOwnProperty` + `CASE WHEN` pattern already used for
`tag_id`/`due_time` elsewhere, so a field can be explicitly cleared to
`null` and not just left alone by `COALESCE`).

**Inline, not modal.** Each row/card gets a pencil (✎) that expands an
edit form directly inside the row (`editingId` state + `AnimatePresence`
height animation) — the same pattern the create ("+ New") forms already
used, rather than introducing a second interaction pattern. `BudgetEditForm`,
`DeadlineEditForm`, and `ReminderEditForm` live alongside their manager
components. Sessions followed the same path a session later (see below).

**`DateTimeField.jsx` — custom Date/Time/DateTime pickers.** Native
`<input type="date/time/datetime-local">` renders whatever the OS/browser
provides, which looked inconsistent with the rest of the app's custom
`Dropdown` (itself already a from-scratch `<select>` replacement, for the
same reason). `DatePicker`, `TimePicker`, and `DateTimePicker` are portal-
positioned popovers built the same way `Dropdown` positions its option
list — and deliberately keep the **exact same value/onChange contract**
as the native inputs they replace (`"YYYY-MM-DD"`, `"HH:MM"` 24h,
`"YYYY-MM-DDTHH:MM"`), so every call site just swapped the tag with no
change to submit logic. `TimeColumns` (hour/minute/AM-PM scroll lists) is
shared between `TimePicker` and `DateTimePicker`'s combined popover.
Swapped in everywhere a date/time input existed: `ManualEntryForm`,
`SessionEditModal`, `DeadlinesView`, `RemindersView`.

## Session 10 — Session edit moved from modal to inline

Follow-up to Session 9: Sessions were still edited via a popup modal
(`SessionEditModal`'s `fd-modal-overlay`) while everything else had just
moved to inline expand. `SessionEditModal` was rewritten to render as a
plain `motion.form` (no overlay wrapper) with `onCancel`/`onSaved` props
instead of `onClose`; `SessionLog` wraps each row in `.fd-log-row-wrap`
and toggles the form via the same `editingId` pattern as the other three.
**Watch this if touching the row divider styling again:** the
`border-bottom`/`:last-child` rule had to move from `.fd-log-row` to
`.fd-log-row-wrap` — with the edit form as a sibling inside the wrap, the
row itself is no longer reliably the actual last child when a form is
open, which silently ate every row's divider before it was caught.

## Session 11 — three real bugs (not just polish)

All three reported by actual use, not found by re-reading code:

**Service worker served a stale app shell.** `public/sw.js` was
cache-first for *every* same-origin GET, including the page shell itself
— fine for hashed `/assets/*.js` (a new deploy = a new filename, so
cache-first there is always safe), actively wrong for `/` and any
navigation, since it meant a stale cached shell (pointing at an old JS
bundle) could keep getting served indefinitely, including right after
landing back from a Google OAuth redirect — the exact moment freshness
matters most. Fixed: navigation requests (`request.mode === "navigate"`)
now go network-first, falling back to cache only on an actual network
failure. Cache name bumped to `v2` so any already-installed worker drops
its stale shell entries on next activation rather than serving them
forever under the old key.

**Google Calendar connect silently dropped you on the wrong tab.**
`routes/googleAuth.js`'s OAuth callback redirected back to `/?googleAuth=
connected` with no tab info, so `App.jsx`'s initial-tab logic (reads
`?tab=` once at mount) always defaulted to "Today" — a successful connect
looked like nothing happened, since the confirmation lives in Settings
and that's not where you landed. Fixed by hardcoding `&tab=settings` onto
that one redirect (safe to hardcode, not round-trip: Connect/Disconnect
only ever appears in Settings, there's no other page this flow can start
from).

**Requests looked slow "most of the time."** This is Render's free tier
cold-start (spins down when idle, first request can take 20-50s to wake
it), colliding with `api.js`'s old 20s client timeout — the first attempt
routinely aborted right before the server would've actually answered,
and only a manual retry a moment later (server now warm) succeeded.
Raised the timeout to 45s and added one automatic retry in `apiFetch`:
always for a bare network failure (`TypeError`, the request never
reached the server), but for our own timeout (`AbortError`) **only on
GET/HEAD** — a POST/PATCH/DELETE that times out is left alone rather than
silently retried, since the server may have already received and acted
on it the first time, and retrying could double a write.

## Session 12 — focus-quality analytics, a combined risk card, Timer→Task linking

Three features aimed at the same brief: use data the app already has
more, and let its own features inform each other more.

**Focus-quality analytics.** Every session already carried an optional
Focused/Neutral/Distracted `quality` rating that nothing had ever
aggregated. `computeSummary` (`analytics.js`) now tracks it per-hour
(parallel to the existing per-hour *duration* tally — "when do I log the
most time" and "when do I actually focus best" are different questions)
and week-over-week (reusing the same `thisMonday`/`daysElapsedThisWeek`
fairness window as the existing `weekOverWeek` duration comparison, not
a second definition of "this week"). Surfaced as a new `FocusQualityCard`
on the Insights tab. `computeInsightOfTheDay()` picks the single most
notable thing across *all* of summary/budgets/deadlines (a prioritized
candidate list, evaluated top-down — overdue deadline first, generic
encouragement last) and renders as `InsightCard` on Today, so noticing a
trend doesn't require reading every chart yourself.

**Combined risk card.** `computeRiskDigest()` cross-matches budgets
behind pace (`pct < 0.7`) against deadlines at risk (tight/behind/
overdue) by shared tag — a tag behind on both fronts becomes one combined
line ("X is behind pace, and its Y budget is behind too") instead of two
separate, easy-to-miss-the-connection warnings. Renders as `RiskDigestCard`
on Today, and renders nothing at all when there's nothing to flag (no
hollow "all clear" card taking up space every day).

**Timer→Task linking.** New nullable `sessions.task_id` (`ALTER TABLE
... ADD COLUMN IF NOT EXISTS`, same idempotent pattern as every other
schema change in this project, `ON DELETE SET NULL` — deleting a task
shouldn't delete time already logged against it, just drop the
now-meaningless link). A session can now point at a specific open Task,
not just a Tag: Tag answers "what kind of work," Task answers "which
specific thing." Wired into `TimerPanel` (dropdown when idle, a "Mark
'{title}' done when I stop" checkbox — defaulted **on** — while running),
`ManualEntryForm`, and `SessionEditModal`. This closes the loop the other
direction from a Deadline's existing "add as task": that flow lets
finishing a Deadline complete a Task; this lets finishing a *session*
complete one too, instead of that being a second, easy-to-forget trip to
the Tasks widget. `GET /sessions` and `GET /sessions/running` both
`LEFT JOIN tasks` for `task_title` so the log/timer can show the link
without needing the full tasks array passed down everywhere.

## Session 13 — em dash cleanup

Removed the "—" character from every place a user actually sees it:
`FocusQualityCard.jsx`'s trend glyph/placeholder (swapped for "•" and
"n/a"), five auto-generated message strings in `computeInsightOfTheDay`/
`computeRiskDigest` (`analytics.js`, rewritten as separate sentences or
with a comma instead of a dash-joined clause), and the two rate-limit
error strings in `lib/rateLimit.js` ("too many attempts, please wait...").

**Deliberately left alone:** the character is still all over code
comments, `console.*` logs, and the handful of `throw new Error(...)`
startup-config messages in `db.js`/`index.js`/`lib/google.js`/`lib/push.js`
— none of those render inside the running app; they're either developer
documentation or a one-time message printed to the server's own console
before it even finishes booting. If a future pass wants those gone too,
they're easy to find: `grep -rn "—" backend frontend/src` (excluding
`node_modules`) turns up every remaining instance, comment or not.

## Session 14 — proactive "start session?" nudge

Follow-up to Session 12's hourly tag suggestion, which only ever
quietly pre-selected the Timer's tag dropdown — easy to miss, and not
actually "proactive" the way it was originally pitched.

**`computeHourlyTagSuggestions` now tracks `count`** (how many past
sessions contributed to that hour's best tag), not just `seconds`. This
is what lets a consumer tell "this is a real pattern" apart from "one
session happened to land in this hour once" — same `>= 3` bar already
used elsewhere (`mostSustainedTag`, `bestFocusHour`), reused rather than
inventing a new threshold.

**`TimerPanel` now shows an actual card, not just a pre-filled dropdown**,
once that count clears `MIN_NUDGE_SESSIONS` (3): "You usually work on X
around this time," with a **Start now** button that starts the timer
with that tag in one tap (`handleStart` takes an optional tag-id
override for this — the main Start button still calls it with no
override, using whatever's in the dropdown). Below that bar, the old
quiet pre-fill-plus-caption behavior is untouched, so a thin/early
history doesn't get an assertive card with too little evidence behind it.

**Dismiss is scoped to "this hour, today," not forever.** `localStorage`
stores a single `"YYYY-M-D-H"` key on dismiss; the card re-checks that
key against the *current* hour-bucket on every mount, so dismissing it
at 2pm today doesn't suppress it at 2pm tomorrow — same hour, different
day, fresh chance. No backend involved; this is deliberately a
device-local, low-stakes preference, same reasoning as `useNotifications`'
localStorage log.

## Session 15 — in-app Weekly Review

The Sunday-evening digest (`checkWeeklyDigest`, `routes/cron.js`) only
ever existed as a push notification — "X hours this week, best day was
Y" — and only if push was configured and permission granted. This adds
the same "how was this week" answer as a real panel on the Insights tab,
always there rather than a one-shot notification you either saw or
missed.

**`computeWeeklyReview({ sessions, deadlinesProgress, reminders })`**
(new export in `analytics.js`) is deliberately its own self-contained
function, not folded into `computeSummary`. It reuses the same
Monday-start week walk and `qualityRate` helper already in the module,
but takes deadlines/reminders as input for the "coming up" section —
`computeSummary`'s signature (sessions + `restDayOfWeek` only) didn't
need to grow just to answer a question only this one card asks. Wired
in `App.jsx` as its own `useMemo`, alongside (not merged into) the
existing `insightOfTheDay`/`riskDigest` memos.

**Content:** total hours logged this week so far vs. the same point
last week (percentage delta, same fairness convention as the existing
`weekOverWeek` — equal day-count spans, not a partial week against a
full one), best day, top tag, this week's focus-rate, and up to 5 each
of upcoming deadlines/reminders due in the next 7 days. Renders a plain
"no sessions yet" / "nothing due" empty state rather than an intimidating
wall of zeros when either half has nothing to show.

## Session 16 — daily focus goal + configurable digest timing

Two independent Settings additions, both new nullable/defaulted columns
on the per-user `settings` row (same `ALTER TABLE ... ADD COLUMN IF NOT
EXISTS` pattern as every other schema change in this project).

**`daily_focus_goal_seconds`** (nullable INTEGER, NULL = off). A single
unscoped "aim for N hours today" number, deliberately separate from
weekly Budgets (which are tag-scoped and week-long, a different
question). Surfaced on `HeroCard.jsx` as a thin progress bar under
today's total, switching to green + a "Goal met" status pill once
`todaySeconds` clears it — same tone system already used for streak/
budget status elsewhere, not a new color vocabulary. NULL vs. 0 matters
here: NULL means the feature's off (no bar rendered at all), 0 would be
a real, already-met goal — `routes/settings.js`'s validator only
rejects genuinely invalid input, not falsy values, to keep that
distinction intact. `SettingsView.jsx`'s `DailyGoalRow` buffers the
hours input in local state and commits on blur (not every keystroke),
the same reasoning any free-typed numeric field needs — everything else
in Settings is a toggle/dropdown that can commit immediately without
that concern.

**`weekly_digest_day_of_week`/`weekly_digest_hour`** (defaults: Sunday,
19 — the old hardcoded behavior, so nobody's existing digest silently
moved). `routes/cron.js`'s `checkWeeklyDigest` now reads both from
`settings` instead of literal `0`/`19`. The per-week dedupe
(`last_weekly_digest_week`) is untouched — it still fires at most once
per calendar week regardless of which day/hour is configured. UI lives
right under the existing "Weekly digest" toggle in Settings (only shown
while that automation's actually on), two `Dropdown`s (day, hour) rather
than a new picker — a weekday + hour-of-day is exactly what `Dropdown`
already handles well, no need for `DateTimeField`'s calendar/time-wheel
machinery here.

## Session 17 — "This week" disagreed with itself across tabs

Real bug, caught by comparing two screenshots side by side: the Today
tab's "This week" stat (`StatsStrip`/`HeroCard`, both reading
`summary.weekSeconds`) and the Insights tab's Weekly Review total
disagreed by several hours at the same moment, for the same account.

**Root cause:** `computeSummary`'s `weekSeconds` was a trailing 7-day
*rolling* window (today back through 6 days ago) — a leftover from
before this app had a "weeks start Monday" convention at all. Every
other weekly figure added since (`weekOverWeek`, `computeBudgetProgress`,
`computeWeeklyTotals`, and Session 15's `computeWeeklyReview`) uses a
Monday-start calendar week instead. The two only agree on Mondays; by
Sunday, the rolling window could include up to 6 days from the
*previous* calendar week that none of the Monday-start figures would
ever count — which is exactly the gap in the screenshots (a Thursday,
partway through a Monday-start week that had barely gotten going, vs. a
rolling window still carrying most of last week).

**Fix:** `weekSeconds` now uses the same `mondayOf(now)` cutoff as
everything else, computed once at the top of `computeSummary` as
`thisWeekStart` and reused for `weekOverWeek`'s calculation too (which
previously had its own separate `mondayOf(now)` call a few dozen lines
later in the same function — consolidated into one, both to fix this
and so there's only one definition of "this week" to keep in sync
going forward). Nothing downstream of `weekSeconds` needed to change —
`HeroCard` and `StatsStrip` just read whatever `summary.weekSeconds` is,
same as before.

## Session 18 — running-session notification: "Untitled session" + no timer

Two real bugs in the persistent "Session running" notification, both
present since it first shipped.

**"Untitled session" even with a tag set.** `showRunningSessionNotification`
(`push.js`) decides the body text from `session.tag_name` — but
`POST /sessions/start`, `POST /sessions/:id/stop`, `POST /sessions`
(manual), and `PATCH /sessions/:id` all used a plain
`INSERT/UPDATE ... RETURNING *`, which can only return columns from
`sessions` itself. `tag_name` was never actually on the object handed
back from any of them — only the list endpoints (`GET /sessions`,
`GET /sessions/history`) ever joined against `tags` at all, and none of
those are what feeds the notification. It showed "Untitled session"
unconditionally, regardless of what tag was picked.

**Fix:** wrapped each of those four queries' INSERT/UPDATE in a
data-modifying CTE, then SELECT + LEFT JOIN tags (and tasks, for
`task_title`) off of it — one round trip, same as a bare `RETURNING *`,
now with the joined columns actually present. `GET /sessions/running`
got the same tags join added directly (it's a plain SELECT, no CTE
needed there).

**No live timer on the notification.** The "1 min" shown next to the
notification's title is the browser's own "posted X ago" indicator —
anchored to whenever `showNotification` was actually called, not to the
session's real `started_at`. Every time it got re-shown (tab refocus,
page reload while a session was already running) that indicator
effectively reset instead of reflecting true elapsed time. Fixed by
passing `timestamp: new Date(session.started_at).getTime()` — the
Notification API's own field for exactly this ("the time this
notification is *about*, not when it was posted"), so the OS renders and
keeps ticking up an accurate relative time on its own. No polling/
interval needed on our side to keep it live.


## Session 19 — four local-logic features (no backend changes)

All client-side, computed in `analytics.js` from data already in
memory — same "cheap, explainable stats over a black box" philosophy
as the rest of this file. No schema changes, no new endpoints.

**Consistency score** (`computeConsistencyScore`). Population stddev
of daily totals over the trailing 14 days (zero-filled), scored as
`100 * (1 - min(1, stddev/mean))` — a coefficient-of-variation read.
Answers "how steady," a different question from the existing
average/streak stats, which only answer "how much"/"how long." Needs
>=5 of the 14 days active before trusting a score — same
don't-manufacture-a-pattern bar as `mostSustainedTag`/
`computeHourlyTagSuggestions`, just tuned for a 14-day window instead
of a session count. New `ConsistencyCard.jsx` on Insights, same panel
style as `FocusQualityCard`.

**Context-switch cost** (`computeContextSwitchCost`). Buckets days by
tag-change count (>=5 switches = "high," else "low"), compares average
session length between buckets. Surfaces only once each bucket has
>=3 days and the gap is >=15% relative — folded into
`computeInsightOfTheDay` as a new low-priority candidate rather than
its own card, since it's a single observational sentence like the
existing quality/streak ones, not a chart.

**Goal projection** (`computeGoalProjection`). Naive same-pace
extrapolation: today's total divided by the fraction of the day
elapsed, projected to midnight. Deliberately not session-pattern-aware
— a number a person can sanity-check beats a cleverer model they'd
have to trust blindly. Gated in `App.jsx` to the evening (>=6pm) and
to >=25% of the day elapsed, so an 8am projection off one early
session can't swing wildly. Renders as a line under `HeroCard`'s
existing goal bar, on-pace in green / short in rust.

**Start-time anomaly** (`computeStartTimeAnomaly`). Mean/stddev of the
last 30 days' first-session start time (minutes since local midnight,
excluding today); flags when today's first session is >2 stddevs
later than that baseline. Needs >=7 baseline days and a nonzero
stddev. Quiet single line under `HeroCard`'s top row, only when it
fires — no card, no dismiss state, since it's meant to be a passive
signal, not another action item.

**Not done:** the other ideas from the same brainstorm (streaks with
recovery grace, voice/quick-add, session templates, comparative
insights, shareable weekly review image, tag archiving, multi-device
running-session conflict, recurring deadlines/tasks) — feature-level,
not local-logic, held back per this session's scope.

## Session 20 — consistency score bug fix

Reported: consistency showing 0 despite a real 9-day streak. Two real
bugs, both in `computeConsistencyScore` from the previous session:

**Today counted as a zero-day.** The 14-day window started at `i=0`
(today), so checking the app before logging anything yet today
counted it as a skipped day — comparing a still-in-progress day
against finished ones, the exact mistake Session 2's Trend chart
average line was deliberately built to avoid. Fixed: window now runs
`i=1..14` (yesterday back 14 completed days), same convention as that
chart.

**Hard floor at 0.** The score formula, `100 * (1 - min(1,
stddev/mean))`, floored identically at 0 for *any* history with
stddev >= mean — a barely-uneven week and a wildly spiky one were
indistinguishable, both showing 0. Replaced with `100 / (1 +
stddev/mean)`, which decays smoothly instead of clamping, so the
score stays informative past that point instead of going flat.

## Session 21 — audit pass: consistency score didn't respect account age

Asked to re-check that everything reads correctly relative to when an
account actually started, not just to today. Went through the four
Session 19 functions again with that lens.

**Real bug found, in `computeConsistencyScore`.** The 14-day window
was fixed-length regardless of account age — a 9-day-old account
still zero-filled the 5 days *before it existed* into the variance
calc, on top of Session 20's already-fixed "today" and floor bugs.
This is exactly the trap `computeAvgDailyFocusSeconds`'s `windowStart`
clamp and the Trend chart's average-line fix (Session 2) both already
exist to avoid — missed applying the same guard when this was built.

Fixed: window now clamps to `min(14, days since first-ever session)`,
same pattern as those two. A 9-day-old account gets a 9-day window,
not a 14-day one with 5 phantom zero days baked in. `windowDays` in
the returned object reflects the actual window used, and
`ConsistencyCard.jsx` already read that field dynamically, so no
frontend change was needed — the card just displays correctly now
that the number behind it is right. Verified against the reported
9-day case: same input that scored 0 before Session 20+21's fixes now
scores 75.

**Checked and clean:** `computeContextSwitchCost` (no zero-fill, only
counts days with real sessions), `computeGoalProjection` (no lookback
window at all), `computeStartTimeAnomaly` (baseline built from actual
first-session days only, never zero-filled — a new account just has
fewer baseline days, which the existing `>=7` minimum already
handles). None of the three needed a change.

## Backlog — feature ideas not yet built

From the original brainstorm (see Session 19's local-logic pass for
the four items that *did* get built). These are still open, feature-
level rather than local-logic, un-scoped:

- **Focus streaks with recovery grace** — one protected miss per week
  without breaking the streak.
- **Quick-start via free text** — skip the tag dropdown, type/say what
  you're working on, auto-match or create the tag.
- **Session templates** — save a tag + duration + task combo as a
  one-tap preset.
- **Comparative insight callouts** — "you focus 23% more on Tuesdays
  than average" phrasing, not just raw charts.
- **Export Weekly Review as an image** — canvas-to-PNG share button on
  the existing card.
- **Tag archiving** — hide unused tags from pickers without deleting
  history tied to them.
- **Multi-device running-session conflict handling** — warn instead of
  silently creating a second running session from another device.
- **Recurring deadlines/tasks** — a "repeats weekly" flag, currently
  everything is one-shot.

## Session 22 — comparative insights + multi-device conflict handling

Two backlog items, one local-logic (client-side only) and one that
touched both ends.

### Comparative insight callouts

New `computeComparativeInsights()` in `analytics.js`, same family as the
Session 19 local-logic functions: weekday deviation callouts like "You
focus 23% more on Tuesdays than your daily average," rendered on
Insights via a new `ComparativeInsightsCard.jsx`.

Zero-fills an 8-week (56-day) window clamped to account age (same trap
`computeConsistencyScore`'s `windowDays` clamp already exists to avoid —
a young account shouldn't have days before it existed dragging weekday
averages around), excludes in-progress today, and gates on the same two
bars the rest of the file uses: ≥3 occurrences of a given weekday before
trusting its average (the `mostSustainedTag`/`computeHourlyTagSuggestions`
bar), and ≥15% relative deviation from the overall window average before
it's worth a sentence (the same threshold `computeContextSwitchCost`
uses). Returns up to 3 candidates, largest deviation first, so one very
lopsided week doesn't produce a wall of near-duplicate lines.

Deliberately doesn't tone "less" as a warning (unlike `RiskDigestCard`'s
rust/danger styling) — a lighter Friday or a quiet weekend isn't
something wrong, just an observation, so both directions get the same
neutral card styling aside from the ▲/▼ icon.

Wired into `computeSummary`'s return (`comparativeInsights`) rather than
computed separately in `App.jsx`, consistent with how `consistency` and
`contextSwitchCost` are already threaded through.

### Multi-device running-session conflict handling

The one-running-session-per-user rule was already correctly enforced at
the DB level (`idx_sessions_one_running_per_user`, a partial unique
index) — that part was never actually broken. The gaps were in how a
conflict got surfaced:

**Race condition surfaced as a generic 500.** `POST /sessions/start`'s
existing pre-check (`SELECT ... WHERE ended_at IS NULL`) has an
unavoidable window: two devices starting within milliseconds of each
other can both pass that check before either INSERT commits. The unique
index correctly rejects the loser's INSERT — but that unique-violation
was falling into the route's generic catch block and returning a bare
"failed to start session" 500, indistinguishable from a real server
error, instead of the same conflict response the common (non-race) case
already got. Fixed by catching Postgres error code `23505` on that
specific constraint name and returning the same 409 shape as the
pre-check path.

**409s carried no information about what was actually running.** Both
the pre-check and the newly-caught race case now call a shared
`fetchRunningSessionRow()` helper (also what `GET /sessions/running`
uses now, replacing its own inline copy of the same query) and include
the full joined session — tag, task, started_at — in the 409 body's
`running` field, not just an error string.

**Frontend showed that error string and nothing else.** `api.js`'s
`attemptFetch` now attaches `.status` and `.body` to thrown Errors (it
previously only kept `.message`, discarding the rest of the JSON body) —
that's what lets `err.body.running` reach the UI at all.
`TimerPanel.jsx` catches a 409 specifically and shows an explicit
warning banner — "Already running on another device: `<tag>`, started
`<duration>` ago" — with a "Switch to it here" action (adopts the
session object already in hand, no extra round trip) or a dismiss. This
is the actual "warn instead of silently creating a second session" ask
from the backlog line — the old behavior technically already prevented
the second session, it just failed unhelpfully when it did.

**Stale-tab gap.** The existing recovery mechanisms (initial load,
`visibilitychange`, service-worker message) all depend on something
happening — the tab getting backgrounded and refocused, or this device
itself attempting a start/stop. A tab left open and focused the entire
time never had a reason to re-check. Added a 60-second `setInterval`
calling the same `refreshRunning()` used everywhere else, so a session
started or stopped on another device is picked up within a minute even
if this tab never loses focus. Deliberately just a poll, not a
websocket — a once-a-minute GET is cheap enough that the added
complexity wouldn't buy much here.

**Not done:** device identity/naming (the banner says "another device,"
not which one — there's no session/device table to name it from, and
adding one felt like overkill for what this is actually solving). Also
didn't touch the manual-entry (`POST /sessions`) or PATCH paths — the
partial unique index only applies where `ended_at IS NULL`, so backfill
entries (which always have both timestamps) were never part of this
race to begin with.

## Session 23 — comparative insights empty-state message

Reported: 9-day streak, Comparative Insights card showing nothing.
Checked the account-age clamping specifically (the exact class of bug
Session 20/21 fixed in `computeConsistencyScore`) — that part's correct;
verified with synthetic data that the window does read from the
account's actual first session and does fire once there's enough of it
(tested a 20-day series with an exaggerated Tuesday pattern, correctly
surfaced "111% more on Tuesdays").

Not a bug: the `>=3 occurrences per weekday` bar (see Session 22) can't
mathematically clear for *any* weekday before day 15 of an account's
history — occurrences of a single weekday land 7 days apart, so the 3rd
one is day 15 at the earliest, regardless of streak length or how
complete the logging is. A 9-day-old account, even a perfect daily
streak, is going to see this empty no matter what.

Kept the 3-occurrence bar as-is (per explicit choice, not an oversight —
lowering it to 2 was considered and declined) and instead fixed the
empty-state copy in `ComparativeInsightsCard.jsx` to say the actual
number ("minimum of 15 days of history") rather than the previous vague
"keep logging for a few weeks," plus a matching note in
`computeComparativeInsights`'s comment block in `analytics.js` — the
"why is this empty despite a real streak" question is exactly the one
worth answering inline, not just being accurate-but-unhelpful about.

## Session 24 — em-dash cleanup, shorter empty-state copy

Two follow-ups from feedback on Session 23's empty-state message:

**Message was too long.** Cut `ComparativeInsightsCard`'s empty state
from a two-sentence, parenthetical-laden explanation down to one short
line ("Needs 3 occurrences of a weekday to trust a pattern, about 15
days minimum.") that still answers the actual question without
over-explaining it.

**Global em-dash removal**, same convention already applied to the
Ledger codebase in an earlier project. Ran a mechanical `\s*—\s*` ->
`" - "` substitution across every `.js`/`.jsx` file in `frontend/src`
and `backend/src`/`backend/scripts` (211 occurrences across 46 files),
then caught the ones the first pass missed because they live outside
`src/`: `frontend/public/sw.js` (6 more) and `frontend/src/App.css` (19,
CSS comments). Re-ran `node --check` on every backend file and
`vite build` on the frontend after — both clean.

Two real (not just cosmetic) catches in that sweep, both actually
user-visible rather than internal comments:
- `frontend/index.html`'s `<title>` tag — "FocusDial — Deep Work
  Journal" was showing in the browser tab exactly as seen in the report
  that flagged this whole thing.
- `frontend/public/manifest.webmanifest`'s `"name"` field — same string,
  shows in the OS app switcher/install prompt once the PWA is installed.

**Left alone, deliberately:** `README.md` and `HANDOVER.md` (379
combined occurrences) — these are internal docs, not anything the app
itself shows, and this file's own established style (see every session
above) leans on the em-dash heavily for exactly the kind of aside it's
good at. Revisit if that's wanted too, but it wasn't in scope of "my
app."



## Session 26 — real bug: Consistency and Deadline Planner disagreed on "average"

Reported: the Consistency card said "Averaging 3h 28m/day" while the
Deadline Planner said "Your real average: 4h 5m/day" — same account,
same moment, two different numbers for what reads as the same question.

**Root cause.** `computeConsistencyScore` and `computeAvgDailyFocusSeconds`
computed "average per day" two different ways. Consistency uses a
day-granular window that stops at *yesterday* — today is still in
progress, so it's excluded, same rule the Trend chart's average line and
`weekSeconds` already follow (Session 2, Session 17). `computeAvgDailyFocusSeconds`
instead measured from the *exact timestamp* of the earliest session
through the current moment: that both pulled today's still-accumulating
partial session into the total, and rounded the day-count with
`Math.round` on a continuously moving elapsed-time figure — so the
"days" denominator could land one higher or lower than Consistency's
purely depending on what time of day you happened to look. Same
disagreement shape as Session 17's `weekSeconds` bug, just for a
different figure that had never gotten the same fix.

**Fix.** Rewrote `computeAvgDailyFocusSeconds` to use the same
completed-days convention as `computeConsistencyScore` — window runs
from `min(30, days since first session)` back through yesterday,
excludes today entirely, day boundaries via `startOfLocalDay` rather
than raw timestamps. Verified directly: fed both functions the same
8-day dataset plus an in-progress "today" session, and confirmed they
now return the identical average (205.0 min/day over 8 days, both
sides) — previously they diverged in whichever direction the day-of-week
rounding happened to fall.

**Also fixed while in there:** the Deadline Planner's pace note always
said "over the last 30 days," even for an account nowhere near a month
old — cosmetically wrong the same way Session 23's Comparative Insights
empty-state text used to be. Added `computeAvgDailyFocusWindowDays`
(deliberately duplicates the window-size math rather than changing
`computeAvgDailyFocusSeconds`'s return shape, so no existing caller of
that function needed to change) and threaded it through
`computeSummary` → `App.jsx` → `DeadlinesView.jsx` so the note now says
the real number of days behind the average.

Verified: `npm run build` clean, and a standalone script confirmed the
two averages now agree exactly on identical input. **Not verified this
session:** no browser here, so the actual Consistency card and Deadline
Planner note weren't viewed side-by-side in the running app — worth
confirming visually the first time this runs somewhere with a browser.

## Session 27 — audited every date-windowed metric for the same bug class

Asked directly: does everything else follow the "today is still in
progress, don't average it in as if it were a finished day" rule Session
26 just re-established for `computeAvgDailyFocusSeconds`? Went through
every function in `analytics.js` that buckets or windows by calendar
day, one at a time, rather than assuming:

**Correctly excluding today already:** `computeConsistencyScore`,
`computeComparativeInsights` (both day-bucketed averages, stop at
yesterday), `computeStartTimeAnomaly` (today's own start time is what
gets compared, explicitly kept out of its own baseline), `computeGoalProjection`
(different job entirely — it's specifically projecting today's partial
total forward, not averaging it against other days).

**Correctly including today, by design (not a bug):** anything that's
an all-time running total or pattern rather than a "per completed day"
average — `computeHourlyTagSuggestions`, `qualityRate`/`qualityByDuration`,
the hourly/weekday/tag totals inside `computeSummary`, `computeWeeklyReview`
(explicitly a "this week so far" comparison, matches its own equivalent
partial slice of last week). None of these claim to represent a
completed day, so today's real, already-logged time belongs in them.

**Found a second real instance of the same bug:** `computeContextSwitchCost`
buckets sessions into calendar days and classifies each as "high
switch" or "low switch" to compare session length between the two — the
exact same per-day-bucketing shape as `computeConsistencyScore` and
`computeComparativeInsights` — but had no exclusion for today at all.
Confirmed with a reproduction, not just inspection: a single 20-minute
session logged so far today got counted as its own zero-switch "low
switch" day, sitting next to three real 3-hour low-switch days and
dragging that bucket's average down (`lowSwitchDayCount` 3→4,
`lowSwitchAvgSeconds` 10800s→8400s). Fixed by adding the same `now`
param and today-exclusion the other two already have; re-ran the same
reproduction after the fix and got the correct numbers back
(`lowSwitchDayCount` back to 3, average back to the true 10800s).

This is what feeds `computeInsightOfTheDay`'s context-switch callout, so
before this fix that specific insight could flicker in and out of
existence (or change its stated percentage) purely based on whether
you'd logged anything yet today — same failure shape as the original
Session 26 report, just surfacing somewhere else in the app instead of
between two visible numbers.

Verified: `node --check` clean, `npm run build` clean, both bugs
reproduced with a standalone script *before* the fix and confirmed
fixed *after* with the same script (not just eyeballing the diff).
**Not verified this session:** the actual `computeInsightOfTheDay`
context-switch card wasn't viewed in a browser — no environment for
that here.

## Session 28 — clickable heatmap cells (day detail modal)

Added: clicking any Consistency heatmap cell opens a modal with that
day's real date, its total (same number already backing the cell's
shade), and the list of sessions that touched it — tag, time range,
duration, quality dot if rated. Empty days show a plain "nothing
logged" state rather than doing nothing on click.

**Data plumbing:** `CalendarHeatmap` previously only got the
pre-aggregated `daily`/`streakDays`, no raw sessions to list. Threaded
`history` (already loaded in `App.jsx`) down through `InsightsView` as
a new prop rather than fetching anything new — the list is built
client-side from data already in memory.

**Cells are real `<button>`s now,** not `<div>`s — keyboard/screen
reader accessible, with a focus ring reset to match. `startOfLocalDay`
got `export`ed from `analytics.js` (was module-private) since the
day-boundary math needs to match the rest of the app's convention
exactly, not a hand-rolled duplicate that could quietly drift from it.
`QUALITY_LABEL` similarly got `export`ed out of `SessionLog.jsx` rather
than copy-pasting the three-entry map a second time.

**The one thing worth being deliberate about:** `history` (the
`/sessions/history` endpoint) doesn't carry `note` or `task_title` -
see that endpoint's own comment on why it's a leaner shape than the
Session Log's paginated fetch. So the day-detail modal shows tag, time,
duration, and quality, but not note or task - not an oversight, just
what's actually available without adding a second fetch for something
this secondary.

**A session crossing midnight shows up in both days it touches,** each
time flagged with which direction it crosses (`\u2190 started the day
before` / `continues past midnight \u2192`), and the day's total shown
above the list is still only that day's actual split portion - not the
session's full duration - so the modal can't visually contradict the
cell's own shading the way a naive "which day did this session start
on" filter would have. Verified directly: fed the same 23:45\u201300:15
session into the day-filter for both the day it started and the day it
ended, confirmed it appears in both lists with the correct
crossesBefore/crossesAfter flag on each side.

Verified: `npm run build` clean, filtering logic confirmed with a
standalone script (not just read through). **Not verified this
session:** no browser here to actually click a cell and see the modal
render - worth a manual check the first time this runs somewhere with
one.

## Session 29 — live totals while a timer is running

The gap flagged back when the Trend chart's average line came up: the
whole app - today's total, the current week's/month's trend bar, the
heatmap's today cell, streak, deadline pace - was frozen at whatever it
was before you hit Start, only refreshing once a session actually
stopped (`history` only ever refetched on session create/complete, see
`loadAll()`). TimerPanel's own running clock was the only thing that
ever moved live.

**Fix:** `TimerPanel` now reports its `running` session up to `App.jsx`
via a new `onRunningChange` callback (a `useEffect` watching `running`,
so every existing `setRunning` call site - start, stop, the visibility-
triggered poll - picks it up for free, no need to touch each one).
`App.jsx` builds a new `liveSessions` array: `history` plus, if a
session's currently running, a virtual entry for it with `ended_at`
set to the live clock (`nowTick`, already ticking every 60s for the
streak-risk/goal-projection checks - reused rather than adding a second
timer). `computeSummary`, `computeBudgetProgress`,
`computeDeadlineProgress`, and `computeWeeklyReview` all now take
`liveSessions` instead of raw `history`.

**Deliberately NOT threaded into:** the Session Log or the day-detail
modal's session list (still get raw `history`) - those are meant to
show actual completed records, same as they never showed an
in-progress session before this existed. Only the aggregate totals feel
live; the logs stay historical.

**Why this couldn't quietly break the completed-day averages Sessions
26/27 just finished auditing:** every one of those functions
(`computeConsistencyScore`, `computeAvgDailyFocusSeconds`,
`computeComparativeInsights`, `computeContextSwitchCost`) already
excludes today entirely by design - so a live virtual "today" entry has
nowhere to leak into them. Verified directly rather than trusting the
reasoning: fed the same history both with and without a live running
session into `computeConsistencyScore` and got the identical average
both times, while `computeSummary`'s `todaySeconds` correctly jumped by
the running session's elapsed time (1200s for a 20-minute-old session).

**One edge case worth documenting:** `nowTick` only ticks once a
minute, so it can occasionally be a stale timestamp from *before* a
session that was just started - naively that produces a negative
duration. Clamped with `Math.max(nowTick, startedAtMs)`; verified this
returns exactly 0 (not negative) for that case rather than assuming the
clamp was right.

**Known limitation, not fixed:** there's a small window when stopping a
session where `running` clears (virtual entry disappears) slightly
before `loadAll()`'s refetch lands the real completed session back into
`history` - today's total can briefly dip and recover within roughly a
second. Cosmetic, not a data bug (nothing is ever miscounted, just
briefly stale), and not worth the complexity of a "pending" overlay
for something this short.

Verified: `npm run build` clean, and the three properties above
(`todaySeconds` updates live, averages stay untouched, clamp holds)
confirmed with a standalone script, not just read through. **Not
verified this session:** no browser here to actually start a timer and
watch the Trend chart/heatmap move - worth confirming visually first
chance you get.

## Session 30 — fixed a real regression from Session 29's live totals

Reported precisely: start a timer with today at 45m, watch it climb to
53m, switch to Insights and back to Today, and it'd flash 45m again
before snapping back to 53m.

**Root cause.** `TodayView` (and everything inside it, including
`TimerPanel`) is conditionally rendered - `activeTab === "today" &&
<TodayView .../>` - so switching tabs away and back fully unmounts and
remounts `TimerPanel`, resetting its `running` state back to its
`useState(null)` initial value. The `onRunningChange` reporting added
in Session 29 was a `useEffect` watching `running`, which fired
immediately with that transient `null` - before `refreshRunning()`'s
async check on mount had a chance to confirm a session was actually
still going - telling `App.jsx` "nothing's running" for a beat. That
dropped the virtual live-session entry from `liveSessions`, so
`todaySeconds` genuinely dipped back to the historical (pre-timer)
total for a moment, exactly matching what was reported.

**Fix.** Replaced the watching effect with `reportRunning(value)`, a
small wrapper that does `setRunning` and `onRunningChange` together -
called explicitly at each of the six places `running` is set to a
value we're actually confident about (the mount/poll check resolving,
a successful start, adopting a conflict, a retag, a stop, the
away-trim update), and nowhere else. The raw `useState(null)`
initializer is deliberately left untouched, so it's structurally
impossible for that guess to reach `App.jsx` before the real check
resolves.

Verified: `npm run build` clean, and confirmed by reading through every
`setRunning` call site that each one that represents a real, known
answer now goes through `reportRunning`, and the only remaining bare
`setRunning` is the initial-state declaration itself. **Not verified
this session:** this is UI/component lifecycle behavior (mount/unmount
timing), which isn't something a standalone Node script can exercise
the way the analytics.js logic bugs earlier could be - needs an actual
browser click-through (start a timer, switch tabs, switch back) to see
the flash is really gone, which isn't available here.

## Session 31 — quick-start via free text (backlog item, built)

Type what you're doing in a new field above the tag dropdown, and it
tries to match it to a tag - the last open backlog item besides tag
archiving. Two decisions were made explicit before building: the match
should get smarter over time (not a fixed keyword list), and a miss
should fall back to manual picking, never a guessed default.

**Learns from real history, not a keyword list.** `buildTagVocabulary`
(analytics.js) scans every completed, tagged session's `note` and
linked task `title`, and builds a per-tag word-frequency map - this
person's own vocabulary for "Coding" or "Writing," not a fixed guess at
what those words should mean for everyone. `/sessions/history` had to
gain two columns (`note`, `task_title` via a join to `tasks`) to make
this possible - it previously only carried the leaner shape
CalendarHeatmap's day-detail modal already had to work around the
absence of. Every completed, noted session is already a data point, so
this keeps improving on its own with no separate training step.

**`matchTagForText`** scores every tag's vocabulary against the typed
text and requires at least 2 points of matched word-frequency before
returning a tag - one coincidental word match isn't enough to act on.
Below that bar, or with nothing learned yet (new account, or a tag
nobody's ever left a note on), it returns `null` on purpose. Verified
directly, not just by reading the code: fed it a small set of tagged,
noted sessions and confirmed real phrases matched the right tag, an
unrelated word ("gardening"), empty input, and an empty vocabulary
(brand-new account) all correctly returned `null` rather than a guess.

**On `null`, TimerPanel does nothing** - `selectedTag` is left exactly
as it was, so the existing dropdown is what the person actually uses,
same as before this feature existed. On a confident match, it's the
same "quietly pre-select, don't force it" pattern the hourly-suggestion
nudge already used: gated behind the same `userPickedTag` flag, so a
manual dropdown choice always wins and further typing can't override
it, but continued typing before any manual pick keeps re-matching live.

**What gets saved:** the typed text becomes the session's `note` at
start (via `startSession`'s existing `note` param), and also seeds the
stop-time note field so adding detail when stopping edits what was
already said instead of starting from blank.

Verified: `node --check` clean on the backend route, `npm run build`
clean, and the vocabulary/matching logic confirmed with a standalone
script covering real matches, an unrelated word, empty input, and an
empty vocabulary. **Not verified this session:** no browser here to
actually type into the field and watch the tag pre-select live - worth
a real click-through next chance you get.

## Session 32 — tag archiving (last backlog item)

Hide a tag from every "pick one" picker without deleting it or its
history - the last item on the original backlog list.

**Schema:** `tags.archived BOOLEAN NOT NULL DEFAULT false`. Deliberately
not reusing DELETE's existing `ON DELETE SET NULL` behavior - that
strips `tag_id` off every session that used it, which is exactly the
destructive side effect archiving is meant to avoid.

**`GET /tags`** now filters to `archived = false` by default;
`?include_archived=1` returns everything (archived sorted last). Every
existing caller of `listTags()` needed zero changes - they now
transparently get the active-only list, which is what they actually
wanted all along (starting a session, quick-start, manual entry,
assigning a tag to a budget/deadline - none of those should be able to
pick something someone archived on purpose).

**The one place that needed to see archived tags anyway:** `SessionEditModal`,
via `SessionLog` - if a past session already references a tag that's
since been archived, the edit dropdown needs that option present or it
renders with a selection that matches nothing in the list. Solved with
a second, parallel App.jsx fetch (`allTags = listTags(true)`), threaded
only down the one path that needs it (`App.jsx` → `TodayView` →
`SessionLog` → `SessionEditModal`) - every other consumer still gets
the plain active-only `tags`. The dropdown labels an archived option
with "(archived)" so it's clear why it's not in the normal list.

**Budgets and deadlines needed no changes at all** - a budget's own
`.tags` array already comes from its own server-side join by
`budget_id`, independent of the `/tags` list, so an archived-but-still-
assigned tag keeps reporting its rolled-up progress correctly. The
"assign a tag to this budget" picker in `BudgetManager` already reads
from the active-only `tags`, so archived tags simply stop being
assignable going forward - no special-casing needed, it just fell out
of the existing architecture correctly.

**TagManager.jsx:** active tags get a new "Archive" action next to the
existing delete - no confirm dialog or undo toast, unlike delete,
since archiving is fully and trivially reversible (unlike delete's
`ON DELETE SET NULL`, which can't be undone once committed). A
"Show archived tags" toggle lazily fetches the archived-only set on
first open (not on every render of this panel, since most visits here
are just adding a new tag) and offers "Unarchive" on each.

**Corrected mid-build:** first pass used Tabler icon classes
(`ti ti-archive` etc.) for the action buttons, copying a convention
from an unrelated mockup tool - this project doesn't actually load that
icon font. Caught before shipping and swapped to plain text labels
("Archive" / "Unarchive"), matching how the existing delete button
here is already a plain "✕" glyph, not an icon-font dependency.

Verified: `node --check` clean on both touched backend files, `npm run
build` clean, and the two SQL branches (filtered vs. include_archived)
confirmed to produce the intended queries. **Not verified this
session:** no live database or browser here, so the actual
archive → confirm it disappears from TimerPanel's dropdown →
unarchive → confirm it comes back round-trip wasn't clicked through -
worth doing once you're set up to run it.

## Session 33 — fixed the archive button's styling

Reported with a screenshot: the "Archive" action from Session 32 was an
underlined text link crammed directly against the tag name inside the
chip - read as a broken/mismatched element, not an intentional button.

Restyled both action buttons as proper small pill buttons inside the
chip (muted background, no underline, rounded), with archive and
delete now visually distinct on hover - archive brightens gold
(`--brass`), delete brightens red (`--rust`) - so a non-destructive
action and a destructive one don't share the same hover cue. Wrapped
the tag name in its own `.fd-tag-chip__name` span for cleaner spacing
against the new buttons. Applied identically to the archived-section
chips' "Unarchive" button for consistency.

Verified: `npm run build` clean. **Not verified this session:** same
caveat as Session 32 - no browser here to see it rendered for real,
though the person did confirm the specific problem (the old underlined-
link look) from a screenshot before this fix, which the redesign
directly targets.

## Session 34 — animated the archive/unarchive interactions

Reported as "too stiff": archiving a tag made it vanish from the
active list instantly, the "Show archived tags" section snapped open
with no transition, and unarchiving snapped items back just as
abruptly. All plain conditional rendering, no motion at all.

Brought it in line with how every other list in this app already
animates - `TasksWidget`'s `AnimatePresence` + `motion.div` row
pattern (`layout`, fade in, fade+slide out) for both the active and
archived tag-chip lists, and `SessionEditModal`'s height-animated
`motion.form` pattern for the archived section's expand/collapse.
Nothing novel invented - same durations, same easing, same shape as
what's already established elsewhere, just applied to a spot from
Session 32 that got built before this pass. Also added a short CSS
transition on the action buttons' hover background/color, since an
instant color snap on hover read as part of the same stiffness even
though it's unrelated to the list animations.

Verified: `npm run build` clean. **Not verified this session:** same
caveat as the last two - no browser here to watch the actual motion,
though the animation shapes used are copied directly from working
patterns already proven elsewhere in this app, not new unverified
behavior.

## Session 35 — fixed three real bugs in the archive flow from Session 32

All three reported together, all traced to actual root causes rather
than assumed to be perception:

**"Loading… stays forever until Hide/Show again."** `handleArchive`
was setting `archivedTags` back to `null` ("stale until reopened")
after a successful archive, but nothing ever re-triggered a refetch
except manually closing and reopening the section -
`toggleArchivedSection` only fetches on the closed→open transition, so
if the section was already open when a tag got archived, it stuck on
"Loading…" indefinitely. Fixed by optimistically appending the newly-
archived tag (using the PATCH response, which already returns the full
updated row) into `archivedTags` directly instead of nulling it out -
correct immediately, no wasted extra round trip either.

**"Goes, comes back for a split sec, goes again."** `handleArchive`'s
`finally` block was releasing the tag from `pendingIds` (which is what
hides it from the active list) immediately after firing
`onTagsChanged()` - but that call was never awaited, so `pendingIds`
cleared before the parent's `tags` prop had actually been refetched.
For that gap, `visibleTags` stopped hiding the tag (pendingIds no
longer had it) while `tags` itself was still stale and hadn't dropped
it yet - a real flash back into existence, not a rendering illusion.
Fixed by `await`-ing the refresh before releasing `pendingIds`, so the
tag only reappears if the server genuinely still has it. Applied the
same fix to `handleUnarchive` for consistency, even though it wasn't
independently reported.

**"Archive logic seems slow."** `onTagsChanged` was wired to the full
`loadAll()` - 7 parallel endpoints, including the entire session
history (up to 5000 rows) - to reflect a single tag's `archived` flag
flipping. Nothing TagManager does (create/delete/archive/unarchive)
touches sessions, budgets, deadlines, reminders, tasks, or settings, so
none of that needed refetching. Added `refreshTags()` in `App.jsx` -
just the two tag-list calls - and wired it in as a new `onTagsRefresh`
prop threaded through `SettingsView` specifically for `TagManager`,
leaving `onDataChanged`/`loadAll` untouched for the things in Settings
that genuinely do need the full reload (`BudgetManager`, the reset
button, push settings). This also directly shrinks the window the
first two bugs' race condition had to land in, since the awaited
refresh is now much faster.

Verified: `npm run build` clean, and confirmed by reading through the
full sequence of each handler that pendingIds/archivedTags updates now
happen in an order that can't produce the reported symptoms - not just
patched and hoped. **Not verified this session:** no browser here to
click through it firsthand, though this pass was specifically driven
by three precise, reproducible-sounding symptom descriptions rather
than a vague "feels off," which made tracing each to a concrete cause
possible without needing to see it directly.

## Session 36 — smoother archived-tags dropdown + name personalization

Two asks, confirmed scope on the second before building anything (the
person explicitly asked to be checked with first, since "insights and
all" could have meant a much bigger rewrite than what actually got
built).

**Archived-tags dropdown:** was a flat, un-eased height/opacity
transition. Bumped to a proper ease-out curve (`[0.4, 0, 0.2, 1]`,
0.32s) and added a rotating chevron next to the toggle text, matching
the existing convention `Dropdown.jsx` already uses for its own open/
closed indicator (`.fd-dropdown__chevron--open`, 180° rotation).

**Name personalization - confirmed scope was "everywhere" (greetings,
insights, notifications) plus a first-run prompt for anyone without a
name set.** Turned out `users.display_name` already existed and was
editable in Settings, just never read anywhere else - this is
entirely about actually using data that was already being collected.

- **`NamePromptModal.jsx`** (new) - shown in `App.jsx` whenever
  `!user?.displayName`, dismissible via "Skip for now" (session-only,
  not persisted - reappears next full reload until a name's actually
  set, which is the literal "first time they open the app" behavior
  that was asked for).
- **`Greeting.jsx`** (new) - time-of-day-aware line above HeroCard on
  the Today tab. Returns `null` entirely with no name rather than
  showing a bare "Good morning" with nothing to greet, which would've
  read as an unfinished template rather than a deliberate choice.
- **`WeeklyReviewCard`** - panel title becomes "{name}'s Weekly Review"
  when set, falls back to plain "Weekly Review" otherwise.
- **`computeInsightOfTheDay`** - gained an optional `displayName` param,
  used only in the streak-congratulation candidate. Deliberately did
  NOT thread it into the other ~9 candidate messages (deadline pace,
  focus-rate change, best-hour, context-switch cost, etc.) - those read
  as data readouts, not something you'd naturally address by name, and
  mechanically prefixing every one of them would've read as gimmicky
  rather than personal. Verified this scoping actually holds, not just
  assumed it: fed a non-streak insight a name and confirmed the message
  never contains it.
- **`cron.js`** - every push notification (streak risk, deadline pace
  changes, due reminders, runaway timer, weekly digest) now runs
  through a new `greet(displayName, body)` helper, prefixing with
  "{name} — " when set. The main per-tick query now joins `users` for
  `display_name` alongside the existing `settings` row, instead of a
  second query per user. Falls back to the plain body untouched for
  anyone without a name - no guessing one from their email, since a
  wrong-feeling guess in a push notification is worse than staying
  generic.

Verified: `node --check` clean on the backend, `npm run build` clean,
and both the streak-message personalization and the `greet()` helper
confirmed with standalone scripts covering the with-name, without-name,
and "name given but shouldn't apply here" cases. **Not verified this
session:** no browser here to see the actual greeting/modal/weekly-
review rendering, and no way to trigger a real cron tick to see a
formatted push notification - the logic is verified in isolation, the
visual result isn't yet.

## Session 37 — Today greeting moved into HeroCard, first-name-only, and a real Recent Sessions bug

Three asks together: reposition the greeting, use first names everywhere
a name is shown, and look into a reported Recent Sessions issue.

### Greeting moved into HeroCard's eyebrow

The standalone `Greeting.jsx` line above `HeroCard` ("Still up, Freddie
Elite.") is gone - that text now replaces the card's own "Focus today"
eyebrow label instead, on request ("I feel it'll be better there").
`HeroCard` takes a new `userName` prop and picks between the greeting
and the plain "Focus today" fallback itself (`eyebrowLabel()`, same
`timeOfDayGreeting()` logic Greeting.jsx used, just relocated). The
eyebrow's existing all-caps/letter-spacing styling reads fine for a
short data label ("FOCUS TODAY") but not for a full sentence greeting,
so a new `.fd-hero__eyebrow--greeting` modifier switches those off
specifically when a name's present, closer to the original
`.fd-greeting` line's sentence-case look. `TodayView.jsx` no longer
renders `<Greeting />` at all; `Greeting.jsx` itself and the now-unused
`.fd-greeting` CSS block were deleted rather than left as dead code.

### First names only, everywhere a name is shown

`displayName` can be more than one word ("Freddie Elite"), and every
personalization added in the earlier "name personalization" session
was showing the whole thing. New `firstName()` in `format.js` (plain
`trim()` + split on whitespace, first word) is now what every frontend
call site actually uses - computed once in `App.jsx` as `userFirstName`
and threaded into the Today greeting, the Insights tab's
`userName`/Weekly Review title, and `computeInsightOfTheDay`'s
streak-congratulation message, replacing the raw `user?.displayName`
each of those read before. `cron.js`'s `greet()` helper (the backend's
own separate personalization path for push notifications - see the
original session's note on why frontend/backend duplicate this rather
than sharing code) got the equivalent treatment: a small `firstNameOf()`
duplicate of the same one-line reduction, applied inside `greet()`
itself so every automation that calls it (reminders, deadline pace,
streak risk, runaway timer, weekly digest) picks it up without each
call site changing.

### Real bug: Recent Sessions could bury a just-logged backfill

Reported precisely: backfilled a session, it correctly showed up in
Today's total (35m), but never appeared in Recent Sessions at all -
not even after checking further pages.

**Root cause.** `GET /sessions` (what `SessionLog`'s "Recent Sessions"
paginates through) was `ORDER BY s.started_at DESC` - sorting by when
each session *began*, not when it *finished*. That's usually
indistinguishable from "most recently completed," since most sessions
are short and same-day. It breaks for a long session that started
*before* another entry's start time but (having run for hours) *ends*
after it: sorted by `started_at`, the older-starting/newer-ending
session ranks below the other one and can miss page 1 of a list whose
entire point is "what did I just do." Confirmed with a standalone
script before touching the query: two sessions, one starting earlier
but ending later than the other, sorted by `started_at DESC` put the
wrong one first; sorted by `ended_at DESC` (the fix) put the actually-
more-recent one first, matching what Today's total already agreed with.

**Fix.** Changed that one `ORDER BY` to `s.ended_at DESC`. Nothing else
needed to change - `ended_at IS NOT NULL` is already required by the
route's own `WHERE` clause, so this can't accidentally surface a still-
running session at the top the way sorting by `ended_at` on an
in-progress row would. `GET /sessions/history` (analytics' own copy,
iterated chronologically for streaks/hourly buckets/etc.) intentionally
stays `ORDER BY started_at ASC` - a different consumer with a different,
correct reason for that ordering, not the same bug.

Verified: `node --check` clean on every backend file, `npm run build`
clean on the frontend. **Not verified this session:** no browser here
to actually backfill a midnight-crossing session and watch it land at
the top of Recent Sessions - the fix is confirmed against a standalone
reproduction of the reported symptom, not a live click-through.

## Session 38 — greeting punctuation fix, then a real scroll-position bug

Two follow-ups to Session 37.

### "Still up, Freddie?" not "Still up, Freddie."

Flagged directly: `eyebrowLabel()`'s single trailing period on all four
time-of-day greetings made the late-night one read as a flat statement
when it's meant to be a check-in question. `eyebrowLabel()` now picks
the punctuation based on which greeting fired - `?` for "Still up",
`.` for the other three - rather than hardcoding one for all of them.
Also swept the rest of the diff for other grammar issues while asked:
the Weekly Review possessive, the streak message, and the push
notification prefix in `cron.js`'s `greet()` all read fine as written
and didn't need changes.

### Real bug: switching tabs kept the old tab's scroll position

Reported precisely: scroll to the bottom of Settings, click "Today,"
land on the bottom of Today instead of the top.

**Root cause.** `.fd-main` has no `overflow-y` of its own - the actual
page (`window`) is what scrolls - and nothing in the tab-switch path
ever reset that scroll position. Settings is a long tab; Today is
shorter. Scroll deep into Settings, click Today, and the browser just
keeps the same `scrollY`, which now lands somewhere in the middle or
bottom of Today's shorter content instead of its top.

**Fix.** A `useEffect` keyed on `activeTab` in `App.jsx` now resets
`window.scrollTo({ top: 0 })` on every tab switch.

**The one thing that made this not a one-line fix:** Settings already
has its own deliberate non-top scroll behavior - the Budgets tab's
"Manage budgets" link sets `settingsScrollTarget`, and `SettingsView`
has its own effect that smoothly `scrollIntoView`s that section once
mounted. Both effects fire in the same commit when that link is
clicked (activeTab flips to "settings" and SettingsView mounts
together), and React fires a mounting child's effects before its
parent's in the same commit - so `SettingsView`'s smooth scroll would
run first, and this new effect running unconditionally straight after
it would immediately yank the page back to 0, undoing it. The new
effect checks for that case (`activeTab === "settings" &&
settingsScrollTarget`) and skips the reset when it's true, letting
`SettingsView` own the scroll position for that one deliberate case;
every other tab switch still resets to top same as before.

Verified: `npm run build` clean. **Not verified this session:** no
browser here to click through the actual repro (scroll Settings to the
bottom, click Today) or the "Manage budgets" deep-link case this fix
had to be careful not to break - both are reasoned through from the
code, not watched happen.

## Session 39 — optimistic timer start

Asked for "local logic" in general terms; narrowed down to instant
client-side feedback rather than waiting on a server round trip,
picking one concrete case to build: starting the timer.

### Why this one

`api.js`'s own comments already flag the actual pain point: Render's
free tier spins the backend down when idle, and waking it back up can
take 20-50s (`REQUEST_TIMEOUT_MS = 45000`, the "Waking up the server"
banner). Before this change, clicking "Start Session" against a
cold-started backend meant staring at a disabled button for up to 45
seconds with zero indication anything had registered.

### What changed

`TimerPanel.jsx`'s `handleStart()` now shows the timer as running
immediately - ticking clock, "Tracking: {tag}" label, note/quality
inputs all appear the instant you click, built from a local object
carrying the click's own timestamp as `started_at` and `id: null`.
`id: null` is how the rest of the component tells an optimistic guess
apart from a real running session:
- The "Change tag" button is hidden while pending (nothing to `PATCH`
  yet - `handleRetag` also bails early on `running.id == null` as a
  second line of defense).
- `handleStop` bails the same way, though this is mostly redundant
  in practice - the Start/Stop button stays `disabled={busy}` for the
  whole pending window already, same as before this change.
- The OS push notification (`showRunningSessionNotification`) still
  only fires once the server confirms, not on the optimistic guess -
  it needs a real id to build a working "Stop" action's URL.

On success, the optimistic object is swapped for the server's real one
(same `reportRunning(s)` call this already did). On failure - including
a 409 (something's already running elsewhere) - it's rolled back to
`null` rather than left claiming a session is running that was never
created, before showing the conflict banner or error same as before.

**The one real trade-off, worth knowing about:** the elapsed-time
display is driven by `running.started_at`, and that's the local click
time during the pending window but the server's actual insert time
(`now()` at the database, set in `POST /sessions/start`) once
confirmed. Normally these are milliseconds apart and the swap is
invisible. After a real cold-start wait, though, the server's
timestamp will be however long the wake-up took *later* than the
click - so the counter can visibly jump backward by that amount right
when the "Waking up the server" banner clears. Deliberately left this
as an honest correction rather than keeping the optimistic time
forever: the recorded session's actual duration (what Today's total,
history, and everything downstream will show from then on) is always
built from the server's timestamp, so a counter that never
corrected itself would just be quietly lying for the rest of that
session. Making the client's own guess authoritative instead - having
`POST /sessions/start` accept and trust a client-supplied start
time - would remove the jump entirely, but is a materially bigger
change (server now trusting a client clock) than what was asked for
here.

Verified: `npm run build` clean. **Not verified this session:** no
browser here to actually click Start against a slow/cold-started
backend and watch the optimistic-then-reconciled behavior happen -
reasoned through from the code (including the cold-start jump above),
not watched.

## Session 40 — recurring deadlines (backlog item, built)

Asked for a feature suggestion; picked from a short list of genuine
gaps found by cross-referencing what's already built against the
open backlog items list further up this file. Went with recurring
deadlines - reminders already support `recurrence` (`none`/`daily`/
`weekly`/`monthly`), deadlines never got the same treatment.

### Why deadlines don't just reuse the reminder pattern

A reminder's recurrence advances `remind_at` on the *same row* once
it fires (`nextOccurrence()` in `routes/cron.js`) - there's nothing
else on a reminder worth preserving between occurrences. A deadline
is different: it carries real progress (`manual_hours_logged`, or for
a tag-linked one, actual accrued session time), and a completed one
stays visible in the "completed" list feeding
`computeDeadlineTrackRecord`'s on-time/late stats. Advancing the same
row's `due_date` in place would both wipe that progress and erase the
completed record it should have left behind.

So a recurring deadline instead spawns a **new row** for the next
occurrence, only when it's actually marked done - the completed one is
left exactly as any other completed deadline would be, and the new one
starts clean (`manual_hours_logged = 0`, or a fresh accrual window if
tag-linked).

### What changed

`db.js`: new `deadlines.recurrence` column, same allowed values and
`CHECK` constraint as `reminders.recurrence`.

`routes/deadlines.js`:
- `nextDueDate()` - the same date-stepping logic as cron.js's
  `nextOccurrence()`, but operating on a plain `DATE` rather than a
  `TIMESTAMPTZ` (a deadline's `due_time` is a separate column, carried
  over unchanged rather than advanced).
- `spawnNextOccurrence()` - called from `PATCH /deadlines/:id` only on
  the actual transition into `status: "done"` for a deadline whose
  `recurrence !== "none"` (checked *after* the update, off the
  already-COALESCEd row, so a recurrence set in the same request that
  completes it still spawns correctly). Guarding on the transition
  rather than just "status is done" matters - without it, a later
  unrelated edit to an already-completed recurring deadline (say,
  fixing a typo in its title) would spawn a duplicate occurrence every
  time it saved.
- Carries forward title/tag/due_time/estimated_hours/recurrence as-is,
  and recreates a linked task too if the just-completed deadline had
  one (checked via `tasks.deadline_id`) - the point of a recurring
  deadline is that each occurrence behaves like a fresh one, task
  included, not just the deadline card by itself.
- New occurrence gets pushed to Google Calendar the same way a
  normally-created deadline would (`pushItemToGoogle`, no-op if not
  connected).

`DeadlinesView.jsx`: both the create form and the inline edit form get
a "Repeat" dropdown (same options/copy as `RemindersView`'s), with a
hint line underneath whenever a repeat interval is selected - reminders
fire on their own once due, but a deadline's recurrence only ever
advances once *marked done*, which is a real enough difference in
mental model that it seemed worth spelling out rather than assuming
the reminder pattern would just carry over correctly in someone's
head. Each active deadline card also picks up a small "· repeats
weekly" (etc.) marker next to its countdown when it has a recurrence
set.

**One pre-existing quirk this inherits, not introduces:** `nextDueDate`
uses `setUTCMonth()` the same way `cron.js`'s reminder version already
does, which means a monthly deadline due Jan 31 advances to Mar 3, not
Feb 28 - JS's `Date` rolls the overflow into the next month rather than
clamping. Reminders have had this same behavior all along; didn't fix
it here since that's a separate, pre-existing edge case shared by both
features, not something new.

Verified: `node --check` clean on the backend, `npm run build` clean
on the frontend, and `nextDueDate()` checked standalone against
daily/weekly/monthly and year-rollover cases. **Not verified this
session:** no live Postgres here to actually run the migration or
click through creating a recurring deadline, marking it done, and
watching the next occurrence (plus its linked task, plus the Google
Calendar push) actually appear - reasoned through from the code and
the existing reminder implementation it mirrors, not watched happen.

## Session 41 — no long-press text selection in the installed app

Asked directly: most native/installed apps don't let you long-press
and select their UI text (labels, buttons, stats, card titles) the way
a browser tab lets you select any text on a page - textboxes are the
one place that still should work normally. Confirmed scope with two
questions before touching anything: yes to also killing iOS Safari's
long-press magnifier/callout (not just blocking copy), and "textboxes
only" literally - nothing else (typed notes included) stays selectable.

### What changed

`App.css`: `user-select: none` + `-webkit-touch-callout: none` on
`body`, scoped inside `@media (display-mode: standalone)` so this only
applies to the installed/home-screen app - anyone using the site in an
ordinary browser tab keeps normal page-text selection. Re-enabled
(`user-select: text` + `-webkit-touch-callout: default`) on `input`,
`textarea`, and `[contenteditable="true"]` - the last one has nothing
in this codebase using it today, added anyway since a field someone can
actually type into should obviously stay selectable whether it's a
plain input or not.

`index.html`: added `<meta name="apple-mobile-web-app-capable"
content="yes">`, which was missing entirely. This isn't optional
polish - without it, adding the app to an iOS home screen just creates
a bookmark that opens ordinary Safari (with its address bar and
chrome), not a standalone window, and the `display-mode: standalone`
media query the whole fix depends on isn't reliably set on iOS without
it either. The manifest's `"display": "standalone"` already covered
Android/Chrome; this was the missing other half.

Verified: `npm run build` clean, and confirmed both the media query and
the meta tag actually made it into the built output (`dist/index.html`,
`dist/assets/*.css`). **Not verified this session:** no phone here to
actually install the app to a home screen and long-press around it -
the CSS/meta-tag mechanics are standard and correctly scoped by
inspection, but "does it feel right on a real device" is a real check
worth doing on your end.

## Session 42 — tag rename/recolor

Asked for tag editing after a fresh feature-suggestion pass (session
transcript, not a code check, first suggested this - re-verified
against actual source before building, see below).

### What was already there

`PATCH /tags/:id` already accepted `name` and `color` and already had
the COALESCE-for-partial-update + 23505-conflict-as-409 handling every
other tag mutation uses - renaming was a backend no-op, confirmed by
reading `routes/tags.js` before writing anything. The whole gap was
frontend: no `updateTag` in `api.js`, and `TagManager.jsx`'s chip
rendered the name as static text with only Archive/Delete.

### What changed

`api.js`: new `updateTag(id, name, color)`, same PATCH shape as the
existing `setTagArchived`/`assignTagToBudget` calls.

`TagManager.jsx`: one chip editable at a time (`editingId` state, not
per-chip) - clicking "Edit" swaps that chip for an inline form (name
input + the same five-swatch picker the "add tag" form uses) with
Save/Cancel, Escape to cancel. Falls back to the tag's actual saved
color rather than snapping to the first swatch, in case a tag's color
was ever set outside the five presets. No-op guard: if neither name nor
color actually changed, Save just closes the form instead of firing an
empty PATCH. Reuses the same inline-error pattern the add-tag form
already has for the 409 duplicate-name case.

Deliberately scoped to the active tag list only - archived tags still
only show Unarchive, no edit affordance. The backend would support it
identically, just wasn't part of what was asked for.

Verified: `npm run build` clean. **Not verified this session:** no
browser here to actually click Edit, retype a name, hit a duplicate-name
409, and watch the inline error render - reasoned through from the
existing add-tag form's identical error-handling path, not watched.

## Session 43 — device naming + recurring tasks (+ a real bug fix)

Both items confirmed as genuine gaps before starting (no `device_id`/
`device_name` anywhere, no `recurrence` on `tasks`) - see the prior
session's exchange for that check. Two independent features plus one
bug found while building the second.

### Device naming

Purely client-side label, not an account-level "device" entity - no
new table, no auth changes. `frontend/src/hooks/useDeviceName.js`
guesses a default ("Chrome on Mac", coarse UA sniffing, not precise)
and persists an override to localStorage under `focusdial-device-name`.
Sent as `device_name` on `POST /sessions/start`, stored on the new
nullable `sessions.device_name` column, and returned automatically
since `fetchRunningSessionRow` already does `SELECT s.*`. TimerPanel's
conflict banner now reads `conflict.device_name` instead of a hardcoded
"another device" string, falling back to that same string if it's null
(covers sessions started before this shipped).

Settings gets a new "This device" row (in the Appearance section, next
to Theme/Time zone) to rename it - same local-buffer-then-commit-on-
blur shape as `DailyGoalRow`. Deliberately two independent
`useDeviceName()` hook calls (TimerPanel and SettingsView) rather than
threading it through props - safe because TimerPanel already fully
unmounts/remounts on every tab switch (noted in Session 1), so it
always re-reads localStorage fresh; no cross-tab live sync needed for a
value that's only read once per session start.

**Not done:** doesn't rename anything on already-running sessions - a
rename only affects sessions started after it, matching how a tag's
color at session-start time is treated elsewhere in this app already
(snapshot, not a live join).

### Recurring tasks

Same shape as deadlines' recurrence (Session 40): `tasks.recurrence`
(`none`/`daily`/`weekly`/`monthly`), spawning a fresh row on completion
rather than advancing the same row in place. Reused `nextDueDate` by
exporting it from `deadlines.js` instead of duplicating the date-
stepping logic - task due dates are also plain DATEs with the same
"advance a calendar day" semantics, so this inherits the same Jan
31 -> Mar 3 `setUTCMonth` rollover quirk deadlines/reminders already
have, unfixed here for the same reason Session 40 left it alone
(pre-existing, shared, not this session's scope).

Recurrence requires a due date (`nextDueDate` needs something to
advance from) - both `POST /tasks` and `PATCH /tasks/:id` reject a
non-`none` recurrence with no `due_date`, and `TasksWidget.jsx` only
shows the Repeat dropdown once the 📅 due-date field is open, clearing
it back to `none` if the due date itself gets cleared. Tasks have no
post-creation edit form at all (unlike Deadlines' inline edit) - so
recurrence is set-at-creation-only for now, consistent with how title/
due-date already work today (toggle done / delete are the only actions
on an existing task).

Deadline-linked tasks (`deadline_id` set) intentionally ignore their
own `recurrence` column - a linked task's recurrence is driven by the
deadline it belongs to, not by itself, so `spawnNextTaskOccurrence`
only ever fires for `deadline_id IS NULL` tasks.

### Bug found and fixed in the same file: deadline-linked task completion never spawned recurring deadlines

`PATCH /tasks/:id`'s existing mirror-onto-deadline block (checking a
linked task done) ran a raw SQL `UPDATE deadlines SET status = ...`
directly, bypassing `routes/deadlines.js`'s own PATCH handler entirely
- which is the only place `spawnNextOccurrence` was ever called from.
Net effect: completing a recurring deadline via its linked task in the
Tasks widget silently never spawned the next occurrence; only
completing it from the Deadlines tab itself worked. Not something this
session was asked to fix, but directly in the exact code path being
touched for task recurrence, so fixed rather than left - exported
`spawnNextOccurrence` from `deadlines.js`, and the mirror block now
fetches the deadline's state *before* updating it (so it can tell
"was this already done" apart from "just transitioned to done" - same
transition-guard shape `deadlines.js`'s own handler already uses, to
avoid double-spawning on a redundant second completion).

Verified: `npm run build` clean, `node --check` clean on every backend
file, and confirmed `tasks.js` actually resolves its import of
`deadlines.js` at runtime (no circular-import issue - `deadlines.js`
doesn't import `tasks.js`). **Not verified this session:** no live
Postgres or browser here to click through renaming a device, hitting
an actual 409 from a second device, creating+completing a recurring
task, or completing a deadline-linked task and watching the deadline's
next occurrence actually spawn - reasoned through from the code and
the existing deadline-recurrence path it mirrors, not watched happen.

## Session 44 — mid-session note/quality lost on backgrounding, clickable Insights bars, real bug fix in the Manage-budgets deep link

### Bug: note and quality typed while a session is running didn't survive backgrounding

Reported precisely: hit Focused, leave the app for a few minutes, come
back, both the quality selection and the note are gone.

**Root cause.** `note` and `quality` in `TimerPanel.jsx` were pure
local React state, never sent to the server until `stopSession`. On
mobile, backgrounding a PWA for more than a couple minutes commonly
gets the tab suspended or its JS context killed by the OS, so coming
back remounts the component from scratch - `useState` reinitializes to
`""`/`null`. `refreshRunning()` already restores `selectedTag`/
`selectedTask` from the server on mount (those are saved at session
start), but had nothing to restore note/quality from, since the server
never had them either.

**Fix.** Two new effects PATCH the running session as `note` (debounced
800ms) and `quality` (immediate) change, via the existing
`updateSession`. `refreshRunning()` now restores both from the
server - but only when it's discovering a session it didn't already
have (a genuine remount/session-switch), not on the routine 60s poll or
a visibility-change re-check of a session it's had running the whole
time, so a periodic refresh can't clobber an in-progress keystroke with
a stale server copy.

### Feature: click a bar in Best Day / Trend for a detail breakdown

Asked to make the Insights bar charts behave like `CalendarHeatmap`'s
existing click-a-day panel. Both `WeekdayBreakdown.jsx` (Best Day) and
`TrendChart.jsx` (weekly/monthly trend) now open the same
`fd-modal-overlay`/`fd-day-detail-panel` pattern on a bar click: total
time, session count, and a per-tag breakdown (styled like
`TagBreakdown`'s own rows) for whatever the bar represents. Both bars
were plain `<div>`s, switched to `<button>` with the default button
chrome stripped in CSS so nothing about their look changed. `history`
is threaded down to both from `InsightsView` (already available there,
already used by `CalendarHeatmap`).

### Real bug found and fixed: "Manage budgets" deep link scrolled to top, not the target section

Reported precisely: tapping "Manage budgets" from the Budgets tab just
opens Settings at the top, not scrolled to the Manage Budgets section.

**Root cause.** This deep-link scroll was already built (Session ~pre-39,
per the existing comments) and its own note said as much: "Not verified
this session... reasoned through from the code, not watched happen."
The reasoning had a real gap. The App-level scroll-reset
`useLayoutEffect` was keyed on `[activeTab, settingsScrollTarget]` and
skipped the reset only while `settingsScrollTarget` was still set. But
`SettingsView`'s own effect starts the smooth `scrollIntoView` and then
immediately calls `onScrollTargetConsumed()` to clear that flag -
which, being in the layout effect's dependency array, re-ran it a
moment later with the guard now false, firing an instant
`window.scrollTo({ top: 0 })` directly on top of the still-animating
smooth scroll and snapping straight back to the top before the section
was ever visible. The original comment's assumption ("child effects
run before parent's in the same commit") doesn't hold across effect
types - React runs every layout effect in the tree before any passive
effect, regardless of parent/child - so the two effects were racing in
the opposite order than assumed.

**Fix.** Layout effect's dependency array narrowed to `[activeTab]`
alone (eslint-disable for the intentional omission). It still reads
`settingsScrollTarget` via closure at the moment it fires, so a genuine
tab switch behaves identically - but clearing `settingsScrollTarget`
while staying on the same tab no longer re-triggers it at all.

Verified: `esbuild` syntax-checked every touched file
(`TimerPanel.jsx`, `WeekdayBreakdown.jsx`, `TrendChart.jsx`,
`InsightsView.jsx`, `App.jsx`). **Not verified this session:** no
browser here to click through any of the three repros (background the
timer with a note typed, tap a Best Day/Trend bar, tap "Manage
budgets") - reasoned through from the code, not watched happen.

## Session 45 — priority engine + smart recommendations

Built from a written spec (six features: a scored "Do This Next" card,
per-tag estimate learning, staleness detection, category-balance
nudging, energy/time-of-day matching, and an unscheduled-suggestion
card). Everything is deterministic, local logic over data the app
already collects - no AI/LLM calls, no new external dependencies.

### Schema gaps found and filled

Plain tasks previously carried no category or effort data at all -
only Deadlines had `tag_id`/`estimated_hours`. Three scoping questions
were asked and answered before building:

1. **Tag + estimate on Quick Tasks.** Added as two more optional,
   collapsed-by-default icon toggles next to the existing due-date
   icon, rather than always-visible fields or skipping Quick Tasks
   entirely - keeps the fast one-line add fast, data is there when
   wanted.
2. **Deep-work vs quick-admin classification.** Inferred automatically
   from a tag's own median session length (`classifyTagType` in
   priorityEngine.js), not a manual per-tag flag - self-adjusting, zero
   new settings UI.
3. **"Time currently available" for effort-fit.** Compared against the
   tag's own typical (median) session length rather than a one-size
   global average or an interactive "how much time do you have" picker
   - per-tag rather than global specifically because a 45-minute
   Research task and a 10-minute Admin task are both normal for what
   they are, and a single blanket average would unfairly penalize
   both.

### What was built

- **`tasks` table**: added `tag_id`, `estimate_minutes`,
  `last_touched_at` (all additive/nullable). `settings` got
  `automation_category_nudge`.
- **`routes/tasks.js`**: joins tag name/color into every response now,
  accepts tag/estimate on create and edit, always bumps
  `last_touched_at` on edit. New `GET /tasks/completed` (done tasks
  with both a tag and an estimate, for estimate-learning) and
  `POST /tasks/:id/bump` (Feature 3's defer action, a dedicated
  endpoint rather than overloading an empty PATCH).
- **`routes/sessions.js`**: starting a session against a task (timer
  or manual entry) now also touches that task's `last_touched_at`.
- **`priorityWeights.js`**: every tunable number in one place, per the
  spec's own request - weights, thresholds, windows, all commented
  with the default chosen and why. Nothing here was measured against
  real usage; all first guesses, meant to be easy to revisit:
  - Weights: urgency 0.35, staleness 0.2, categoryBalance 0.2,
    effortFit 0.15, energyFit 0.1.
  - `STALENESS_THRESHOLD_DAYS` 3, `STALENESS_MAX_DAYS` 14.
  - `CATEGORY_BALANCE_WINDOW_DAYS` 14, matched to the existing
    consistency-score window per the spec's own suggestion.
  - `CATEGORY_BALANCE_NEGLECT_RATIO` 0.3 (recent share dropped to 30%
    or less of historical share counts as neglected).
  - `DEEP_WORK_MIN_MEDIAN_MINUTES` 25 (a tag's median session length
    at or above this classifies it deep-work, below is quick-admin).
  - `SUGGESTION_COOLDOWN_HOURS` 24, `SUGGESTION_MIN_COMPETING_SCORE`
    0.35 (below this, the ranked list isn't confident enough to be the
    headline, so the Suggestion card gets to lead instead).
  - Every "not enough data yet" case (a tag with too little history)
    falls back to a shared neutral 0.5, not a penalty - missing data
    shouldn't outrank or underrank a task, it should just defer to
    whatever the other four factors say.
- **`priorityEngine.js`**: the scoring engine itself.
  `computePriorityRanking` scores every open task on all five factors,
  combines them by the weights above, and builds a short reason string
  from whichever factors actually cleared a "notably high" bar (never
  padded out to pretend every factor mattered). `computeTagEstimateStats`
  and `estimateHintMinutes` handle Feature 2 - deliberately not stored
  anywhere, recomputed fresh from `GET /tasks/completed` and the
  session history the app already has in hand every time, same
  "recompute, don't maintain incremental state" convention every other
  analytics.js figure already follows. `computeCategoryBalance` handles
  Feature 4. `computeTypeHourStrength` + `classifyTagType` handle
  Feature 5. `computeUnscheduledSuggestion` handles Feature 6, checking
  a neglected-category-plus-matching-hour case first, falling back to
  a generic "this is your best deep-work window" nudge, gated by
  `SUGGESTION_MIN_COMPETING_SCORE` so it never competes with a
  confident "Do This Next" card.
- **`PriorityCard.jsx`** / **`SuggestionCard.jsx`**: sit above the
  two-column block on the Today tab, full-width like HeroCard/
  InsightCard above them, per the spec's "prominent... above the
  existing task list." Visually distinct on purpose - PriorityCard is
  a solid brass-bordered card like the rest of the app's confident
  cards, SuggestionCard is dashed-outline/transparent so it reads as a
  suggestion, not a task, exactly per the spec's own instruction.
  Both call `startSession()` directly (the same function TimerPanel
  itself calls) rather than duplicating any session-start logic.
- **`TimerPanel.jsx`**: added one small `window` event listener
  (`fd-session-started-elsewhere`) so it notices a session started
  from one of the two new cards immediately, instead of waiting up to
  a minute for its own next scheduled poll.
- **`TasksWidget.jsx`**: two new optional icon toggles (tag, estimate)
  next to the existing due-date one, an estimate-learning hint shown
  while typing an estimate, a staleness dot on stale task rows (same
  `STALENESS_THRESHOLD_DAYS` the scoring engine uses, so the visual
  indicator and the score always agree), and a bump/defer button.
- **`SettingsView.jsx`**: added "Category neglect nudge" to the
  Automations list, backing the new `automation_category_nudge` toggle.
  It has no closed-app cron counterpart the way `automation_reminders`
  etc. do (it's a foreground-only check, same as `automation_streak`) -
  grouped with them anyway since from the user's point of view it's the
  same "the app proactively tells me something" category.
- **`App.jsx`**: fetches `completedTasks`, computes `priorityRanking`
  and `suggestion` via `useMemo` (recomputed on `nowTick` so
  time-dependent factors don't go stale while the tab sits open), and
  added the category-neglect notification effect - same
  seed-on-load/notify-on-transition shape as the existing pace/budget
  refs, so it doesn't fire a backlog of notices for categories that
  were already neglected before this feature existed.
- **`useSuggestionDismissals.js`**: purely local (localStorage), same
  reasoning as `useDeviceName` - a dismissal cooldown doesn't need a
  round trip to the backend. A second device simply hasn't seen the
  dismissal and may show the same suggestion again; acceptable for a
  cooldown on a nudge, not account data.

### Verified this session (unusually thorough, given the size of this change)

Every previous session's "not verified" note was a real browser click
that couldn't happen here. This one went further than usual because
the surface area was large enough to be worth it:

- `esbuild` syntax-checked every touched/new file individually.
- A full **production `vite build`** (after `npm install`) succeeded
  across all 442 modules - the strongest available check that every
  import, export, and prop wire-up across the whole frontend actually
  resolves, not just that each file parses on its own.
- Installed a real local Postgres 16, ran the actual `initSchema()`
  migration against it, and inspected the resulting `tasks`/`settings`
  tables directly (`\d tasks`) to confirm every new column, index, and
  check constraint landed exactly as written.
- Started the real Express server against that database and drove a
  full curl-based flow through the live API: register, create a tag,
  create a task with `tag_id` + `estimate_minutes`, confirm the joined
  tag comes back on `GET /tasks`, bump it, start a session against it
  (confirmed `last_touched_at` advanced), stop the session, mark the
  task done, confirmed it appears correctly on `GET /tasks/completed`,
  confirmed a negative estimate is rejected with 400, confirmed the
  new settings field round-trips through `PUT /settings`, and confirmed
  clearing a task's tag (`tag_id: null`) is honored rather than ignored.
- Ran `priorityEngine.js`'s scoring functions directly against 40 days
  of synthetic session history (a consistently-timed deep-work tag, a
  tag that goes quiet in the recent window, tasks with and without
  estimates/due dates/tags) and inspected the actual output: correct
  deep-work/quick-admin classification, a sensible ranked order with
  reason strings that named the right factors, correct neglected-tag
  detection, and confirmed the Suggestion card's cooldown correctly
  suppresses a dismissed suggestion and lets it reappear once the
  cooldown window passes at the same hour of day.

**Not verified:** no actual browser click-through of the new UI (the
icon toggles on Quick Tasks, the two new cards' visual layout, the
staleness dot) - the backend and scoring logic were exercised for
real, but the frontend's visual result was reasoned through from the
code and the successful build, not watched rendering on a screen.

### Follow-up ideas that came up but weren't built

- The effort-fit factor compares an estimate against a tag's *typical*
  session length, not actual free time right now - it can't know about
  a hard stop in 15 minutes for a meeting. Considered and rejected: a
  live "how much time do you have" picker on the card (adds a tap every
  time) and tying it to Google Calendar free/busy (the existing sync
  only mirrors deadline-linked events, not a general calendar feed -
  real free/busy would be a separate feature in its own right).
- `computeTagEstimateStats` averages a tag's ratios with a plain mean
  over up to 200 recent completed tasks (server-capped). If someone's
  estimating habits are highly volatile per-tag, a median or a
  more-recent-weighted average might track better - not addressed
  since there is no real accuracy data yet to judge that against.
- No UI surfaces `tagEstimateStats`/`categoryBalance` anywhere except
  through the two new cards and the Quick Tasks hint - e.g. Insights
  doesn't yet show "your estimate accuracy by category" as its own
  view, which could be a natural Feature-2 follow-up once there's
  enough completed-task history to make it worth looking at.

### Follow-up fix, same session: double-spaced cards

Reported precisely: extra top/bottom space on the "Do This Next" card
compared to every other card on the Today tab.

**Root cause.** `.fd-view` (the column holding HeroCard, InsightCard,
and now the two new cards) already spaces every direct child with its
own flex `gap: 20px`. `HeroCard` correctly has no margin of its own and
relies purely on that gap. `InsightCard`, though, already had its own
extra `margin-bottom: 18px` stacked on top of that gap - a pre-existing
quirk, not from this session - and `PriorityCard`/`SuggestionCard` used
`InsightCard`'s rule as their starting point when built earlier this
session, copying the same redundant margin along with it. Net effect:
roughly double the spacing below all three of those cards versus
HeroCard and everything in the two-column block below (TimerPanel,
ManualEntryForm, TasksWidget, StatsStrip all correctly have no margin
of their own either, relying on their own parent's gap the same way).

**Fix.** Removed the redundant `margin-bottom: 18px` from
`.fd-insight-card`, `.fd-priority-card`, and `.fd-suggestion-card` -
all three now rely solely on `.fd-view`'s gap, consistent with
everything else in the file. Rebuilt (`vite build`, 442 modules) clean
after the change.

### Task editing (this session)

Added the ability to edit an existing task in place: title, category,
estimate, due date, and recurrence - not just mark-done/bump/delete,
which was all `TasksWidget` supported before.

**Backend fix required first.** `PATCH /tasks/:id` already used
explicit `CASE WHEN <field present>` handling for `tag_id` and
`estimate_minutes` so a deliberate clear (`null`) wasn't swallowed by
`COALESCE`. `due_date` and `recurrence` still used plain `COALESCE`,
so sending `due_date: null` to remove a due date silently did nothing
- fine until there was an edit form that needed to do exactly that.
Fixed the same way: `hasDueDateField` gates a `CASE WHEN`, and
clearing the due date also resets `recurrence` to `'none'` in the same
branch (unless an explicit recurrence is sent alongside it), since a
recurrence can't mean anything without a due date to advance from.

**Frontend.** New `TaskEditForm.jsx`, same "expands inline within the
row" shape as `SessionEditModal`/`SessionLog` rather than a modal -
`TasksWidget` now wraps each row in `.fd-task-row-wrap` (border moved
from the row to the wrap, same reasoning as `.fd-log-row-wrap`) with a
pencil `fd-icon-btn` next to delete, toggling a single `editingId` so
only one task can be mid-edit at a time. Deleting a task that's
currently being edited also clears `editingId`, so an optimistically-
hidden row can't leave a stale edit form expanded underneath it.

Rebuilt (`vite build`, 443 modules) clean after the change.

## Session 46 — Quick Tasks row layout + "Do This Next" card restyle

Both reported with screenshots, both confirmed against the actual
rendered code (not just the description) before touching anything -
two clarifying questions asked and answered before starting:
two-line task rows (matching Recent Sessions), and restyle the
priority card to match HeroCard exactly (no accent stripe at all).

### Quick Tasks row: single crammed line -> two-line check-card layout

Root cause: `.fd-task-row` put checkbox, title, tag pill, due date,
repeat text, and two-to-three action icons all on one unwrapped flex
line. On a real phone the title (bare `flex: 1`, no `min-width`) lost
the fight for space and wrapped to two lines anyway while everything
else piled up on the right - exactly what the screenshot showed on
"Reboot expenses app."

Reworked onto the same `.fd-check-card` shape Recent Sessions/
Reminders/Budgets/Deadlines already use, rather than a new one-off
pattern: checkbox stays the fixed leading element, title moves into
its own `.fd-check-card__body` column with the tag pill/due date/
repeat text dropping to a second `.fd-check-card__meta` line below it,
action icons (bump/edit/delete) trail on the right with
`flex-shrink: 0`. The deadline flag badge and staleness dot now sit
inline with the title text inside a small `fd-task-row__title-line`
wrapper rather than as separate top-level row children, so the title
itself still truncates with an ellipsis (moved onto a dedicated
`fd-task-row__title-text` span, since `.fd-check-card__title`'s
default nowrap/ellipsis assumed a bare text span, not one holding icon
children too).

A task with neither a tag nor a due date stays a genuine single line -
the meta row is conditionally rendered (`(t.tag_name || t.due_date) &&`),
not forced to reserve empty space.

### "Do This Next" card: dropped the accent border, matched Hero's icon+label split

Was `border-left: 3px solid var(--brass)` on top of a flat brass
all-caps "DO THIS NEXT" label - a bold stripe + shouty flat-colored
label combination that doesn't match how color is used anywhere else
in the app (Hero's soft glass/glow + pill badges, Insight's much
thinner single-accent version). The "Start" button itself was already
fine - that brass gradient pill is the app's own primary-action style,
used a dozen places already.

Picked "match Hero exactly" over the milder "soften current style"
option: removed the border entirely (back to plain `.fd-panel`), and
rebuilt the eyebrow to literally mirror `.fd-hero__eyebrow` - text goes
back to neutral `--parchment-dim` (not brass), and the only remaining
brass touch is a small `FocusMark` icon before the label, same
size/stroke Hero itself uses (`size={13} strokeWidth={2.4}`) via the
existing shared component rather than a new one-off icon. Left
`SuggestionCard`'s dashed-outline style untouched - that's an
intentional, spec'd distinction ("reads as a suggestion, not a task"),
not the same "doesn't match the app" issue, and wasn't part of what
was flagged.

Verified: `npm run build` (443 modules) and `node --check` on the
touched backend file (untouched this session, just re-checked as a
matter of course) both clean; grepped for the removed
`fd-task-row__title` class to confirm nothing stale references it.
**Not verified this session:** no browser here to actually see either
change rendered - no headless Chromium reachable from this sandbox
(network is npm-registry-only) to screenshot the result the way the
report screenshots showed the original problem. Reasoned through from
the CSS/markup and the `.fd-check-card`/`.fd-hero__eyebrow` patterns
being mirrored exactly, not watched.

## Session 47 — Quick Tasks row: title/meta line spacing too tight

Screenshot follow-up on Session 46's two-line rework: title and the
tag/date meta line below it read too close together. `.fd-check-card__body`'s
shared `gap: 3px` (used by Recent Sessions/Reminders/Budgets/Deadlines
too) was fine for a plain single-line date meta row, but a task row's
meta line carries a bordered tag pill plus text, which reads tighter
at the same gap. Scoped override (`.fd-task-row .fd-check-card__body { gap: 6px; }`),
same pattern `.fd-log-row .fd-check-card__icon`'s own size override
already uses - doesn't touch the shared rule or spacing in any of the
other views. `npm run build` clean (443 modules).

## Session 48 — "Do This Next" title too small

`.fd-priority-card__title` bumped 18px -> 21px, matching the scale
the app's other prominent headings already use (`.fd-header__brand`,
`.fd-crash__title`, both 21-22px) rather than picking an arbitrary
new number. `npm run build` clean (443 modules).

## Session 50 — reverted Session 46's "Do This Next" restyle; 4 small fixes from a logic review

Session 46 moved this card from a bold brass-left-border + flat brass
label to match HeroCard's softer icon-accent style instead. Asked to
go back to the original look (screenshot showed the pre-Session-46
version), so: `.fd-priority-card` gets its `border-left: 3px solid
var(--brass)` back, `.fd-priority-card__eyebrow` is brass again
(not `--parchment-dim`), and the `FocusMark` icon in front of the
label is gone (`PriorityCard.jsx`'s import and usage both removed).
Session 46's other two changes (dropping the redundant `margin-bottom`,
`SuggestionCard`'s dashed style) weren't touched — this only reverts
the border/eyebrow part.

Also fixed 4 things flagged in the same review pass:
- `priorityEngine.js` — `computeUnscheduledSuggestion` computed a
  `daysNeglected` value that was never used anywhere (not returned,
  not in the reason string). Removed; `CATEGORY_BALANCE_WINDOW_DAYS`
  is still used elsewhere in the file so nothing else to clean up
  there.
- `Dropdown.jsx` / `RemindersView.jsx` — both imported `useEffect`
  without ever calling it. Dropped from the import list.
- `TimerPanel.jsx` — the multi-device conflict banner's "started X
  ago" text was computed once from `Date.now()` at render and then
  frozen for as long as the banner stayed open, unlike every other
  live-elapsed display in the app. Added a small `conflictNowMs` state
  + 1s interval, scoped to while `conflict` is set (separate from the
  running-timer's own tick interval, since the two states are mutually
  exclusive).
- `Toast.jsx` — `toast.dismiss = dismiss` was mutating the
  `useCallback`-memoized `toast` function on every render. Works fine
  today (React doesn't forbid it), but it's the kind of thing that
  breaks under stricter memoization assumptions (confirmed by running
  the experimental `eslint-plugin-react-hooks` v5 rules against this
  repo as part of the review — not part of this project's own tooling,
  just used as a probe). Rebuilt `toast` via `useState`'s lazy
  initializer instead: the function is fully assembled, `.dismiss`
  included, inside the initializer itself, so nothing mutates it after
  the fact. Calling convention (`const toast = useToast();
  toast({...})`) is unchanged.

Verified: `npm run build` (443 modules) and `node --check` on every
backend file both clean. Installed `eslint` + `eslint-plugin-react` +
`eslint-plugin-react-hooks` v5 (dev-only, not committed to
`package.json`) specifically to re-check the touched files after each
edit — `Toast.jsx`, `Dropdown.jsx`, `RemindersView.jsx`,
`priorityEngine.js` all clean under it. The rest of the app also
trips plenty of that same experimental ruleset's rules (setState in
effects, refs during render) — pre-existing, unrelated to this
session's changes, and not something this project's own toolchain
enforces, so left alone rather than chasing them all down.
**Not verified this session:** no browser here to see the restyled
card actually rendered, same limitation as Session 46.

## Session 51 — Estimate Accuracy card (Insights)

`computeTagEstimateStats` (priorityEngine.js, Feature 2) already
tracked each tag's estimate-vs-actual ratio, but the only consumer was
the Quick Tasks estimate hint (`estimateHintMinutes`) - the underlying
per-tag stats had no view of their own. New `EstimateAccuracyCard.jsx`
in Insights surfaces the same `tagEstimateStats` map directly: one row
per tag with >= `ESTIMATE_HINT_MIN_SAMPLES` completed, estimated tasks
(now exported from `priorityEngine.js` rather than kept module-private,
so this card and the estimate hint stay on the same "enough data to
trust" bar instead of drifting apart), sorted by largest deviation
from 1x first - same ordering `ComparativeInsightsCard` already uses
for its own candidates.

Ratio -> tone follows patterns already established elsewhere in the
app rather than inventing new rules: within 15% of 1x reads as "usually
about right" (green) - same relative-gap bar `computeContextSwitchCost`
and the estimate hint itself already use for "is this difference worth
mentioning." Over 1x is brass, escalating to rust past 1.5x (matching
the tight/behind severity split `computeDeadlineProgress` already
draws). Under 1x (finishes faster than estimated) stays neutral/dim
rather than "good" or a warning - same "less isn't styled as a
warning" call `ComparativeInsightsCard` already makes for a quieter
weekday; finishing early isn't a problem the way running over is, but
it's not inherently praiseworthy either.

Passed `allTags` (active + archived) into the card, not just active
`tags` - a completed, estimated task under a since-archived tag is
still real accuracy history and should keep showing its real name/
color rather than falling back to "Untagged." `InsightsView.jsx` and
`App.jsx` both updated to thread `tagEstimateStats`/`allTags` through;
`priorityRanking.tagEstimateStats` is always a `Map` (never null) and
`completedTasks` initializes to `[]`, so the card's empty state
renders correctly before data loads too, not just once history
exists.

New CSS block (`.fd-estimate-card*`) added just after
`.fd-comparative-card`'s own block, reusing `.fd-tag-list`/`.fd-tag-dot`/
`.fd-tag-row__name` for the row layout and mirroring `.fd-hero__pill`'s
shape for the ratio badge rather than inventing a new pill style.

Verified: `npm run build` (444 modules) clean, `node --check` on every
backend file clean (backend untouched this session), and the same
`eslint-plugin-react-hooks` v5 probe from Session 50 run again against
`EstimateAccuracyCard.jsx` and every file touched this session - all
clean (`App.jsx` still trips its two pre-existing, unrelated findings
from Session 50, nothing new). **Not verified this session:** no
browser here to see the new card actually rendered - reasoned through
from the data flow and the existing patterns being mirrored, not
watched.

## Session 52 — Personal Records + Monthly Review (Insights), and a real bug caught along the way

Two new Insights cards, both requested together:

**`MilestonesCard.jsx`** ("Personal Records") - longest single session,
best single day, and longest streak ever, via new `computeMilestones`
in analytics.js. Bundled into `computeSummary`'s own return
(`summary.milestones`) rather than wired as a separate top-level call
in App.jsx, since it only needs `sessions` +
`restDayOfWeek`/`graceEnabled` - all three already in scope inside
computeSummary - unlike computeWeeklyReview/computeRiskDigest, which
need deadlines/reminders computeSummary doesn't have.

The streak record deliberately reuses computeSummary's own
rest-day/grace rules (same params, same walk logic) rather than a
plainer "longest run of consecutive days" - if "record: 20 days" used a
looser definition than the "current: 25-day streak" badge above it,
seeing current > record would read as a bug, not a milestone. Walks the
whole history forward (oldest to newest) rather than reusing
computeSummary's backward walk, since that one only ever needs to find
one break; this needs to track a running max across possibly many.

**`MonthlyReviewCard.jsx`** - same shape as the existing
`WeeklyReviewCard.jsx`/`computeWeeklyReview`, rolled up to a calendar
month via new `computeMonthlyReview`. Kept fully separate from the week
version rather than generalizing one function to take a period type -
months don't have a fixed length the way weeks do, so "same elapsed
days last month" needed its own date math (`new Date(y, m-1, 1)` for
`lastMonthStart`, relying on JS normalizing a negative month index -
January correctly rolls back to December of the prior year with no
special case needed). "Coming up" window widened to 30 days (from the
week card's 7) - a monthly-cadence review scanning only a week ahead
would miss most of what it's meant to preview. Both new cards sit above
the small-card grid in Insights, right under WeeklyReviewCard - full-
width space to match, not squeezed into `.fd-main__insights`.

**The bug, caught before this ever reached the user:** `localDayKey`
(analytics.js) formats a date as `"2026-7-30"` - no zero-padding,
0-indexed month. Every *existing* use of it in this file only ever
compares it to itself (Map keys, `===` checks) or leaves it hardcoded
next to a real Date computed separately - never parses it back into a
Date. Both new cards' first drafts did exactly that (`new
Date(`${dateKey}T00:00:00`)`, in `computeMilestones`'s streak walk,
`computeMonthlyReview`'s bestDay, and both cards' own display
formatting) - and the Date string constructor reads month numbers as
1-indexed, so `"2026-7-30"` came back as **July** 30th, not August.
Caught by writing a standalone test script
(`node` directly against analytics.js, since this repo has no test
suite and there's no browser available in this environment) rather
than by inspection - the first test run showed `longestStreak` coming
back `null` in every single case, which is what sent me looking.

Fixed by not parsing localDayKey's string form at all: `computeMilestones`
now carries the real `Date` alongside each day's total in the
`dayTotals` map (`Map<key, {seconds, date}>`) instead of reconstructing
one from the key later, and both cards' display-formatting helpers take
that real Date directly rather than a dateKey string. `computeMonthlyReview`
had the real Date in scope the whole time (`day`, built directly from
month arithmetic) and was only wrapping it in `localDayKey()` to pass
along - now passes `day` itself.

Re-verified after the fix with an expanded version of the same test
script: longest-session/best-day/current-streak on a clean 3-day run,
a historical run beating a shorter current one, empty history, "today
not logged yet doesn't break the streak," rest-day + grace interplay
together, and - the case that would have silently stayed broken
without it - a streak crossing a month boundary (Jul 30/31 -> Aug 1).
All match hand-computed expectations. `computeMonthlyReview` checked
separately against the real current date (it always uses `new Date()`
internally, same as computeWeeklyReview, so the test computes its
sample dates relative to that rather than a fixed fake "now").

`npm run build` clean (446 modules), `node --check` on every backend
file clean (backend untouched this session), and the `eslint-plugin-
react-hooks` v5 probe from Sessions 50/51 run again - all four
new/touched files (`MilestonesCard.jsx`, `MonthlyReviewCard.jsx`,
`InsightsView.jsx`, `EstimateAccuracyCard.jsx`) clean on their own;
`App.jsx`/`analytics.js` still only trip the same pre-existing,
unrelated findings noted in Sessions 50/51 (nothing new introduced).
**Not verified this session:** no browser here to see either card
actually rendered - the date-logic bug above was caught by a targeted
test script, not by eyeballing the UI, so real fidelity to the
screenshot/expected layout is still unconfirmed until someone opens it.
## Session 53 — merged the two overlapping "good time to work" nudges into one

User noticed the SUGGESTION banner ("This is usually your best deep-
work window...") and TimerPanel's own "You usually work on Dev Stuff
around this time" could both show at once, saying almost the same
thing. They were genuinely two independent features built at different
times: `computeUnscheduledSuggestion` (Feature 6, priorityEngine.js)
knew nothing about TimerPanel's separate `computeHourlyTagSuggestions`-
driven nudge, which had its own localStorage dismiss key and its own
confidence bar (`MIN_NUDGE_SESSIONS`). The in-code comment in
TodayView.jsx only ever documented PriorityCard/SuggestionCard as
mutually exclusive - never mentioned TimerPanel's third one.

Asked to merge, with no generic messaging anywhere. Two changes:

1. **Folded TimerPanel's nudge into `computeUnscheduledSuggestion` as
   its fallback branch.** When there's no neglected category to lead
   with, it now falls back to "you usually work on X around this time"
   using the same `hourlyTagSuggestions`/count-based confidence bar
   TimerPanel's nudge used to apply on its own (moved to
   priorityWeights.js as `SUGGESTION_MIN_USUAL_TAG_SESSIONS`, same "at
   least 3" reasoning as `ENERGY_FIT_MIN_HOUR_SAMPLES`). If *neither*
   branch has something specific to say, it returns `null` - dropped
   the old generic "This is usually your best deep-work window, want to
   start an ad-hoc session?" fallback entirely rather than keep it as a
   third tier, per the "no generic messaging" ask. Every suggestion
   this function can produce now names a real tag.

   Dismiss keys for the two branches are now prefixed
   (`neglected-<tagId>` / `usual-<tagId>`) rather than bare `tagId`, so
   dismissing "you haven't done much Writing lately" about a tag
   doesn't also suppress a future "you usually work on Writing now"
   about that same tag, or vice versa. **One-time side effect:** anyone
   with an already-dismissed suggestion in localStorage from before
   this session will see it once more after upgrading, since the old
   un-prefixed key no longer matches - a one-time reset, not an
   ongoing issue, and not worth a migration for a single-user local
   dismiss cache.

2. **Removed the now-redundant nudge card from TimerPanel.jsx
   entirely** - the whole `showNudge`/`dismissNudge`/`MIN_NUDGE_SESSIONS`
   /`NUDGE_DISMISS_KEY`/`currentHourBucketKey` apparatus and its JSX
   block, plus the now-dead `.fd-timer-nudge*` CSS. Kept the *quiet*
   half of what TimerPanel was doing - pre-selecting the tag dropdown
   based on `hourlyTagSuggestions`, and the small non-actionable
   caption ("Suggested based on what you usually work on now") under
   it - since that was never the duplicated part; it has no Start
   button and never had its own dismiss state, so it wasn't competing
   with SuggestionCard the way the assertive nudge was.

Verified with a standalone test script (same approach Session 52 used
after last time's date bug) rather than by inspection alone, given the
lesson from that session: neglected-category match takes priority over
the usual-tag fallback when both apply; usual-tag fallback fires and is
specific when only it applies; below-confidence usual-tag data produces
`null` rather than falling back to something vaguer; no data at all
produces `null`; a dismissed usual-tag suggestion stays suppressed
rather than falling through to some other message; and a confident
competing task score suppresses the whole thing regardless of either
signal. All six matched expectations.

`npm run build` clean (446 modules), `node --check` on every backend
file clean (backend untouched), and the `eslint-plugin-react-hooks` v5
probe from prior sessions re-run against every touched file - only the
same pre-existing, unrelated findings already noted in Sessions 50-52
(the effect-based `setSelectedTag` this session's edit left in place
was already flagged before this session; nothing new). **Not verified
this session:** no browser here to confirm the SUGGESTION banner
actually reads well with the new "You usually work on X around this
time" tag-specific message in place of the old generic one, or that
the Timer panel's quiet pre-select still looks right with the nudge
card gone above it.
## Session 54 — removed Monthly Review

Session 52's Monthly Review card was asked to be removed (Personal
Records/Milestones, from the same session, stays). Removed
`MonthlyReviewCard.jsx` entirely, `computeMonthlyReview` and its
private `firstOfMonth` helper from analytics.js (both were only ever
called from the one place each), and the `monthlyReview` plumbing in
App.jsx/InsightsView.jsx. `computeWeeklyReview` and `WeeklyReviewCard.jsx`
are untouched - Monthly Review was always a fully separate function/
component from its weekly counterpart (see Session 52's own reasoning
for why they were never merged), so removing it doesn't touch the
weekly one's logic, and the CSS classes `MonthlyReviewCard.jsx` reused
(`.fd-weekly-review*`, `.fd-upcoming-row*`) are still in use by
`WeeklyReviewCard.jsx` - nothing orphaned to clean up there either.

`npm run build` clean (445 modules, down from 446), `node --check` on
every backend file clean (backend untouched), and the `eslint-plugin-
react-hooks` v5 probe from prior sessions re-run - `InsightsView.jsx`
clean, `App.jsx`/`analytics.js` only show the same pre-existing,
unrelated findings from Sessions 50-53 (nothing new, nothing left
behind by the removal).

## Session 55 — session-quality prediction (real ML, not another heuristic)

Asked for genuine machine learning, not another hand-tuned threshold
like everything else in `priorityEngine.js`. Scoped deliberately small:
single-user data on this app is thin, so a logistic regression over a
handful of interpretable features is the right complexity level here -
a neural net or gradient-boosted anything would overfit a few hundred
labeled sessions and lose the ability to explain a prediction, which
matters since this is meant to feed a one-line "why" reason, not just a
score.

**What it predicts:** P(this session will be rated "focused") if
started right now, learned per-user from their own `sessions.quality`
history. Deliberately framed as a *quality* signal, complementing
rather than replacing the existing `energyFitScore` *volume* signal
(see priorityWeights.js's comment on why energyFit's weight was halved
to make room for it rather than handing predictedQuality a bigger slice
unearned - the two can and do disagree: grinding out the most hours
somewhere you consistently rate "distracted" is exactly the case this
exists to catch).

**Split across the stack it actually touches:**
- `backend/src/lib/qualityModel.js` - feature extraction, standardization,
  batch gradient descent with L2 (bias term excluded from the penalty),
  sigmoid clamped against overflow. Guards against training on too little
  data (`MIN_LABELED_SESSIONS = 40`) or too lopsided a class split
  (`MIN_MINORITY_CLASS_FRACTION = 0.1`) - returns `null` rather than a
  confident-looking model fit on noise.
- `quality_models` table (db.js) - one JSONB row per user (weights +
  standardization mean/std + feature names), upserted, never appended.
- `routes/cron.js`'s `checkQualityModelTraining` - refits weekly per
  user, gated by `trained_at` age rather than a specific weekday/hour
  (self-corrects if a tick gets missed, unlike the day-of-week-gated
  checks elsewhere in this file). Runs unconditionally, no
  `automation_*` settings toggle - nothing here ever sends a push or
  toast, so there's nothing to opt out of being notified about.
- `routes/qualityModel.js` - read-only `GET /quality-model`. Returns
  `{model: null}` for a new/under-labeled account, not a 404 - that's
  the normal state, not an error.
- `frontend/src/priorityEngine.js`'s `predictedQualityScore` - the
  inference half. **Has to exactly mirror** the backend's feature
  vector (order, count, the `classifyDeepWork`/`classifyTagType`
  threshold) or a trained model scores against a differently-shaped
  vector than it was fit on - this is the one real risk in the whole
  feature, called out explicitly in both files' comments since nothing
  in JS enforces it across a Node-backend/browser-frontend split. A
  weights-length mismatch (model trained before a feature-vector change)
  degrades to "no prediction" rather than silently misscoring.

**One real bug caught before it shipped:** `classifyDeepWork` initially
compared a tag's median session length against the *cross-tag* median
computed within qualityModel.js itself - plausible-looking, but not
what `classifyTagType` in priorityEngine.js actually does (a fixed
25-minute threshold, `DEEP_WORK_MIN_MEDIAN_MINUTES`). Caught by
re-reading the frontend function being referenced instead of trusting
a comment that assumed they matched. Would have trained a feature that
meant something different from the one the frontend's existing
`classifyTagType` encodes, without erroring anywhere - just quietly
scoring wrong forever.

**Verified with a standalone synthetic-data test**, same discipline as
Sessions 52-53: generated 300 sessions with a known ground-truth split
(morning sessions "focused" 85% of the time, evening 15%, every other
feature randomized independent of the outcome) and confirmed the
trained model recovered it - P(focused) at 9am = 0.888, at 9pm = 0.143,
with the hour features getting the dominant weight and the noise
features staying near zero. Separately confirmed both guards reject
appropriately: too few labeled sessions and all-one-class data both
correctly return `null` rather than a bogus model.

`npm run build` clean, `node --check` on every touched backend file
clean.

**Not verified this session:** no real account's labeled-session count
to confirm `MIN_LABELED_SESSIONS = 40` is a sensible real-world bar
rather than a guess (it's a guess - revisit once there's a real
distribution to look at); no browser here to confirm `predictedQuality`
surfacing in a card's "why" text reads well in practice; the weekly
cron retrain itself hasn't run against a live Postgres instance, only
`trainQualityModel` in isolation.

## Session 56 — bug audit: blank screen on tab switch, new-user crash, cross-account references

Audit run end to end against a real local Postgres + the production
build in headless Chromium (tab-switch stress runs, scripted UI flows,
a two-account access test, a bad-input fuzz, and an analytics edge-case
harness). Fixes, most important first:

**Blank screen when switching tabs.** The tab area was
`AnimatePresence mode="wait"`, which only mounts the next tab once the
old tab's exit animation reports finished. When the browser freezes
animations (iOS / installed PWAs under throttling), that never happens:
reproduced by freezing animations via the DevTools protocol - tapping a
tab did nothing, the old view stayed mounted forever (on a real phone
the freeze tends to land mid-fade, i.e. an empty screen). Now tabs swap
in the same commit inside `TabPanel` (App.jsx), keyed by tab. The fade
is a CSS class (`.fd-tab-panel--entering`) removed by a plain 250ms
timer - NOT left to the animation to finish, because a frozen CSS fade
also sits at opacity 0 (a first attempt that relied on "no fill-mode"
was still blank under frozen animations). The six views' root
`motion.div` fade wrappers became plain `div`s. Don't reintroduce
`mode="wait"` (or any "wait for exit" logic) around the tabs. Side
effect: the scroll-to-top layout effect now runs in the same commit
the new tab mounts, as its comment always intended. Also: re-tapping
the active tab scrolls to top.

**New users crashed on their first timer.** `computeMilestones` with
only a zero-length session (the live session at the instant it starts)
left `earliestDay` null; the streak loop then ran with `cursor = null`
because `null <= Date` is true in JS. Guarded with an early return.

**Cross-account references (backend).** Ownership of the row being
edited was always checked, but not of rows a request *points at* - a
request could attach a session/task/deadline to another account's tag
or task, or a tag to another account's budget, and the response joins
then returned that account's tag name/task title. New
`lib/ownership.js` (`requireOwnedReferences`) checks any `tag_id`,
`task_id`, `budget_id` in a POST/PATCH/PUT body, mounted once ahead of
all authenticated routers in index.js so new routes are covered
automatically.

**Bad input returned 500s.** New `lib/validate.js` (`validateInput`,
same mount point): malformed ids in the URL -> 404; invalid
started_at/ended_at/remind_at, due_date, due_time, recurrence, color,
over-80-char tag/budget names, invalid IANA timezone, and bad
`from`/`to` filters -> 400 with a specific message. All were previously
Postgres errors surfacing as generic "failed to ..." 500s.

**Smaller:** the Deadlines form's two `TimePicker`s were missing
`className="fd-select"` (rendered as an unstyled native button next to
the styled date field); the deadline "Log" hours form had try/finally
with no catch (a failed request did nothing visible) - now shows the
error; the pace banner read "0m/day over the last 0 days" for accounts
with no completed day yet - now explains when it'll appear.

**Checked, not changed:** past-due reminders under "Coming up" are
intentional (see computeWeeklyReview's comment); tag/budget name
uniqueness is already per-user; DELETE of another account's id returns
204 but deletes nothing (scoped WHERE) - harmless, left alone.

`npm run build` clean, `node --check` clean on all backend files.
**Not verified:** a real iPhone (the freeze reproduction is the closest
available stand-in); Google Calendar and push flows (no credentials in
the test environment).

## Production-readiness pass (Oct 2026)

Audited the app against a long production checklist, reproduced the
findings against a real Postgres, then fixed them. Every fix below has a
test in `backend/test/` that fails on the old code.

### Real bugs fixed
- **One request could crash the API for everyone.** `{"name": 5}` to
  `POST /api/tags` threw inside an async handler; Express 4 doesn't catch
  that, Node exits. All routers are now `asyncRouter()`
  (`lib/asyncRouter.js`) which forwards errors to the handler in `app.js`;
  `lib/validate.js` type/length-checks every field.
- **Analytics dropped your newest data past 5,000 sessions**
  (`ORDER BY started_at ASC LIMIT 5000`). Now the newest 20,000.
- **Deadline "overdue" never fired**, and dates shifted a day on non-UTC
  servers: node-pg turned DATE into a JS Date, so
  `String(due_date).slice(0,10)` was "Thu Oct 01". DATE is now parsed as
  a plain string (`db.js`). This also fixed Google sync of deadlines,
  which was sending a timestamp where Google wants a date.
- **Duplicates:** "done" twice on a recurring deadline/task spawned two
  next occurrences (the comment said it was guarded; only tasks.js was).
  Now transactional with `FOR UPDATE` on the previous status. Reminders
  convert once. POSTs take an `Idempotency-Key` (`lib/idempotency.js`),
  which the frontend sends on every POST and re-sends on retry.
- **Negative durations** via PATCHing only `ended_at`. Checked against
  the stored row + a DB CHECK constraint.
- **Cron:** overlapping ticks double-sent reminders (now an advisory lock
  and claim-then-send); recurring reminders drifted an hour at DST (now
  stepped in local time, `lib/time.js`); a missed day caused a burst of
  catch-up pushes (now skips to the next future occurrence); Google
  busy-blocks used the server's 9pm, not the user's.
- **Every boot ran ~40 ALTER TABLEs** (exclusive locks on every deploy
  and cold start). Replaced by versioned migrations (`src/migrate.js`,
  `src/migrations/`): run only when pending, advisory-locked,
  `lock_timeout 5s`, with `down` for rollback. 001 is the old schema
  verbatim (idempotent, so existing databases just get it recorded).

### Security
Session id rotated at login; Google login now has `state` and only links
verified emails; Origin check against CSRF; layered login rate limits
(the old IP+email key let one IP spray unlimited emails); logout
unsubscribes push and clears per-person localStorage; Google tokens and
MFA secrets AES-GCM encrypted (`TOKEN_ENCRYPTION_KEY`); DB TLS
verification via `DATABASE_SSL_CA`; idle + absolute session expiry;
audit log; structured, redacted logs; CSP and security headers on the
frontend (`vercel.json` - the offline page's inline script moved to
`offline.js` for it). Dependencies: 0 advisories (Express 4.22.3,
Vite 7.3.7).

### New features
Password reset (email via Wynmail), TOTP two-step verification with recovery codes,
change password, sign out other devices / everywhere, security activity,
full account export, account deletion - all in Settings → Account &
security (`AccountSecurity.jsx`) and `routes/account.js`.

### Process
`npm test` (29 integration tests), GitHub Actions CI with a
migration up/down/up check and a deploy gated on CI, Dependabot,
CODEOWNERS, frontend ESLint config, OPERATIONS.md (deploys, rollbacks,
migrations, secrets rotation, backups/restore drill, monitoring,
runbooks, "things only a person can do"), SECURITY.md.

### Not done / needs a person
Provider setup (Supabase backups + PITR + a restore drill, uptime and
error monitoring, cost alerts, Wynmail sending domain, Google OAuth
verification), terms + privacy policy, moving accounts into a company
name. All listed in OPERATIONS.md. App.jsx (1,100 lines) and analytics.js
(1,700) are still unsplit - worth doing with frontend tests in place
first. Rate limits are in-memory (fine for one instance).

### Email: Wynmail instead of Resend
`lib/mailer.js` now calls Wynmail's `POST /v1/emails` with
`WYNMAIL_URL` + `WYNMAIL_API_KEY` (no Resend SDK or key in FocusDial).
Each reset email carries an `Idempotency-Key` derived from its reset
token, so the mailer's retries (5xx, timeouts, 409 "still processing":
2 retries, 60s timeout for a cold Wynmail) can't deliver a link twice;
422/429/400/401 aren't retried. The reset request answers immediately
and sends in the background, so response time doesn't reveal whether
an account exists. Verified end to end against a local copy of Wynmail
(console provider): delivered, idempotency key recorded, suppressed
address refused once with a logged 422. `test/mailer.test.js` covers it
against a fake Wynmail.

## Redesign (Dec 2026): editorial "paper" look, focus room, Plan tab

Implements the FocusDial redesign mockups (Today, Focus room + wrap-up,
Insights, Deadlines, Budgets & reminders). Frontend only; no backend or
schema changes.

**Visual system.** Tokens at the top of `App.css` were replaced: light
"paper" (cream page, white cards, near-black ink cards, orange action;
blue/yellow/pink/green accents) is the default, dark is the same system
inverted. Old token *names* (`--walnut`, `--parchment`, `--brass`...) were
kept and remapped so untouched components follow along. New styles live in
the "FocusDial redesign" block at the end of `App.css`; obsolete rules for
the rebuilt components (hero, heatmap, dial, tab nav, budget cards) were
deleted rather than overridden. Fonts are Instrument Serif / Inter /
JetBrains Mono, **self-hosted via @fontsource** (imported in `main.jsx`)
instead of Google Fonts, so the installed PWA renders correctly offline.

**Navigation.** Five tabs in a floating pill: Today, Insights, Deadlines,
Plan, Settings. Budgets and Reminders merged into **Plan**
(`PlanView.jsx`). Old `?tab=budgets` / `?tab=reminders` links map to Plan;
the manifest shortcut now points to `?tab=plan`. The brand bar (bell,
avatar -> Settings) shows on Today only; the theme toggle lives in Settings.

**Focus room** (`FocusRoom.jsx`, driven by `TimerPanel.jsx`). Starting a
session opens a full-screen room (portal to `<body>`): tick dial filling
toward the linked task's estimate (sweeps hourly when there is none),
"before this / Nth session / your peak" stats, Stop & save. Minimising is
remembered per session id (module-level, since TimerPanel unmounts on tab
switch). Stop & save opens a **wrap-up** (rating, note, mark task done)
*before* stopping; Done calls `/stop`, then PATCHes `ended_at` back to the
moment Stop & save was tapped if more than 5s passed, so rating time isn't
counted. "Back to the timer" cancels. Hiding the page on the wrap-up
commits it, so a session isn't left running by accident. Starting from a
deadline card now jumps to Today, where the room opens.
`TimerPanel` also gained `runningRef`: the 60s poll's closure previously
always saw `running === null`, so each poll looked like a new session.

**Data additions** (`analytics.js`): `computeMonthlyReview` (Insights'
Week/Month toggle, same-span comparison with last month) and per-weekday
`dayTotals` on each budget. `formatDuration` now prints whole hours as
"6h", not "6h 0m".

**Kept, restyled:** every existing card (risk digest, weekday, comparative,
focus quality, steadiness, estimate accuracy, records, trend, session log,
open slots, daily ritual, backfill). The heatmap is now a Monday-aligned
calendar (4 weeks, expandable to 12). The 0-100 consistency *score* card
was renamed "Steadiness" so it doesn't share a name with the heatmap.

**Lint note:** `npm run lint` only checks `.js` (ESLint 8 needs `--ext
.jsx`). With `--ext .js,.jsx` the only findings are pre-existing
`react/no-unescaped-entities` apostrophes.

## App polish + notifications (Dec 2026, pass 2)

**App feel.** Zoom is locked (`maximum-scale=1, user-scalable=no` plus
`touch-action: manipulation` for double-tap), a deliberate product call
for the installed app: type is sized to be readable without zoom, and
OS-level text size/magnifier still work. UI chrome isn't text-selectable
(inputs are), there are no underlined links anywhere (link-style buttons
are pills, see "App polish" at the end of `App.css`), every button has
press feedback, and inputs are 16px+ so iOS doesn't zoom on focus.

**Focus room fits one screen.** The dial is sized by `min(width, 44dvh)`
and the clock scales with it via container-query units, so the room and
the wrap-up (including "Back to the timer") fit down to 360x690.

**Restyled:** notification panel, toasts, bottom sheets/dialogs,
dropdowns and date pickers, switches, session log, Settings (incl. tag
and budget managers), sign-in, trend/secondary Insights cards. Older
cards' small-caps labels now render as serif card titles.

**Idle nudge ("Time to refocus").** New migration `004_idle_nudge`
(settings: `automation_idle_nudge`, `idle_nudge_minutes` 30-720,
`active_hours_start/end`, `last_idle_nudge_at`). `checkIdleNudge` in
`routes/cron.js` pushes when nothing's been logged for the threshold
inside active hours - idle measured from the later of the last session's
end and today's window start, one nudge per idle stretch, never while a
timer runs, skipped on the rest day and for accounts with no sessions in
14 days. App.jsx has the in-app twin (confirms with
`GET /sessions/running` first, since TimerPanel may not have reported
yet). Configurable under Settings -> What to notify me about.
Tests: `backend/test/idle-nudge.test.js`.

**Duplicate risk reminders fixed.** `POST /reminders` with an
`auto_source_*` now dedupes server-side (pending, or created within 6
days for budgets / 20h for deadlines) and answers `{deduped: true}`;
the client keeps that source quiet for the session. Previously each
dismissed "budget is behind" reminder was recreated on the next open.

**Bell.** Repeats of the same notice merge into one entry with a count,
and entries carry a `tab` - tapping one opens that screen.

## Accent colours (Dec 2026)

Settings -> Appearance -> Accent colour: Ember (default orange), Cobalt,
Moss, Plum, Rose. Stored per device like the theme (`focusdial-accent`
in localStorage, `hooks/useAccent.js`) and applied as
`<html data-accent="...">`. `public/boot-theme.js` (a file, not inline -
the CSP only allows same-origin scripts) applies the saved theme and
accent before first paint, so there's no flash of the default colours.

The palettes live in App.css under "Accent colors". An accent changes
more than buttons: each one has its own light and dark surface tints
(page, chips, raised fields, the near-black ink cards and the focus
room), so the whole app leans toward it the way the cream page leans
toward Ember. `--on-accent` is the text colour on accent fills (white for
Cobalt and Plum, near-black for the rest); `--blue` is each accent's
contrasting second colour (the "Do this next" card, the focus-rate tile).
Heatmap steps are `color-mix`ed from the accent. Rules in the redesign
layers use these tokens instead of literal oranges - keep it that way when
adding styles, or new UI will stay orange under other accents.
`useStatusBarColor` keeps `<meta name="theme-color">` matched to the
resolved page colour.

Also fixed: `main.jsx` reloaded the page on a first-ever visit (the
service worker's initial install fires `controllerchange`), which lost
`?tab=` deep links. It now reloads only when an older worker was in
control, i.e. on an actual update.

## Settings reorganised (Dec 2026)

Ordered by how often things are changed: Focus goals, Tags, Weekly
budgets, Notifications, Appearance, Connected apps, Your data, Account
(Delete account last). Every section except Appearance and Connected apps
collapses behind a header with a live one-line summary; Notifications'
subgroups (Time to refocus, Reminders and deadlines, Streak and habits,
Weekly digest, In-app alerts) collapse too. Open/closed state is kept per
device (`fd-settings-open` in localStorage). Bodies mount only while open,
so Account's security panels no longer fetch until Account is opened.

Moves: the full-account JSON download now sits in "Your data" with
session export and reset (`AccountSecurity` takes
`showDataDownload={false}` there); "This device" name moved to Account;
time zone moved to Notifications. `scrollTarget` deep links ("budgets",
"tags", "notifications") open their section before scrolling to it.

## Motion pass: app-like springs (Dec 2026)

Goal: motion should feel like a native app, not a website. Everything now
moves on springs with a deliberate, solid bounce.

- **One motion vocabulary.** `src/motion.js` exports four springs
  (`snappy`, `smooth`, `bouncy`, `fill`), press presets and `haptic()`.
  `main.jsx` wraps the app in `<MotionConfig transition={spring.smooth}
  reducedMotion="user">`, so any motion element without its own transition
  (list layout reflow especially) springs too, and framer-motion drops
  transform/layout motion for OS "reduce motion" users. CSS-driven motion
  uses the matching `--ease-spring` / `--ease-bounce` `linear()` curves at
  the top of `App.css`, with bezier fallbacks for older browsers.
- **Taps feel instant.** The old permanent universal 0.35s colour transition
  is gone; `hooks/themeFade.js` adds `.fd-theming` to `<html>` only while a
  theme/accent switch (or OS light/dark flip) is happening. Note: the
  HANDOVER rule above about adding colour terms to new `transition:` rules
  no longer applies; the `.fd-theming` rule is `!important` and covers them.
  Pressables squash on `:active` (90ms) and spring back on release
  (`transform 520ms var(--ease-bounce)`). Every `:hover` rule now sits in
  `@media (hover: hover) and (pointer: fine)` so touch never gets sticky
  hover states.
- **Tabs slide by direction.** `TabPanel` gets `dir` (+1/-1 from tab
  order) and slides 36px in from that side with a spring. Same safety as
  before: the class is removed by a timer, never by waiting on animation end.
- **Sheets.** `components/Sheet.jsx` (portal to body) is used by
  ConfirmDialog, NamePromptModal and DailyPlanModal: bouncy rise, drag down
  to dismiss (distance 120px or flick 650px/s), backdrop dims with the drag,
  rubber-band when pulled up. Sheets whose content scrolls are only draggable
  by the handle.
- **Swipe rows** run on motion values (no per-frame re-render), tick a haptic
  and pop the icon when crossing the threshold, and fly off on delete (the
  action fires at the same time, so the confirm sheet rises immediately);
  they spring home if the delete is cancelled.
- **Moments.** Task checkbox fills and draws a tick for ~320ms before the
  row leaves; list items pop in with scale; the timer and focus-room clocks
  roll changed digits (`RollingClock.jsx`); the focus room expands up with a
  bounce; the active tab label pops in. Haptics (Android only, since iOS has
  no web vibration API) on tab tap, session start, session saved, task done,
  swipe threshold and sheet dismiss.

Verified in headless Chrome against a stubbed API (tab slide overshoot,
sheet drag/spring-back/dismiss, swipe armed state, cancel spring-back,
check pop, no console errors). Not yet felt on a real phone.

## Material You dynamic colour + adaptive icons (Dec 2026)

- **Any colour → full palette.** `src/dynamicColor.js` uses Google's
  `@material/material-color-utilities` (HCT + tonal palettes) to turn one
  seed colour into every accent/surface token for light and dark, emitted as
  CSS scoped to `[data-accent="dynamic"]` with the same selector shapes as
  the preset blocks in `App.css`. Action colour keeps the seed's own chroma
  (fidelity-style), surfaces are tinted gently toward the seed hue, soft
  fills use a capped chroma so vivid seeds don't go neon. The second accent
  (`--blue`) rotates away if the seed is itself bluish.
- **Picker** (Settings → Appearance): System, the 5 hand-tuned presets
  (unchanged), and Custom (native colour input). Stored in localStorage:
  `focusdial-accent` (id), `focusdial-accent-seed` (custom hex),
  `focusdial-accent-css` (generated CSS, injected by `public/boot-theme.js`
  before first paint so there's no flash).
- **System accent** reads CSS `AccentColor` via a probe element
  (`readSystemAccent`), re-read on every return to foreground. Availability
  as of Dec 2026: Firefox for Android shares the Material You colour;
  Chrome shares the OS accent on desktop (scoped to installed apps); Chrome
  on Android does not (privacy, since it's wallpaper-derived). Where it's
  unavailable the app falls back to Ember and shows a short note. A browser
  that supports the keyword but isn't scoped in may return its own default
  (often blue); there's no way to tell those apart from script.
- **Icons.** Added `icon-maskable-*` (mark shrunk into the 80% safe zone so
  circular/squircle launchers don't clip the corners) and
  `icon-monochrome-*` (white mark on transparent). The manifest declares
  `monochrome` so Android themed icons will work if/when Chrome's WebAPK
  minting supports it; the monochrome icon is already used now as the
  notification badge (`sw.js`, `push.js`), where Android requires a
  single-colour silhouette.

## Visual identity pass (Dec 2026)

- **Expressive shapes:** scalloped "cookie" silhouettes (`--shape-cookie-9`,
  `--shape-cookie-12` at the end of `App.css`, generated as
  r = 1 + a·cos(nθ) SVG masks) on the avatar, the Start button's play
  badge (breathes), the selected accent swatch, and a slowly rotating plate
  behind the focus-room dial. Start button morphs pill → rounded rect under
  the finger; selected chips morph pill → rounded square.
- **Living focus room:** `.fd-room__aura` (FocusRoom.jsx): three large
  accent-coloured radial blobs drifting/breathing (~7s cycle) behind the
  timer; `--aura` (0→1 over 50 min) raises their strength as the session
  goes on. Transforms only, no blur filters.
- **Scoreboard:** HeroCard now shows today's focus time and the streak in
  big 800-weight numerals (`.fd-score`), counting up once per app launch
  only. The streak pill moved into the scoreboard; week/all-time pills stay.
- **Milestones:** `src/confetti.js` (no dependency, canvas, removes itself)
  plus a success haptic and toast when the daily goal is crossed or the
  streak grows while the app is open; once per kind per day
  (`focusdial-celebrated-goal` / `-streak` in localStorage).
- **Paper grain:** `body::after` fixed SVG-turbulence tile at 7% (9% dark).
  If it ever costs scroll performance on low-end Android, set
  `--grain-opacity: 0` or remove the rule.

## Android app (Dec 2026)

`frontend/android/` is a Capacitor 8 Android project (app id
`app.focusdial`) that loads the live site https://focusdial.vercel.app
in Android System WebView (`capacitor.config.json` → `server.url`), so UI
deploys reach the app without a new APK. Build steps: `android/BUILD.md`.
Capacitor 8 (not 9) on purpose: 9's CLI requires Node 24.

- `src/native.js` is the only web-side bridge, and is a no-op outside the
  app: native Material You seed (`DynamicColorPlugin.java` reads
  `system_accent1_500`), native haptics (motion.js calls it first), status
  bar icon style from `--page`, and Google flows via Custom Tab + deep link.
- Themed icon: `res/mipmap-anydpi-v26/ic_launcher.xml` has a
  `<monochrome>` layer (vector, `res/drawable/ic_launcher_monochrome.xml`).
- Downloads: `MainActivity` hands WebView downloads to DownloadManager
  with the session cookie.
- **Pending backend work:** `android/BACKEND_CHANGES.md` (Google sign-in
  and Calendar connect in the app). Until `/api/auth/config` returns
  `appGoogleLoginEnabled: true`, the app hides the Google button.
- Not yet: native push (needs FCM). Web Push doesn't work in WebViews.
- Not compiled in this environment (no Android SDK access); XML was
  validated and `cap sync` ran clean. First Gradle build happens on the
  developer's machine.

**Gradle pin (Dec 2026):** the Android wrapper is on **Gradle 9.5.0**, so it
builds with Android Studio's bundled Java 25. Gradle 8.14 can't run on Java
25, and Gradle 9.6+ removed an internal API that AGP 8.13 (Capacitor 8)
depends on. Don't bump past 9.5 until moving to Capacitor 9 / AGP 9.
`android/build.gradle` uses `rootProject.layout.buildDirectory` because
`buildDir` was removed in Gradle 9. First successful build: 23:36, 17 Dec,
on the developer's machine.

**Google in the Android app, done:** see `frontend/android/BACKEND_CHANGES.md`.
The website's Google flows are unchanged (the app paths are keyed on
`?client=app` and a browser-session marker). Backend suite: 54 existing + 7
new tests pass against Postgres 16.

## Push notifications in the Android app (Dec 2026): code done, Firebase setup pending

The Android app (Capacitor shell) now gets server push through **Firebase
Cloud Messaging**, alongside Web Push for browsers and the PWA. Android
System WebView has no Web Push, which is why the app needs its own path.

### How it fits together
- **Backend.** `sendPushToUser` in `src/lib/push.js` is still the one choke
  point (cron automations + `/notify`). It checks the `push_enabled`
  master switch, then sends Web Push (only if VAPID is set; this used to
  return early for the whole function) and then FCM via `src/lib/fcm.js`.
  FCM tokens live in `native_push_tokens` (migration `007_native_push.js`,
  token unique, FK to users with cascade). Tokens FCM reports as
  `registration-token-not-registered` / `invalid-registration-token` are
  deleted; any other failure keeps the token.
- **Routes** (behind `requireAuth`): `POST /api/push/native/register
  {token}` upserts and moves the token to the current user (one phone,
  whoever is signed in now); `POST /api/push/native/unregister {token}`.
  `GET /api/push/public-key` now also returns `nativeConfigured`.
- **Cleanup.** Password reset deletes the user's tokens; "sign out other
  devices" deletes all but `currentNativeToken`; account deletion
  cascades. Logout goes through `disablePush()` in the app like on the web.
- **App.** `src/native.js` has `registerNativePush` / `unregisterNativePush`
  / `refreshNativePushToken` / `listenForNativePushTaps`. `src/push.js`
  routes `isPushSupported` / `getPushStatus` / `enablePush` / `disablePush`
  to them when `isNativeApp()`, so Settings and sign-out are unchanged.
  The token is kept in `localStorage` (`focusdial-native-push-token`).
  `App.jsx` calls `initNativePush()` once on load: re-fetches the token
  (FCM rotates them) and listens for taps. A tap opens the payload's `url`
  (`/?tab=today` etc., the same field Web Push uses).
- **Old APKs** (built before the plugin was added) report the plugin as
  unavailable, so Settings tells them to update instead of offering a
  button that can't work.
- **Android.** `res/drawable/ic_stat_focusdial.xml` (status-bar icon),
  manifest meta-data for default icon/colour/channel, `POST_NOTIFICATIONS`
  permission (Android 13+ asks at runtime). Channel id **`focusdial`** is
  created by the app on Enable; the backend sends to the same id. Keep
  `native.js`, `lib/fcm.js` and `strings.xml` in sync if it changes.
  `capacitor.config.json` sets `PushNotifications.presentationOptions` to
  alert+sound so a push also shows while the app is open, like the
  service worker does on the web.
- **Tests:** `backend/test/native-push.test.js` (FCM stubbed through
  `_setFcmSenderForTests`).

### Owner setup still needed (do this BEFORE building the APK)
1. console.firebase.google.com → Add project (can reuse Google Cloud
   project `focus-504520`).
2. Add an Android app, package name **`app.focusdial`**. Download
   `google-services.json` → `frontend/android/app/google-services.json`.
   `android/app/build.gradle` applies the google-services plugin when the
   file exists. It's now git-ignored (root `.gitignore`). **An APK built
   without this file crashes when you tap Enable**, because Firebase isn't
   initialised.
3. Project settings → Service accounts → Generate new private key. Paste
   the JSON, on one line, into Render as `FIREBASE_SERVICE_ACCOUNT`.

### Running-session notification in the app (Dec 2026)
Native, no FCM involved: `android/.../SessionNotifier.java` (builds it),
`SessionActionReceiver.java` (buttons), `SessionNotificationPlugin.java`
(JS bridge, registered in `MainActivity`), layout
`res/layout/notification_session.xml`.
- Shows tag, a big live timer (an Android `Chronometer`, so it ticks with
  the app closed), "Started 9:42 AM · task · rating", and a **Stop** button.
- Can't be cleared while running: `setOngoing`, plus a delete intent that
  re-posts it if swiped away (Android 14+ allows swiping ongoing ones).
  No foreground service on purpose: nothing needs to run, the system
  draws the timer.
- Stop → `POST /api/sessions/:id/stop` from native code with the
  WebView's cookie (`CookieManager`), then a "Saved · 47m · Tag — How
  focused were you?" notification with Focused / Okay / Distracted →
  `POST /api/sessions/:id/quality` (new route: Android's HttpURLConnection
  can't PATCH). 404 on stop = stopped elsewhere, notification removed.
- State lives in SharedPreferences (`focusdial_session`) so the receiver
  works with the app's process dead. Channel `focus_session`, low
  importance (silent).
- JS: `push.js` `showRunningSessionNotification` / `clear…` route to
  `native.js` in the app; `TimerPanel` refreshes on the plugin's
  `stopped` event and re-posts when the in-app rating changes.
- Two layouts: `notification_session_small.xml` (collapsed: one row,
  tag + "Started…" left, timer right; a collapsed custom view has a fixed
  short height, and a stacked layout got its last line cut off) and
  `notification_session.xml` (expanded: big timer, details, Stop).
- The start time is sent as `ms + 0.5`: a whole-number ms timestamp is a
  Long on the Java side, and Capacitor's `getDouble` returns null for
  Longs (that's why the first build showed nothing). The plugin now reads
  any Number.
- **Pinned near the top:** `SessionTimerService` is a do-nothing
  foreground service (type `specialUse`) that holds the timer as its
  foreground notification while a session runs; Android ranks FGS
  notifications above ordinary ones. Started from the plugin's `show()`
  (app in foreground, as Android requires), stopped by
  `SessionNotifier.cancelRunning`. Falls back to a plain notification if
  Android refuses. `FOREGROUND_SERVICE_IMMEDIATE` skips the ~10s FGS
  delay. Channel `focus_session_live` is default importance but silent
  (the old low-importance `focus_session` is deleted).
- **Colour:** `@color/notification_accent` = Material You
  (`system_accent1_600` light / `_200` dark, `values-v31`,
  `values-night-v31`), brand orange below Android 12. Also the manifest's
  default FCM colour; `lib/fcm.js` no longer sends a fixed colour.
- Known gaps: a session stopped on *another device* keeps its
  notification until this phone's app next opens (refreshRunning clears
  it); after a phone reboot it reappears when the app is opened.
- Tests: `backend/test/session-notification.test.js`.

### Not done
- App-driven pushes (`maybePushEvent`) rely on `document.visibilityState`
  going hidden when the app is backgrounded; Android may pause the WebView
  before the request goes out. Cron-driven pushes are unaffected.
- Not tested on a real phone from this sandbox (no Android SDK/device).
  Backend tests and `cap sync` are verified.

## Breaks: time away from the app (Dec 2026)

**Problem.** The owner stopped using the app Oct 30 and came back Dec 17.
Every look-back window counted back plain calendar days and zero-filled
them, so the 48 empty days swamped the 30-day average, the 14-day
steadiness and the 56-day weekday comparison ("322% more on
Thursdays"), made deadlines look hopeless and left the usual-times
nudges with nothing to learn from.

**Rule.** A run of **7+ days in a row with nothing logged is a break**.
Windows walk back over *active history*: they step over breaks and
reach further back, so pre-break data still counts and ages out
naturally as new sessions come in. Gaps of 1–6 days still count as zero
days. Nothing is deleted. Owner's choices: 7 days, keep all old data.

- Frontend: `analytics.js` "Breaks" section: `BREAK_MIN_DAYS`,
  `activeHistoryDays`, `computeLatestBreak`. Used by
  `computeAvgDailyFocusSeconds` / `…WindowDays`, `computeConsistencyScore`,
  `computeComparativeInsights` (all take `{ skipBreaks }`), and
  `computeSummary(…, skipBreaks)`. `TrendChart` leaves empty completed
  weeks/months out of its average line (an empty week is a break by
  definition).
- Backend: `src/lib/breaks.js` (same rule; keep in step). Used by cron's
  deadline-pace average and `lib/habitData.js` (usual-times nudges learn
  from the last 42 *active* days; `computePeakHours` takes a `days` set).
- Setting `skip_breaks` (migration `008_skip_breaks.js`, default true),
  toggle under Settings → Streak ("Skip breaks in stats").
- "Welcome back" banner in `App.jsx` while away and for 3 days after
  returning, with "Count it anyway" (turns `skip_breaks` off).
  Dismissal is remembered per break in localStorage.
- **Streaks are not preserved across a break on purpose**: if they were,
  missing 1–6 days would break a streak but missing 7+ wouldn't. The
  longest-streak record is unaffected.
- Tests: `backend/test/breaks.test.js`.

## Adaptive learning (Dec 2026)

**Goal.** Make the app feel like it understands the person: learn from how
they *react* to it, not only from their sessions, follow them as they
change, and let them correct it. All in-house: small per-user models in
plain JS, no outside AI service, each person's data trains only their own.

**0. Time zone bug in the quality model (fixed).** `trainQualityModel` ran
on Render (UTC) and read hours with `getHours()`, while the app predicts
with the phone's local hour. Every user's hours were learned shifted by
their UTC offset (1h in Lagos, 5-8h in the Americas), and days split at
UTC midnight. Training now goes through the user's zone (`localParts` in
`lib/qualityModel.js`). Models are versioned (`quality-2`); an older
model is never served (`routes/qualityModel.js` returns null) and the
cron fallback replaces it on the next tick.

**1. Learning from reactions.**
- `learning_events` table (append-only log, in the account export) and
  `user_models` (per-user `nextup` adjustments + `corrections`).
  Migration `011_adaptive_learning.js`.
- **Next up weights per person** (`lib/nextupLearning.js`). Starting a
  task from Next up while others were on offer = "chosen > each other";
  "Not this one" = a weaker "next > skipped". One Bradley-Terry gradient
  step per reaction on theta_k, where w_k = base_k * exp(theta_k),
  renormalised to sum to 1. Clamped to +-1.2 (~0.3x-3.3x default) and
  pulled gently back to default (PRIOR_PULL), so nothing is switched off
  or allowed to dominate, and old habits fade. Simulated: agreement with
  a consistent picker goes from 50% to ~75% within ~10 picks; a random
  picker stays near default. `NextUpCard.jsx` sends the events
  (fire-and-forget), "Why this?" uses the learned weights.
  `BASE_WEIGHTS` must equal `PRIORITY_WEIGHTS` (a frontend test checks).
- **Nudge timing that learns** (`lib/nudgeBandit.js`). Per weekday+hour
  slot, a Beta posterior on "a start nudge here gets a session going"
  (same "answered" rule as the 3-strike back-off), prior borrowed from
  the person's overall answer rate, same hour on other weekdays at 0.3
  weight, evidence half-life 45 days. Thompson sampling: send if the draw
  is >= 0.3. Always sends until 6 nudges have a known outcome (was 3
  until the App round: with 1 of 3 answered it held nudges back at random,
  which made a habit-nudge test flaky and was too eager on thin data). A held-back
  nudge is claimed with `habit_nudges.skipped = true` so later ticks in
  the hour don't re-roll; every "was a nudge sent?" query ignores skipped
  rows. Simulated over 20 weeks: an 80%-answered slot is always sent, a
  5%-answered slot drops to ~6-8 of 20. Settings → usual times now says
  which times rarely help and how many were held back (`/habit/peaks`
  returns `responseRate`, `nudgesJudged`, `skippedLast30Days`).

**2. Learning from every session.** The quality model's labels now
include implicit ones: a timer session with a planned length that ran
>= 90% of it counts as a good one, < 60% as stopped early, each at weight
0.4 (a rating is 1). A second model, **completion**
(`trainCompletionModel`), predicts P(finish N planned minutes now);
`learning.js suggestLengthToday` picks the longest of 25/50/90 (+ the
sweet spot) with P >= 0.7, only within the range of lengths the person
has actually planned (`plannedMin`/`plannedMax`, no extrapolating to 90
for someone who only ever did 25s and 50s). It becomes the default
length (before the sweet spot) and shows under the length chips.

**3. Day-one learning, recency, rhythm shifts.**
- Every sample fades with a 30-day half-life; the L2 penalty is now a
  real prior (not divided away), so a model starts at 15 effective labels
  (was 40 ratings) and its weights grow only with evidence. `confidence`
  = n/(n+25) travels with the model, and the frontend blends the
  prediction toward neutral by it (`qualityFactorForTask`).
- Refit a few seconds after any session change: a router-level hook in
  `routes/sessions.js` calls `scheduleRetrain` (debounced 4s,
  `lib/modelTraining.js`), newest 2,000 sessions, a few ms. The cron
  check is now a daily fallback (also catches old-version models). The
  app refetches the models 8s after history changes.
- Resetting Sessions (Settings → Reset) also deletes models, learned
  weights, corrections and the events log.
- **Rhythm shift** (`learning.js computeRhythmShift`): over active days
  only (a break is not a shift), tries every before/after split of the
  last 120 days (recent side 8-45 active days) for *when* (circular mean
  of each day's focus centre) and *how much* (hours/day); reports the
  clearer one if it's big (>= 1.5h moved or >= 35% volume) and clear
  (Welch t >= 3). When found, the profile re-learns the peak window from
  sessions since the shift (`computeProfile`), the weekly note leads with
  it, and You shows it.

**4. Corrections.** "That's not right" on You findings (peak hours,
sweet spot, weekday hours, estimates, follow-through, rhythm shift,
today's length) → `POST /learning/corrections {key, signature}`. The
finding is hidden and stops steering what it steered (peak → Next up's
peakFit, sweet spot / today's length → default session length, rhythm
shift → no re-learning from it). Holds 60 days and only for that
signature, so a *different* finding in the same spot shows again. Listed
at the bottom of You with Undo (`DELETE /learning/corrections/:key`).

**You page** gets a "What I'm picking up" section: rhythm shift, today's
length, how Next up ranks for you (after 5 reactions), and the model's
status (ratings + implicit sessions, confidence).

**Frontend/backend mirror.** `frontend/src/learning.js` builds the same
feature vectors as `backend/src/lib/qualityModel.js`;
`frontend/test/learning.test.js` imports the backend file and fails on
any drift (vectors, deep-work flag, versions, base weights).

**Also fixed while testing.**
- `TasksWidget.jsx` `relativeDay` used an undefined `d`: any task due
  2+ days away (or 2+ days overdue) crashed the whole Today tab.
- Why it wasn't caught: ESLint 8 given a folder only lints `.js`, so no
  `.jsx` file was ever linted. `npm run lint` now passes `--ext .js,.jsx`;
  `react/no-unescaped-entities` (style only) is off. 8 pre-existing
  unused-import warnings remain.

**Verified.** Backend: 111/111 against real Postgres 16 (9 new in
`test/learning.test.js`), migration 011 up/down/up on a fresh DB.
Frontend: 24/24 tests (17 new), lint, build. Ran the full app locally in
Chrome with a seeded account (rhythm moved 9am → 2pm 25 days ago):
Today, Next up, timer hint, You page and a correction + Undo all checked
by screenshot.

**Not verified.** Not on a real phone; not against production data, so
the thresholds (15 effective labels, 0.3 send threshold, 30-day
half-life, shift t >= 3) are reasoned and simulated, not tuned on real
accounts. Worth a look after a few weeks: `learning_events` volume and
`habit_nudges` skipped share.

## App round: offline, widget, tile, shortcuts, sharing, polish (Dec 2026)

**Goal.** Make the Android app feel like an app, not a website in a shell.
Needs a new APK (native code changed). The web parts also improve the
browser and installed-web-app versions.

### 1. Instant open and offline
- **Saved copy** (`frontend/src/offline.js`, IndexedDB, per user): every
  successful load is saved. On open, AuthRoot opens straight into the app
  for a returning user (cached user in localStorage) and App shows the
  saved copy at once, then swaps in fresh data. Before this, a sleeping
  Render backend meant a blank screen for up to a minute, and no
  connection meant the sign-in screen.
- **Offline actions:** session start / stop / rating and task add / finish
  work with no connection. The offline-aware calls in offline.js try the
  server and only on a *network* error (api.js `isNetworkError`; server
  errors are not offline) do it locally and queue it (the outbox). Items
  made offline get `local-...` ids, mapped to real ids as they sync.
  `api.js` fails fast when `navigator.onLine` is false.
- **Sync** (`flushOutbox`): in order, on load, on the `online` event,
  every 30s while offline, and when the timer polls. Each action carries
  its own Idempotency-Key, so an interrupted sync never saves twice. A
  "try later" failure (network, 401, 429, 5xx) stops the sync and keeps
  the rest; an outright refusal drops that one action so it can't block
  the others. A session started offline while another device started one
  is kept as a finished session up to the sync time (toast says so).
- **Backend:** `/sessions/start` takes `started_at`, `/sessions/:id/stop`
  takes `ended_at` (both within 24h back, 1 min ahead), and `POST
  /sessions` takes `source: "timer"` + `planned_minutes`, so replayed
  sessions keep their real times and stay timer sessions for the learning
  models. Tests: `backend/test/offline-replay.test.js`.
- **Unsynced actions are laid over loaded data** (`applyPending`), so
  nothing seems to vanish before it syncs. Banners: "You're offline,
  showing what's saved… N changes will sync" / "Syncing N changes…".
- Sign-out and a 401 clear the saved copy, outbox and cached user.

### 2. The bundled offline copy (Android)
- `npm run build` now also runs `scripts/build-offline-shell.mjs`: a
  second build of the same source with scripts, styles and fonts inlined
  into one file, `dist/offline-app.html` (~1.5 MB).
- `capacitor.config.json`: `server.hostname: "focusdial.vercel.app"`,
  `server.errorPath: "offline-app.html"`. Capacitor serves the error page
  from the APK at `https://focusdial.vercel.app/offline-app.html`: same
  origin as the live site, so the cookie and IndexedDB are shared.
  Checked against Capacitor 8's source (WebViewLocalServer, Bridge).
- MainActivity loads it at once when there's no network at launch;
  otherwise Capacitor falls back to it when the live load fails. It sets
  `window.__FD_OFFLINE_SHELL__`; `main.jsx` then skips the service worker
  and returns to `/` as soon as the site answers again.
- Online behaviour and the push-to-deploy workflow are unchanged.

### 3. Outside the app
- **Widget** (`FocusWidget.java`, `layout/widget_focus.xml`): today's
  total, the next task, a live timer while running, one Start / Stop
  button. Data from `QuickStart` prefs, written by the app via
  `HomeWidgetPlugin.update` (App.jsx: last session's tag, today's length,
  today's total to the minute, Next up's top task). Redrawn on every
  start/stop (SessionNotifier.save/forget) and on app resume.
- **Quick Settings tile** (`FocusTileService.java`): tap to start/stop.
- Both start natively via `SessionApi.start` (WebView cookie, like the
  notification's Stop), then show the timer notification.
- **Launcher shortcuts** (`res/xml/shortcuts.xml`): Focus 25m / 50m, Log
  session, Add task, as `focusdial://start?minutes=25|log|task` links.
  `native.js parseAppLink` → `appActions.js` → TimerPanel / TodayView /
  TasksWidget take the action when on screen (survives a cold start).
- **Share → FocusDial** (SEND text/plain → `ShareTargetPlugin`) opens
  Add task filled in (`sharedToTaskTitle`). The installed web app gets
  the same via `manifest.webmanifest` `share_target` (GET to `/`; the
  shared fields' presence is the signal) and two web shortcuts.
- Settings → **This phone**: one-tap "Add" for the widget
  (`requestPinAppWidget`, Android 8+) and tile (`requestAddTileService`,
  13+), and the fingerprint lock.

### 4. Polish
- **Back gesture**: closes the top menu / sheet / popup / focus room, then
  goes to Today, then backgrounds the app (`initBackGesture`). Predictive
  back enabled in the manifest.
- **Launch screen**: `SplashScreen.installSplashScreen` (it was configured
  but never installed); held until the page draws (max 3.5s). The in-app
  JS splash is skipped in the new APK, so there aren't two in a row; it
  still plays in browsers.
- **Fingerprint lock** (`AppLockPlugin`, androidx.biometric): optional,
  on open and after a minute away; turning it on asks once.
- **Play review** (`AppReviewPlugin`, play:review): after finishing a
  session in a strong week (5-day streak or 5h), after 2+ weeks of use,
  at most every 120 days; Play decides whether to show it.
- Haptics on Next up Start, length chips and "That's not right".
- Fix from the previous round: the learned nudge timing now waits for 6
  judged nudges (not 3) before holding any back.

### Verified
- Backend: full suite plus `offline-replay.test.js` against Postgres 16.
- Frontend: `offline.test.js` (12, fake server: offline session →
  timer session, interrupted sync, idempotent retry, conflict, refused
  action), `app-links.test.js` (3), plus earlier suites; lint; build.
- In Chrome against a local backend: backend unreachable → app opened
  from the saved copy in 2s with the offline banner; started, rated and
  stopped a session and added a task offline; back online → both synced
  (timer session, 25 min, Focused; task open) and banner cleared. The
  bundled `offline-app.html` cold-started fully offline (fonts included)
  and returned to `/` when online. Share URL → filled-in task form;
  `?start=25` → session with planned 25.
- Java: compiled every app class with javac against hand-written
  stand-ins for the Android/AndroidX/Capacitor/Play APIs used (no Android
  SDK reachable here). Catches typos and type errors in our code, not
  differences between the stand-ins and the real libraries.

### Not verified
- **Not built with Gradle or run on a phone** (Google's Android servers
  are blocked here). First build will download androidx.biometric 1.1.0
  and play:review 2.0.2. Things to check on the phone: widget appears and
  Start/Stop work with the app closed; tile add + tap; shortcuts on
  long-press; Share from Chrome; airplane mode → app opens offline; back
  gesture closes sheets; lock after a minute away.
- Starting from the widget/tile with the app fully closed may show the
  timer as a normal (not pinned) notification on Android 12+: background
  foreground-service limits; `startTimer` falls back on purpose.

### Follow-ups after the first phone test (Dec 19)
- **Focus room flickered every second.** Found from the owner's screen
  recording plus Chrome's layer tree: the rolling clock digits animated
  `transform`/`opacity` (compositor animations), and while one runs Chrome
  assumes it may overlap everything painted after it, so every tick it
  lifted the room's notice card, stat chips and buttons into their own
  layers and dropped them again (7 new layers per element in 6 seconds).
  On Android WebView each swap redrew those areas visibly. `.fd-roll__digit`
  now animates `top` and `color` instead: same roll, no layer changes
  (measured: 0 churn). Also fixes the Today running timer. If anything
  similar ever flickers: look for a transform/opacity animation that
  repeats, and check LayerTree churn with CDP.
- **Quick Settings tile kept showing "Add".** Android can't be asked
  whether a tile is added, so `FocusTileService` records it from
  onTileAdded / onTileRemoved / onStartListening and from the add dialog's
  result; `HomeWidgetPlugin.status` returns `tileAdded`; Settings shows
  "Added". The widget row does the same from the widget count.
- **Lock timing:** Settings → This phone → Lock after: Immediately
  (default), 1, 5 or 15 minutes (localStorage `fd-app-lock-after`). With
  Immediately the lock screen goes up as the app leaves, so the app
  switcher preview shows it. Trips to the app's own system screens
  (fingerprint prompt, add widget/tile dialogs, Do Not Disturb access,
  Google sign-in) don't lock if back within 2 minutes; otherwise the
  fingerprint prompt itself would re-lock the app straight after
  unlocking. Rules are pure functions (`lockOnLeave` / `lockOnReturn` in
  native.js), tested in `frontend/test/app-links.test.js`. The prompt is
  only shown while the app is in front (re-asked on each return).
- **Unlock did nothing (second phone test).** With "Lock after:
  Immediately" the web app asked for the fingerprint as the app left, but
  Capacitor reports leaving from onStop, after Android has saved the
  activity state, and androidx.biometric silently drops a prompt started
  then (no callback). The JS waited on that request forever and ignored
  Unlock taps. Now `AppLockPlugin` holds a request made while the app
  isn't resumed and shows it on ON_RESUME; keeps only the newest request
  ("superseded" / "busy" for the others, ignored by the web app); and
  AppLockScreen never blocks on an earlier request. native.js counts
  in-flight requests so the prompt can't re-lock the app.
- **Lock screen and focus room could be dragged up and down** with a
  scrollbar. Lock screen: `touch-action: none`, page scrolling frozen
  while locked. Focus room: `.fd-room__inner` had `min-height: 100dvh`,
  which in the edge-to-edge Android app came out taller than the room
  itself; now `min-height: 100%` (fits exactly; still scrolls on a short
  phone) and the room's scrollbar is hidden.
- **Focus room spacing.** The notice card sat 4px above the stats while a
  stretchy spacer floated Stop & save further down. The spacer now sits
  above the bottom group, and the notice, stats and button are spaced by
  one `--room-gap` (14px) each (App.css "Bottom group").
- **Focus room still scrolled on the owner's phone** (screenshot: header
  under the status bar, dark band below). With the Do Not Disturb chip and
  the time-up card the room was taller than the screen because the dial had
  a fixed size. Now, while the timer runs (`fd-room--running`, not editing),
  the room is exactly the screen with `overflow: hidden`, and the dial is
  the one flexible part (`flex: 1`, `container-type: size`): it takes the
  height left and stays square; clock and caption scale with `cqmin` and
  are sized to stay inside the ring. Shorter screens (<= 760px) get tighter
  header spacing. The wrap-up screen and the edit panel can still scroll.
  Measured in Chrome at 412 x 928 (the owner's phone) down to 640: no
  scrolling, everything on screen, equal gaps, text inside the ring.
- **Nothing in the app scrolled** (regression from the lock-screen fix).
  The lock screen and the focus room each saved and restored
  `body.style.overflow`; opening the app locked with a session running
  (lock first, room opens underneath) made the room save "hidden" and
  restore it on close, freezing every screen. Both now use one counted
  freeze, `src/scrollLock.js` (`freezeScroll()` returns a release), tested
  in `frontend/test/scroll-lock.test.js`. Anything else that needs to stop
  page scrolling should use it too, never save-and-restore.
- **Wrap-up buttons**: "Save & take a break" (and "Done") were the light
  variant with accent-contrast text, unreadable on the purple accent; now
  the accent `fd-room__primary` like Stop & save.


## Day dial round (Dec 26, 2026)

- **One plan, one answer.** `TodayView` owns the Next up order (`skip` rotates
  it), builds the plan with `buildDayPlan({ ...planInputs, ranked: order })`
  (`planInputs` comes from App) and hands the same result to the dial, Next up
  and the Start card. Rule: the first block is always Next up's pick; only
  later blocks move for best hours. `plan.sizes` holds each task's length even
  when nothing is planned (goal met, day over). Don't add another suggestion
  source; feed this one.
- **Best hours** always means `learned.peakWindow` (null once corrected on
  You). `buildForecast` takes it as `usualPeak`, so the forecast's peak can't
  name other hours. `summary.bestHour` is only a fallback before there's a window.
- **Dial to focus room:** `FocusRoom` measures `[data-day-dial]` as it opens and
  plays one WAAPI transform on `.fd-room__dial`. One-off on purpose: a repeating
  transform there brings back the per-second flicker.
- **Wrap-up height:** `.fd-room--impact` tightens the screen so Save stays visible
  (measured 915px high, no scrolling, three rows).
- `capacity.js` is unchanged, so it still matches the backend copy. What-if maths
  is in `whatIf.js`.
- **Not verified on a phone:** all checks were in desktop Chrome at phone sizes.

## Plans that look back (Dec 26, 2026, second round)

- **What is stored:** `day_plans` keeps one row per local day: `blocks` (the plan
  as made) and `pins` (work moved on the week view, `deadline:<id>` or
  `budget:<id>` -> minutes). The live plan is still computed in the browser.
  PUT without `replace` never overwrites a saved plan.
- **Matching** (`dayReview.js matchBlocks`): a session counts for its task's
  block, else for blocks of the same tag in order, else as unplanned.
- **Learning** needs 6 days with plans, looks back 28, and only cuts when under
  75% is kept. Limits wear off by themselves because the window moves on.
- **Pause is an ended session** with `paused_at` / `paused_left`, on purpose:
  every total in the app is `ended_at - started_at`, so no break time can leak in.
  "Paused" in the UI = the newest session has `paused_at` under 6 hours ago.
- **`extended_minutes`** is included in `planned_minutes`; models and
  follow-through subtract it.
- **Native:** `SessionActionReceiver` handles EXTEND / PAUSE / RESUME / BREAK /
  SKIP_BREAK. Any start clears a break and a pause (`SessionNotifier.startTimer`).
  Breaks sync both ways through `showBreak` / `clearBreak` / `getBreak`.
- **How the Java was checked:** no Android SDK or Google Maven where this was
  written, so it was type-checked with javac against android-34's android.jar and
  small stubs for androidx and Capacitor. The Gradle build and a phone test are
  still to do.

**Migration numbers:** see "Migrations by name" below; the next free number is 027.
**`CREATE TABLE IF NOT EXISTS` doesn't check columns:** the live database had a
different `day_plans`, so 013 and 020 "ran" and changed nothing. 023 fixed it;
the old rows are in `day_plans_before_023`. Plans were only saved from then on.

## Pages side by side (Dec 26, 2026, third round)

- **`TabPager.jsx` owns tab changes.** `setActiveTab(id)` in App.jsx slides there
  and opens the tab at its top; the bar and swipes go to where it was left.
  `activeTab` changes only when the page has arrived.
- **All five tabs stay mounted.** The current one is in normal flow (the window
  still scrolls); the others are fixed, hidden, `inert` layers, mounted one by
  one when idle and frozen: they re-render only when `rev` changes (App.jsx
  `pageRev`), also one by one. So a view's mount effects run once per app start,
  not on each visit. For timers and polls use `usePageActive()`.
- **In tests and `querySelector`,** scope to `.fd-page:not(.fd-page--side)`.
- **Hand-over uses `useInstantLayoutTransition`.** Without it every framer
  `layout` row slid in by the scroll difference.
- **A new sideways gesture** must be added to `NO_SWIPE` there (or carry
  `data-no-swipe`). Boxes that scroll sideways keep the gesture until their end.
- **Never depend on the animation finishing:** a timer lands the page anyway.
- Nothing here repeats: every animation in `flyTo.js` / `GrowModal.jsx` runs once.
- **`sessionsBeforeDip`** limits the day plan; at 0 the reason is `focus-dip`.
- **Task length order:** your estimate, else similar work (`guessByTask`), else the
  length you picked or the tag's usual.

**Migrations by name:** applied means number and name both match. From 021 on, a
number taken by something else doesn't hide a migration: it runs and is recorded
as e.g. `021_pulled_minutes`. Up to 020 a different name is only logged.
**Not verified on a phone:** the swipe was tested with real touch events in
Chrome at phone sizes, not in the Android app.

## A brain that checks itself (Dec 26, 2026, fourth round)

Step 1 of the machine learning plan below. The owner confirmed that the earlier
rounds (tab swiping, dial widget, pause, notification buttons) work on the phone.

- **The guess.** `POST /sessions/start` answers first, then `schedulePrediction`
  saves one `session_predictions` row: `p_focus` and `p_finish`, what the usual
  result said at that moment, and which model spoke. First write wins; never
  update it. A failure is logged and can't affect the session.
- **The score is worked out when read** (`predictionScore.js`, sent as `score`
  with `GET /quality-model`), so rating or editing a session later counts.
  Unrated sessions don't count for focus; open-ended and paused ones don't count
  for finishing (Pause clears `planned_minutes`).
- **The contest** (`modelContest.js`): `usual`, `patterns` (the old logistic
  model), `recent` (same, 10-day memory), `tags` (tag, part of day, length as
  groups), `blend`. Up to 120 outcomes are predicted in 10 steps, each by models
  fitted only on earlier sessions and seeing only what is known at the start.
  To win, a model must beat `usual` by 1 standard error on its odds (Brier score).
  Don't also ask it for more right calls: that was tried, and it threw out models
  that knew mornings went well 97% of the time and evenings 42%. The card explains
  such cases with `sure` / `doubt` instead. A winner stays while it is ahead (`previousKind`), so suggestions don't
  flicker. `check` on the model holds the result.
- **`kind: "usual"` must steer nothing** (`knowsNoBetter` in learning.js): Next
  up's focus factor is neutral, no length for today, flat forecast. Any new use
  of these models needs the same check.
- **Measured on simulated people:** with no pattern, about 1 in 20 got a model
  that wasn't `usual`. Real patterns were found for 41 to 59 in 100 after 20
  days, 71 to 88 after 40, 88 to 98 after 90. After a complete change of rhythm
  it took about a month to trust the new one; it says `usual` until then.
- **The test score is slightly flattering**, because the best of several models
  is shown on the same sessions that picked it. The live score isn't, which is
  why it replaces the test after 10 guesses.
- **Don't show the guess before or during a session, or before it's rated.** It
  would change what it predicts.
- `groupKeys` / `predictKind` exist in both `modelContest.js` and `learning.js`;
  `track-record.test.js` fails if they drift. Models are now `quality-3` and
  `completion-2`; older ones are ignored and refit by the next session or cron.
- **Not verified on a phone or on real data:** checked in desktop Chrome at phone
  sizes with made-up sessions.

**First look on the owner's phone (Dec 26):** 105 of 118 rated sessions felt
focused, so `usual` won: there's little left to predict. The finish model was
undecided (under 20 tested outcomes) yet still claimed "short sessions are landing
best" at 6%. `suggestLengthToday` now needs `check.decided` and a length finished
more often than not. Finishing so few planned lengths may mean the planned length
isn't meant as a target for them: ask before building on that signal.

## Odds, not guesses (Dec 26, 2026, fifth round)

Built after testing on the owner's real sessions (272, exported without names or
notes). Step 2 of the plan below, widened to the day and the week because the
owner has no active deadlines but does have a 15h weekly budget.

- **`dayOdds.js` replays past days.** Today: past days weighted by how recent they
  are (half every 14) and how alike the minutes logged by this hour are. Several
  days: 3,000 draws of day pairs, half from recent weeks and half from everything,
  with a fixed seed so odds don't flicker.
- **Days are calendar days with breaks skipped** (`activeHistoryDays`), like the
  goal, streak and budgets. The owner's gap from Oct 30 to Dec 16 was not using the
  app; the 7-day break rule already leaves it out.
- **Tested on 79 of the owner's days, each knowing only earlier ones.** Error on
  the 4h goal against their usual rate: 11% lower at midnight, 40% at noon, 63% at
  4 PM. Typical miss on the day's total: 77, 53 and 32 minutes. The 60% range held
  58%, 70% and 81% of the time.
- **Several days: about a third less error than "at this pace, yes or no", but
  still hopeful in the middle.** Said 69%, happened 52%; said 48%, happened 23%.
  `forecastBias` corrects from the app's own past misses; without it 69% meant 40%
  over the whole history. Re-check when there are a few more months.
- **Tried and dropped:** predicting when the next session starts (worse than a flat
  guess) and how long a session will run (typical miss 27 minutes on a median of 34).
- **The score on You is a replay**, worked out from sessions each time, not saved
  forecasts. So it needs no table and starts at once, but sessions added later
  count as if they'd been known.
- **Deadline odds** use all focus time and the hours of deadlines due earlier, the
  same rule as their status, so the two shouldn't contradict each other.
- **`lengthIsTarget`** (backend qualityModel.js, `TARGET_MIN_SHARE` in profile.js):
  the owner said planned lengths are a rough number. Under 40% reached, or under 12
  planned sessions, stopping early teaches nothing.
- **Not verified on a phone.** Seen in Chrome at phone size with the owner's data.

## Coming back (Dec 26, 2026, sixth round)

- **Why:** the owner forgot the app for seven weeks. The idle nudge gives up after
  14 quiet days, "usual times" after 28, and neither existed then.
- **`checkComeback`** (cron.js) runs before the other nudges. Its rows in
  `habit_nudges` have kind `comeback` and hour 0, so the unique key means one a day.
  The ones sent since the last session say which comes next; a session resets it.
- **More than 45 days quiet when the first would go out:** none is sent, so old
  accounts aren't all woken by this release.
- **No buttons on the notification itself.** On Android that needs native code and a
  new APK; tapping opens Today, where the card has both actions.
- **Active hours still apply** (default 9 to 21). The owner often starts before 8 AM
  or after 9 PM and was told to widen them in Settings.
- **`buildRhythm`** claims only when work happens, never that it goes better then.
- **To compare later:** how often the 4h goal is met, against
  11 of 62 days (days starting at 4 AM) before all this, and look
  at the live scores on You.

## The brain runs the day (Dec 26, 2026, seventh round)

The owner asked for a brain in charge of most of the app. Agreed: it acts alone on
the plan, block times, its own messages and unfinished tasks; it never changes a
deadline, the daily goal or a budget, and deletes nothing. Built: morning, changes
during the day, evening, and the log. **Agreed but not built:** (3) messages timed
by when a session changes the odds most, (4) Today reduced to one next step, (6)
trying out message times and plan sizes and keeping what works. 6 needs a few weeks
of the others first.

- **One planner.** `frontend/src/brainPlan.js` decides; the server runs a copy in
  `backend/src/brain/shared`, because the backend deploys alone. **After editing any
  file listed there, in frontend/src, run `node backend/scripts/sync-brain.mjs`**;
  `backend/test/brain.test.js` fails if a copy is stale. Never edit the copies.
- **The server is the only one that makes or changes a plan.** The app draws
  `day_plans.brain` through `planFor` in App.jsx; `brainToPlan` gives it
  buildDayPlan's shape. With the brain off, paused, closed or unreachable, the app
  plans for itself as before.
- **`inZone`** sets `process.env.TZ` around the shared code, which reads local time
  like a browser. Whatever runs inside must be synchronous.
- **`step()`** runs from the cron tick (messages) and from `GET /brain` (none). Both
  at once is safe: `rev` must match, the loser writes nothing. Log only after a
  successful save.
- **`day_plans.blocks`** stays the plan as first made; the evening counts against it.
- **Does nothing** on the rest day, before 4 AM, or after 2 quiet days (the
  come-back reminder takes over). It doesn't replan while a session runs.
- **Seen on the owner's data:** an aim of 2h 30m for a Monday, reached on 20 of his
  56 past working days without any help. It eases below 40% reached, from 5 days on.
- **Judge it by:** days reaching 4h, and the share of planned blocks done.
- **Not verified:** real messages on a phone, a real Google calendar, or how it
  feels over a full day.

## What the brain records (Dec 26, 2026, eighth round)

- **Slump** (`findSlump`): on the owner's data it holds on 28 of 66 mornings, all
  from Sep 29 to Oct 29, the month before he stopped; none before Sep 29. One
  person and one slump, and the threshold was picked with that data in view.
- **The question** (`ask`, `answer`): only after a silent block's whole time is over,
  within 6 hours, and never if anything was logged in it. A yes is the one time the
  brain adds a session; Undo deletes it only while nobody has edited or rated it.
- **`brain_events`, kind `block`:** hour, weekday, minutes, kind, tag, place in the
  plan, and `status` done / part / missed (`byHand` if it came from the question).
  Kind `message`: type, hour, weekday, and for block reminders `held`, done, target.
  Did a message work? Work it out from sessions that started after it.
- **Built in the ninth round, below:** the odds of each block being
  done, to replace `hourWeights` in `placeBlocks`; whether reminders help (held
  against sent); the best moment to suggest one more session (he starts another
  within 2 hours 37% of the time). Compare each with the simple rule it replaces.
- **Not done:** moving the day's boundary to 4 AM everywhere. 12 of his 271 sessions
  start between midnight and 4 AM, and it would change past streaks and totals.

## Learning from day one (Dec 26, 2026, ninth round)

The owner asked why this should wait 3 to 4 weeks, so it was built at once.
`frontend/src/brainLearn.js` (pure, copied to the server by `sync-brain.mjs`).

- **Changed since, see "Stress test" below: hours are no longer drawn at random.**
- **Blocks** (`blockResults`, `hourOdds`, `hourWorth`): Beta odds per hour, prior from
  `hourWeights` worth 4 results, half-life 45 days, neighbouring hours share, weekend
  and weekday half. One Thompson draw per user and day, seeded, so the plan holds
  still. From 40 blocks on, `judgeOdds` replays them; if the learned odds predict
  worse than the starting guess, plans use the plain `hourWeights` again.
- **Messages** (`messageResults`, `chooseOption`): the option is chosen and recorded
  once per block (`brain.arms`) or per day (`brain.more`), sent or not. It worked if a
  session began from 15 minutes before to 30 after the block's start, the same window
  for every option, or within 90 minutes of the last session for "One more?".
- **Claims** (`clearDifference`): best and worst of several always differ, so a
  difference is told only if shuffled results beat it at most 2% of the time. Before
  that check it claimed a pattern from pure luck 98% of the time after 5 days; now
  about 1 to 4%. Keep the check when adding anything to the list.
- **Corrections** `blockOdds`, `reminderTiming`, `oneMoreTiming` in `learning.js`: only
  results after the correction count; removing it brings the old ones back.
- **Simulated, 8 weeks, 60 made-up people:** when the best hours aren't the usual ones,
  blocks done went from 26% to 61% in week 2 and 74% in week 8. When the usual hours
  were best all along, trying others cost 1 to 6 points. Made-up people are simpler
  than real ones: expect less.
- **Check around late January 2027:** `learned.blocks.check` (learned against
  simple), and reminders sent against held. Take out what doesn't help.

## The brain plans the week (Dec 26, 2026, tenth round)

- **`frontend/src/brainWeek.js`** (pure, copied to the server): `planWeek`, `weekSlips`,
  `reviewWeek`. It never changes a budget. `planWeek` runs in `think()`; `chooseAim`
  takes `week` (raises the aim to today's share, at most to `todayOdds().high`) and
  `light` (rest day).
- **Shared evenly, not by weekday.** Tested on the owner's data: guessing a day from its
  weekday missed by 107 minutes, from recent days alone by 94, and every mix of the two
  was in between. Don't bring weekdays back without testing it again.
- **Slipping** (`weekSlips`): Wednesday to Friday, chance under 30%, once a week, not
  just after a break. Replayed on his data it speaks in 6 weeks, and all of them fell
  short of 15h (the last one wasn't over yet). `lost`: chance under 5% or over 6h a day;
  then no pushing.
- **Rest day:** `awake` in `step()`; the plan has `light: true`, which silences every
  message. He worked on 12 of 14 Saturdays with Saturday as his rest day; the review
  mentions it after 3 of 4.
- **"What next?"** (`frontend/src/nextMove.js`, `POST /brain/next`): a rule worth 4 taps,
  then his taps. His past sessions are not used: guessing the next move from them was
  right 126 of 187 times, the same as always saying "nothing".
- **Review** (`review()` in `lib/brain.js`): Sunday once the day is closed, else Monday or
  Tuesday. Needs 3 closed days. Stored as told in `brain_log.data`; a unique index
  allows one a week. The weekly digest stays quiet while the brain runs.

## Stress test (Dec 26, 2026, eleventh round)

`backend/scripts/stress-brain.mjs` runs the real `step()` on real Postgres with a
simulated clock (its own schema with its own `now()`), every 15 minutes, for 33 lives.
It needs a throwaway database; about 25 minutes in two halves (`PART=0/2`, `PART=1/2`),
one life by name as an argument, `SHOW=40` prints messages and reviews, `REPLAY=` takes a
real export (three of the 33 need it). `BUTTONS=1` imitates a phone with reminder
buttons and a list of its own, and a person who moves and skips. It checks at every look: no crash; budgets, goals, deadlines, repeating
tasks and sessions untouched; blocks in the future, inside active hours, off the
calendar, not overlapping; messages only when allowed, at most 6 a day; one review a
week. **Run it after changing brain.js or brainPlan.js.**

**Hours: what was tested.** Share of three 50-minute blocks a day with work at their own
time, seven weeks:

| | his real weeks | routine switches | loose routines | follows evenings only |
|---|---|---|---|---|
| usual hours, 30 days (before any learning) | 40% | 39% | 39% | 33% |
| first learning, random draws | 33% | 54% | 34% | 38% |
| now: odds as they stand, 10-day hours | 39% | 60% | 37% | 40% |

So for him it is about as good as not learning. It pays off when plans get followed at
some hours and not others, or when a routine changes. The variant was picked on these
same tests: judge it again on fresh data. `judgeOdds` compared unfairly before (the
learned odds won just by knowing that blocks fail in general); both now start level.

**Known and left alone:** an hour nobody has ever worked is never suggested.

### Weak spots fixed (twelfth round)

- **Routine change** (`brainPlan.js routineChange`): the latest 2 to 14 worked days, each
  with under 75% of its time in hours that used to hold work, and under 45% together.
  Then `hourWeights` and block results start from there. Never fired in seven of the
  owner's real weeks, once in 16 made-up loose routines.
- **Aims** (`aimRecord().factor`): x1.1 after a hit, /1.2 after a miss, over 14 days,
  within 0.5 to 1.4; replaces the easier/harder steps. Never under 65% of the median
  worked day of the last 60 (`LEAST_SHARE`): without that, someone who works to the aim
  spiralled down to 39 minutes. Owner's good weeks, replayed: 19 of 34 reached (was 17),
  aims about 15 minutes smaller. His days vary from 0 to 6 hours, so don't expect much
  more from any rule that has to say one number in the morning.
- **Messages** (`DAY_MESSAGES`, `brain.sent`): the slot is taken when a reminder is
  chosen, so what's learned from held-back ones stays fair. Simulated: 3 to 4 a day
  before, under 2 now. Reminder timing is therefore learned about half as fast.

## How the brain talks (Dec 28, 2026)

The owner found it too convoluted. Rules for any new line: say "target" (the brain's
number for a day) and "session", never "aim" or "block"; "goal" is only the person's own
daily goal. One idea a sentence, at most two numbers, no percentages in messages. A
message body is put after the person's name and its first letter made small (`greet`), so
don't start one with a tag, task or budget name. The code still says aim and block.

## A calmer Today (Dec 28, 2026)

- **Order:** greeting, check-in, `NextUpCard` (with `BrainStatus` on it), dial, tasks,
  "Start something else", `Fold` "More about today" (`BrainMore`, odds, sessions).
  While a session runs the dial goes first, because it holds the session. **Before adding
  a card, ask whether it belongs in the fold.**
- **`TimerPanel` stays mounted when its card is closed** (`.fd-start-panel.is-closed`): it
  also draws the running session and the focus room. `onAttention` opens it for a break
  or a session on another device.
- **Tabs load separately** (`lazyPage.js`), fetched right after the first load. They're
  only prepared in the background once all of them have arrived: a page that fails inside
  the pager must be one somebody opened. `PageBoundary` keeps a failure to its own tab.
- **Two builds:** the normal one has a `vendor` file; the offline copy must be one file,
  so `FD_ONE_FILE` switches that off (`vite.config.js`).
- **Taken out of App.jsx as they were:** `hooks/useAlerts.js`, `useNativeShell.js`,
  `useHomeWidget.js`, `useWhys.js`, `components/PageTop.jsx`, `AppLockScreen.jsx`,
  `defaultSettings.js`.

## Tell the brain (Dec 28, 2026)

- **No AI.** `frontend/src/tellBrain.js` reads the sentence with rules, in the app. The
  server gets the result (`POST /brain/tell`), checks it (`cleanWish`) and keeps it as
  `brain.wish` on today's plan (`tellDay`); `adjust` then plans again with reason `said`.
- **Never drop part of a sentence quietly.** What wasn't placed comes back as `missed`.
  Add wordings to `test/tell-brain.test.js` first. `brain_events` kind `said` holds what
  was typed, with `understood`: read those before adding a new kind.
- Times said no to act as busy times, so nothing else needed to know. `brain.base` is the
  target before anything was said. Days with an own target are `closed.own` and are left
  out of `aimRecord` and the week's "I asked for too much".
- With hours given (`longDay`), the learned limits on sessions a day don't apply.
- Other days: see "Other days and rules" below.

## It asks before giving up on the day (Dec 29, 2026)

- `adjust` counts sessions missed today in `brain.slips`, "Can't now" included. From the
  second on it sets `brain.offer` ({ from, to }), once a day (`offered`), and **goes on
  planning as before**: nobody has to answer. `offerSmaller` drops the question when it no
  longer fits. `smallerTarget` in brainPlan.js: half of what's left.
- "Smaller" goes through `setToday`, so it can be undone. `brain.eased` keeps the target as
  it was: `closed.asked`. **`aimRecord` learns from that one**, or shrinking the day would
  hide that it was too much. The week's "reached" counts the smaller one.
- Aloud only if the day's two messages aren't used up, and after "Did you do it?". Often it
  just waits on Today. That's meant: he asked for fewer messages.
- **Fixed on the way:** `brain.asked` meant two things, so asking "Did you do it?" made the
  next look plan again with "You told me about your day." The other one is `brain.heard`.

## Questions about your own data (Dec 29, 2026)

- `frontend/src/askData.js`, asked before `readWish`. Sums and counts of all sessions (the
  app loads up to 20,000). Best hours are the same `peakWindow` as on You, corrections
  included. Weekdays are compared over whole weeks.
- **A word it can't place means no answer**, and says which word. Add wordings to
  `test/ask-data.test.js` first, and to the list there of things that must *not* be read as
  a question.

## Other days and rules (Dec 29, 2026)

- `takeDay` in tellBrain.js finds the day; the rest of the sentence is read as for today.
  Two days in one sentence are refused, not guessed at. "Never" and "always" without a day
  mean every day. "By Friday" is a deadline, so refused.
- **`brain_rules`** (migration 032, `lib/brainRules.js`): one row per date or set of
  weekdays, times in minutes after midnight. `dayWish` adds up what holds on a day: a date
  over a weekday over every day.
- On the day it's `brain.rules`, next to `brain.wish` (said today, which wins). **Always
  read both, with `told(brain)`.** A rule changed today: `followRules`.
- **A day off** is treated as a rest day, also for moving tasks, the week's shares and the
  come-back reminder (`daysOff`). Said about today it counts from the next time. Hours said
  for the weekly rest day make it a working day, once.

## Replies in a notification (Dec 29, 2026)

- "Tell me…" (`PlanNotifier.tellMe`) sends the text to `POST /brain/say`; `lib/say.js` reads
  it with the same code as the app, carries it out and answers. No "Is this right?" there,
  so it says what it understood and what not, with Undo (`brain_log.undo`, types `wish` and
  `rule`, also under "What I did").
- **Android shows three buttons at most.** A session's reminder already has three, so there
  it comes after "Can't now", in place of "Don't feel like it"; typing that still counts as
  the reason. Also on "One more?", "Did you do it?", "Still 3h today?" and the morning plan
  (after sleep and energy, or at once if those aren't asked).
- The text box needs a mutable PendingIntent; the other buttons stay immutable.
- **Older APKs** show the new kinds without buttons; tapping opens the app.
- **Checked here:** the Java compiled and ran on stand-ins for Android, every new button
  against the real server. **Not verified:** the Gradle build, a real phone.
- **Limits kept in the stress test** (new life "rules, other days, and answers when asked"):
  after seven late starts in a day it now waits 90 minutes (`backOff`). When Sunday is off,
  the week's review comes on Monday and takes the place of that evening's message.
- **The brain never uses the database's `now()` to read** (`load`, `brainState`): the tests
  have fixed dates in December, and 35 would have failed from the end of January.

## Answers to reminders, layers, What's new (Dec 28, 2026)

- **`brain_events` kind `answer`** (migration 030): `data.answer` is start, later, cant,
  yes or no; the key is the message's own (`block:<start>`, `more:<end>`, `ask:<start>`).
  The first answer counts. Message rows now have `buttons`: with it and no answer row,
  the reminder was ignored. Without it the phone couldn't answer; don't count those.
  A moved session's second reminder has no message row, only an answer row.
  **Nothing learns from it yet**, on purpose: `load()` leaves these rows out. Look at the
  export at the end of January 2027 first.
- **Start** comes from the phone as `reminder` in `POST /sessions/start` (new APK). Older
  APKs send nothing, so their Starts can't be told from ignored ones except by a session
  starting soon after. Sleep and energy were already kept in `day_checkins`.
- **"Is something open?" is asked only through `src/layers.js`.** A closing Sheet or
  GrowModal has `data-closing`. The exit animation of the sheet under a confirm never
  finishes, so Sheet draws nothing after 900 ms.
- **What's new:** replace, don't pile up. Rules at the top of `whatsNew.js`, checked by
  `test/whats-new.test.js`.

## Reminders on the phone (Dec 28, 2026)

- **Server** (`lib/brain.js syncPhone`, run after every look): works out which reminders
  are still to come and sends the list as a silent push (`fd: "plan"`) when it changed.
  The open app gets it as `phone` in `GET /brain` too. When to remind is chosen ahead in
  `brain.pre`; `remind()` uses that choice, records it when it's time and sends its own
  message, so the learning and the limit of two a day are as before.
- **Same id on both** (`block:<start>`): `PlanReminders.claim` lets the first one through.
- **`native_push_tokens.actions`** says a phone can do this. It comes from the app
  (`planRemindersSupported`), once after an update. Without it: ordinary messages.
- **Messages with buttons are data-only.** With a `notification` part Android would show
  them itself, without buttons, and never call the app.
- **`FocusMessagingService` replaces the push plugin's service** in the manifest, because
  Android delivers to one only. It extends the plugin's and passes on the rest. If the
  plugin's firebase-messaging version changes, change it in `app/build.gradle` too.
- **Comparing with what's stored:** jsonb gives keys back in another order. Compare field
  by field (`key` in syncPhone), never `JSON.stringify`; that bug sent the list every tick.
- **Checked here:** the Java compiled against android-23 with stand-ins for androidx,
  Capacitor and Firebase, and run on an imitation phone against the real server: alarms,
  restart, double delivery, every button, no connection. **Not verified:** the Gradle
  build, the manifest merge, real pushes and alarms on a phone.

## Asking why (Dec 28, 2026)

The app knew when he works, not why a day goes well or badly. Seven gaps, all built.

- **`frontend/src/whys.js`** holds every finding; `YouView` words them. Each needs
  `clearDifference` or a clear majority. They say what goes together, not what causes it.
  **Nothing else uses them yet**: aims and plans don't change with a bad night. Look at
  the answers first (late January), then decide.
- **Questions are few on purpose:** at most two in the morning and one after a missed
  session. Don't add another without taking one away.
- **`great` is a kind of focused** (`quality.js isFocused`). Never compare
  `quality === "focused"` directly. The rating notification keeps its three buttons:
  Android shows no more. 105 of 118 old ratings were "focused", hence the extra step.
- **`tasks.moved_count`**: an open task's date moved to a later one, by hand or by the
  brain (undo takes one off). "Keep it" and "Start smaller" set it to 0.
- **The reason for a miss** is `brain_events.data.reason` on the block's own row.
- **Meetings:** `GET /calendar/load`, eight weeks of start and end times without titles,
  read when Insights opens and not stored. Weekdays only, or it compares weekends.
- **`sessions.pulled_apps`** stays empty until the new APK is installed.
- **Phone or computer** is read from the device name; a name that doesn't say is left out.
- **Not verified:** the APK (the Java was only checked for syntax here), a real Google
  calendar, a real phone.

## The Week map (Dec 28, 2026)

- **Lives in `CalendarHeatmap.jsx`** as its closest zoom, at the owner's wish: combined
  with the best match instead of replacing a card. Same Monday-to-Sunday columns.
- **Missed** = its time is over and there was no work around it (`workedAt`, the brain's
  own rule), measured against the plan as first made. Work done later that day doesn't
  count: this is about the hour. Plans go back 42 days (`GET /day-plans`), sessions further.
- **`findWeakPart`** uses `clearDifference`, so luck rarely makes a claim, and a day with
  nothing done counts as one miss. Keep both.
- **"Plan fewer"** is stored as the correction `avoidHours` with signature "12-17";
  `avoidHours()` in brainLearn.js makes those hours worth nothing and gives the others at
  least a little. They're still used when nothing else fits. Only the brain reads it, so
  the button is hidden while it's off. It applies from the next plan or replan.
- **Not verified:** on a phone, or with a real Google calendar (tested with a stand-in).

## The running session lives in the day card (Dec 26, 2026)

`TimerPanel` still owns it, but draws it through a portal into `.fd-dd__session` in
`DayDial` (`sessionSlot` in `TodayView`). `NextUpCard` hides every Start while one runs.

## Proposed: more machine learning (Dec 26, 2026) - STEPS 1 AND 2 BUILT

A plan Claude proposed when the owner asked for intelligence "close to AI or
better". Steps 1 and 2 are built (sections above). The owner passed on step 3
(experiments) when offered it again, so ask before building 3 or 4. **The paid AI coach was turned down: "never, drop
it from the plan". Don't propose it again.**

**What is realistic.** The app can beat a general chatbot at predicting its own
user, because it has all their sessions. It can't hold a conversation or
understand free text from that data alone; that takes a real language model.
A person makes only a few sessions a day, so large networks would memorise.
Prefer small models that say when they're unsure. More focus ratings help more
than a fancier model.

**Already there, to build on:** `backend/src/lib/qualityModel.js` (session goes
well / gets finished) and `modelTraining.js` (refit after each change),
`nextupLearning.js` (Next up picks), `nudgeBandit.js` and `habitModel.js`
(reminders), and in `frontend/src` `learning.js`, `taskGuess.js`,
`focusLimits.js`, `forecast.js`.

Suggested order; none of it has a running cost:

1. **A brain that checks itself. BUILT.** Store a prediction before each session, score
   it afterwards, and show the score ("Right about 8 of your last 10 sessions").
   Several models compete on past sessions, always tested on sessions later than
   the ones they learned from; the most accurate one is used. Comes first:
   without it nobody can tell whether 2 to 4 made the app smarter. Compare with
   simply guessing the person's usual result, and say so when no model beats it.
2. **Real odds for deadlines. BUILT.** Play out the coming days many times using how the
   person really works: "78% chance you finish by Wednesday. Two more hours
   tomorrow makes it 91%." Must agree with the day plan, the week view and
   what-if (one plan, one answer).
3. **Small experiments.** Today the app only notices patterns. This would test
   them, e.g. 35 against 50 minutes on similar days, and keep what works. The
   person can see an experiment, skip it or turn it off.
4. **Understanding meaning, on the phone.** A small language model that knows
   "send the bill" and "client invoice" are alike, for `taskGuess.js` and tag
   matching. Free and private. One download of roughly 25 MB (an estimate: check
   the model picked), so Wi-Fi or by choice, with today's word matching as the
   fallback. Speed in the Android WebView is unknown; try that before the rest.

**Rules for all of it:** every finding on You stays correctable, nothing is
claimed below its minimum data, and new tables start at migration 033.
