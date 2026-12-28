import { useState } from "react";
import { AnimatePresence } from "framer-motion";
import { haptic } from "../motion.js";
import { formatDuration, formatTimeOfDay } from "../format.js";
import { mergeWish, readWish, whyTarget, wishWords } from "../tellBrain.js";
import Sheet from "./Sheet.jsx";

// "Tell the brain" on the now card: one sentence about today, in your own words
// (tellBrain.js reads it). It says back what it understood, and nothing changes
// until you agree.

const examples = (tag) => ["I only have 2 hours", "Nothing before 2pm", "I'm out from 3 to 5", ...(tag ? [`I want to work on ${tag}`] : []), "Go easy today", "Why this target?"];

export default function TellBrain({ today, tags, tasks, doneMinutes, startHour, actions }) {
  const [open, setOpen] = useState(false);
  const said = wishWords(today.wish);
  const [busy, setBusy] = useState(false);
  return (
    <div className="fd-tell">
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
        {said.length ? "Tell the brain something else" : "Tell the brain about today"}
      </button>
      <AnimatePresence>
        {open && <TellSheet key="tell" {...{ today, tags, tasks, doneMinutes, startHour, actions }} onClose={() => setOpen(false)} />}
      </AnimatePresence>
    </div>
  );
}

// What came of it, from the plan as it is now.
function outcome(state, wish) {
  const t = state?.today;
  if (!t) return "Done.";
  const next = t.blocks.filter((b) => !b.dropped && new Date(b.start) > new Date()).sort((a, b) => new Date(a.start) - new Date(b.start))[0];
  const short = wish?.minutes && t.target < wish.minutes - 5;
  return [
    short ? `Only ${formatDuration(t.target * 60)} still fits today, so that's the target.` : `Today's target is ${formatDuration(t.target * 60)}.`,
    next ? `Next: ${next.title} at ${formatTimeOfDay(new Date(next.start).getTime())}.` : "Nothing more is planned.",
  ].join(" ");
}

function TellSheet({ today, tags, tasks, doneMinutes, startHour, actions, onClose }) {
  const [text, setText] = useState("");
  const [heard, setHeard] = useState(null); // readWish's answer, waiting for a yes
  const [reply, setReply] = useState(null); // { text, ok }
  const [busy, setBusy] = useState(false);

  const send = async (body, say) => {
    setBusy(true);
    const state = await actions.tell(body);
    setBusy(false);
    if (state) setReply({ ok: true, text: say(state) });
  };
  const hear = async (words) => {
    const t = words.trim();
    if (!t || busy) return;
    haptic("light");
    setReply(null);
    const r = readWish(t, { tags, tasks, now: new Date(), startHour, doneMinutes });
    if (r.kind === "wish") return setHeard({ ...r, text: t });
    if (r.kind === "why") return setReply({ ok: true, text: whyTarget({ today, doneMinutes }) });
    if (r.kind === "clear") return send({ text: t, clear: true }, (s) => `Back to the brain's own plan. ${outcome(s)}`);
    setBusy(true);
    const kept = await actions.tell({ text: t }, { quiet: true });
    setBusy(false);
    setReply({ ok: false, text: `${r.problem || "I don't understand that yet."}${kept && !r.problem ? " I've saved it, so it can be added later." : ""}` });
  };
  const all = heard && mergeWish(today.wish, heard.wish);

  return (
    <Sheet onClose={onClose} className="fd-tell-sheet" labelledBy="fd-tell-title">
      <h2 id="fd-tell-title" className="fd-tell-sheet__title">
        {heard ? "Is this right?" : "What should I know about today?"}
      </h2>
      {heard ? (
        <>
          <ul className="fd-tell-sheet__heard">
            {wishWords(all).map((w) => (
              <li key={w}>{w[0].toUpperCase() + w.slice(1)}</li>
            ))}
          </ul>
          {heard.problem && <p className="fd-tell-sheet__missed">{heard.problem}</p>}
          {heard.missed && <p className="fd-tell-sheet__missed">I didn&apos;t understand “{heard.missed}”.</p>}
          <div className="fd-tell-sheet__actions">
            <button
              type="button"
              className="fd-btn fd-btn--start"
              disabled={busy}
              onClick={async () => {
                haptic("medium");
                await send({ text: heard.text, wish: heard.wish }, (s) => `Done. ${outcome(s, all)}`);
                setHeard(null);
                setText("");
              }}
            >
              {busy ? "Changing…" : "Yes, change today"}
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
            <input type="text" value={text} onChange={(e) => setText(e.target.value)} maxLength={300} placeholder="Say it in your own words" aria-label="Tell the brain about today" autoComplete="off" enterKeyHint="send" />
            <button type="submit" className="fd-btn fd-btn--start" disabled={busy || !text.trim()}>
              {busy ? "…" : "Tell"}
            </button>
          </form>
          <div className="fd-tell-sheet__examples" role="group" aria-label="Examples">
            {examples(tags.find((t) => !t.archived && t.name.length <= 20)?.name).map((x) => (
              <button key={x} type="button" onClick={() => (x.startsWith("Why") ? hear(x) : setText(x))}>
                {x}
              </button>
            ))}
          </div>
          <p className="fd-tell-sheet__note">Change the numbers, times and names to yours. It only counts for today.</p>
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
