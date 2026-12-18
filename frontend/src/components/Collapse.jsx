import { motion } from "framer-motion";
import { spring } from "../motion.js";

// The one way something expands into place or collapses away (forms,
// banners, filter rows, settings sections). Use inside <AnimatePresence>.
//
// Why a wrapper: animating `height` on an element that also has padding,
// a border or margins can't reach a true zero - the padding is still
// there when the height hits 0, so the panel shrank to a strip and then
// vanished in one frame (a visible snap at the end of every collapse).
// Here the outer layer animates height and clips; the real element, with
// all its own styling, sits inside untouched.
//
// `as` picks the inner element ("div", "form", ...); every other prop
// (className, onSubmit, id, role...) goes to it.
export default function Collapse({ as = "div", children, transition, ...rest }) {
  const Inner = as;
  return (
    <motion.div
      className="fd-collapse"
      initial={{ height: 0, opacity: 0 }}
      animate={{ height: "auto", opacity: 1 }}
      exit={{ height: 0, opacity: 0 }}
      transition={transition ?? spring.smooth}
      style={{ overflow: "hidden" }}
    >
      <Inner {...rest}>{children}</Inner>
    </motion.div>
  );
}
