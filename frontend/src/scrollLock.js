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
