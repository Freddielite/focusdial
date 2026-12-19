// Learns which "your usual time" nudges actually help, per person (see
// HANDOVER "Adaptive learning").
//
// lib/habitModel.js decides *when* a person usually starts. That doesn't
// mean a buzz at that time helps: some slots get answered (a session
// starts soon after), others get swiped away every time. This keeps a
// Beta posterior on "a start nudge in this slot gets answered", per
// weekday+hour slot, and samples from it (Thompson sampling) to decide
// whether to send. Slots that get ignored are sent less and less; but
// because the decision is a draw, not a cut-off, a quiet slot still gets
// the occasional try, and old evidence fades (EVIDENCE_HALF_LIFE_DAYS),
// so a slot that starts working again is noticed.
//
// The slot's prior borrows strength from the rest of the person's
// history: its mean is their overall answer rate, worth PRIOR_STRENGTH
// pseudo-nudges, and the same hour on other weekdays counts at
// SAME_HOUR_WEIGHT. So a brand-new slot for someone who answers most
// nudges starts out likely to send, and vice versa.
//
// Until there are EXPLORE_UNTIL nudges with a known outcome at all, it
// always sends: no evidence is not evidence against.

export const EVIDENCE_HALF_LIFE_DAYS = 45;
export const PRIOR_STRENGTH = 2;
export const SAME_HOUR_WEIGHT = 0.3;
export const SEND_THRESHOLD = 0.3;
export const EXPLORE_UNTIL = 3;

const DAY_MS = 24 * 60 * 60 * 1000;

function weekdayOfLocalDate(localDate) {
  const key = typeof localDate === "string" ? localDate.slice(0, 10) : new Date(localDate).toISOString().slice(0, 10);
  const [y, m, d] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

// history: past start nudges with a known outcome:
//   [{ sent_at, local_date, local_hour, answered }]
// Returns { alpha, beta, mean, evidence } for the slot.
export function slotPosterior(history, { weekday, hour }, now = new Date()) {
  let gA = 0;
  let gN = 0;
  let sA = 0;
  let sN = 0;
  for (const h of history) {
    const age = Math.max(0, (now.getTime() - new Date(h.sent_at).getTime()) / DAY_MS);
    const decay = Math.pow(0.5, age / EVIDENCE_HALF_LIFE_DAYS);
    const yes = h.answered ? 1 : 0;
    gA += decay * yes;
    gN += decay * (1 - yes);
    if (h.local_hour !== hour) continue;
    const w = weekdayOfLocalDate(h.local_date) === weekday ? 1 : SAME_HOUR_WEIGHT;
    sA += decay * w * yes;
    sN += decay * w * (1 - yes);
  }
  const globalMean = (1 + gA) / (2 + gA + gN);
  const alpha = PRIOR_STRENGTH * globalMean + sA;
  const beta = PRIOR_STRENGTH * (1 - globalMean) + sN;
  return { alpha, beta, mean: alpha / (alpha + beta), evidence: history.length };
}

// Marsaglia-Tsang gamma sampler (shape >= 1, boosted for shape < 1).
function sampleGamma(shape, rng) {
  if (shape < 1) return sampleGamma(shape + 1, rng) * Math.pow(rng(), 1 / shape);
  const d = shape - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  for (;;) {
    let x;
    let v;
    do {
      // Box-Muller normal.
      const u1 = rng() || 1e-12;
      const u2 = rng();
      x = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
      v = 1 + c * x;
    } while (v <= 0);
    v = v * v * v;
    const u = rng();
    if (u < 1 - 0.0331 * x ** 4) return d * v;
    if (Math.log(u || 1e-12) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
  }
}

export function sampleBeta(alpha, beta, rng = Math.random) {
  const a = sampleGamma(alpha, rng);
  const b = sampleGamma(beta, rng);
  return a / (a + b);
}

// { send, sampled, posterior }
export function decideNudge(history, slot, now = new Date(), rng = Math.random) {
  const posterior = slotPosterior(history, slot, now);
  if (history.length < EXPLORE_UNTIL) return { send: true, sampled: null, posterior, reason: "exploring" };
  const sampled = sampleBeta(posterior.alpha, posterior.beta, rng);
  return { send: sampled >= SEND_THRESHOLD, sampled, posterior, reason: "sampled" };
}
