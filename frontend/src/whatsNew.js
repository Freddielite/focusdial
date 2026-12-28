// "What's new" shown once after an update. Bump `id` with each release worth
// announcing (the date works); keep it to a few short, plain lines - the
// full history lives in CHANGES.md.
export const WHATS_NEW = {
  id: "2026-12-28-d",
  title: "What's new",
  items: [
    {
      title: "A calmer Today",
      body: "One card tells you what to do now. The dial and your tasks follow, and the rest is under More about today.",
    },
    {
      title: "Reminders you can answer",
      body: "On Android, with the newest app: start, move or skip a session right from its reminder. They come on time, even offline.",
    },
    {
      title: "Why some days go better",
      body: "Two taps in the morning: sleep and energy. After a few weeks, Insights, You shows what goes with your good days. You can turn it off in Settings.",
    },
    {
      title: "See your whole week",
      body: "Insights, When: your sessions, missed plans, calendar and distractions in one picture. Tap a day for details.",
    },
    {
      title: "The brain can run your day",
      body: "It sets a daily target, plans your day, and updates the plan when things change. Turn it on from Today.",
    },
    {
      title: "It plans the week too",
      body: "It spreads your weekly budget over the days left and tells you early if you're behind. On Sunday it looks back at the week.",
    },
    {
      title: "It learns what works for you",
      body: "Your best hours, and when to remind you. You can see what it has learned and correct it.",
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
