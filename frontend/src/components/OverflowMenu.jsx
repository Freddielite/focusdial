import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";

// A small "…" button that opens a list of secondary actions, so a card
// can keep one clear primary action visible and tuck the rest (Edit,
// Delete) away. Destructive items are set apart in the danger color.
// Closes on outside click, Escape, scrolling, or picking an item; arrow keys
// move between items.
//
// The list is drawn in <body> at a fixed position next to the button, not
// inside it: list rows (.fd-swipe-row) clip their contents with
// overflow:hidden, which cut the menu down to its first item and let the
// next row slide under it.
export default function OverflowMenu({ items, label = "More actions" }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const listRef = useRef(null);
  const triggerRef = useRef(null);
  const [pos, setPos] = useState(null);
  const id = useId();

  // Place the list under the button (above it if there's no room), on the
  // button's near side of the screen, before the first paint.
  useLayoutEffect(() => {
    if (!open) return;
    const t = triggerRef.current?.getBoundingClientRect();
    const list = listRef.current;
    if (!t || !list) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const w = list.offsetWidth;
    const h = list.offsetHeight;
    const alignRight = t.left + t.width / 2 > vw / 2;
    let left = alignRight ? t.right - w : t.left;
    left = Math.max(8, Math.min(left, vw - w - 8));
    let top = t.bottom + 6;
    const flip = top + h > vh - 8 && t.top - 6 - h > 8;
    if (flip) top = t.top - 6 - h;
    setPos({ top, left, origin: `${flip ? "bottom" : "top"} ${alignRight ? "right" : "left"}` });
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    function onDown(e) {
      const inside = rootRef.current?.contains(e.target) || listRef.current?.contains(e.target);
      if (!inside) setOpen(false);
    }
    // The list is fixed to the screen, so any scroll or resize would leave
    // it behind: close instead.
    const close = () => setOpen(false);
    function onKey(e) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    // Focus the first item so keyboard users land inside the menu.
    const first = listRef.current?.querySelector("button");
    first?.focus({ preventScroll: true });
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [open]);

  function onListKey(e) {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const buttons = [...(listRef.current?.querySelectorAll("button") || [])];
    const i = buttons.indexOf(document.activeElement);
    const next = e.key === "ArrowDown" ? (i + 1) % buttons.length : (i - 1 + buttons.length) % buttons.length;
    buttons[next]?.focus();
  }

  return (
    <div className="fd-overflow" ref={rootRef}>
      <button
        type="button"
        ref={triggerRef}
        className="fd-overflow__trigger"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((v) => !v)}
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <circle cx="5" cy="12" r="1.9" />
          <circle cx="12" cy="12" r="1.9" />
          <circle cx="19" cy="12" r="1.9" />
        </svg>
      </button>
      {createPortal(
      <AnimatePresence>
        {open && (
          <motion.div
            id={id}
            ref={listRef}
            role="menu"
            className="fd-overflow__menu fd-overflow__menu--floating"
            style={{
              position: "fixed",
              zIndex: 300,
              top: pos ? pos.top : 0,
              left: pos ? pos.left : 0,
              right: "auto",
              transformOrigin: pos ? pos.origin : "top left",
              visibility: pos ? "visible" : "hidden",
            }}
            initial={{ opacity: 0, y: -4, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4, scale: 0.97 }}
            transition={{ duration: 0.14, ease: "easeOut" }}
            onKeyDown={onListKey}
          >
            {items.map((item) => (
              <button
                key={item.label}
                type="button"
                role="menuitem"
                className={item.danger ? "fd-overflow__item fd-overflow__item--danger" : "fd-overflow__item"}
                onClick={() => {
                  setOpen(false);
                  item.onSelect();
                }}
              >
                {item.label}
              </button>
            ))}
          </motion.div>
        )}
      </AnimatePresence>,
      document.body
      )}
    </div>
  );
}
