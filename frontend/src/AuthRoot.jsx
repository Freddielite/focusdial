import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import App from "./App.jsx";
import AuthGate from "./components/AuthGate.jsx";
import { getMe, logout, setUnauthorizedHandler, isNetworkError } from "./api.js";
import { cachedUser, rememberUser, forgetOfflineData } from "./offline.js";
import { clearHomeWidget } from "./native.js";
import { disablePush, isPushSupported } from "./push.js";

// Per-person data kept in this browser. Cleared on sign-out so the next
// person to use a shared device doesn't see the previous one's
// notification history or dismissed suggestions. Theme and device name
// describe the device, not the person, so they stay.
const PERSONAL_STORAGE_KEYS = ["fd-notifications", "focusdial-daily-ritual-seen", "focusdial-suggestion-dismissals"];

export function clearPersonalDeviceData() {
  for (const key of PERSONAL_STORAGE_KEYS) {
    try {
      localStorage.removeItem(key);
    } catch {
      // storage unavailable - nothing to clear
    }
  }
}

// Unsubscribes this browser from push (server + browser) before signing
// out. Without this the subscription stayed tied to the old account and
// their reminder titles kept appearing on this device's lock screen.
async function unsubscribeThisDevice() {
  if (!isPushSupported()) return;
  await Promise.race([disablePush(), new Promise((resolve) => setTimeout(resolve, 3000))]);
}

// Small full-screen spinner shown for the gap between clicking "Sign
// out" and the server actually clearing the session - logout() is a
// real network round-trip, so without this the screen just sat frozen
// until it resolved.
function AuthLoadingScreen({ label }) {
  return (
    <motion.div
      className="fd-auth-loading"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.18, ease: "easeOut" }}
    >
      <div className="fd-spinner" aria-hidden="true" />
      <span>{label}</span>
    </motion.div>
  );
}

// logout() can resolve in a handful of milliseconds on localhost, which
// made the loading screen flash for less than a frame and look like it
// never showed up at all. This keeps it visible for at least this long
// regardless of how fast the request actually was.
const MIN_LOGOUT_SCREEN_MS = 600;

export default function AuthRoot() {
  // Instant open: someone signed in on this device before opens straight
  // into the app (showing their saved data, see offline.js) while the
  // server confirms in the background. It used to wait for /auth/me,
  // which on a sleeping backend meant a blank screen for up to a minute,
  // and with no connection meant the sign-in screen.
  const [initialUser] = useState(cachedUser);
  const [status, setStatus] = useState(initialUser ? "authed" : "loading"); // "loading" | "authed" | "anon" | "loggingOut"
  const [user, setUser] = useState(initialUser);

  useEffect(() => {
    getMe()
      .then((r) => {
        if (r.user) {
          setUser(r.user);
          rememberUser(r.user);
          setStatus("authed");
        } else {
          // Signed out on the server: nothing of theirs stays here.
          forgetOfflineData();
          setUser(null);
          setStatus("anon");
        }
      })
      .catch((err) => {
        // No answer (offline, or the server unreachable): stay in the
        // saved copy if there is one. A real server error with nothing
        // saved still lands on sign-in, as before.
        if (initialUser && (isNetworkError(err) || err.status >= 500)) return;
        setStatus("anon");
      });

    // If a session expires mid-use (cookie cleared, server-side logout
    // from elsewhere, etc.), any API call will 401 - this drops straight
    // back to the login screen instead of every affected component
    // separately showing its own confusing "failed to load" error.
    setUnauthorizedHandler(() => {
      clearPersonalDeviceData();
      forgetOfflineData();
      clearHomeWidget();
      setUser(null);
      setStatus("anon");
    });
    return () => setUnauthorizedHandler(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function handleAuthenticated(loggedInUser) {
    rememberUser(loggedInUser);
    setUser(loggedInUser);
    setStatus("authed");
  }

  async function handleLogout() {
    setStatus("loggingOut");
    const startedAt = Date.now();
    try {
      await unsubscribeThisDevice();
    } catch (err) {
      console.error("push unsubscribe on logout failed:", err);
    }
    clearPersonalDeviceData();
    await forgetOfflineData();
    clearHomeWidget();
    try {
      await logout();
    } catch (err) {
      // Not fatal - we still clear the local session below regardless - // but swallowing this completely last time made a real failure
      // here indistinguishable from "nothing happened". Logging it so
      // it at least shows up in devtools if this keeps happening.
      console.error("logout request failed:", err);
    }
    const elapsed = Date.now() - startedAt;
    if (elapsed < MIN_LOGOUT_SCREEN_MS) {
      await new Promise((resolve) => setTimeout(resolve, MIN_LOGOUT_SCREEN_MS - elapsed));
    }
    setUser(null);
    setStatus("anon");
  }

  if (status === "loading") return null; // Splash inside App covers the app's own load; this is just the pre-check

  return (
    <>
      {status === "anon" && <AuthGate onAuthenticated={handleAuthenticated} />}
      {/* Kept mounted through "loggingOut" (rather than swapped out
          alongside AuthGate in one AnimatePresence) so there's no
          transition between App - a huge, non-motion subtree - and
          another child for framer-motion to coordinate. The overlay
          below just renders on top of it while the request is in
          flight. */}
      {status !== "anon" && user && <App
          user={user}
          onLogout={handleLogout}
          onUserUpdated={(u) => {
            rememberUser(u);
            setUser(u);
          }}
        />}
      <AnimatePresence>
        {status === "loggingOut" && <AuthLoadingScreen key="logging-out" label="Signing out…" />}
      </AnimatePresence>
    </>
  );
}
