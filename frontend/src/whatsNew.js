// "What's new" shown once after an update. Bump `id` with each release worth
// announcing (the date works); keep it to a few short, plain lines - the
// full history lives in CHANGES.md.
export const WHATS_NEW = {
  id: "2026-12-26-c",
  title: "What's new",
  items: [
    {
      title: "Swipe between tabs",
      body: "Drag sideways anywhere on a page. It follows your finger, and each tab stays where you left it.",
    },
    {
      title: "Type a task the way you'd say it",
      body: "\"Fix login bug tomorrow 45m research\" fills in the date, length and tag. Tap one to undo it.",
    },
    {
      title: "How long it will really take",
      body: "New tasks are compared with similar ones you've finished, and your day plan uses that time.",
    },
    {
      title: "When to stop",
      body: "Once there's a clear pattern, your plan ends where your focus usually dips. Insights, You also shows what pulls you away, and when.",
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
