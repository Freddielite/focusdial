// "What's new" shown once after an update. Bump `id` with each release worth
// announcing (the date works); keep it to a few short, plain lines - the
// full history lives in CHANGES.md.
export const WHATS_NEW = {
  id: "2026-12-26-b",
  title: "What's new",
  items: [
    {
      title: "Look back at your plan",
      body: "\"Reflect on today\" shows what you planned next to what you did, and moves unfinished tasks to tomorrow in one tap.",
    },
    {
      title: "Plans that learn from you",
      body: "After a week or so, your day plan stops at what you really finish, and before the hour things stop happening. You can correct it on Insights, You.",
    },
    {
      title: "The next seven days",
      body: "Plan spreads your deadlines and budgets over the week by how much you usually do each day. Drag work sideways to move it.",
    },
    {
      title: "+10 min, Pause and Resume",
      body: "In the focus room, and on the session notification in the updated Android app. Time away is never counted.",
    },
    {
      title: "Share your week",
      body: "A picture of your week's dials, from Insights. The updated Android app also has the day dial as a home-screen widget.",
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
