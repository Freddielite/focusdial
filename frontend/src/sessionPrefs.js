// Per-device preferences for how a session runs: the planned length you
// last picked, the soundscape, and break lengths. Device-local on
// purpose (like the theme): your phone and laptop can differ, and none
// of it is needed by the server. Every read tolerates missing or broken
// storage.

const KEY = "fd-session-prefs";

export const LENGTH_PRESETS = [
  { minutes: null, label: "Open" },
  { minutes: 25, label: "25m" },
  { minutes: 50, label: "50m" },
  { minutes: 90, label: "90m" },
];

// lengthPicked: whether you've chosen a length yourself. Until you do,
// the default follows your sweet spot from the focus profile (see
// setSuggestedLength), so the app starts out fitting how you work.
const DEFAULTS = { plannedMinutes: 50, lengthPicked: false, sound: "off", breakShort: 5, breakLong: 15 };

let suggestedMinutes = null;

// App passes the profile's sweet spot here whenever it changes.
export function setSuggestedLength(minutes) {
  suggestedMinutes = minutes && minutes >= 5 && minutes <= 600 ? minutes : null;
}

// The length a new session starts with: yours if you've picked one,
// otherwise your sweet spot, otherwise 50 minutes.
export function effectivePlannedMinutes(prefs = readSessionPrefs()) {
  if (prefs.lengthPicked) return prefs.plannedMinutes ?? null;
  return suggestedMinutes ?? prefs.plannedMinutes ?? null;
}

export function readSessionPrefs() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || "{}");
    const obj = raw && typeof raw === "object" ? raw : {};
    // Saved before lengthPicked existed: a stored length was a choice.
    if (obj.lengthPicked === undefined && "plannedMinutes" in obj) obj.lengthPicked = true;
    return { ...DEFAULTS, ...obj };
  } catch {
    return { ...DEFAULTS };
  }
}

export function writeSessionPrefs(patch) {
  const next = { ...readSessionPrefs(), ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // storage unavailable: the choice lasts for this page only
  }
  return next;
}

// A break that fits the session: 5 minutes after a short block, longer
// after a long one (90m -> 15m), so the suggestion tracks what you did.
export function suggestedBreakMinutes(sessionSeconds, prefs = readSessionPrefs()) {
  return sessionSeconds >= 75 * 60 ? prefs.breakLong : sessionSeconds >= 40 * 60 ? 10 : prefs.breakShort;
}

// The break timer survives a reload: { endsAt, minutes, tagId }.
const BREAK_KEY = "fd-break";

export function readBreak() {
  try {
    const b = JSON.parse(localStorage.getItem(BREAK_KEY) || "null");
    if (!b || !b.endsAt) return null;
    // Forget a break that ended long ago (more than an hour).
    if (Date.now() - b.endsAt > 60 * 60 * 1000) return null;
    return b;
  } catch {
    return null;
  }
}

export function writeBreak(b) {
  try {
    if (b) localStorage.setItem(BREAK_KEY, JSON.stringify(b));
    else localStorage.removeItem(BREAK_KEY);
  } catch {
    // ignore
  }
}
