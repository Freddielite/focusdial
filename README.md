# FocusDial — Deep Work Journal

A focus-session tracker that logs real time you actually spend working
(via a live timer or manual backfill), then computes real insights from
that history: your peak focus hours, a daily consistency streak, and
which kind of work you sustain focus on longest.

**This is real data, not a simulation.** Unlike a demo/portfolio project,
every session in here is something you actually logged — the analytics
are derived from your own history, not generated.

## Stack

- **Backend:** Node.js + Express, Postgres.
- **Frontend:** React + Vite, Framer Motion for animation (tab transitions,
  card enter/exit, progress bar fills, the opening splash). The hour dial
  and calendar heatmap are still hand-rolled SVG/CSS — no charting
  library dependency.
- **Analytics:** computed **client-side** from raw session history (see
  `frontend/src/analytics.js`), not as a server-side aggregate — see
  "Why analytics are computed in the browser" below.
- **Installable as a Chrome/desktop app** via a web app manifest and a
  minimal service worker — see "Installing it" below.

## Accounts and security

FocusDial has real multi-user accounts (email + password, or Sign in with
Google), with optional two-step verification (authenticator app +
recovery codes), password reset by email, "sign out everywhere", a
personal security activity log, full data export and account deletion,
all under Settings → Account & security. Every row belongs to one user and
every query is scoped to them. See OPERATIONS.md for the full list of
controls, and SECURITY.md to report a vulnerability.

## Time Budgets

Budgets are weekly hour targets, kept as their **own list, separate from
tags** — each tag can optionally be assigned to one budget (a tag belongs
to at most one budget, not many). A budget's "actual hours this week" is
computed by summing the real logged session time of every tag assigned to
it, for the current Monday-start week. This means budgets can group
several related tags into one goal (e.g. a "Deep Work" budget covering
both "Study" and "Writing" tags) rather than needing a 1:1 tag-to-budget
mapping.

## Deadline Planner

Enter a task, a due date, and how many hours it'll take. An optional due
*time* can go with the date, for deadlines that are due at a specific
moment rather than just "sometime that day" — leave it blank and the
deadline is treated as due end-of-day. Optionally link the deadline to a
tag — if you do, progress is computed automatically from real logged
sessions on that tag (only counting sessions logged *after* the deadline
was created, so pre-existing history doesn't inflate progress you hadn't
actually made toward this specific goal). Without a linked tag, you log
progress manually with a simple "add N hours" action.

Each card shows a live ticking `Nd hh:mm:ss` countdown to the exact due
moment (date + optional time), not just a static "X days left." If a
timer is currently running on the deadline's linked tag, the card also
adds that in-progress time on top of its saved hours in real time (with
a small pulsing dot to flag that it's live) — the number keeps climbing
while you work, rather than only updating once you stop the timer. That
live addition is purely a display-time calculation; nothing is written
to the deadline's actual progress until the session itself is stopped
and saved.

The planner then does the actual "thinking". Your hours are shared, so
deadlines are judged **together**, not one at a time: each deadline's
pace is the remaining work of everything due on or before it, divided by
the working days until it's due (a weekly rest day doesn't count as
working time). That's compared against your **real historical average
daily focus time** (last 30 days, or since your first session if you're
newer) for a feasibility read — Ahead, On Track, Tight, or Behind. Two
deadlines that each fit on their own but not together are no longer both
"On track". When the load doesn't fit, the planner says by how much and
offers concrete fixes (move the date to X, or cut the estimate by Y). The
same logic (`capacity.js`, kept identical in `frontend/src` and
`backend/src/lib`) drives the cron job's pace alerts, so pushes and cards
agree. The Plan tab applies it to the whole week: open budget targets
plus deadline work due this week, against what your pace fits.

## Installing it (Chrome/desktop app)

Once deployed (or even on `localhost`, which Chrome treats as a secure
context for this purpose), open the site in Chrome and look for an
install icon in the address bar (or Menu → "Install FocusDial…"). This
works because the app ships a web app manifest (`public/manifest.webmanifest`)
and a minimal service worker (`public/sw.js`) — both required by Chrome's
installability criteria. The service worker is deliberately simple: it
never caches API responses (your session/budget/deadline data always
needs to be fresh), only the static app shell, so there's no risk of
seeing stale data after installing.

## Why analytics are computed in the browser

"Today," "this week," and "your peak hour" are all timezone-sensitive
questions. The backend stores every timestamp in UTC (standard practice),
but if the *server* tried to compute "what happened today," it would have
to guess or assume UTC, which can misclassify a session that happened
late at night in the user's actual timezone. The browser already knows
the user's real local timezone via `Date`, so `GET /api/sessions/history`
just returns the raw session list, and `analytics.js` does all the
bucketing (by local day, local hour) client-side. Each user's
browser buckets their own data in their own timezone, so this holds for
multiple users too. The server-side cron job uses each user's stored IANA
timezone (DST-aware) for its own local-time decisions.

## Data model

**`tags`** — user-defined categories (Deep Work, Study, Admin, etc.),
each with a name and a color.

**`sessions`** — one row per logged block of time. `source` is either
`'timer'` (started live, `ended_at` is null until stopped) or `'manual'`
(backfilled with both timestamps already known). A session with
`ended_at IS NULL` is the currently-running one — persisted to the
database (not just frontend memory) specifically so a page refresh or
browser crash mid-session doesn't lose track of it; `GET
/api/sessions/running` lets the frontend recover it on load.

## What the analytics actually compute

- **Today / this week / all-time totals** — straightforward sums,
  bucketed by local calendar day.
- **Streak** — consecutive days with at least one logged session, walking
  backwards from today. If today has nothing logged yet, that's not
  treated as a broken streak (the day isn't over) — it starts counting
  from yesterday instead in that case.
- **Peak hour** — each session's time is split across the local clock
  hours it actually covered (2:40–4:10 puts 20m in 2pm, 60m in 3pm, 10m
  in 4pm), and the hour with the most time is "your best hour". Rated
  sessions count a little more (Focused ×1.25) or less (Distracted ×0.6),
  so the peak leans toward hours that go well, not just hours you work.
- **Most-sustained tag** — the tag with the highest *average* session
  length (not highest total time), and only among tags with at least 3
  logged sessions, so one long outlier session doesn't misleadingly crown
  a tag you barely use. Total time mostly just reflects what you do most;
  average length is a better proxy for what you actually sustain deep
  focus on.

## The focus profile

`frontend/src/profile.js` compiles everything logged into one picture of
how the person works: usual hours for each weekday, the session length
where their focus ratings peak, their best two hours, how far off their
estimates run per tag, follow-through, gentle warning signs, forecasts and
month-on-month changes. Every finding needs a minimum amount of data and
is left out below it. It isn't just displayed (Insights → You): the
planner judges deadlines against the real hours of the days ahead, new
sessions default to the sweet spot, Next up favours deep work in the peak
window and explains its pick ("Why this?"), and new deadlines warn when a
tag usually runs over its estimate. Run its tests with `npm test` in
`frontend/`.

## Sessions: lengths, breaks, sound

A session can be **open-ended** or have a **planned length** (25, 50,
90 minutes or custom; your last choice is remembered per device and used
by every Start button in the app). With a plan, the focus room counts
down, the ring turns green and a soft chime plays when the time is up
(plus a system notification if the app is in the background), and the
wrap-up offers a break sized to the session (5, 10 or 15 minutes) with
its own countdown and an end-of-break chime. The focus room keeps the
screen awake (Screen Wake Lock) and has optional background sound (rain,
deep noise, waves), all generated in the browser with the Web Audio API,
so there are no audio files. The planned length is stored on the session
(`planned_minutes`).

## Reminders, Tasks, and Automation

**Reminders** are scheduled (optionally recurring) prompts. When one's
due, you get a real push notification — even if the app/browser is fully
closed (see "Push notifications" below) — and in the app itself, a due
reminder shows two conversion buttons: **→ Deadline** (add hours needed
and a due date; optionally link a tag for auto-tracked progress) or **→
Task** (a plain due-date checklist item, no hour tracking). You can also
just dismiss it.

**Tasks** are the lightweight option — a title, an optional due date, a
checkbox. They live in a "Quick Tasks" widget on the Today tab, for stuff
that doesn't need the full Deadline machinery.

**Notification level.** Settings → Notifications starts with one
control, *Quiet / Balanced / Everything*, which sets the individual
switches below it (they read "Custom" once you tune them by hand). New
accounts start on Balanced: idle nudges, category nudges, auto-created
risk reminders and session-complete confirmations are off by default
(migration 010; existing accounts are unchanged).

**Automations**, all opt-in via enabling push notifications (Reminders
tab):
- **Smart tag suggestion** — starting a new timer pre-selects whatever
  tag you've most often logged at this hour of day historically (you can
  always override it).
- **Streak-at-risk nudge** — if it's evening, you haven't logged
  anything today, and you have an active streak, you get warned (both an
  in-app banner while the app is open, and a push if it's closed).
- **Deadline pace-change alerts** — a push fires the moment a deadline's
  feasibility status shifts into Tight, Behind, or Overdue.
- **Recurring reminders** — set once, keeps firing on schedule.

## Push notifications

Real Web Push (VAPID + the `web-push` npm library), not just in-app
toasts — reminders and automation alerts reach you even with the
app/browser fully closed, the whole reason this was worth building
instead of the simpler in-app-only version. Three things make this work:

1. **VAPID keys** (`backend/.env` — generate with `npx web-push
   generate-vapid-keys`). Without these set, the app still runs fine,
   push is just silently disabled (`GET /api/push/public-key` reports
   `configured: false`, and the Reminders tab explains this rather than
   pretending push is available).
2. **A service worker push handler** (`frontend/public/sw.js`) — displays
   the actual system notification when a push arrives, and focuses/opens
   the app on click.
3. **A cron trigger hitting `/api/cron/tick`.** This is the piece that
   makes "even when closed" actually true — the backend has no way to
   check anything on its own while idle (especially on a free host that
   spins down). You need an external scheduler (e.g. the free tier at
   **cron-job.org**) hitting `https://your-backend/api/cron/tick?secret=YOUR_CRON_SECRET`
   every few minutes. `CRON_SECRET` (set in `backend/.env`) prevents
   randoms from triggering it. **Without this external cron configured,
   reminders/automation will never fire** — the in-app streak banner
   still works (that's pure client-side), but nothing else will.

The cron job uses each user's IANA timezone (registered from the browser
on load) so local times, including recurring reminders, stay correct
across daylight-saving changes. Send `CRON_SECRET` as the
`x-cron-secret` header; the `?secret=` form still works but is logged as
a warning because URLs end up in logs. Overlapping ticks are safe - a
second tick while one is running returns 202 and does nothing.

## Running locally

Prerequisites: Node 20+ and Postgres 14+ running locally.

**Backend:**

```bash
cd backend
cp .env.example .env
# set DATABASE_URL and SESSION_SECRET (the .env.example says how)
npm install
npm run migrate      # creates/updates the schema
npm run dev
```

Password-reset emails are printed to the backend log in development, so
you can test the flow without an email provider.

**Tests** (needs a separate, disposable database - tests create data):

```bash
createdb focus_test
TEST_DATABASE_URL=postgresql://localhost/focus_test npm test
```

The suite covers auth (session rotation, rate limits, MFA, password
reset, sign-out-everywhere, deletion), cross-user isolation, input
validation, duplicate prevention, the cron job and data export. CI runs
it on every PR along with a migration up/down/up check, `npm audit`,
frontend lint and build.

**Migrations:** `npm run migrate`, `npm run migrate:down` (reverts the
latest), `npm run migrate:status`. See OPERATIONS.md for how to write one
that doesn't lock live tables.

**Frontend:**

```bash
cd frontend
cp .env.example .env
npm install
npm run dev
```

## API endpoints

| Method | Path | Purpose |
|---|---|---|
| GET | `/health` | Liveness check |
| GET | `/health/ready` | Readiness: also checks the database (point uptime monitors here) |
| POST | `/api/auth/register`, `/api/auth/login`, `/api/auth/logout` | Accounts. Login may answer `{ mfaRequired: true }` |
| POST | `/api/auth/mfa/verify` | Second login step: authenticator or recovery code |
| POST | `/api/auth/password-reset/request`, `/confirm` | Email a single-use reset link / use it |
| GET/PATCH | `/api/auth/me` | Current user / change display name |
| POST | `/api/account/password` | Change (or set) password; signs out other devices |
| GET | `/api/account/sessions` | Signed-in devices |
| POST | `/api/account/sessions/revoke` | Sign out other devices, or everywhere |
| GET/POST | `/api/account/mfa`, `/setup`, `/enable`, `/disable`, `/recovery-codes` | Two-step verification |
| GET | `/api/account/activity` | Your security activity |
| GET | `/api/account/export` | Everything stored for your account, as JSON |
| POST | `/api/account/delete` | Delete the account and all its data |
| GET/POST | `/api/tags` | List / create tags |
| PATCH | `/api/tags/:id` | Update a tag's name/color, or assign/unassign its budget |
| DELETE | `/api/tags/:id` | Delete a tag (sessions keep their history, tag_id goes null) |
| GET | `/api/sessions/running` | The currently in-progress session, if any |
| POST | `/api/sessions/start` | Start a live timer session (optional `planned_minutes`, 1–600) |
| POST | `/api/sessions/:id/stop` | Stop a running session |
| POST | `/api/sessions` | Create a manual (backfilled) session |
| GET | `/api/sessions?limit=&offset=` | A page of completed sessions (`{ sessions, total }`), for the log UI |
| GET | `/api/sessions/history` | Completed-session history for analytics (newest 20,000; `X-History-Truncated` says if more exist) |
| GET | `/api/sessions/export?format=csv\|json` | Streamed export, ISO 8601 UTC timestamps |
| PATCH/DELETE | `/api/sessions/:id` | Edit or delete a session |
| GET/POST | `/api/budgets` | List (with assigned tags) / create a budget |
| PATCH/DELETE | `/api/budgets/:id` | Update or delete a budget |
| GET/POST | `/api/deadlines` | List / create a deadline |
| PATCH | `/api/deadlines/:id` | Update a deadline (title, tag, due date/time, hours, status) |
| POST | `/api/deadlines/:id/log` | Add hours to a deadline's manual progress (untagged ones only) |
| DELETE | `/api/deadlines/:id` | Delete a deadline |
| GET | `/api/push/public-key` | The VAPID public key (and whether push is configured at all) |
| POST | `/api/push/subscribe` | Register a browser's push subscription |
| POST | `/api/push/unsubscribe` | Remove a push subscription |
| GET/POST | `/api/reminders` | List pending reminders / create one |
| POST | `/api/reminders/:id/convert-to-deadline` | Convert a reminder into a Deadline |
| POST | `/api/reminders/:id/convert-to-task` | Convert a reminder into a Task |
| POST | `/api/reminders/:id/dismiss` | Dismiss a reminder without converting it |
| DELETE | `/api/reminders/:id` | Delete a reminder |
| GET/POST | `/api/tasks` | List open tasks / create one |
| PATCH/DELETE | `/api/tasks/:id` | Update (e.g. mark done) or delete a task |
| GET/PUT | `/api/settings` | Read/update the stored timezone offset used by the cron job |
| GET/POST | `/api/cron/tick` (header `x-cron-secret`) | Due reminders, deadline pace, streak risk, digests, Google sync, housekeeping - for an external scheduler |

All POSTs accept an `Idempotency-Key` header (the frontend always sends
one): repeating a request with the same key replays the first response
instead of acting twice.

## Deploying

Backend on Render, frontend on Vercel, Postgres on Supabase - see
**OPERATIONS.md** for the deploy pipeline, rollbacks, secrets, backups,
monitoring and runbooks. See HANDOVER.md for
the specific gotchas already hit on those earlier deploys (Supabase IPv6,
Render's dynamic `PORT`, Vite env vars needing a rebuild to take effect,
and the `.env.example` placeholder mistake that broke local dev once
before) — same lessons apply here.

## Not built (by design, for now)

- No offline support beyond the static app shell — the service worker
  never caches API responses, so the app still needs a network
  connection to actually load or log data. It's installable, not
  offline-first.
- Deadlines have no notion of "planned rest days" in the pace
  calculation — see HANDOVER.md.
- No admin panel or support impersonation, no roles beyond "your own
  account", no billing - none are needed while this is a personal tool.
- No translations: the UI is English-only, though dates and numbers use
  the browser's locale.
