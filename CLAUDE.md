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
| Repo root | `/home/freddielite/Downloads/focus-tracker-fixed/focus-tracker` |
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

### Getting changed files from a zip Claude sent
The owner downloads Claude's zip to `~/Downloads`. List **each changed
file** as its own `cp` line, never "copy the whole folder" (that would
overwrite the repo's `.git` and the owner's local `android` build files).
Replace `<zip-name>` with the zip's actual name:

```bash
cd /tmp && rm -rf fd && mkdir fd && cd fd && unzip -q ~/Downloads/<zip-name>.zip
cd /home/freddielite/Downloads/focus-tracker-fixed/focus-tracker
cp /tmp/fd/focus-tracker/<path/to/file> <path/to/>
```

When Claude works directly in the repo instead (e.g. GitHub attached or
Claude Code on this machine), skip this step.

### Push (always)
```bash
cd /home/freddielite/Downloads/focus-tracker-fixed/focus-tracker
git add -A && git commit -m "<what changed>" && git push
```

### Build and install the APK (only when needed, see above)
```bash
export JAVA_HOME="/snap/android-studio/256/jbr"
export ANDROID_HOME="$HOME/Android/Sdk"
export PATH="$ANDROID_HOME/platform-tools:$PATH"

cd /home/freddielite/Downloads/focus-tracker-fixed/focus-tracker/frontend
npm install
npm run build
npx cap sync android

cd android
./gradlew assembleDebug
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

If the build acts strangely after switching Java/Gradle: `./gradlew --stop`
and run it again.

### Local checks before handing over
```bash
cd /home/freddielite/Downloads/focus-tracker-fixed/focus-tracker/frontend && npm run lint && npm run build
cd /home/freddielite/Downloads/focus-tracker-fixed/focus-tracker/backend && npm test   # needs TEST_DATABASE_URL (real Postgres)
```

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
2. The `cp` lines for every changed file (when delivering a zip).
3. The push command.
4. The APK block **only** if the "Do I need a new APK?" rules say so, and
   say why.
5. What to check on the phone afterwards.

Never tell the owner to `cd` somewhere that isn't listed above, and don't
switch `JAVA_HOME` to another Java.

More context on the app's design and history: `HANDOVER.md`. Android push
(FCM) is built; the owner's Firebase setup steps are in `HANDOVER.md`,
"Push notifications in the Android app".
