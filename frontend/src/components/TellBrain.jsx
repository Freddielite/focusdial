import { useState } from "react";
import { AnimatePresence } from "framer-motion";
import { haptic } from "../motion.js";
import { answerQuestion, readQuestion } from "../askData.js";
import { dayKeyOf, mergeRule, mergeWish, outcome, readWish, ruleWords, toRule, whenWords, whyTarget, wishWords } from "../tellBrain.js";
import Sheet from "./Sheet.jsx";

// "Tell or ask the brain" on the now card: one sentence in your own words. About
// today, another day or every such day (tellBrain.js): it says back what it
// understood, and nothing changes until you agree. Or a question about your own
// data (askData.js), answered on the spot.

const groups = (tag, planned) => [
  ...(planned ? [["Today", ["I only have 2 hours", "Nothing before 2pm", "I'm out from 3 to 5", ...(tag ? [`I want to work on ${tag}`] : []), "Go easy today"]]] : []),
  ["Other days", ["I'm out tomorrow from 2 to 5", "Never before 10 on Mondays"]],
  ["Ask", ["How was last week?", ...(tag ? [`How long did I spend on ${tag}?`] : []), "When do I focus best?", ...(planned ? ["Why this target?"] : [])]],
];
const Up = (t) => t[0].toUpperCase() + t.slice(1);
const whenOf = (r) => (r.day ? { dates: [r.day] } : { weekdays: r.weekdays });
const sameDays = (r, when) => (r.day ? when.dates?.length === 1 && when.dates[0] === r.day : String(r.weekdays) === String(when.weekdays));

/** today: the plan if the brain has one running, else null. kept: what was said
 *  about other days. */
export default function TellBrain({ today, kept, tags, tasks, history, peakWindow, doneMinutes, startHour, actions }) {
  const [open, setOpen] = useState(false);
  const said = wishWords(today?.wish);
  const rules = wishWords(today?.rules, false);
  const [busy, setBusy] = useState(false);
  return (
    <div className="fd-tell">
      {rules.length > 0 && <p className="fd-tell__said">Kept for today: {rules.join(", ")}.</p>}
      {said.length > 0 && (
        <p className="fd-tell__said">
          You said: {said.join(", ")}.{" "}
          <button
            type="button"
            className="fd-record__toggle"
            disabled={busy}
            onClick={async () => {
              haptic("light");
              setBusy(true);
              await actions.tell({ clear: true });
              setBusy(false);
            }}
          >
            {busy ? "Undoing…" : "Undo"}
          </button>
        </p>
      )}
      <button type="button" className="fd-tell__open" onClick={() => setOpen(true)}>
        Tell or ask the brain
      </button>
      <AnimatePresence>
        {open && <TellSheet key="tell" {...{ today, kept, tags, tasks, history, peakWindow, doneMinutes, startHour, actions }} onClose={() => setOpen(false)} />}
      </AnimatePresence>
    </div>
  );
}

function TellSheet({ today, kept, tags, tasks, history, peakWindow, doneMinutes, startHour, actions, onClose }) {
  const [text, setText] = useState("");
  const [heard, setHeard] = useState(null); // readWish's answer, waiting for a yes
  const [reply, setReply] = useState(null); // { text, ok }
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(null);
  const now = new Date();

  const send = async (body, say) => {
    setBusy(true);
    const state = await actions.tell(body);
    setBusy(false);
    if (state) setReply({ ok: true, text: say(state) });
    return state;
  };
  const about = (state) => outcome(state.today, mergeWish(state.today?.rules, state.today?.wish));
  const hear = async (words) => {
    const t = words.trim();
    if (!t || busy) return;
    haptic("light");
    setReply(null);
    const q = readQuestion(t, { tags, tasks, sessions: history, now });
    if (q) {
      setReply({ ok: !q.problem, text: answerQuestion(q, { sessions: history, now, peakWindow }) });
      if (!q.problem) setText("");
      // Kept, so it can be taught what you really ask. The answer doesn't wait.
      actions.tell(q.problem ? { text: t } : { text: t, asked: true }, { quiet: true });
      return;
    }
    const r = readWish(t, { tags, tasks, now, startHour, doneMinutes });
    if (r.kind === "why") return setReply({ ok: true, text: whyTarget({ today, doneMinutes }) });
    if (r.kind === "wish" && !r.when && !today) return setReply({ ok: false, text: "There's no plan running today. You can still tell me about other days, or ask me something." });
    if (r.kind === "wish") return setHeard({ ...r, text: t, rule: r.when && toRule(r.wish, r.when, now) });
    if (r.kind === "clear" && r.when) return send({ text: t, when: r.when, clear: true }, () => `Forgotten: ${whenWords(r.when, now)}.`);
    if (r.kind === "clear") return send({ text: t, clear: true }, (s) => `Back to the brain's own plan. ${about(s)}`);
    setBusy(true);
    const saved = await actions.tell({ text: t }, { quiet: true });
    setBusy(false);
    setReply({ ok: false, text: `${r.problem || "I don't understand that yet."}${saved && !r.problem ? " I've saved it, so it can be added later." : ""}` });
  };

  // What will hold then, with what was said before about the same days.
  const lines = !heard
    ? []
    : heard.when
      ? ruleWords(mergeRule(kept.find((k) => sameDays(k, heard.when))?.wish, heard.rule), now)
      : wishWords(mergeWish(today?.wish, heard.wish));
  const agree = async () => {
    haptic("medium");
    const { when, rule } = heard;
    const ok = await send(when ? { text: heard.text, when, rule } : { text: heard.text, wish: heard.wish }, (s) => {
      if (!when) return `Done. ${about(s)}`;
      const isToday = when.weekdays?.includes(now.getDay()) || when.dates?.includes(dayKeyOf(now));
      const from = isToday && rule.off ? " Today stays as planned." : isToday && s.today && !s.today.closed ? ` ${about(s)}` : "";
      return `I'll keep to that. ${whenWords(when, now)}: ${lines.join(", ")}.${from}`;
    });
    setHeard(null);
    if (ok) setText("");
  };

  return (
    <Sheet onClose={onClose} className="fd-tell-sheet" labelledBy="fd-tell-title">
      <h2 id="fd-tell-title" className="fd-tell-sheet__title">
        {heard ? "Is this right?" : "Tell me, or ask me"}
      </h2>
      {heard ? (
        <>
          {heard.when && <p className="fd-tell-sheet__when">{whenWords(heard.when, now)}</p>}
          <ul className="fd-tell-sheet__heard">
            {lines.map((w) => (
              <li key={w}>{Up(w)}</li>
            ))}
          </ul>
          {heard.problem && <p className="fd-tell-sheet__missed">{heard.problem}</p>}
          {heard.missed && <p className="fd-tell-sheet__missed">I didn&apos;t understand “{heard.missed}”.</p>}
          <div className="fd-tell-sheet__actions">
            <button type="button" className="fd-btn fd-btn--start" disabled={busy} onClick={agree}>
              {busy ? "Saving…" : heard.when ? "Yes, remember it" : "Yes, change today"}
            </button>
            <button type="button" className="fd-btn fd-btn--stop" disabled={busy} onClick={() => setHeard(null)}>
              No
            </button>
          </div>
        </>
      ) : (
        <>
          {reply && (
            <p className={`fd-tell-sheet__reply ${reply.ok ? "" : "is-lost"}`} role="status">
              {reply.text}
            </p>
          )}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              hear(text);
            }}
          >
            <input type="text" value={text} onChange={(e) => setText(e.target.value)} maxLength={300} placeholder="Say it in your own words" aria-label="Tell or ask the brain" autoComplete="off" enterKeyHint="send" />
            <button type="submit" className="fd-btn fd-btn--start" disabled={busy || !text.trim()}>
              {busy ? "…" : "Send"}
            </button>
          </form>
          {kept.length > 0 && (
            <section className="fd-tell-sheet__kept" aria-label="What I keep to">
              <h3>What I keep to</h3>
              <ul>
                {kept.map((k) => (
                  <li key={k.id}>
                    <span>
                      <strong>{whenWords(whenOf(k), now)}</strong> {ruleWords(k.wish, now).join(", ")}
                    </span>
                    <button
                      type="button"
                      className="fd-record__toggle"
                      disabled={removing != null}
                      aria-label={`Remove ${whenWords(whenOf(k), now)}`}
                      onClick={async () => {
                        haptic("light");
                        setRemoving(k.id);
                        setReply(null);
                        await actions.forgetRule(k.id);
                        setRemoving(null);
                      }}
                    >
                      {removing === k.id ? "Removing…" : "Remove"}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {groups(tags.find((t) => !t.archived && t.name.length <= 20)?.name, Boolean(today)).map(([name, list]) => (
            <section key={name} aria-label={`Examples: ${name}`}>
              <h3 className="fd-tell-sheet__group">{name}</h3>
              <div className="fd-tell-sheet__examples">
                {list.map((x) => (
                  <button key={x} type="button" onClick={() => (x.endsWith("?") ? hear(x) : setText(x))}>
                    {x}
                  </button>
                ))}
              </div>
            </section>
          ))}
          <p className="fd-tell-sheet__note">Change the numbers, times and names to yours.</p>
          {reply?.ok && (
            <button type="button" className="fd-record__toggle" onClick={onClose}>
              Close
            </button>
          )}
        </>
      )}
    </Sheet>
  );
}
