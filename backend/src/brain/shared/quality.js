// COPY of frontend/src - do not edit here. See backend/scripts/sync-brain.mjs.
// How a session felt. "Great" came later (migration 028): nearly every session
// was "focused", so the rating said little. Great is a kind of focused: wherever
// the app counts focused sessions, both count, so old and new ratings compare.
export const QUALITY_OPTIONS = [
  { value: "great", label: "Great" },
  { value: "focused", label: "Focused" },
  { value: "neutral", label: "Neutral" },
  { value: "distracted", label: "Distracted" },
];
export const QUALITY_LABEL = Object.fromEntries(QUALITY_OPTIONS.map((o) => [o.value, o.label]));
export const isFocused = (quality) => quality === "great" || quality === "focused";
/** 0 to 1, for comparing groups of sessions. */
export const QUALITY_SCORE = { great: 1, focused: 0.7, neutral: 0.35, distracted: 0 };
