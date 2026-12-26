// Decisions of the tab swipe (components/TabPager.jsx), kept apart from the
// DOM so they can be tested. Distances in px, speeds in px per ms; to the
// left is negative. Tests: test/pager-math.test.js.

/** A swipe or a scroll? null while it's too early to say. */
export function axisOf(dx, dy, slop = 8) {
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  if (Math.max(ax, ay) < slop) return null;
  return ax > ay * 1.15 ? "x" : "y";
}

/** Where the page sits for a finger that moved dx: 1:1, except past the
 *  first or last tab, where it gives a little and holds. */
export function follow(dx, width, hasPage) {
  if (hasPage) return Math.max(-width, Math.min(width, dx));
  const max = width * 0.22;
  return Math.sign(dx) * max * (1 - Math.exp(-Math.abs(dx) / (max * 2.2)));
}

/** On release: does it go on to the next page? A flick decides by its
 *  direction, a slow drag by the halfway point. */
export function goesOn(x, velocity, width) {
  if (Math.abs(x) < 4) return false;
  const v = velocity * Math.sign(x); // positive = away from the start page
  if (v > 0.3) return true;
  if (v < -0.3) return false;
  return Math.abs(x) > width / 2;
}

/** Speed over the last moments, so a finger that stops before letting go
 *  doesn't count as a flick. samples: [{ t, x }], oldest first. */
export function velocityOf(samples, now) {
  const recent = samples.filter((s) => now - s.t <= 90);
  if (recent.length < 2) return 0;
  const a = recent[0];
  const b = recent[recent.length - 1];
  return b.t > a.t ? (b.x - a.x) / (b.t - a.t) : 0;
}
