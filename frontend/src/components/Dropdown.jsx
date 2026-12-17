import { Children, isValidElement, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import { spring } from "../motion.js";

let dropdownIdCounter = 0;

// Drop-in replacement for a native <select>: pass the same <option>
// children and the same value/onChange contract. Rendered as its own
// styled trigger + list instead of the OS's native picker, so it looks
// like the rest of the app (and looks the same across browsers/devices).
//
// The option list is portaled to <body> and positioned with fixed
// coordinates measured from the trigger. That's what lets it show
// above scrollable modals (fd-modal-panel etc.) without being clipped,
// and it flips above the trigger when there isn't room below.
export default function Dropdown({ className = "", value, onChange, disabled = false, name, children }) {
  const options = Children.toArray(children)
    .filter(isValidElement)
    .map((child) => ({
      value: child.props.value ?? "",
      label: child.props.children,
      disabled: !!child.props.disabled,
    }));

  const [open, setOpen] = useState(false);
  const [highlighted, setHighlighted] = useState(0);
  const [coords, setCoords] = useState(null);
  const triggerRef = useRef(null);
  const listRef = useRef(null);
  const idRef = useRef(`fd-dd-${++dropdownIdCounter}`);
  const hasFocusedRef = useRef(false);

  const selectedIndex = Math.max(0, options.findIndex((o) => o.value === value));
  const selected = options[selectedIndex];

  function measure() {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const listHeight = Math.min(280, options.length * 38 + 8);
    // visualViewport reflects the actual visible area and shrinks when the
    // on-screen keyboard opens; window.innerHeight doesn't reliably update
    // for that on iOS Safari, so a popover positioned against it can end
    // up placed behind/clipped by the keyboard instead of above it.
    const viewportHeight = window.visualViewport?.height ?? window.innerHeight;
    const spaceBelow = viewportHeight - rect.bottom;
    const flipUp = spaceBelow < listHeight && rect.top > spaceBelow;
    setCoords({
      left: rect.left,
      // Floor, not fixed width - a trigger that's shrink-wrapped to a
      // short selected value (e.g. "None") would otherwise force every
      // option in the list to that same narrow width, clipping options
      // with longer labels even when there's plenty of room to grow.
      minWidth: rect.width,
      top: flipUp ? undefined : rect.bottom + 4,
      bottom: flipUp ? viewportHeight - rect.top + 4 : undefined,
      maxHeight: flipUp ? Math.min(280, rect.top - 12) : Math.min(280, spaceBelow - 12),
    });
  }

  useLayoutEffect(() => {
    if (!open) return undefined;
    measure();
    setHighlighted(selectedIndex);

    function onScrollOrResize() {
      measure();
    }
    function onDocPointerDown(e) {
      if (triggerRef.current?.contains(e.target)) return;
      if (listRef.current?.contains(e.target)) return;
      setOpen(false);
    }
    function onKey(e) {
      if (e.key === "Escape") setOpen(false);
    }
    window.addEventListener("scroll", onScrollOrResize, true);
    window.addEventListener("resize", onScrollOrResize);
    window.visualViewport?.addEventListener("resize", onScrollOrResize);
    window.visualViewport?.addEventListener("scroll", onScrollOrResize);
    document.addEventListener("mousedown", onDocPointerDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("scroll", onScrollOrResize, true);
      window.removeEventListener("resize", onScrollOrResize);
      window.visualViewport?.removeEventListener("resize", onScrollOrResize);
      window.visualViewport?.removeEventListener("scroll", onScrollOrResize);
      document.removeEventListener("mousedown", onDocPointerDown);
      window.removeEventListener("keydown", onKey);
      hasFocusedRef.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Separate from the effect above: that one fires the instant `open`
  // flips true, before the re-render that actually mounts the portaled
  // <ul> (coords is still null at that point), so a .focus() call there
  // always lands on a stale null ref and keyboard nav gets no initial
  // focus. This effect fires once coords is actually set - i.e. once the
  // list exists in the DOM - and hasFocusedRef keeps it from re-stealing
  // focus on every later scroll/resize-triggered coords update while
  // the list is still open.
  useLayoutEffect(() => {
    if (!open || !coords || hasFocusedRef.current) return;
    listRef.current?.focus();
    hasFocusedRef.current = true;
  }, [open, coords]);

  function commit(index) {
    const opt = options[index];
    if (!opt || opt.disabled) return;
    if (opt.value !== value) onChange({ target: { value: opt.value, name } });
    setOpen(false);
    triggerRef.current?.focus();
  }

  function onTriggerKeyDown(e) {
    if (disabled) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      setOpen(true);
    }
  }

  function onListKeyDown(e) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlighted((h) => Math.min(options.length - 1, h + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlighted((h) => Math.max(0, h - 1));
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      commit(highlighted);
    } else if (e.key === "Tab") {
      setOpen(false);
    }
  }

  return (
    <>
      <button
        type="button"
        ref={triggerRef}
        className={`fd-dropdown__trigger ${className}`}
        onClick={() => !disabled && setOpen((o) => !o)}
        onKeyDown={onTriggerKeyDown}
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        <span className="fd-dropdown__value">{selected ? selected.label : ""}</span>
        <svg
          className={`fd-dropdown__chevron ${open ? "fd-dropdown__chevron--open" : ""}`}
          width="12"
          height="12"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      {createPortal(
        // AnimatePresence has to live INSIDE the portaled subtree, not
        // wrapped around the createPortal(...) call. createPortal returns
        // a ReactPortal, not a React element - React.isValidElement (which
        // AnimatePresence uses internally to track its children) is false
        // for it, so AnimatePresence silently drops it and nothing ever
        // reaches document.body. The trigger's `open` state still flips
        // (so the chevron rotates), but the list itself never mounts.
        // Portaling an always-present <AnimatePresence> and putting the
        // conditional inside it fixes that, since AnimatePresence now
        // tracks the real motion.ul element rather than the portal call.
        <AnimatePresence>
          {open && coords && (
            <motion.ul
              className="fd-dropdown__list"
              role="listbox"
              ref={listRef}
              tabIndex={-1}
              onKeyDown={onListKeyDown}
              aria-activedescendant={`${idRef.current}-${highlighted}`}
              style={{
                left: coords.left,
                minWidth: coords.minWidth,
                maxWidth: `calc(100vw - ${coords.left * 2}px)`,
                top: coords.top,
                bottom: coords.bottom,
                maxHeight: coords.maxHeight,
              }}
              // Same popover feel as NotificationBell's panel - grows from
              // the trigger rather than just appearing, spring instead of
              // a linear fade so it matches that same snappy weight.
              // No opacity fade: this list has a solid background, so
              // fading it in from 0 makes it translucent mid-animation -
              // for a couple of frames its own text visibly overlaps
              // whatever's underneath it (e.g. a button right below the
              // trigger), which reads as a flicker. Scale + position
              // alone still reads clearly as "popping in" without ever
              // being see-through.
              initial={{ scale: 0.92, y: coords.bottom != null ? 6 : -6 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: coords.bottom != null ? 4 : -4 }}
              transition={spring.bouncy}
            >
              {options.map((opt, i) => (
                <li
                  key={`${opt.value}-${i}`}
                  id={`${idRef.current}-${i}`}
                  role="option"
                  aria-selected={opt.value === value}
                  className={[
                    "fd-dropdown__option",
                    opt.value === value ? "fd-dropdown__option--selected" : "",
                    i === highlighted ? "fd-dropdown__option--active" : "",
                    opt.disabled ? "fd-dropdown__option--disabled" : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  onMouseEnter={() => setHighlighted(i)}
                  onClick={() => commit(i)}
                >
                  {opt.label}
                </li>
              ))}
            </motion.ul>
          )}
        </AnimatePresence>,
        document.body,
      )}
    </>
  );
}
