import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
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
// the active tab shows its label. The orange highlight is one element that
// travels with the pages: TabPager calls setProgress(from, to, 0..1) on every
// frame of a swipe or slide, and each button opens or closes its label by the
// same amount (--a in dial.css).
// Fields that bring up the on-screen keyboard.
const TEXT_TYPES = /^(text|search|number|email|tel|url|password)$/;
function opensKeyboard(el) {
  if (!(el instanceof HTMLElement)) return false;
  if (el.tagName === "TEXTAREA" || el.isContentEditable) return true;
  return el.tagName === "INPUT" && TEXT_TYPES.test(el.getAttribute("type") || "text");
}

const TabNav = forwardRef(function TabNav({ active, onChange }, ref) {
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
  const indicatorRef = useRef(null);
  const state = useRef({ from: active, to: active, p: 0 });

  const draw = () => {
    const { from, to, p } = state.current;
    const i = TABS.findIndex((t) => t.id === from);
    const j = TABS.findIndex((t) => t.id === to);
    // Between neighbours the highlight reaches over to the next tab, then
    // lets go of the old one, so neither icon is ever off its background.
    // Across several tabs it simply travels.
    const stretch = Math.abs(i - j) <= 1;
    const leave = stretch ? 0.5 : 0.12;
    const arrive = stretch ? 0.5 : 0.88;
    const share = (id) => (from === to ? (id === from ? 1 : 0) : id === from ? 1 - p : id === to ? p : 0);
    for (const { id } of TABS) {
      const el = btnRefs.current[id];
      if (!el) return;
      el.style.setProperty("--a", share(id).toFixed(4));
      el.classList.toggle("fd-tabnav__btn--active", id === from ? from === to || p < leave : id === to && p >= arrive);
    }
    const a = btnRefs.current[from];
    const b = btnRefs.current[to];
    const [al, ar, bl, br] = [a.offsetLeft, a.offsetLeft + a.offsetWidth, b.offsetLeft, b.offsetLeft + b.offsetWidth];
    const ahead = stretch ? Math.min(1, p * 2) : p; // the edge facing the new tab
    const behind = stretch ? Math.max(0, p * 2 - 1) : p;
    const left = al + (bl - al) * (j > i ? behind : ahead);
    const right = ar + (br - ar) * (j > i ? ahead : behind);
    const pill = indicatorRef.current;
    pill.style.transform = `translateX(${left}px)`;
    pill.style.width = `${right - left}px`;
  };
  useImperativeHandle(ref, () => ({
    setProgress(from, to, p) {
      state.current = { from, to, p };
      draw();
    },
  }));

  useLayoutEffect(() => {
    function measure() {
      for (const { id } of TABS) {
        const el = btnRefs.current[id];
        if (el) el.style.setProperty("--w", `${Math.ceil(el.querySelector(".fd-tabnav__label > span").offsetWidth)}px`);
      }
      draw();
    }
    measure();
    window.addEventListener("resize", measure);
    // Inter loads async; the labels' widths change once it lands.
    document.fonts?.ready?.then(measure).catch(() => {});
    return () => window.removeEventListener("resize", measure);
  }, []);

  return (
    <nav className={`fd-tabnav ${typing ? "fd-tabnav--away" : ""}`} aria-label="Sections" aria-hidden={typing || undefined} ref={navRef}>
      <div className="fd-tabnav__indicator" aria-hidden="true" ref={indicatorRef} />
      {TABS.map((tab) => {
        const isActive = active === tab.id;
        return (
          <motion.button
            key={tab.id}
            ref={(el) => (btnRefs.current[tab.id] = el)}
            className="fd-tabnav__btn"
            onClick={() => onChange(tab.id)}
            aria-current={isActive ? "page" : undefined}
            aria-label={tab.label}
            whileTap={{ scale: 0.86 }}
            transition={spring.snappy}
          >
            <span className="fd-tabnav__icon"><TabIcon id={tab.id} /></span>
            <span className="fd-tabnav__label" aria-hidden="true">
              <span>{tab.label}</span>
            </span>
          </motion.button>
        );
      })}
    </nav>
  );
});

export default TabNav;
