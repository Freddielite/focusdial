// "What's new" shown once after an update. Bump `id` with each release worth
// announcing (the date works); keep it to a few short, plain lines - the
// full history lives in CHANGES.md.
export const WHATS_NEW = {
  id: "2026-12-26-h",
  title: "What's new",
  items: [
    {
      title: "The brain can run your day",
      body: "It sets an aim, plans your blocks, changes the plan as your day changes, and closes the evening. Turn it on from Today.",
    },
    {
      title: "It plans the week too",
      body: "Your weekly budget is shared over the days left, and you hear early if it's slipping. On Sunday it reviews the week, its own mistakes included.",
    },
    {
      title: "It learns by trial and error",
      body: "When your blocks get done, when to remind you, when to suggest one more. See what it has learned in its log, and correct it.",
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
