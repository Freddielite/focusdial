import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { motion, useDragControls, useMotionValue, useTransform, animate, useIsPresent } from "framer-motion";
import { spring, haptic, prefersReducedMotion } from "../motion.js";
import { freezeScroll } from "../scrollLock.js";

// Shared bottom sheet. Rises from the bottom edge on a bouncy spring,
// follows the finger when dragged down (from the handle or anywhere on
// the sheet's non-scrolling area), and closes if pulled far or flicked
// fast enough - otherwise it springs back. The backdrop dims in step
// with the drag so the gesture feels physically connected.
//
// Rendered into <body> via a portal so no transformed ancestor (e.g. a
// tab sliding in) can ever become its containing block.
//
// Used inside <AnimatePresence>; `onClose` is called for backdrop taps,
// drag-dismiss and Escape.
const DISMISS_DISTANCE = 120;
const DISMISS_VELOCITY = 650;

export default function Sheet({ onClose, className = "", children, labelledBy, dismissible = true }) {
  const y = useMotionValue(0);
  const controls = useDragControls();
  // 0 → 1 as the sheet is pulled down ~320px: backdrop fades with it.
  const backdropOpacity = useTransform(y, [0, 320], [1, 0.2]);
  const reduce = prefersReducedMotion();
  const panelRef = useRef(null);
  // Nothing behind an open sheet scrolls (shared counter, scrollLock.js).
  // Held only while the sheet is actually open: the moment it starts closing
  // the page is free again, even if its exit animation is slow or never
  // finishes.
  const isPresent = useIsPresent();
  useEffect(() => (isPresent ? freezeScroll() : undefined), [isPresent]);
  // A sheet that is closing must never catch touches, and one whose exit
  // animation never finishes (it can, after a delete/confirm on top of
  // another sheet) must not stay on screen as an invisible layer that eats
  // every tap: let touches through at once, and drop it if it lingers.
  const [gone, setGone] = useState(false);
  useEffect(() => {
    if (isPresent) return void setGone(false);
    const t = setTimeout(() => setGone(true), 900);
    return () => clearTimeout(t);
  }, [isPresent]);
  // A sheet whose content overflows scrolls normally and can only be
  // dragged by its handle; a short sheet can be dragged from anywhere.
  const [scrollable, setScrollable] = useState(false);
  useLayoutEffect(() => {
    const el = panelRef.current;
    if (!el) return undefined;
    const check = () => setScrollable(el.scrollHeight > el.clientHeight + 1);
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  function handleDragEnd(_e, info) {
    if (dismissible && (info.offset.y > DISMISS_DISTANCE || info.velocity.y > DISMISS_VELOCITY)) {
      haptic("light");
      onClose?.();
    } else {
      animate(y, 0, spring.bouncy);
    }
  }

  function startDrag(e) {
    if (!dismissible || scrollable) return;
    // Don't hijack drags that start on form controls or scrollable text.
    if (e.target.closest("input, textarea, select, button, a, [data-no-drag]")) return;
    controls.start(e);
  }

  if (gone && !isPresent) return null;

  return createPortal(
    <motion.div
      data-closing={isPresent ? undefined : ""}
      className="fd-modal-overlay fd-modal-overlay--sheet fd-sheet-overlay"
      onClick={() => dismissible && onClose?.()}
      onKeyDown={(e) => {
        if (e.key === "Escape" && dismissible) onClose?.();
      }}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.2 }}
      style={isPresent ? undefined : { pointerEvents: "none" }}
    >
      <motion.div className="fd-sheet-backdrop" aria-hidden="true" style={{ opacity: backdropOpacity }} />
      <motion.div
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        ref={panelRef}
        className={`fd-panel fd-modal-panel fd-modal-panel--sheet ${scrollable ? "" : "fd-modal-panel--draggable"} ${className}`}
        onClick={(e) => e.stopPropagation()}
        onPointerDown={startDrag}
        // No opacity on the panel: it's solid, and fading it over the
        // still-fading backdrop would briefly show text through both.
        initial={reduce ? { opacity: 0 } : { y: "100%" }}
        animate={reduce ? { opacity: 1 } : { y: 0 }}
        exit={reduce ? { opacity: 0 } : { y: "100%", transition: { type: "spring", stiffness: 420, damping: 40 } }}
        transition={spring.bouncy}
        drag={reduce ? false : "y"}
        dragListener={false}
        dragControls={controls}
        dragConstraints={{ top: 0, bottom: 0 }}
        // Resistance pulling up (rubber-band), loose pulling down.
        dragElastic={{ top: 0.06, bottom: 0.9 }}
        dragMomentum={false}
        onDragEnd={handleDragEnd}
        style={{ y }}
      >
        <div className="fd-modal-panel--sheet__handle" onPointerDown={(e) => dismissible && controls.start(e)} />
        {children}
      </motion.div>
    </motion.div>,
    document.body
  );
}
