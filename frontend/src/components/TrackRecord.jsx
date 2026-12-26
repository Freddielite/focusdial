import { useState } from "react";
import { AnimatePresence } from "framer-motion";
import Collapse from "./Collapse.jsx";
import { formatTimeOfDay } from "../format.js";

// The body of "I called 14 of your last 20 sessions right" on You: one line
// per question, a mark per guess (filled = right, oldest first), and the
// latest guesses in words so each one can be checked.
function when(startedAt) {
  const d = new Date(startedAt);
  return `${d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })}, ${formatTimeOfDay(d.getTime())}`;
}

export default function TrackRecord({ record }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="fd-record">
      {record.rows.map((r) => (
        <div key={r.key} className="fd-record__row">
          <span>{r.label}</span>
          <span>
            <span className="fd-record__count">
              {r.right} of {r.n}
            </span>{" "}
            <span className="fd-record__usual">usual guess {r.usualRight}</span>
          </span>
          {r.live && (
            <span className="fd-record__marks" role="img" aria-label={`${r.right} of the last ${r.n} guesses were right`}>
              {[...r.calls].reverse().map((c) => (
                <span key={c.sessionId} className={c.right ? "fd-record__mark fd-record__mark--right" : "fd-record__mark"} />
              ))}
            </span>
          )}
        </div>
      ))}
      {record.recent.length > 0 && (
        <>
          <button type="button" className="fd-record__toggle" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
            {open ? "Hide my latest guesses" : "See my latest guesses"}
          </button>
          <AnimatePresence initial={false}>
            {open && (
              <Collapse key="list" as="ul" className="fd-record__list">
                {record.recent.map((g) => (
                  <li key={g.id}>
                    <strong>{[when(g.startedAt), g.tag].filter(Boolean).join(" · ")}</strong>
                    {g.guesses.map((x) => (
                      <span key={x.key}>
                        {x.text}
                        <b>{x.right ? "Right" : "Wrong"}</b>
                      </span>
                    ))}
                  </li>
                ))}
              </Collapse>
            )}
          </AnimatePresence>
        </>
      )}
    </div>
  );
}
