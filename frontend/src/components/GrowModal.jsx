import { useEffect, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { motion, useIsPresent } from "framer-motion";
import { prefersReducedMotion } from "../motion.js";
import { freezeScroll } from "../scrollLock.js";

// Details that open out of the thing you tapped (a day on the heatmap, a bar
// in a chart) and shrink back into it. Use inside <AnimatePresence>.
//   from: the tapped element
export default function GrowModal({ from, onClose, label, className = "", children }) {
  const panel = useRef(null);
  const isPresent = useIsPresent();
  useEffect(() => (isPresent ? freezeScroll() : undefined), [isPresent]);
  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const play = (opening) => {
    const el = panel.current;
    if (!el?.animate || prefersReducedMotion() || !from?.isConnected) return;
    const a = from.getBoundingClientRect();
    const b = el.getBoundingClientRect();
    if (!a.width || !b.width) return;
    const small = {
      transform: `translate(${a.left + a.width / 2 - (b.left + b.width / 2)}px, ${a.top + a.height / 2 - (b.top + b.height / 2)}px) scale(${a.width / b.width}, ${Math.max(a.height, 4) / b.height})`,
      opacity: 0.4,
    };
    const flat = { transform: "none", opacity: 1 };
    el.animate(opening ? [small, { opacity: 1, offset: 0.35 }, flat] : [flat, small], {
      duration: opening ? 420 : 200,
      easing: opening ? "cubic-bezier(0.22, 1.12, 0.36, 1)" : "cubic-bezier(0.4, 0, 1, 1)",
      fill: opening ? "none" : "forwards",
    });
    // The words come in once there's room for them.
    if (opening) for (const c of el.children) c.animate([{ opacity: 0 }, { opacity: 0, offset: 0.4 }, { opacity: 1 }], { duration: 420 });
  };
  useLayoutEffect(() => play(true), []); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    if (!isPresent) play(false);
  }, [isPresent]); // eslint-disable-line react-hooks/exhaustive-deps

  return createPortal(
    <motion.div
      data-closing={isPresent ? undefined : ""}
      className="fd-modal-overlay"
      onClick={onClose}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.2, ease: "easeOut" }}
      style={isPresent ? undefined : { pointerEvents: "none" }}
    >
      <div ref={panel} role="dialog" aria-modal="true" aria-label={label} className={`fd-panel fd-modal-panel ${className}`} onClick={(e) => e.stopPropagation()}>
        {children}
      </div>
    </motion.div>,
    document.body
  );
}
