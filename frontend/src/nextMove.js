// "What next?" as a session is saved (HANDOVER "What next"): one more, a break,
// or enough for today. Starts from a plain rule and moves towards what this
// person taps. Their past sessions are not used: on the owner's data they said
// no more about the next move than "usually none". Tests: test/next-move.test.js.

export const MOVES = ["go", "break", "stop"];
// The rule counts as this many taps.
const RULE_WEIGHT = 4;
const LONG_SECONDS = 40 * 60;

/**
 * taps:    [{ choice, reached }] what was picked before, any order
 * reached: today's aim (or goal) is met with this session
 * next:    { title, tagId, taskId, minutes } or null: what "one more" would be
 * @returns { pick, why, next }
 */
export function nextMove({ taps = [], reached = false, dip = false, elapsedSeconds = 0, next = null }) {
  const can = MOVES.filter((m) => m !== "go" || next);
  const rule = reached || dip ? "stop" : elapsedSeconds >= LONG_SECONDS || !next ? "break" : "go";
  const like = taps.filter((t) => Boolean(t.reached) === Boolean(reached));
  const score = (m) => like.filter((t) => t.choice === m).length + RULE_WEIGHT * (m === rule ? 0.6 : 0.2);
  const pick = can.reduce((a, m) => (score(m) > score(a) ? m : a), rule);
  const why =
    pick !== rule
      ? "It's what you usually pick."
      : { stop: reached ? "You've reached today's target." : "You usually lose focus after this.", break: "Take a short break, then do the next one.", go: "That was a short one. You can do another." }[rule];
  return { pick, why, next };
}
