// One-off flights: a finished task shrinks into the day dial, a saved session
// lands on its ring. Each plays once on a throwaway copy or a single element
// and is gone; nothing repeats (see HANDOVER "Focus room flickered").
import { prefersReducedMotion } from "./motion.js";

const EASE_IN = "cubic-bezier(0.5, 0, 0.75, 0.4)";

/** The day dial's face, if any of it could be on this page. */
export function dialRect() {
  const el = document.querySelector(".fd-page:not(.fd-page--side) [data-day-dial]");
  const r = el?.getBoundingClientRect();
  return r && r.width > 0 ? r : null;
}

/** Shrinks a copy of `el` into the dial, or off towards it when the dial is
 *  scrolled out of view. */
export function shrinkIntoDial(el) {
  const to = dialRect();
  if (!el || !to || prefersReducedMotion() || !el.animate) return;
  const from = el.getBoundingClientRect();
  if (!from.width || from.bottom < 0 || from.top > window.innerHeight) return;
  const copy = el.cloneNode(true);
  copy.setAttribute("aria-hidden", "true");
  copy.inert = true;
  Object.assign(copy.style, {
    position: "fixed", left: `${from.left}px`, top: `${from.top}px`, width: `${from.width}px`, height: `${from.height}px`,
    margin: "0", zIndex: "60", pointerEvents: "none", borderRadius: "20px", overflow: "hidden", background: "var(--card, var(--page))",
  });
  // Keeps the list's own styles, which the row only has inside its panel.
  const layer = document.createElement("div");
  layer.className = "fd-tasks-panel fd-flight";
  layer.appendChild(copy);
  document.body.appendChild(layer);
  const seen = to.bottom > 40;
  const dx = to.left + to.width / 2 - (from.left + from.width / 2);
  const dy = Math.max(-40, to.top + to.height / 2) - (from.top + from.height / 2);
  const flight = copy.animate(
    [
      { transform: "none", opacity: 1 },
      { transform: `translate(${dx * 0.12}px, ${dy * 0.06 + 6}px) scale(0.72)`, opacity: 1, offset: 0.28, easing: EASE_IN },
      { transform: `translate(${dx}px, ${dy}px) scale(0.05)`, opacity: seen ? 0.7 : 0 },
    ],
    { duration: 560, easing: "cubic-bezier(0.3, 0, 0.3, 1)", fill: "forwards" }
  );
  const done = () => {
    if (!layer.isConnected) return;
    layer.remove();
    if (seen)
      document.querySelector(".fd-page:not(.fd-page--side) .fd-dd__hub")?.animate([{ transform: "scale(1)" }, { transform: "scale(1.07)" }, { transform: "scale(1)" }], { duration: 320, easing: "ease-out" });
  };
  flight.onfinish = done;
  setTimeout(done, 900); // if the browser holds animations back
}

/** Plays a saved session's block from the middle of the dial onto the ring. */
export function landOnRing(group, dx, dy) {
  if (!group?.animate) return;
  Object.assign(group.style, { transformBox: "fill-box", transformOrigin: "center" }); // grow around itself
  const flight = group.animate(
    [
      { transform: `translate(${dx}px, ${dy}px) scale(0.3)`, opacity: 0 },
      { transform: `translate(${dx}px, ${dy}px) scale(1.25)`, opacity: 1, offset: 0.35, easing: "cubic-bezier(0.4, 0, 0.3, 1)" },
      { transform: `translate(${-dx * 0.08}px, ${-dy * 0.08}px) scale(1.12)`, opacity: 1, offset: 0.8 },
      { transform: "none", opacity: 1 },
    ],
    { duration: 820, easing: "cubic-bezier(0.2, 0.9, 0.3, 1)" }
  );
  flight.onfinish = () => Object.assign(group.style, { transformBox: "", transformOrigin: "" });
}
