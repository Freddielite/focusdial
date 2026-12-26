import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { spring, haptic } from "../motion.js";
import { formatDuration, formatTimeOfDay } from "../format.js";
import Sheet from "./Sheet.jsx";

// The brain on Today (backend lib/brain.js): what it's aiming for, what's next,
// and the last thing it did. Tapping "What I did" opens its whole log. Before
// it's turned on, this is where that's offered.

const HIDE_KEY = "focusdial-brain-offer-hidden";
const hidden = () => {
  try {
    return localStorage.getItem(HIDE_KEY) === "1";
  } catch {
    return false;
  }
};

function dayName(key, today) {
  const [y, m, d] = key.split("-").map(Number);
  const [ty, tm, td] = today.split("-").map(Number);
  const back = Math.round((new Date(ty, tm - 1, td) - new Date(y, m - 1, d)) / 86400000);
  if (back === 0) return "Today";
  if (back === 1) return "Yesterday";
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" });
}

function BrainLog({ brain, actions, onClose }) {
  const [busy, setBusy] = useState(null);
  const run = async (key, fn) => {
    if (busy) return;
    haptic("light");
    setBusy(key);
    await fn();
    setBusy(null);
  };
  const days = [];
  for (const e of brain.log) {
    if (days.at(-1)?.day !== e.day) days.push({ day: e.day, items: [] });
    days.at(-1).items.push(e);
  }
  const { record: r, today } = brain;
  return (
    <Sheet onClose={onClose} className="fd-confirm-panel fd-brain-log" labelledBy="fd-brain-log-title">
      <div className="fd-panel__label" id="fd-brain-log-title">
        What the brain did
      </div>
      {r.days > 0 && (
        <p className="fd-brain-log__record">
          Aim reached on <strong>{r.hit} of {r.days}</strong> {r.days === 1 ? "day" : "days"}
          {r.blocks > 0 && (
            <>
              , <strong>{r.blocksDone} of {r.blocks}</strong> planned blocks done
            </>
          )}
          . The next aims follow from this.
        </p>
      )}
      {brain.recorded?.blocks > 0 && (
        <p className="fd-brain-log__record">
          Recorded so far: {brain.recorded.blocks} {brain.recorded.blocks === 1 ? "block" : "blocks"} and {brain.recorded.messages} {brain.recorded.messages === 1 ? "message" : "messages"}. It holds back one block reminder in five to find out if they help.
        </p>
      )}
      {days.length === 0 && <p className="fd-brain-log__record">Nothing yet. It starts with your next plan.</p>}
      {days.map((d) => (
        <section key={d.day}>
          <h3 className="fd-brain-log__day">{dayName(d.day, brain.day)}</h3>
          <ul className="fd-brain-log__list">
            {d.items.map((e) => (
              <li key={e.id} className={e.undone_at ? "is-undone" : ""}>
                <time dateTime={e.at}>{formatTimeOfDay(new Date(e.at).getTime())}</time>
                <span>
                  {e.text}
                  {e.why && <small>{e.why}</small>}
                </span>
                {e.can_undo &&
                  (e.undone_at ? (
                    <small className="fd-brain-log__undone">Undone</small>
                  ) : (
                    <button type="button" onClick={() => run(e.id, () => actions.undo(e.id))} disabled={busy != null}>
                      {busy === e.id ? "…" : "Undo"}
                    </button>
                  ))}
              </li>
            ))}
          </ul>
        </section>
      ))}
      {today && !today.closed && (
        <button type="button" className="fd-btn fd-btn--stop" onClick={() => run("pause", () => actions.pause(!today.paused))} disabled={busy != null}>
          {today.paused ? "Let the brain take today back" : "I'll run today myself"}
        </button>
      )}
    </Sheet>
  );
}

export default function BrainCard({ brain, plan, doneSeconds = 0, running = false, actions, onStart, startingId = null }) {
  const [open, setOpen] = useState(false);
  const [offer, setOffer] = useState(() => !hidden());
  const [turning, setTurning] = useState(false);
  const [answering, setAnswering] = useState(false);
  if (!brain) return null;

  if (!brain.on) {
    if (!offer) return null;
    return (
      <section className="fd-card fd-brain" aria-label="Let the brain run your day">
        <p className="fd-brain__lead">
          Let the brain <em>run your day</em>.
        </p>
        <p className="fd-brain__body">
          It sets a realistic aim, plans your blocks, changes the plan as your day changes, reminds you as a block begins, and moves unfinished tasks to a day with room. You can undo what it moves, and take over any day.
        </p>
        <div className="fd-brain__actions">
          <button
            type="button"
            className="fd-btn fd-btn--start"
            disabled={turning}
            onClick={async () => {
              haptic("medium");
              setTurning(true);
              await actions.turnOn();
              setTurning(false);
            }}
          >
            {turning ? "Turning on…" : "Turn it on"}
          </button>
          <button
            type="button"
            className="fd-btn fd-btn--stop"
            onClick={() => {
              try {
                localStorage.setItem(HIDE_KEY, "1");
              } catch {
                // it just asks again next time
              }
              setOffer(false);
            }}
          >
            Not now
          </button>
        </div>
      </section>
    );
  }

  const { today } = brain;
  const inCharge = today && !today.paused && !today.closed;
  const done = doneSeconds / 60;
  const next = inCharge && plan?.byBrain ? plan.blocks[0] : null;
  const last = brain.log.find((e) => e.day === brain.day && ["replan", "move", "reached", "plan", "close"].includes(e.kind));
  const ask = inCharge ? today.ask : null;
  const reply = async (yes) => {
    if (answering) return;
    haptic("light");
    setAnswering(true);
    await actions.answer(ask.start, yes);
    setAnswering(false);
  };
  const lead = brain.resting ? (
    <>
      Rest day. <em>I&apos;ve planned nothing.</em>
    </>
  ) : !today ? (
    <>
      Nothing planned <em>yet</em>.
    </>
  ) : today.paused ? (
    <>
      You&apos;re running <em>today</em>.
    </>
  ) : today.closed ? (
    <>
      Day closed: <em>{formatDuration(Math.max(today.closed.done * 60, doneSeconds))}</em>.
    </>
  ) : today.reached || done >= today.target ? (
    <>
      Aim reached: <em>{formatDuration(doneSeconds)}</em>.
    </>
  ) : (
    <>
      Aim for <em>{formatDuration(today.target * 60)}</em> today.
    </>
  );
  return (
    <section className="fd-card fd-brain" aria-label="The brain's plan for today">
      <p className="fd-brain__lead">{lead}</p>
      {inCharge && !today.reached && (
        <div className="fd-brain__bar" role="img" aria-label={`${formatDuration(doneSeconds)} of ${formatDuration(today.target * 60)} done`}>
          <motion.span initial={false} animate={{ width: `${Math.min(100, (done / Math.max(1, today.target)) * 100)}%` }} transition={spring.fill} />
        </div>
      )}
      {today?.slump && !today.reached && inCharge && (
        <p className="fd-brain__last">
          You&apos;ve slowed down: <strong>{formatDuration(today.slump.recent * 60)} a day</strong> last week, {formatDuration(today.slump.usual * 60)} before. Today is small on purpose.
        </p>
      )}
      {ask && !running && (
        <div className="fd-brain__ask" role="group" aria-label="Did you work without the timer?">
          <p>
            Did you do <strong>{ask.title}</strong> from {formatTimeOfDay(new Date(ask.start).getTime())} to {formatTimeOfDay(new Date(ask.start).getTime() + ask.minutes * 60000)}?
          </p>
          <div className="fd-brain__actions">
            <button type="button" className="fd-btn fd-btn--start fd-btn--sm" onClick={() => reply(true)} disabled={answering}>
              {answering ? "Saving…" : "Yes, add it"}
            </button>
            <button type="button" className="fd-btn fd-btn--stop fd-btn--sm" onClick={() => reply(false)} disabled={answering}>
              No
            </button>
          </div>
        </div>
      )}
      {next && !running && (
        <div className="fd-brain__next">
          <span>
            <small>{next.start <= Date.now() ? "Now" : `Next, ${formatTimeOfDay(next.start)}`}</small>
            {next.title}, {next.minutes}m
          </span>
          <button type="button" className="fd-btn fd-btn--start fd-btn--sm" onClick={() => onStart(next)} disabled={startingId != null}>
            {startingId === next.id ? "Starting…" : "Start"}
          </button>
        </div>
      )}
      {last && (
        <p className="fd-brain__last">
          <strong>{formatTimeOfDay(new Date(last.at).getTime())}</strong> {last.why || last.text}
          {last.why && last.kind !== "plan" ? ` ${last.text}` : ""}
        </p>
      )}
      <button type="button" className="fd-record__toggle" onClick={() => setOpen(true)}>
        What I did
      </button>
      <AnimatePresence>{open && <BrainLog key="log" brain={brain} actions={actions} onClose={() => setOpen(false)} />}</AnimatePresence>
    </section>
  );
}
