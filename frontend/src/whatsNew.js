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
    id: "2026-12-29-b",
    items: [
      {
        title: "Ask the brain",
        body: "“How was last week?”, “How long did I spend on Dev?”, “When do I focus best?” It answers from your own sessions.",
      },
      {
        title: "Tell it about other days",
        body: "“Out tomorrow from 2 to 5” or “never before 10 on Mondays”. It keeps to it until you remove it.",
      },
      {
        title: "It asks before giving up on the day",
        body: "After two missed sessions: keep today's target, or make it smaller? With the newest Android app you can also type a reply in a notification.",
      },
    ],
  },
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
