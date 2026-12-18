import React from "react";
import ReactDOM from "react-dom/client";
import AuthRoot from "./AuthRoot.jsx";
import { ToastProvider } from "./components/Toast.jsx";
import { ConfirmProvider } from "./components/ConfirmDialog.jsx";
import ErrorBoundary from "./components/ErrorBoundary.jsx";
import { MotionConfig } from "framer-motion";
import { spring } from "./motion.js";
// Self-hosted fonts (bundled by Vite), so the installed app renders in
// its real typefaces offline and with no third-party font request.
import "@fontsource/instrument-serif/latin-400.css";
import "@fontsource/instrument-serif/latin-400-italic.css";
import "@fontsource/inter/latin-400.css";
import "@fontsource/inter/latin-500.css";
import "@fontsource/inter/latin-600.css";
import "@fontsource/inter/latin-700.css";
import "@fontsource/inter/latin-800.css";
import "@fontsource/jetbrains-mono/latin-400.css";
import "@fontsource/jetbrains-mono/latin-500.css";
import "@fontsource/jetbrains-mono/latin-700.css";
import "./App.css";
import "./styles/upgrade.css";

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    {/* Every motion element without its own transition (layout reflow
        in lists especially) uses the shared spring. reducedMotion="user"
        makes framer-motion drop transform/layout animation for people
        with the OS "reduce motion" setting on. */}
    <MotionConfig transition={spring.smooth} reducedMotion="user">
      <ErrorBoundary>
        <ToastProvider>
          <ConfirmProvider>
            <AuthRoot />
          </ConfirmProvider>
        </ToastProvider>
      </ErrorBoundary>
    </MotionConfig>
  </React.StrictMode>
);

// Registered after load so it never delays first paint. Guarded by a
// feature check since this also needs to run fine in dev/preview
// environments that may not support service workers.
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch((err) => {
      console.warn("Service worker registration failed:", err);
    });
  });

  // sw.js calls skipWaiting()+clients.claim(), so a new version takes
  // control of an already-open tab immediately on deploy rather than
  // waiting for it to close -- but that alone doesn't make a tab that's
  // already running re-fetch anything. Without this, an open tab kept
  // running whatever JS was already in memory (stale layout, old
  // copy, etc.) until something happened to trigger a real reload,
  // which is what made the app look like it "reverted" on open and only
  // caught up after a manual refresh. `controllerchange` only fires
  // when the controller actually changes (i.e. once per deploy that
  // lands while a tab's open), so this reloads exactly when it needs to
  // and not on every ordinary load.
  //
  // Only when an older worker was already in control, though: on a
  // first-ever visit the initial install also fires controllerchange,
  // and reloading then was pointless - and lost any ?tab= deep link,
  // which the app has already stripped from the URL by that point.
  const hadController = Boolean(navigator.serviceWorker.controller);
  let refreshedForUpdate = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!hadController || refreshedForUpdate) return;
    refreshedForUpdate = true;
    window.location.reload();
  });
}
