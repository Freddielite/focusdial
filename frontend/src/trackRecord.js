// What the app says about its own guesses ("A brain that checks itself", see
// HANDOVER). Pure: it turns the score from the backend (lib/predictionScore.js)
// and each model's own test (lib/modelContest.js `check`) into words.
//
// Two rules keep it honest:
// - It always stands next to "always guessing your usual result". Someone who
//   finishes 9 sessions in 10 makes any guesser look clever.
// - The live score (guesses saved before the session) replaces the test on
//   past sessions as soon as there are enough of them.

export const MIN_LIVE = 10;
export const MIN_TESTED = 10;
export const LIST_LENGTH = 5;

const QUESTIONS = [
  { key: "focus", label: "Feel focused?" },
  { key: "finish", label: "Finish the length?" },
];

const WENT_WELL = { focus: "felt focused", finish: "were finished" };
// Smaller gaps between the sure and the doubted third aren't worth a claim.
export const MIN_SPLIT_GAP = 0.15;

const BASIS = {
  patterns: "I go by the time of day, the length and how your day has been.",
  recent: "I go by the time of day, the length and how your day has been, mostly from the last few weeks.",
  tags: "I go by what you're working on, the part of the day and the length.",
  blend: "I go by what you're working on, the time of day, the length and how your day has been.",
  usual: "Nothing I tried beats your usual result, so I'm not steering you by it.",
};

function row(question, model, live) {
  if (!model) return null;
  const base = { ...question, kind: model.kind, sure: model.check?.sure, doubt: model.check?.doubt, calls: live?.calls || [] };
  if (live && live.n >= MIN_LIVE) return { ...base, live: true, n: live.n, right: live.right, usualRight: live.usualRight };
  const c = model.check;
  if (c && c.decided && c.n >= MIN_TESTED) return { ...base, live: false, n: c.n, right: c.right, usualRight: c.usualRight };
  return null;
}

function verdict(r) {
  if (r.right > r.usualRight) return `Always guessing your usual result would get ${r.usualRight}.`;
  // Its yes-or-no calls are no better, but its odds may be: it says "yes" to
  // a sure morning and a likely evening alike, and still knows which is which.
  if (r.kind !== "usual" && r.sure - r.doubt >= MIN_SPLIT_GAP) {
    const pct = (x) => `${Math.round(x * 100)}%`;
    return `Always guessing your usual result would get ${r.usualRight}${r.right === r.usualRight ? " too" : ""}. But I can tell your better times apart: in my test, ${pct(r.sure)} of the sessions I was surest about ${WENT_WELL[r.key]}, and ${pct(r.doubt)} of the ones I doubted most.`;
  }
  if (r.right === r.usualRight) return `Always guessing your usual result would get ${r.usualRight} too, so I'm not ahead yet.`;
  return `Always guessing your usual result would get ${r.usualRight}, so I'm behind it for now.`;
}

export function describeTrackRecord({ score, focusModel, finishModel }) {
  const models = { focus: focusModel, finish: finishModel };
  const all = QUESTIONS.map((q) => row(q, models[q.key], score?.[q.key])).filter(Boolean);
  if (all.length === 0) return null;
  // Real guesses and the test on past sessions are never mixed in one card.
  const live = all.some((r) => r.live);
  const rows = all.filter((r) => r.live === live);
  const main = rows[0];
  const soFar = Math.max(score?.focus?.n || 0, score?.finish?.n || 0);
  const next = live ? null : `Each new session now gets a guess as it starts. That score replaces this one after ${MIN_LIVE}${soFar ? ` (${soFar} so far)` : ""}.`;
  const basis = BASIS[main.kind] || BASIS.patterns;
  // "Not ahead" and "nothing beats your usual result" say the same thing.
  const evidence = [main.kind === "usual" && main.right === main.usualRight ? null : verdict(main), basis, next].filter(Boolean).join(" ");
  return { live, n: main.n, right: main.right, usualRight: main.usualRight, rows, evidence, recent: recentGuesses(score, LIST_LENGTH, models) };
}

const SAID = {
  focus: (c) => `${c.happened ? "Felt focused" : "Didn't feel focused"}, ${c.right ? "as expected" : c.expected ? "expected focused" : "expected not"}`,
  finish: (c) => `${c.happened ? "Finished" : "Stopped early"}, ${c.right ? "as expected" : c.expected ? "expected to finish" : "expected to stop"}`,
};

// The newest checked guesses, one entry per session.
export function recentGuesses(score, limit = LIST_LENGTH, models = null) {
  const bySession = new Map();
  for (const { key } of QUESTIONS) {
    // A question the app no longer asks isn't listed.
    if (models && !models[key]) continue;
    for (const c of score?.[key]?.calls || []) {
      if (!bySession.has(c.sessionId)) bySession.set(c.sessionId, { id: c.sessionId, startedAt: c.startedAt, tag: c.tag, guesses: [] });
      bySession.get(c.sessionId).guesses.push({ key, text: SAID[key](c), right: c.right });
    }
  }
  return [...bySession.values()].sort((a, b) => new Date(b.startedAt) - new Date(a.startedAt)).slice(0, limit);
}
