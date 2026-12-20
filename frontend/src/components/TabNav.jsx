import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import { spring } from "../motion.js";

// Inline stroke icons (no icon dependency), drawn in a 24-box.
function TabIcon({ id }) {
  const p = {
    width: 22, height: 22, viewBox: "0 0 24 24", fill: "none",
    stroke: "currentColor", strokeWidth: 1.9, strokeLinecap: "round", strokeLinejoin: "round",
  };
  switch (id) {
    case "today":
      return <svg {...p}><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>;
    case "insights":
      return <svg {...p}><path d="M3 3v18h18" /><path d="M7 15l3-4 3 2 4-6" /></svg>;
    case "deadlines":
      return <svg {...p}><path d="M6 21V3" /><path d="M6 4h11l-2.5 3.5L17 11H6" /></svg>;
    case "plan":
      return <svg {...p}><circle cx="12" cy="12" r="8.5" /><circle cx="12" cy="12" r="4" /></svg>;
    case "settings":
      return (
        <svg {...p}>
          <circle cx="12" cy="12" r="3.2" />
          <path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6" />
        </svg>
      );
    default:
      return null;
  }
}

// Five destinations. "Plan" holds weekly budgets and reminders together -
// both answer "where should my hours go this week" - which used to be
// two separate tabs.
export const TABS = [
  { id: "today", label: "Today" },
  { id: "insights", label: "Insights" },
  { id: "deadlines", label: "Deadlines" },
  { id: "plan", label: "Plan" },
  { id: "settings", label: "Settings" },
];

// A floating dark pill at the bottom of the screen on every size. Only
// the active tab shows its label; the orange highlight behind it is one
// shared element whose left/width are measured from the active button
// (offsetLeft/offsetWidth, which are relative to the nav and unaffected
// by page scroll) and sprung into place.
// Fields that bring up the on-screen keyboard.
const TEXT_TYPES = /^(text|search|number|email|tel|url|password)$/;
function opensKeyboard(el) {
  if (!(el instanceof HTMLElement)) return false;
  if (el.tagName === "TEXTAREA" || el.isContentEditable) return true;
  return el.tagName === "INPUT" && TEXT_TYPES.test(el.getAttribute("type") || "text");
}

export default function TabNav({ active, onChange }) {
  const navRef = useRef(null);
  // The bar rides up on top of the keyboard and covers the field being
  // typed into; slide it away while a text field has focus.
  const [typing, setTyping] = useState(false);
  useEffect(() => {
    let t;
    const onIn = (e) => {
      clearTimeout(t);
      if (opensKeyboard(e.target)) setTyping(true);
    };
    // Moving from one field to the next blurs then focuses: wait a beat so
    // the bar doesn't flicker back in between.
    const onOut = () => {
      clearTimeout(t);
      t = setTimeout(() => setTyping(opensKeyboard(document.activeElement)), 120);
    };
    document.addEventListener("focusin", onIn);
    document.addEventListener("focusout", onOut);
    // A focused field that is removed from the page (a sheet closing, a list
    // re-rendering) doesn't always send focusout, which used to leave the bar
    // hidden and dead. While it's tucked away, keep checking what really has
    // focus, and bring it back as soon as no text field does.
    const watch = setInterval(() => {
      if (!opensKeyboard(document.activeElement) || !document.hasFocus()) setTyping(false);
    }, 250);
    // Any tap outside a text field also settles it.
    const onTap = (e) => {
      if (!opensKeyboard(e.target)) {
        clearTimeout(t);
        t = setTimeout(() => setTyping(opensKeyboard(document.activeElement)), 120);
      }
    };
    document.addEventListener("pointerdown", onTap, true);
    return () => {
      clearTimeout(t);
      clearInterval(watch);
      document.removeEventListener("focusin", onIn);
      document.removeEventListener("focusout", onOut);
      document.removeEventListener("pointerdown", onTap, true);
    };
  }, []);
  const btnRefs = useRef({});
  const [indicator, setIndicator] = useState(null);

  useLayoutEffect(() => {
    function measure() {
      const btn = btnRefs.current[active];
      if (!btn) return;
      setIndicator({ left: btn.offsetLeft, width: btn.offsetWidth });
    }
    measure();
    window.addEventListener("resize", measure);
    const ro = new ResizeObserver(measure);
    if (navRef.current) ro.observe(navRef.current);
    // Inter loads async; the active label's width changes once it lands.
    document.fonts?.ready?.then(measure).catch(() => {});
    return () => {
      window.removeEventListener("resize", measure);
      ro.disconnect();
    };
  }, [active]);

  return (
    <nav className={`fd-tabnav ${typing ? "fd-tabnav--away" : ""}`} aria-label="Sections" aria-hidden={typing || undefined} ref={navRef}>
      {indicator && (
        <motion.div
          className="fd-tabnav__indicator"
          aria-hidden="true"
          initial={false}
          animate={{ left: indicator.left, width: indicator.width }}
          transition={spring.bouncy}
        />
      )}
      {TABS.map((tab) => {
        const isActive = active === tab.id;
        return (
          <motion.button
            key={tab.id}
            ref={(el) => (btnRefs.current[tab.id] = el)}
            className={`fd-tabnav__btn ${isActive ? "fd-tabnav__btn--active" : ""}`}
            onClick={() => onChange(tab.id)}
            aria-current={isActive ? "page" : undefined}
            aria-label={tab.label}
            whileTap={{ scale: 0.86 }}
            transition={spring.snappy}
          >
            <span className="fd-tabnav__icon"><TabIcon id={tab.id} /></span>
            {isActive && (
              <motion.span
                className="fd-tabnav__label"
                initial={{ opacity: 0, scale: 0.6, x: -6 }}
                animate={{ opacity: 1, scale: 1, x: 0 }}
                transition={spring.bouncy}
              >
                {tab.label}
              </motion.span>
            )}
          </motion.button>
        );
      })}
    </nav>
  );
}
