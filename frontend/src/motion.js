import { nativeHaptic } from "./native.js";

// One motion vocabulary for the whole app. Every animated thing should
// pick one of these springs instead of inventing its own duration/ease,
// so presses, sheets, tabs and lists all feel like the same physical
// material. The springs deliberately overshoot ("solid bounce"): app-like
// motion lands a touch past its target and settles, where website motion
// glides to a stop on a timed curve.
//
// Matching CSS curves (for things animated in CSS rather than by
// framer-motion) live in App.css as --ease-spring / --ease-bounce.

export const spring = {
  // Presses, toggles, small UI: very fast, a little overshoot.
  snappy: { type: "spring", stiffness: 620, damping: 26, mass: 0.8 },
  // Panels, tab content, list reflow: quick with a visible settle.
  smooth: { type: "spring", stiffness: 380, damping: 28, mass: 1 },
  // Celebrations and sheets arriving: obvious, playful overshoot.
  bouncy: { type: "spring", stiffness: 420, damping: 18, mass: 0.9 },
  // Progress rings and bars: slower, still lands with a bounce.
  fill: { type: "spring", stiffness: 140, damping: 16, mass: 1 },
};

// Press feedback for framer-motion elements: spread onto a motion.*
//   <motion.button {...press}>
export const press = {
  whileTap: { scale: 0.94 },
  transition: spring.snappy,
};

export const pressSoft = {
  whileTap: { scale: 0.975 },
  transition: spring.snappy,
};

// Respect the OS "reduce motion" setting everywhere we animate in JS.
export function prefersReducedMotion() {
  try {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}

// Haptics. Android Chrome supports navigator.vibrate; iOS Safari does
// not expose any vibration API to web apps, so this is silently a no-op
// there. Patterns are kept tiny - a "tick", not a buzz.
const PATTERNS = {
  tick: 8,
  light: 12,
  medium: 18,
  success: [12, 60, 18],
  warning: [20, 40, 20],
};

export function haptic(kind = "light") {
  try {
    if (prefersReducedMotion()) return;
    // In the Android app, use the real haptics engine.
    if (nativeHaptic(kind)) return;
    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
      navigator.vibrate(PATTERNS[kind] ?? PATTERNS.light);
    }
  } catch {
    // Some browsers throw if called before a user gesture - harmless.
  }
}
