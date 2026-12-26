// "What's new" shown once after an update. Bump `id` with each release worth
// announcing (the date works); keep it to a few short, plain lines - the
// full history lives in CHANGES.md.
export const WHATS_NEW = {
  id: "2026-12-26-e",
  title: "What's new",
  items: [
    {
      title: "Where today is heading",
      body: "Today shows how much you'll likely do, your chance of reaching the goal, and what one more hour would change.",
    },
    {
      title: "Odds for your week and deadlines",
      body: "Plan and Deadlines show a real chance, worked out from how your days actually go.",
    },
    {
      title: "Stopping early is fine",
      body: "If a session length is just a rough number for you, the app no longer counts stopping before it as a miss.",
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
