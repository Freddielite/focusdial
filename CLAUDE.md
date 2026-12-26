# FocusDial: working notes for Claude

Read this first. After **every** fix or feature, end your reply with the
exact commands below, filled in for what changed: which files to copy, the
git push, and the APK build only when it's needed. Use these paths
verbatim. Don't guess other directories, Java versions or Gradle versions;
each of those has already cost a failed build.

## The owner's machine

| What | Value |
| --- | --- |
| OS | Linux (bash), user `freddielite` |
| Repo root | `/home/freddielite/Projects/focus-tracker-fixed/focus-tracker` (moved from `~/Downloads` in Dec 2026) |
| Where Claude's zips land | `~/Downloads` (the browser's download folder); they are merged into the repo from the terminal |
| Frontend | `<repo>/frontend` (Vite + React) |
| Backend | `<repo>/backend` (Express + Postgres) |
| Android project | `<repo>/frontend/android` (Capacitor 8) |
| Git remote | `https://github.com/Freddielite/focusdial.git`, branch `main` |
| Android Studio | Snap: `/snap/android-studio/256` |
| Java for Gradle | `/snap/android-studio/256/jbr` (Java 25) |
| Android SDK | `$HOME/Android/Sdk` (adb in `platform-tools`) |
| Phone | Android, USB debugging on, shows in `adb devices` |

## Where things deploy

- **Frontend → Vercel** (`https://focusdial.vercel.app`), auto-deploys on
  push to `main`. `/api/*` is rewritten to the backend (`frontend/vercel.json`).
- **Backend → Render** (`https://focusdial-9zhr.onrender.com`), auto-deploys
  on push to `main`. Database migrations in `backend/src/migrations/` run
  automatically on boot.
- **Android app**: the APK loads the live Vercel site (`server.url` in
  `frontend/capacitor.config.json`). So **most changes need only a git push.**
  After Vercel finishes, fully close and reopen the app.

## Do I need a new APK?

Rebuild **only** when something changed in:
- `frontend/android/**` (Java, manifest, icons, Gradle files)
- `frontend/capacitor.config.json`
- Capacitor plugins in `frontend/package.json` (`@capacitor/*` added or upgraded)

Anything in `frontend/src`, `frontend/public` or `backend/` → **push only**.

## Commands

### Getting Claude's zip into the repo

**Claude, when you send code:** send the **whole project** as one zip
named **`focus-tracker-full.zip`**, with a single top-level folder
`focus-tracker/` (the same layout the owner uploads). Build it from the
copy the owner uploaded in *this* chat, and leave out `node_modules`,
`dist`, `.git`, `frontend/android/app/google-services.json`, and Android
build output (`frontend/android/.gradle`, `frontend/android/build`,
`frontend/android/app/build`):

```bash
cd <folder containing focus-tracker> && zip -qr focus-tracker-full.zip focus-tracker \
  -x "*/node_modules/*" "focus-tracker/frontend/dist/*" "*/.git/*" \
     "*/google-services.json" "*/android/.gradle/*" "*/android/build/*" "*/android/app/build/*"
```

Then give the owner these steps, as written here:

**1. Download and check.** Click the zip's file card in the chat and save
it (the browser puts it in `~/Downloads`), then confirm it's the newest
file:
```bash
ls -lt ~/Downloads | head -3
```
A name like `focus-tracker-full (1).zip` is fine: the script in step 2 always
takes the newest `focus-tracker-full*.zip`. Never merge the older
`~/Downloads/focus-tracker.zip`: that's an earlier upload, not Claude's.

**2. Merge, from the terminal, in one command.** It finds the zip in
`~/Downloads`, unzips it to a temporary folder, copies it over the repo in
`~/Projects` with rsync (adds and replaces files, never deletes any, and
never touches `.git`, `node_modules` or `google-services.json`), and shows
what changed:
```bash
bash /home/freddielite/Projects/focus-tracker-fixed/focus-tracker/scripts/zip-merge.sh
```
The script stops with a message if there is no zip, if the zip isn't
Claude's project zip, or (after asking) if the newest zip is over 90
minutes old. It renames the zip it used to `merged-<date>-<name>.zip` so
the same zip can't be merged twice (rename it back to redo a merge). It
commits and pushes nothing.

If `scripts/zip-merge.sh` isn't in the repo yet (the very first merge,
before the script has arrived in a zip), do the same by hand:
```bash
cd /tmp && rm -rf fd && mkdir fd && cd fd && unzip -q ~/Downloads/focus-tracker-full.zip && \
rsync -av --exclude .git --exclude node_modules --exclude google-services.json \
  /tmp/fd/focus-tracker/ /home/freddielite/Projects/focus-tracker-fixed/focus-tracker/
```
and run the checks in step 3 yourself, then `rm -rf /tmp/fd`.

**3. Check before committing.** Nothing is final until the commit, and git
still has every previous version. The script prints this check for you; by
hand it is:
```bash
cd /home/freddielite/Projects/focus-tracker-fixed/focus-tracker
git status --short
git diff --stat      # press q to leave
```
- `M` lines should be exactly the files Claude said it changed; `??`
  lines are the new files Claude listed.
- `google-services.json` must **not** appear.
- Any other changed file means the zip carried an older copy (e.g. the
  owner edited it after uploading). Restore it with
  `git checkout -- <path>` and tell Claude.

Claude: always list in your reply which files changed and which are new,
so step 3 can be checked against it.

**Small fixes (1–3 files) can instead go file by file** from any zip
with the same layout:
```bash
cd /tmp && rm -rf fd && mkdir fd && cd fd && unzip -q ~/Downloads/<zip-name>.zip
cd /home/freddielite/Projects/focus-tracker-fixed/focus-tracker
cp /tmp/fd/focus-tracker/<path/to/file> <path/to/>
```

When Claude works directly in the repo instead (e.g. GitHub attached or
Claude Code on this machine), skip this step.

### Push (always, after the check in step 3)
```bash
cd /home/freddielite/Projects/focus-tracker-fixed/focus-tracker
git add -A && git commit -m "<what changed>" && git push
```
Vercel and Render deploy on their own. Wait until both show the deploy
finished before testing.

### Build and install the APK (only when needed, see above)
```bash
export JAVA_HOME="/snap/android-studio/256/jbr"
export ANDROID_HOME="$HOME/Android/Sdk"
export PATH="$ANDROID_HOME/platform-tools:$PATH"

cd /home/freddielite/Projects/focus-tracker-fixed/focus-tracker/frontend
npm install
npm run build
npx cap sync android

cd android
./gradlew assembleDebug
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

If the build acts strangely after switching Java/Gradle: `./gradlew --stop`
and run it again. Keep the phone plugged in with USB debugging on for the
`adb install` line.

### The server's copy of the planning code
Changed anything in `frontend/src` that also exists in
`backend/src/brain/shared`? Copy it over, or the brain thinks with old code:
```bash
cd /home/freddielite/Projects/focus-tracker-fixed/focus-tracker && node backend/scripts/sync-brain.mjs
```

### Local checks before handing over
```bash
cd /home/freddielite/Projects/focus-tracker-fixed/focus-tracker/frontend && npm run lint && npm run build
cd /home/freddielite/Projects/focus-tracker-fixed/focus-tracker/backend && npm test   # needs TEST_DATABASE_URL (real Postgres)
```

## Push notifications (Firebase): already set up, Dec 2026

| What | Value |
| --- | --- |
| Firebase project | **Focus**, id `focus-3858e` (Spark, free plan) |
| Google account | Freddie's, the **second** account in Chrome: always use `https://console.firebase.google.com/u/1/`. Plain `console.firebase.google.com` opens a different account. |
| Android app in Firebase | package `app.focusdial` |
| `google-services.json` | `<repo>/frontend/android/app/google-services.json`, on the owner's machine only, git-ignored. An APK built without it crashes when you tap Enable. |
| Backend key | Render env var `FIREBASE_SERVICE_ACCOUNT` (the service-account JSON on one line) |

- New Firebase console: there's no "Project settings" item. Settings in
  the left sidebar lists the tabs directly (Service accounts, etc.).
- The Firebase setup wizard's Gradle step ("Add Firebase SDK", Kotlin DSL,
  BoM, `firebase-analytics`) is **skipped on purpose**. The project already
  has the Groovy `google-services:4.4.4` classpath, and
  `@capacitor/push-notifications` brings in Firebase Messaging. Don't bump
  google-services to the wizard's newer version (Gradle pins below).
- To make a new service-account key (if it's ever rotated): Firebase →
  Settings → Service accounts → Firebase Admin SDK → Generate new private
  key, then:
  ```bash
  python3 -c "import json,sys; print(json.dumps(json.load(open(sys.argv[1]))))" ~/Downloads/focus-3858e-firebase-adminsdk-*.json
  ```
  Paste the whole printed line (one pair of `{}`, nothing added) as the
  value in Render, choose **Save, rebuild, and deploy**, then
  `rm ~/Downloads/focus-3858e-firebase-adminsdk-*.json`.
- How the code works: `HANDOVER.md`, "Push notifications in the Android app".

## Version pins: do not change without reading this

- **Gradle wrapper = 9.5.0** (`frontend/android/gradle/wrapper/gradle-wrapper.properties`).
  - ≤ 9.0 / 8.x can't run on Java 25 (error: "Unsupported class file major version 69").
  - ≥ 9.6 removed an internal API that AGP 8.13 needs (error: "relies on
    `InternalProblems` … removed in Gradle 9.6.0").
- **Capacitor 8** (not 9): Capacitor 9's CLI requires Node 24. Moving to 9
  means Node 24 + AGP 9 + Gradle 9.8, all together.
- `frontend/android/build.gradle` uses `rootProject.layout.buildDirectory`
  (Gradle 9 removed `buildDir`).

## How Claude should hand back work

1. One or two lines on what changed.
2. `focus-tracker-full.zip`, plus the list of changed files and new files.
3. Steps 1–3 from "Getting Claude's zip into the repo" (download check,
   the `zip-merge.sh` command, the check of its output), filled in.
4. The push command.
5. The APK block **only** if the "Do I need a new APK?" rules say so, and
   say why.
6. What to check on the phone afterwards.

Never tell the owner to `cd` somewhere that isn't listed above, and don't
switch `JAVA_HOME` to another Java.

More context on the app's design and history: `HANDOVER.md`.
