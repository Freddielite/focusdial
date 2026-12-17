// Renders a clock string ("12:04" / "1:02:09") where each digit that
// changes rolls up into place with a little bounce, like a native timer,
// instead of the whole string just swapping text.
//
// Each character is keyed by its position *and* value, so only the
// digits that actually changed remount and replay the CSS roll-in
// animation; the rest stay put. CSS-only on purpose: this ticks every
// second, and nothing here needs to wait for an animation to finish.
export default function RollingClock({ value, className = "" }) {
  const chars = String(value).split("");
  // Key from the right so the seconds digit keeps the same slot when
  // the string grows (e.g. 59:59 -> 1:00:00).
  return (
    <span className={`fd-roll ${className}`} aria-label={value} role="timer">
      {chars.map((c, i) => {
        const slot = chars.length - i;
        const isDigit = c >= "0" && c <= "9";
        return (
          <span key={`${slot}-${c}`} className={isDigit ? "fd-roll__digit" : "fd-roll__sep"} aria-hidden="true">
            {c}
          </span>
        );
      })}
    </span>
  );
}
