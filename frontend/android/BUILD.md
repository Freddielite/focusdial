# FocusDial for Android: building the APK

The Android app is a native shell (Capacitor 8) that opens the live site,
https://focusdial.vercel.app, inside Android System WebView. It adds
what a website can't have:

- **Material You colours:** Settings → Accent colour → *System* reads the
  phone's wallpaper palette natively (Android 12+), through
  `DynamicColorPlugin.java`.
- **Themed icon:** the adaptive icon has a `<monochrome>` layer, so with
  *Themed icons* on (Android 13+) it takes on the phone's colours like
  every other app.
- Native haptics, a matching status bar, a proper launch screen, and file
  downloads (session/data exports) saved to the Downloads folder.
- **Works offline** (Dec 2026): a full copy of the app is bundled in the
  APK (`dist/offline-app.html`, built by `npm run build`) and opens
  instantly when the live site can't be reached; see "Offline" below.
- **Home-screen widget, Quick Settings tile, launcher shortcuts, share
  to FocusDial, fingerprint lock, back gesture, Play review prompt**
  (Dec 2026); see HANDOVER "App round".

Because it loads the live site, **UI changes ship by deploying the web
app to Vercel as usual; no new APK is needed.** Rebuild the APK only when
something in `android/` or `capacitor.config.json` changes.

> **Deploy the web app first.** The native features (System colour,
> haptics, Google sign-in in the app) live in the web code (`src/native.js`)
> and only switch on once the current frontend is live on Vercel.

## One-time setup

1. Install **Node.js 22+** and **Android Studio** (it bundles the Android
   SDK and a JDK).
2. In `frontend/`: `npm install`

## Build a debug APK (for your own phone)

```bash
cd frontend
npm run build                 # also builds the offline copy (dist/offline-app.html)
npx cap sync android          # copies dist/, config + plugins into android/
cd android
./gradlew assembleDebug       # Windows: gradlew.bat assembleDebug
```

The APK is at `android/app/build/outputs/apk/debug/app-debug.apk`.
Copy it to your phone and open it to install (allow "Install unknown
apps" for your file manager when asked). Or with the phone plugged in
and USB debugging on: `adb install -r app/build/outputs/apk/debug/app-debug.apk`.

Or open the `android/` folder in Android Studio (`npx cap open android`)
and press Run.

## Release build (to share, or for the Play Store)

1. Create a signing key once, and keep it safe (losing it means you can't
   update the app):
   `keytool -genkey -v -keystore focusdial.jks -keyalg RSA -keysize 2048 -validity 10000 -alias focusdial`
2. In Android Studio: **Build → Generate Signed App Bundle / APK**, pick
   the key, choose *release*. The Play Store wants the `.aab`; for
   sideloading pick APK.
3. Bump `versionCode` / `versionName` in `android/app/build.gradle` for
   each release.

## Good to know

- **Google sign-in and Connect Google Calendar** need a small backend
  change, because Google blocks its sign-in page inside app WebViews. See
  `BACKEND_CHANGES.md`. Until that ships, the app hides "Continue with
  Google" (email and password sign-in work normally) and Calendar connect
  shows a "use the website for now" message.
- **Push notifications** from the server don't reach the Android app yet:
  WebViews don't support Web Push. The in-app toasts still work. Native
  push means adding Firebase Cloud Messaging (`@capacitor/push-notifications`)
  plus a backend change to send through FCM.
- Wallpaper changed? The *System* accent is re-read each time the app
  comes back to the foreground.

## Offline

`capacitor.config.json` sets `server.hostname` to the live site's host and
`server.errorPath` to `offline-app.html`. When the live site can't load
(no connection at launch, which MainActivity checks first, or a failed
load), Capacitor serves that page **from inside the APK** at
`https://focusdial.vercel.app/offline-app.html`: the same origin as the
live site, so it shares the login cookie and the data saved on the phone
(`src/offline.js`). It goes back to the live site by itself as soon as the
connection returns, and the live site syncs anything done offline.

So the bundled copy is only as new as the last APK build: rebuild now and
then so the offline copy doesn't drift far from the live site. Nothing
breaks if it's older; it's only used while offline.

