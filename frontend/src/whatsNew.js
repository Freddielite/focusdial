// "What's new" shown once after an update. Bump `id` with each release worth
// announcing (the date works); keep it to a few short, plain lines - the
// full history lives in CHANGES.md.
export const WHATS_NEW = {
  id: "2026-12-26",
  title: "What's new",
  items: [
    {
      title: "Your day on a dial",
      body: "Today opens with a 24-hour dial: what you've done, what's planned next, your best hours and where you are now. Tap a block to see it or start it.",
    },
    {
      title: "A plan with real times",
      body: "Your top tasks are placed into the time left today, around your calendar and breaks. Skip one or run over and the rest moves.",
    },
    {
      title: "See what a session moved",
      body: "Stop & save now shows the deadline, budget and goal it counted toward, before and after.",
    },
    {
      title: "What if you changed the plan?",
      body: "On Deadlines, drag hours a day or a due date and watch every deadline's status answer.",
    },
    {
      title: "A shorter Insights",
      body: "One finding with one thing to do about it, then When, What and How well.",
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
