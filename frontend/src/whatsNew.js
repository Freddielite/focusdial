// "What's new", shown once after an update: only what this person hasn't been
// told yet, MAX_ITEMS at most.
//
// For a release worth announcing, add it at the top with a higher id (date and
// letter: ids are compared as text). Delete the oldest when there are more than
// KEEP; the full history is in CHANGES.md. test/whats-new.test.js checks this.
export const KEEP = 3;
export const MAX_ITEMS = 3;

export const RELEASES = [
  {
    id: "2026-12-29-a",
    items: [
      {
        title: "Tell the brain about today",
        body: "Say how long you have, when you're away, or what comes first. It says back what it understood, then changes the plan.",
      },
    ],
  },
  {
    id: "2026-12-28-e",
    items: [
      {
        title: "Swiping works after a delete",
        body: "Deleting a session used to stop you swiping between tabs. That's fixed.",
      },
    ],
  },
  {
    id: "2026-12-28-d",
    items: [
      {
        title: "A calmer Today",
        body: "One card tells you what to do now. The dial and your tasks follow, and the rest is under More about today.",
      },
      {
        title: "Reminders you can answer",
        body: "On Android, with the newest app: start, move or skip a session right from its reminder. They come on time, even offline.",
      },
    ],
  },
];

/** What to tell someone who last saw release `seen` (null: never told anything). */
export function newSince(seen, releases = RELEASES) {
  return releases.filter((r) => !seen || r.id > seen).flatMap((r) => r.items).slice(0, MAX_ITEMS);
}

const SEEN_KEY = "focusdial-whatsnew-seen";

export function whatsNewSeen() {
  try {
    return localStorage.getItem(SEEN_KEY);
  } catch {
    return RELEASES[0].id; // can't remember: never nag
  }
}

export function markWhatsNewSeen() {
  try {
    localStorage.setItem(SEEN_KEY, RELEASES[0].id);
  } catch {
    // ignore
  }
}
