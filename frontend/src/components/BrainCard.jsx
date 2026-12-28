import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { spring, haptic } from "../motion.js";
import { REASONS } from "../whys.js";
import { formatDuration, formatTimeOfDay } from "../format.js";
import Sheet from "./Sheet.jsx";
import { formatHour } from "../format.js";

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

// The week's budgets: what each day held, and what's left for the days to come.
function Week({ week }) {
  if (!week) return null;
  const today = (new Date().getDay() + 6) % 7;
  const top = Math.max(60, ...week.days.map((d) => Math.max(d.done, d.share)));
  const names = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const text =
    week.need <= 0
      ? "Done for this week."
      : week.lost
        ? "Too much to catch up this week, so I'm planning normal days."
      : week.daysLeft === 0
        ? `${formatDuration(week.need * 60)} short this week.`
        : week.days[today].rest || week.days[today].done >= week.today
          ? `${formatDuration(week.need * 60)} left, with ${week.daysLeft - (week.days[today].rest ? 0 : 1) || "no"} more ${week.daysLeft - (week.days[today].rest ? 0 : 1) === 1 ? "day" : "days"}.`
          : `${formatDuration(week.today * 60)} today keeps you on track.`;
  return (
    <div className="fd-brain__week">
      <p>
        <strong>{week.name}</strong> {formatDuration(week.done * 60)} of {formatDuration(week.target * 60)}. {text}
      </p>
      <div className="fd-brain__days" role="img" aria-label={week.days.map((d, i) => `${names[i]}: ${formatDuration(d.done * 60)} done${i >= today && d.share && !week.lost ? `, ${formatDuration(d.share * 60)} planned` : ""}`).join(". ")}>
        {week.days.map((d, i) => (
          <span key={names[i]} className={i === today ? "is-today" : ""}>
            <span className="fd-brain__col">
              {i >= today && d.share > d.done && !week.lost && <i className="is-share" style={{ height: `${(d.share / top) * 100}%` }} />}
              {d.done > 0 && <i style={{ height: `${Math.max(4, (d.done / top) * 100)}%` }} />}
            </span>
            {names[i][0]}
          </span>
        ))}
      </div>
    </div>
  );
}

const REVIEW_SHOWN_MS = 3 * 86400000;
function Review({ review: r }) {
  return (
    <section>
      <h3 className="fd-brain-log__day">Your week, {formatWeek(r.week)}</h3>
      <p className="fd-brain-log__record">
        <strong>{formatDuration(r.total * 60)}</strong> in total{r.last != null ? `, ${formatDuration(r.last * 60)} the week before` : ""}.{" "}
        {r.budget && (
          <>
            {r.budget.name}: <strong>{formatDuration(r.budget.done * 60)}</strong> of {formatDuration(r.budget.target * 60)}.{" "}
          </>
        )}
        You reached your target on {r.aims.hit} of {r.aims.days} days{r.blocks.planned > 0 ? ` and did ${r.blocks.done} of ${r.blocks.planned} planned sessions` : ""}.
      </p>
      <h4 className="fd-brain-log__sub">What I got wrong</h4>
      <Lines items={r.wrong.length ? r.wrong : ["Nothing big. The plan mostly worked."]} />
      <h4 className="fd-brain-log__sub">Next week</h4>
      <Lines items={r.next.length ? r.next : ["No changes."]} />
    </section>
  );
}
const Lines = ({ items }) => (
  <ul className="fd-brain-log__lines">
    {items.map((t) => (
      <li key={t}>{t}</li>
    ))}
  </ul>
);
function formatWeek(key) {
  const [y, m, d] = key.split("-").map(Number);
  const f = (x) => x.toLocaleDateString(undefined, { day: "numeric", month: "short" });
  return `${f(new Date(y, m - 1, d))} to ${f(new Date(y, m - 1, d + 6))}`;
}

// What it has worked out by trial and error (brainLearn.js), or how far it is.
const pct = (x) => `${Math.round((x * 100) / 5) * 5}%`;
const OFFSET = { [-10]: "10 minutes before", 0: "right on time", 10: "10 minutes after the start", 5: "5 minutes after", 15: "15 minutes after", 30: "half an hour after" };
const FORGET = {
  blockOdds: "your best hours",
  reminderTiming: "when to remind you",
  oneMoreTiming: "when to suggest one more",
};

function Learned({ learned, corrections, actions }) {
  if (!learned) return null;
  const { blocks: b, reminders: r, more: m } = learned;
  const compare = (x) =>
    x.held.n >= 3 ? ` Without a message: ${x.held.yes} of ${x.held.n}.` : " I skip 1 in 5, to check that it really helps.";
  const items = [
    {
      key: "blockOdds",
      n: b.n,
      text: b.best ? (
        <>
          You do best around <strong>{formatHour(b.best.hour)}</strong> and worst around <strong>{formatHour(b.worst.hour)}</strong>.
        </>
      ) : b.n >= b.need ? (
        "No hour stands out yet."
      ) : (
        "Learning your best hours."
      ),
      why:
        b.n >= b.need
          ? `${b.best ? `You finish about ${pct(b.best.mean)} of planned sessions there, against ${pct(b.worst.mean)}. ` : ""}Based on ${b.n} sessions.${b.check && b.check.learned > b.check.simple ? " For now I still plan around your usual hours." : ""}`
          : `${learned.movedOn ? `Your working hours changed around ${new Date(learned.movedOn).toLocaleDateString(undefined, { day: "numeric", month: "short" })}, so I started again. ` : ""}${b.n} of ${b.need} planned sessions so far.`,
    },
    {
      key: "reminderTiming",
      n: r.n,
      text: r.best ? (
        <>
          Reminders work best <strong>{OFFSET[r.best.option]}</strong>.
        </>
      ) : r.n >= r.need ? (
        "No best time to remind you yet."
      ) : (
        "Learning when to remind you."
      ),
      why: r.n >= r.need ? `You started after ${r.sent.yes} of ${r.sent.n} reminders.${compare(r)}` : `${r.n} of ${r.need} reminders so far.`,
    },
    {
      key: "oneMoreTiming",
      n: m.n,
      text: m.best ? (
        <>
          You most often do one more when I ask <strong>{OFFSET[m.best.option]}</strong> a session.
        </>
      ) : m.n >= m.need ? (
        "No best time to suggest one more yet."
      ) : (
        "Learning when to suggest one more."
      ),
      why: m.n >= m.need ? `You did one more ${m.sent.yes} of ${m.sent.n} times.${compare(m)}` : `${m.n} of ${m.need} suggestions so far.`,
    },
  ];
  const forgotten = Object.keys(FORGET).filter((k) => corrections?.[k]);
  return (
    <section>
      <h3 className="fd-brain-log__day">What I&apos;ve learned</h3>
      <ul className="fd-brain-log__learned">
        {items.map((i) => (
          <li key={i.key}>
            <span>
              {i.text}
              <small>{i.why}</small>
            </span>
            {i.n > 0 && (
              <button type="button" onClick={() => actions.forget(i.key)}>
                That&apos;s not right
              </button>
            )}
          </li>
        ))}
      </ul>
      {forgotten.map((k) => (
        <p key={k} className="fd-brain-log__forgot">
          Started over on {FORGET[k]}.{" "}
          <button type="button" onClick={() => actions.remember(k)}>
            Undo
          </button>
        </p>
      ))}
    </section>
  );
}

function BrainLog({ brain, actions, corrections, onClose }) {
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
          Target reached on <strong>{r.hit} of {r.days}</strong> {r.days === 1 ? "day" : "days"}
          {r.blocks > 0 && (
            <>
              , <strong>{r.blocksDone} of {r.blocks}</strong> planned sessions done
            </>
          )}
          . I use this to set your next targets.
        </p>
      )}
      {brain.review && <Review review={brain.review} />}
      <Learned learned={brain.learned} corrections={corrections} actions={actions} />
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
          {today.paused ? "Let the brain plan today" : "I'll plan today myself"}
        </button>
      )}
    </Sheet>
  );
}

export default function BrainCard({ brain, corrections = null, plan, doneSeconds = 0, running = false, actions, onStart, startingId = null }) {
  const [open, setOpen] = useState(false);
  const [offer, setOffer] = useState(() => !hidden());
  const [turning, setTurning] = useState(false);
  const [answering, setAnswering] = useState(false);
  const [missed, setMissed] = useState(null); // just answered "No": ask why, once
  if (!brain) return null;

  if (!brain.on) {
    if (!offer) return null;
    return (
      <section className="fd-card fd-brain" aria-label="Let the brain run your day">
        <p className="fd-brain__lead">
          Let the brain <em>run your day</em>.
        </p>
        <p className="fd-brain__body">
          It sets a daily target, plans your day, reminds you when to start, and updates the plan when things change. It moves unfinished tasks to another day, which you can undo. You can take over any day.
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
    const about = ask;
    const saved = await actions.answer(about.start, yes);
    if (saved && !yes) setMissed(about);
    setAnswering(false);
  };
  const explain = async (reason) => {
    haptic("light");
    const { start } = missed;
    setMissed(null);
    await actions.explain(start, reason);
  };
  const fresh = brain.review && Date.now() - new Date(brain.review.at).getTime() < REVIEW_SHOWN_MS;
  const lead = brain.resting && !today ? (
    <>
      Rest day. {doneSeconds >= 60 ? <em>You did {formatDuration(doneSeconds)} anyway.</em> : <em>I&apos;ve planned nothing.</em>}
    </>
  ) : !today ? (
    <>
      Nothing planned <em>yet</em>.
    </>
  ) : today.paused ? (
    <>
      You&apos;re planning <em>today</em>.
    </>
  ) : today.closed ? (
    <>
      Today: <em>{formatDuration(Math.max(today.closed.done * 60, doneSeconds))}</em>.
    </>
  ) : today.reached || done >= today.target ? (
    <>
      Target reached: <em>{formatDuration(doneSeconds)}</em>.
    </>
  ) : (
    <>
      Today&apos;s target: <em>{formatDuration(today.target * 60)}</em>.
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
          You did about <strong>{formatDuration(today.slump.recent * 60)} a day</strong> last week, down from {formatDuration(today.slump.usual * 60)}. I kept today small.
        </p>
      )}
      {missed && !running && (
        <div className="fd-brain__ask" role="group" aria-label="What got in the way?">
          <p>What got in the way?</p>
          <div className="fd-brain__reasons">
            {REASONS.map((x) => (
              <button key={x.key} type="button" onClick={() => explain(x.key)}>
                {x.label}
              </button>
            ))}
          </div>
          <button type="button" className="fd-record__toggle" onClick={() => setMissed(null)}>
            Skip
          </button>
        </div>
      )}
      {ask && !missed && !running && (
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
      <Week week={brain.week} />
      <button type="button" className="fd-record__toggle" onClick={() => setOpen(true)}>
        {fresh ? "Your week, and what I did" : "What I did"}
      </button>
      <AnimatePresence>{open && <BrainLog key="log" brain={brain} corrections={corrections} actions={actions} onClose={() => setOpen(false)} />}</AnimatePresence>
    </section>
  );
}
