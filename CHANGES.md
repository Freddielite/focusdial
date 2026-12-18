# FocusDial upgrade: what changed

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
