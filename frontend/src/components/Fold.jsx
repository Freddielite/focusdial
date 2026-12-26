import { AnimatePresence } from "framer-motion";
import Collapse from "./Collapse.jsx";

// A group of cards behind one row. Closed, it still tells you something: a
// one-line answer and a small picture of it.
export default function Fold({ title, summary, picture, open, onToggle, children }) {
  return (
    <section className={`fd-fold ${open ? "is-open" : ""}`}>
      <button type="button" className="fd-card fd-fold__head" aria-expanded={open} onClick={onToggle}>
        <span className="fd-fold__text">
          <span className="fd-fold__title">{title}</span>
          <span className="fd-fold__summary">{summary}</span>
        </span>
        <span className="fd-fold__pic" aria-hidden="true">{picture}</span>
        <span className={`fd-fold__chev ${open ? "is-open" : ""}`} aria-hidden="true" />
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <Collapse key="body" className="fd-fold__body">
            {children}
          </Collapse>
        )}
      </AnimatePresence>
    </section>
  );
}
