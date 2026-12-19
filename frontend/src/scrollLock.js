// Freezing page scrolling while a full-screen layer is up (the focus room,
// the lock screen). Shared and counted: the page scrolls again only when
// every layer that froze it has let go, in whatever order that happens.
//
// Each layer used to save and restore body.style.overflow itself. When the
// lock screen and the focus room overlapped (opening the app locked with a
// session running), one restored the other's "hidden" as the normal value,
// and nothing in the app could scroll until it was restarted (Dec 2026).

let holders = 0;

function apply() {
  const value = holders > 0 ? "hidden" : "";
  document.documentElement.style.overflow = value;
  document.body.style.overflow = value;
}

// Anything that legitimately freezes the page. If the counter says "frozen"
// but none of these is on screen, a layer went away without letting go
// (an animation that never finished, a remount): thaw instead of leaving
// the app unable to scroll.
const LAYERS = ".fd-room, .fd-lock, .fd-sheet-overlay, .fd-modal-overlay, .fd-datefield__backdrop";

export function thawIfOrphaned() {
  if (typeof document === "undefined" || typeof document.querySelector !== "function") return;
  if (holders > 0 && !document.querySelector(LAYERS)) holders = 0;
  apply();
}

// Checked at the start of every touch and whenever the app comes back to
// the front, so a stuck lock fixes itself on the next finger-down.
if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener("touchstart", thawIfOrphaned, { capture: true, passive: true });
  window.addEventListener("pageshow", thawIfOrphaned);
  window.addEventListener("focus", thawIfOrphaned);
  document.addEventListener?.("visibilitychange", thawIfOrphaned);
}

// Returns a release function; calling it more than once is harmless.
export function freezeScroll() {
  holders += 1;
  apply();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    holders = Math.max(0, holders - 1);
    apply();
  };
}
