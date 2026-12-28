import { lazy } from "react";

// Tabs whose code is fetched after the first screen is up, so opening the app
// doesn't wait for Insights and Settings. The offline copy in the Android app is
// one file (scripts/build-offline-shell.mjs) and has them all inside.
const loaders = [];
const RELOADED_KEY = "focusdial-page-reload";

/** After a new version goes live, an app that was already open asks for a file
 *  that's gone. Loading the page again gets the new one; once a minute at most,
 *  so a real outage shows its error instead of reloading for ever. */
export function shouldReload(storage, now) {
  try {
    if (now - Number(storage.getItem(RELOADED_KEY) || 0) < 60000) return false;
    storage.setItem(RELOADED_KEY, String(now));
    return true;
  } catch {
    return false;
  }
}

export function lazyPage(load) {
  loaders.push(load);
  return lazy(() =>
    load().catch((err) => {
      if (navigator.onLine !== false && shouldReload(sessionStorage, Date.now())) {
        window.location.reload();
        return new Promise(() => {}); // the reload takes it from here
      }
      throw err;
    })
  );
}

/** Fetches them all; true if every one came. Never fails: a page that didn't is
 *  asked for again when it's opened. */
export const preloadPages = async () => (await Promise.allSettled(loaders.map((load) => load()))).every((r) => r.status === "fulfilled");
