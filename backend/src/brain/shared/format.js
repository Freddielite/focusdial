// COPY of frontend/src - do not edit here. See backend/scripts/sync-brain.mjs.
// Reduces a stored display name down to just its first word, for every
// spot the app addresses someone directly (greeting, weekly review
// title, streak-congratulation message, push notifications) -- "Freddie
// Elite" reads as a nickname/title combo, not a first+last name a
// greeting should spell out in full. A plain space-split rather than
// anything fancier (no honorific stripping, no locale-aware name
// parsing): this app only ever collects one free-text display-name
// field, so "first word" is the only signal available, and it's the
// same signal a person would use reading it themselves.
export function firstName(name) {
  if (!name) return name;
  const trimmed = name.trim();
  if (!trimmed) return trimmed;
  return trimmed.split(/\s+/)[0];
}

// Date-only values ("2026-12-27", or the "2026-12-27T00:00:00.000Z" the pg
// driver produces for a DATE column) name a calendar day, not a moment.
// `new Date("2026-12-27")` reads that as midnight UTC, which west of UTC
// is still the previous local day - deadlines and tasks then showed as
// due a day early in the Americas. This builds the local day from its
// parts instead, so the day is the same everywhere.
export function parseLocalDate(value) {
  if (value instanceof Date) return new Date(value.getFullYear(), value.getMonth(), value.getDate());
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value ?? ""));
  if (!m) return new Date(NaN);
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

// End of that local calendar day (23:59:59.999).
export function endOfLocalDate(value) {
  const d = parseLocalDate(value);
  d.setHours(23, 59, 59, 999);
  return d;
}

export function formatDuration(totalSeconds) {
  // Missing or broken data shows a dash, never "NaNh NaNm".
  if (!Number.isFinite(Number(totalSeconds))) return "—";
  const seconds = Math.round(totalSeconds);
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (h === 0 && m === 0) return "0m";
  if (h === 0) return `${m}m`;
  // Whole hours read as "6h", not "6h 0m" (the redesign's convention).
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

export function formatClock(totalSeconds) {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  const pad = (n) => String(n).padStart(2, "0");
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

// Formats a Date as the value a `datetime-local` input expects, in the
// browser's local timezone (not UTC/toISOString, which would shift the
// displayed time). Shared between ManualEntryForm and SessionEditModal.
export function toLocalInputValue(date) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}`;
}

// Breaks the gap between `nowMs` and `targetDate` into whole
// days/hours/minutes/seconds for a live ticking countdown. `overdue` is
// true once the target has passed -- callers use that to swap the label
// (e.g. "left" -> "overdue by") rather than showing a negative countdown.
export function formatCountdown(targetDate, nowMs) {
  const diffMs = new Date(targetDate).getTime() - nowMs;
  const overdue = diffMs <= 0;
  const totalSeconds = Math.floor(Math.abs(diffMs) / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (n) => String(n).padStart(2, "0");
  const parts = days > 0 ? `${days}d ${pad(hours)}:${pad(minutes)}:${pad(seconds)}` : `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
  return { overdue, days, hours, minutes, seconds, text: parts };
}

// Whether this device writes 6 PM or 18:00. Hours used to be "6PM" in some
// places and "18" in others on the same screen.
let hour12Cache = null;
export function usesHour12() {
  if (hour12Cache == null) {
    try {
      hour12Cache = new Intl.DateTimeFormat(undefined, { hour: "numeric" }).resolvedOptions().hour12 !== false;
    } catch {
      hour12Cache = true;
    }
  }
  return hour12Cache;
}

export function formatHour(hour) {
  if (!usesHour12()) return `${String(((hour % 24) + 24) % 24).padStart(2, "0")}:00`;
  const period = hour < 12 ? "AM" : "PM";
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${h12}${period}`;
}

// "9–11AM" / "09:00–11:00": a window of hours, the one way it's written.
export function formatHourRange(start, end) {
  const a = formatHour(((start % 24) + 24) % 24);
  const b = formatHour(((end % 24) + 24) % 24);
  return usesHour12() && a.slice(-2) === b.slice(-2) ? `${a.slice(0, -2)}–${b}` : `${a}–${b}`;
}

// What to call the shared two-hour window: only "best" when sessions there
// really are rated at least as well as the rest of the day (profile.js
// computePeakWindow `best`). Otherwise it's just when most work happens.
export function windowName(peak) {
  return peak?.best ? "best hours" : "main hours";
}

// "14:30" / "2:30 PM"
export function formatTimeOfDay(ms) {
  return new Date(ms).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

// ---- Shared parsing/formatting for the custom Date/Time/DateTime
// pickers (DateTimeField.jsx). These keep the exact same string
// contracts native inputs use, so every call site that already does
// `new Date(value)` or `value.split("T")` keeps working untouched --
// only the widget rendering the field changes, not what value it
// produces.

// "YYYY-MM-DD" -> local Date at midnight. Parsing manually (not
// `new Date("YYYY-MM-DD")`) avoids that string being read as UTC
// midnight, which would then display as the previous day in any
// timezone behind UTC.
export function parseDateValue(value) {
  if (!value) return null;
  const [y, m, d] = value.split("-").map(Number);
  if (!y || !m || !d) return null;
  return new Date(y, m - 1, d);
}

export function formatDateValue(date) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

// "HH:MM" (24h, what a native time input stores) -> { hour24, minute }
export function parseTimeValue(value) {
  if (!value) return null;
  const [h, m] = value.split(":").map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return null;
  return { hour24: h, minute: m };
}

export function formatTimeValue(hour24, minute) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${pad(hour24)}:${pad(minute)}`;
}

export function formatDateDisplay(value, opts = {}) {
  const date = parseDateValue(value);
  if (!date) return "";
  return date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: opts.withYear === false ? undefined : "numeric",
  });
}

export function formatTimeDisplay(value) {
  const t = parseTimeValue(value);
  if (!t) return "";
  const period = t.hour24 < 12 ? "AM" : "PM";
  const h12 = t.hour24 % 12 === 0 ? 12 : t.hour24 % 12;
  return `${h12}:${String(t.minute).padStart(2, "0")} ${period}`;
}

const ORDINALS = ["zeroth", "first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth"];
export const ordinal = (n) => ORDINALS[n] || `${n}th`;
