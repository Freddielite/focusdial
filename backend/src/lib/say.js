// A sentence typed in a notification on the phone (PlanNotifier.java "Tell me…"),
// read and carried out here because the app is closed. The same reader as in the
// app (brain/shared/tellBrain.js, askData.js). There's no "Is this right?" first,
// so the reply says exactly what was understood, what wasn't, and can be undone.
import { answerQuestion, readQuestion } from "../brain/shared/askData.js";
import { mergeWish, outcome, readWish, ruleWords, toRule, whenWords, whyTarget, wishWords } from "../brain/shared/tellBrain.js";
import { bestHours, brainState, cleanWish, explain, inZone, load, lower, recordSaid, setLater, setToday, step } from "./brain.js";
import { cleanRule } from "./brainRules.js";

const EXAMPLES = "Try “only 1 hour left”, “out from 3 to 5” or “how was last week?”";
const MOOD = /\b(?:don'?t feel like|not feeling like|not in the mood|no motivation|unmotivated|can'?t be bothered|not up for)\b/i;
const TIRED = /\b(?:tired|exhausted|sleepy|drained|worn out)\b/i;
const Up = (t) => t[0].toUpperCase() + t.slice(1);

/**
 * about: the start of the planned session it's a reply about, if any.
 * @returns { ok, title, text, undo }  undo: id for POST /brain/undo, or null
 */
export async function say(userId, settings, text, about = null, now = new Date()) {
  const tz = { timezone: settings.timezone, offsetMinutes: settings.timezone_offset_minutes };
  const look = () => step(userId, settings, { now, source: "app" });
  const reply = (ok, title, body, undo = null) => ({ ok, title, text: body, undo });
  const { brain } = await look(); // makes today's plan if there isn't one yet
  const data = await load(userId, now);
  const sessions = data.sessions.map((s) => (s.ended_at ? s : { ...s, ended_at: now.toISOString() }));

  const { question, r, done } = inZone(tz, () => {
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const minutes = sessions.reduce((a, s) => a + Math.max(0, new Date(s.ended_at) - Math.max(midnight, new Date(s.started_at))), 0) / 60000;
    const q = readQuestion(text, { tags: data.tags, tasks: data.tasks, sessions, now });
    return {
      done: minutes,
      question: q && { ok: !q.problem, text: answerQuestion(q, { sessions, now, peakWindow: bestHours(data, settings, now) }) },
      r: q ? null : readWish(text, { tags: data.tags, tasks: data.tasks, now, startHour: settings.active_hours_start ?? 9, doneMinutes: minutes }),
    };
  });
  const heard = (understood) => recordSaid(userId, settings, text, understood, now, { via: "phone" });
  if (question) {
    await heard(question.ok);
    return reply(question.ok, question.ok ? "Here you go" : "I'm not sure", question.text);
  }
  // Why the session didn't happen, in their own words.
  const reason = about ? (MOOD.test(text) ? "mood" : TIRED.test(text) ? "tired" : null) : null;
  if (reason) await explain(userId, about, reason);

  if (r.kind === "why") {
    await heard(true);
    const { today } = await brainState(userId, settings, { now, brain });
    return reply(true, "Today's target", inZone(tz, () => whyTarget({ today, doneMinutes: done })));
  }
  if (r.kind === "unknown") {
    await heard(Boolean(reason));
    if (reason) return reply(true, "Thanks", "That helps the next plan.");
    return reply(false, "I didn't get that", r.problem || EXAMPLES);
  }

  await heard(true);
  // What it left out, in the same breath: nothing is dropped quietly.
  const but = [r.missed && `I didn't understand “${r.missed}”.`, r.problem].filter(Boolean).join(" ");
  const saidAs = (words, rest) => [`${words}.`, but, rest].filter(Boolean).join(" ");
  if (r.when) {
    const rule = r.kind === "clear" ? null : cleanRule(inZone(tz, () => toRule(r.wish, r.when, now)));
    if (r.kind !== "clear" && !rule) return reply(false, "I can't use that", EXAMPLES);
    const { problem, id } = await setLater(userId, settings, r.when, rule, now);
    if (problem) return reply(false, "That didn't work", problem);
    await look();
    const days = inZone(tz, () => whenWords(r.when, now));
    return rule ? reply(true, days, saidAs(Up(inZone(tz, () => ruleWords(rule, now)).join(", "))), id) : reply(true, "Forgotten", `Nothing is kept for ${lower(days)} any more.`, id);
  }
  const wish = r.kind === "clear" ? null : cleanWish(r.wish);
  if (r.kind !== "clear" && !wish) return reply(false, "I can't use that", EXAMPLES);
  const { problem, id } = await setToday(userId, settings, wish, now);
  if (problem) return reply(false, "That didn't work", problem);
  const after = (await look()).brain;
  return inZone(tz, () => {
    const came = outcome(after, after && mergeWish(after.rules || null, after.wish || null), now);
    return wish ? reply(true, "Done", saidAs(Up(wishWords(r.wish).join(", ")), came), id) : reply(true, "Back to the brain's own plan", came, id);
  });
}
