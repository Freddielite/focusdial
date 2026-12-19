// "What's new" shown once after an update. Bump `id` with each release worth
// announcing (the date works); keep it to a few short, plain lines - the
// full history lives in CHANGES.md.
export const WHATS_NEW = {
  id: "2026-12-19",
  title: "What's new",
  items: [
    {
      title: "Your session as a Live Update",
      body: "On Android 16 the running session shows a progress bar toward its planned length, with the break after it, on the lock screen and in the status bar.",
    },
    {
      title: "Menus and sheets that behave",
      body: "The ⋯ menu is no longer cut off, and the page behind a sheet or popup no longer scrolls.",
    },
    {
      title: "Taps that land",
      body: "The bottom bar is easier to hit, and it tucks away while you type.",
    },
    {
      title: "Neater details",
      body: "The budget ring fits its numbers, and the custom session length has a cleaner field.",
    },
  ],
};

const SEEN_KEY = "focusdial-whatsnew-seen";

export function whatsNewSeen() {
  try {
    return localStorage.getItem(SEEN_KEY);
  } catch {
    return WHATS_NEW.id; // can't remember: never nag
  }
}

export function markWhatsNewSeen() {
  try {
    localStorage.setItem(SEEN_KEY, WHATS_NEW.id);
  } catch {
    // ignore
  }
}
