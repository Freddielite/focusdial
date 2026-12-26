import { Component, forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { animate, useInstantLayoutTransition } from "framer-motion";
import { haptic, prefersReducedMotion } from "../motion.js";
import { axisOf, follow, goesOn, velocityOf } from "../pagerMath.js";
import { PageActive } from "../hooks/usePageActive.js";

// The tabs as pages lying side by side. Drag sideways and the page follows
// the finger 1:1 with the next one right behind it; let go and it carries on
// with the finger's speed, or slides back. The bar at the bottom stays put
// and its highlight moves with the pages (TabNav.setProgress).
//
// How it stays smooth: the other pages are mounted ahead of time, one by one,
// while nothing else is going on, and kept off screen without updating
// (Freeze). So a swipe only moves two finished pages: no React render happens
// between the first touch and the page settling.
//
// The window is still the one thing that scrolls. The current page is in
// normal flow; the others are fixed layers shifted up by their own remembered
// scroll position. When a page takes over, the two swap roles and the window
// jumps to that position in the same frame.

export const GUTTER = 12;
const WIDE = 900; // on a big screen a full-width slide is too much; fade instead
const EASE = [0.22, 0.8, 0.24, 1];

// Things with a sideways gesture of their own, and layers above the page.
const NO_SWIPE =
  '.fd-tabnav, .fd-swipe-row, .fd-week__item, .fd-cal__viewport, .fd-toast, input, textarea, select, [contenteditable="true"], [data-no-swipe], .fd-room, .fd-lock, .fd-modal-overlay, .fd-datefield__backdrop, [role="dialog"], [role="menu"], [role="listbox"]';
const LAYER_OPEN = '.fd-room, .fd-lock, .fd-modal-overlay, .fd-datefield__backdrop, [role="menu"], [role="listbox"]';

// A sideways-scrolling box under the finger keeps the gesture until it is at
// its own end.
function canScroll(el, stop, dx) {
  for (let n = el; n && n !== stop; n = n.parentElement) {
    if (n.scrollWidth <= n.clientWidth + 1) continue;
    const o = getComputedStyle(n).overflowX;
    if (o !== "auto" && o !== "scroll") continue;
    if (dx < 0 ? n.scrollLeft + n.clientWidth < n.scrollWidth - 1 : n.scrollLeft > 1) return true;
  }
  return false;
}

class Freeze extends Component {
  shouldComponentUpdate(next) {
    return !next.frozen || this.props.frozen !== next.frozen || this.props.rev !== next.rev;
  }
  render() {
    return this.props.children;
  }
}

/**
 * @param order       tab ids, left to right
 * @param active      the current tab id
 * @param onActive    (id) => void, called once a page has taken over
 * @param renderPage  (id, isActive) => node
 * @param nav         ref to TabNav
 * @param warm        whether to keep the other pages ready (once data is in)
 * @param rev         changes when the off-screen pages should catch up
 */
const TabPager = forwardRef(function TabPager({ order, active, onActive, renderPage, nav, warm, rev }, ref) {
  const [mounted, setMounted] = useState([active]);
  const els = useRef({}); // id -> page element
  const inners = useRef({});
  const scrolls = useRef({}); // id -> remembered scroll position
  const rootRef = useRef(null);
  const move = useRef(null); // { to, x, anim, timer } while pages are off centre
  const activeRef = useRef(active);
  const mountedRef = useRef(mounted);
  mountedRef.current = mounted;
  const onActiveRef = useRef(onActive);
  onActiveRef.current = onActive;
  const touching = useRef(false);
  // A page taking over changes from a fixed layer to normal flow. Lists that
  // glide when their rows move (framer's `layout`) must not see that as a
  // move, or every row slides in from the scroll difference.
  const instant = useInstantLayoutTransition();
  const takeOver = useCallback(
    (id) => {
      instant();
      flushSync(() => onActiveRef.current(id));
    },
    [instant]
  );
  const takeOverRef = useRef(takeOver);
  takeOverRef.current = takeOver;

  const pages = mounted.includes(active) ? mounted : [...mounted, active];

  const mount = useCallback((id) => {
    if (!mountedRef.current.includes(id)) flushSync(() => setMounted((m) => (m.includes(id) ? m : [...m, id])));
  }, []);

  // Puts the pages at offset x, with `to` as the one coming in.
  const place = useCallback(
    (to, x) => {
      const width = window.innerWidth + GUTTER;
      const m = move.current;
      if (m.to !== to) {
        if (m.to) reset(els.current[m.to]);
        if (to) {
          mount(to);
          const el = els.current[to];
          const inner = inners.current[to];
          // Its content may have become shorter since it was last open.
          const max = Math.max(0, inner.offsetHeight - window.innerHeight);
          scrolls.current[to] = Math.min(scrolls.current[to] || 0, max);
          inner.style.setProperty("--scrolled", `${scrolls.current[to]}px`);
          el.classList.add("is-shown");
        }
        m.to = to;
      }
      m.x = x;
      els.current[activeRef.current].style.transform = `translate3d(${x}px,0,0)`;
      if (to) {
        const dir = order.indexOf(to) > order.indexOf(activeRef.current) ? 1 : -1;
        els.current[to].style.transform = `translate3d(${x + dir * width}px,0,0)`;
      }
      nav.current?.setProgress(activeRef.current, to || activeRef.current, to ? Math.min(1, Math.abs(x) / width) : 0);
    },
    [order, nav, mount]
  );

  const begin = useCallback(() => {
    move.current = { to: null, x: 0 };
    rootRef.current.classList.add("is-moving");
  }, []);

  // Ends any movement at once: on the new page if it was heading there.
  const finish = useCallback(
    (go = move.current?.going) => {
      const m = move.current;
      if (!m) return;
      m.anim?.stop();
      clearTimeout(m.timer);
      const from = activeRef.current;
      const to = go ? m.to : null;
      if (to) {
        scrolls.current[from] = window.scrollY;
        takeOverRef.current(to); // the layout effect below tidies up
        return;
      }
      move.current = null;
      rootRef.current?.classList.remove("is-moving");
      for (const el of Object.values(els.current)) reset(el);
      nav.current?.setProgress(from, from, 0);
    },
    [nav]
  );

  const settle = useCallback(
    (going, velocity, tween) => {
      const m = move.current;
      const width = window.innerWidth + GUTTER;
      const end = going ? Math.sign(m.x || -(order.indexOf(m.to) - order.indexOf(activeRef.current))) * width : 0;
      m.going = going;
      const [lo, hi] = [Math.min(m.x, end), Math.max(m.x, end)];
      // No bounce: a critically damped spring that starts at the finger's
      // speed, held between where it is and where it's going.
      m.anim = animate(m.x, end, {
        ...(tween ? { duration: 0.34, ease: EASE } : { type: "spring", stiffness: 330, damping: 36.5, velocity: velocity * 1000, restDelta: 0.8, restSpeed: 30 }),
        onUpdate: (x) => move.current === m && place(m.to, Math.max(lo, Math.min(hi, x))),
        onComplete: () => move.current === m && finish(),
      });
      // If the browser holds animations back, land anyway.
      m.timer = setTimeout(() => move.current === m && finish(), 900);
    },
    [order, place, finish]
  );

  // The page that took over is in place before the next frame is drawn.
  useLayoutEffect(() => {
    if (activeRef.current === active) return;
    const from = activeRef.current;
    activeRef.current = active;
    if (!move.current) scrolls.current[from] = window.scrollY;
    move.current = null;
    rootRef.current.classList.remove("is-moving");
    for (const el of Object.values(els.current)) reset(el);
    inners.current[from]?.style.setProperty("--scrolled", `${scrolls.current[from] || 0}px`);
    window.scrollTo({ top: scrolls.current[active] || 0, behavior: "auto" });
    nav.current?.setProgress(active, active, 0);
    setMounted((m) => (m.includes(active) ? m : [...m, active]));
  }, [active, nav]);

  useImperativeHandle(
    ref,
    () => ({
      /** Slides to a tab. top: start at its top instead of where it was. */
      goTo(id, { top = false } = {}) {
        finish();
        if (!order.includes(id) || id === activeRef.current) return;
        if (top) scrolls.current[id] = 0;
        const dir = order.indexOf(id) > order.indexOf(activeRef.current) ? 1 : -1;
        if (window.innerWidth > WIDE || prefersReducedMotion() || document.hidden) {
          scrolls.current[activeRef.current] = window.scrollY;
          takeOverRef.current(id);
          const el = inners.current[id];
          el.style.setProperty("--tab-dir", dir);
          el.classList.add("fd-tab-panel--entering");
          setTimeout(() => el.classList.remove("fd-tab-panel--entering"), 480);
          return;
        }
        begin();
        place(id, 0);
        // A frame for the new page to be drawn before it moves.
        const m = move.current;
        m.going = true;
        requestAnimationFrame(() => move.current === m && settle(true, 0, true));
        m.timer = setTimeout(() => move.current === m && finish(), 900);
      },
    }),
    [order, begin, place, settle, finish]
  );

  // Touch.
  useEffect(() => {
    let start = null; // { x, y, target, id }
    let drag = null; // { samples, x0 }
    const onStart = (e) => {
      touching.current = true;
      if (drag) return;
      if (e.touches.length > 1 || window.innerWidth > WIDE) return void (start = null);
      const t = e.touches[0];
      const target = e.target instanceof Element ? e.target : null;
      start = null;
      if (!target || !rootRef.current?.contains(target) || target.closest(NO_SWIPE) || document.querySelector(LAYER_OPEN)) return;
      start = { x: t.clientX, y: t.clientY, target, id: t.identifier };
    };
    const onMove = (e) => {
      if (!start) return;
      const t = [...e.touches].find((x) => x.identifier === start.id);
      if (!t) return;
      const dx = t.clientX - start.x;
      if (!drag) {
        const axis = axisOf(dx, t.clientY - start.y);
        if (!axis) return;
        // Once the browser is scrolling, the gesture is its.
        if (axis === "y" || !e.cancelable || canScroll(start.target, rootRef.current, dx)) return void (start = null);
        finish(); // still settling from the last swipe: that page is home now
        document.activeElement?.blur?.();
        begin();
        // Start from here, so the page doesn't jump by the first few px.
        drag = { samples: [], x0: t.clientX };
      }
      e.preventDefault();
      const raw = t.clientX - drag.x0;
      const i = order.indexOf(activeRef.current);
      const to = raw === 0 ? null : order[i + (raw < 0 ? 1 : -1)] || null;
      const width = window.innerWidth + GUTTER;
      drag.samples.push({ t: e.timeStamp, x: t.clientX });
      if (drag.samples.length > 12) drag.samples.shift();
      place(to, follow(raw, width, !!to));
    };
    const onEnd = (e) => {
      touching.current = e.touches.length > 0;
      if (start && [...e.touches].some((x) => x.identifier === start.id)) return;
      start = null;
      if (!drag) return;
      const v = velocityOf(drag.samples, e.timeStamp);
      drag = null;
      const m = move.current;
      if (!m) return;
      const going = e.type === "touchend" && !!m.to && goesOn(m.x, v, window.innerWidth + GUTTER);
      if (going) haptic("tick");
      if (prefersReducedMotion() || m.x === 0) finish(going);
      else settle(going, v);
    };
    const onHide = () => document.hidden && !drag && finish();
    window.addEventListener("touchstart", onStart, { passive: true });
    window.addEventListener("touchmove", onMove, { passive: false });
    window.addEventListener("touchend", onEnd);
    window.addEventListener("touchcancel", onEnd);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      window.removeEventListener("touchstart", onStart);
      window.removeEventListener("touchmove", onMove);
      window.removeEventListener("touchend", onEnd);
      window.removeEventListener("touchcancel", onEnd);
      document.removeEventListener("visibilitychange", onHide);
    };
  }, [order, begin, place, settle, finish]);

  // Get the other pages ready, nearest first, one per quiet moment; and let
  // the ones already there catch up with new data the same way.
  const [revs, setRevs] = useState({});
  const revsRef = useRef(revs);
  revsRef.current = revs;
  useEffect(() => {
    if (!warm) return undefined;
    const i = order.indexOf(active);
    const others = order.filter((id) => id !== active).sort((a, b) => Math.abs(order.indexOf(a) - i) - Math.abs(order.indexOf(b) - i));
    let cancelled = false;
    let t;
    const idle = window.requestIdleCallback || ((fn) => setTimeout(fn, 60));
    const next = (ms) => {
      t = setTimeout(() => idle(step, { timeout: 1500 }), ms);
    };
    function step() {
      if (cancelled) return;
      if (move.current || touching.current || document.hidden) return next(300);
      const missing = others.find((id) => !mountedRef.current.includes(id));
      const behind = others.find((id) => revsRef.current[id] !== rev);
      if (missing) setMounted((m) => (m.includes(missing) ? m : [...m, missing]));
      if (missing || behind) {
        setRevs((r) => ({ ...r, [missing || behind]: rev }));
        next(150);
      }
    }
    next(500);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [active, warm, order, rev]);

  return (
    <div className="fd-pager" ref={rootRef}>
      {order
        .filter((id) => pages.includes(id))
        .map((id) => {
          const isActive = id === active;
          return (
            <div
              key={id}
              data-page={id}
              ref={(el) => {
                if (el) els.current[id] = el;
                else delete els.current[id];
              }}
              className={isActive ? "fd-page" : "fd-page fd-page--side"}
              aria-hidden={isActive ? undefined : true}
              inert={isActive ? undefined : ""}
            >
              <div
                className="fd-page__inner"
                ref={(el) => {
                  if (el) inners.current[id] = el;
                  else delete inners.current[id];
                }}
              >
                <PageActive.Provider value={isActive}>
                  <Freeze frozen={!isActive} rev={revs[id]}>
                    {renderPage(id, isActive)}
                  </Freeze>
                </PageActive.Provider>
              </div>
            </div>
          );
        })}
    </div>
  );
});

function reset(el) {
  if (!el) return;
  el.style.transform = "";
  el.classList.remove("is-shown");
}

export default TabPager;
