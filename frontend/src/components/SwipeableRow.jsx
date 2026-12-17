import { useEffect, useRef, useState } from "react";
import { animate, motion, useIsPresent, useMotionValue, useMotionValueEvent, useTransform } from "framer-motion";
import { haptic, spring } from "../motion.js";

// How far (px) a drag has to travel - or how fast it has to be flung -
// before release counts as a deliberate swipe rather than a nudge that
// should just spring back. Two ways to trigger it (distance OR
// velocity) because a fast flick often doesn't travel far before the
// finger lifts, and a slow deliberate drag doesn't move fast - either
// one alone would miss a real gesture users expect to work.
const SWIPE_THRESHOLD_PX = 88;
const SWIPE_THRESHOLD_VELOCITY = 500;
const MAX_DRAG_PX = 120;

// Wraps a list row (task, session, reminder, whatever) with iOS-Mail-
// style swipe actions: drag right to reveal a positive action
// (complete), drag left for a destructive one (delete). This
// supplements existing tap targets rather than replacing them - the
// checkbox/delete button inside `children` still work exactly as
// before, swipe is just a faster path to the same actions.
//
// `rightAction`/`leftAction` shape: { icon: <ReactNode>, color: "#..." }.
// Omit either one (along with its matching onSwipeRight/onSwipeLeft) to
// disable that direction - e.g. a session-history row has nothing
// sensible to "complete", so it only gets leftAction/onSwipeLeft.
export default function SwipeableRow({ children, onSwipeRight, onSwipeLeft, rightAction, leftAction, disabled = false }) {
  // Position lives in a motion value, not React state: the row tracks the
  // finger at full frame rate without re-rendering the list on every
  // pointer move. Everything revealed behind it is derived from x.
  const x = useMotionValue(0);
  const rowRef = useRef(null);
  // False once the parent list has started removing this row (it's in an
  // AnimatePresence exit) - then a fled row must stay gone, not spring back.
  const isPresent = useIsPresent();
  const presentRef = useRef(isPresent);
  useEffect(() => {
    presentRef.current = isPresent;
  }, [isPresent]);
  const [side, setSide] = useState(0); // -1 left action showing, 1 right, 0 none
  const [armed, setArmed] = useState(false); // past the commit threshold

  const canRight = Boolean(onSwipeRight && rightAction);
  const canLeft = Boolean(onSwipeLeft && leftAction);

  const progress = useTransform(x, (v) => Math.min(Math.abs(v) / SWIPE_THRESHOLD_PX, 1));
  const iconScale = useTransform(progress, [0, 1], [0.6, 1]);
  const iconOpacity = useTransform(progress, [0, 0.4, 1], [0, 0.7, 1]);

  // Only re-render when something discrete changes: which side is
  // revealed, and whether we've crossed the threshold (with a haptic
  // tick each time it's crossed, like a native list).
  useMotionValueEvent(x, "change", (v) => {
    const nextSide = v > 6 && canRight ? 1 : v < -6 && canLeft ? -1 : 0;
    if (nextSide !== side) setSide(nextSide);
    const nextArmed = Math.abs(v) > SWIPE_THRESHOLD_PX && nextSide !== 0;
    if (nextArmed !== armed) {
      setArmed(nextArmed);
      haptic(nextArmed ? "light" : "tick");
    }
  });

  // If a row gets disabled mid-drag (e.g. tapping into edit before
  // lifting the finger), spring it back rather than leaving it stuck.
  useEffect(() => {
    if (disabled) animate(x, 0, spring.smooth);
  }, [disabled, x]);

  // Nothing to swipe to - skip the wrapper markup and drag machinery.
  if (!canRight && !canLeft) return children;

  function handleDragEnd(_, info) {
    const { offset, velocity } = info;
    const committed = Math.abs(offset.x) > SWIPE_THRESHOLD_PX || Math.abs(velocity.x) > SWIPE_THRESHOLD_VELOCITY;
    const goRight = committed && offset.x > 0 && canRight;
    const goLeft = committed && offset.x < 0 && canLeft;

    if (goLeft) {
      // Destructive: the row keeps going off-screen in the direction it
      // was flung, then the action fires (the parent list removes it and
      // its neighbours close the gap). If the parent keeps the row
      // (e.g. a confirm dialog was cancelled), it springs back home.
      haptic("medium");
      const width = rowRef.current?.offsetWidth || 400;
      // Fly-off and the action start together, so a confirm sheet rises
      // while the row is still leaving rather than after it.
      const fly = animate(x, -width, { type: "spring", stiffness: 300, damping: 34, velocity: velocity.x });
      Promise.resolve(onSwipeLeft()).finally(() => {
        if (rowRef.current?.isConnected && presentRef.current) {
          fly.stop();
          animate(x, 0, spring.bouncy);
        }
      });
      return;
    }
    // Positive action or a cancelled swipe: spring home with a bounce.
    animate(x, 0, { ...spring.bouncy, velocity: velocity.x });
    if (goRight) {
      haptic("success");
      onSwipeRight();
    }
  }

  const action = side === 1 ? rightAction : side === -1 ? leftAction : null;

  return (
    <div className="fd-swipe-row" ref={rowRef}>
      {action && (
        <div
          className={`fd-swipe-row__action ${armed ? "fd-swipe-row__action--armed" : ""}`}
          style={{ justifyContent: side === 1 ? "flex-start" : "flex-end", background: action.color }}
        >
          <motion.span className="fd-swipe-row__action-inner" style={{ scale: iconScale, opacity: iconOpacity }}>
            <motion.span
              style={{ display: "inline-flex" }}
              // Pops past full size the moment the threshold is crossed.
              animate={{ scale: armed ? 1.25 : 1 }}
              transition={spring.bouncy}
            >
              {action.icon}
            </motion.span>
          </motion.span>
        </div>
      )}
      <motion.div
        className="fd-swipe-row__content"
        drag={disabled ? false : "x"}
        dragDirectionLock
        dragConstraints={{ left: canLeft ? -MAX_DRAG_PX : 0, right: canRight ? MAX_DRAG_PX : 0 }}
        // Rubber-band past the max: still moves, but with resistance.
        dragElastic={0.25}
        // Momentum off: the springs in handleDragEnd are the only thing
        // moving the row after release (see the git history for the
        // stuck-row bug two competing animations caused).
        dragMomentum={false}
        onDragEnd={handleDragEnd}
        style={{ x }}
      >
        {children}
      </motion.div>
    </div>
  );
}
