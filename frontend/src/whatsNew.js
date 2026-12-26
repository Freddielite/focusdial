// "What's new" shown once after an update. Bump `id` with each release worth
// announcing (the date works); keep it to a few short, plain lines - the
// full history lives in CHANGES.md.
export const WHATS_NEW = {
  id: "2026-12-26-d",
  title: "What's new",
  items: [
    {
      title: "The app checks its own guesses",
      body: "Each time you start a session it guesses how it will go, then checks. See how often it's right in Insights, You.",
    },
    {
      title: "Fewer claims, better ones",
      body: "Best hours and session lengths are only suggested when they've beaten simply guessing your usual result. Rating sessions helps most.",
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
