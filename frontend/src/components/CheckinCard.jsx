import { useState } from "react";
import { haptic } from "../motion.js";
import { localDayKey } from "../learning.js";

// Two taps in the morning: how you slept and your energy. What they go with is
// worked out in whys.js and shown on You. Gone once both are answered, skipped,
// or it's afternoon.
const SKIP_KEY = "focusdial-checkin-skipped";
const FROM_HOUR = 4;
const TO_HOUR = 14;
const QUESTIONS = [
  { key: "sleep", ask: "How did you sleep?", options: ["Badly", "OK", "Well"] },
  { key: "energy", ask: "How's your energy?", options: ["Low", "OK", "High"] },
];
const skippedDay = () => {
  try {
    return localStorage.getItem(SKIP_KEY);
  } catch {
    return null;
  }
};

export default function CheckinCard({ entry = null, now, onSave }) {
  const today = localDayKey(now);
  const [skipped, setSkipped] = useState(skippedDay);
  const [picked, setPicked] = useState({}); // shown at once, before the server has it
  const answer = { ...(entry || {}), ...(picked.day === today ? picked : {}) };
  const hour = now.getHours();
  if (skipped === today || hour < FROM_HOUR || hour >= TO_HOUR || (entry?.sleep && entry?.energy)) return null;

  const pick = async (key, value) => {
    haptic("light");
    setPicked((p) => ({ ...(p.day === today ? p : {}), day: today, [key]: value }));
    if (!(await onSave(today, { [key]: value }))) setPicked((p) => ({ ...p, [key]: undefined }));
  };
  return (
    <section className="fd-card fd-checkin" aria-label="Morning check-in">
      {QUESTIONS.map((q) => (
        <div key={q.key} role="group" aria-label={q.ask}>
          <p>{q.ask}</p>
          <div className="fd-checkin__row">
            {q.options.map((label, i) => (
              <button key={label} type="button" aria-pressed={answer[q.key] === i + 1} className={answer[q.key] === i + 1 ? "is-on" : ""} onClick={() => pick(q.key, i + 1)}>
                {label}
              </button>
            ))}
          </div>
        </div>
      ))}
      <button
        type="button"
        className="fd-record__toggle"
        onClick={() => {
          try {
            localStorage.setItem(SKIP_KEY, today);
          } catch {
            // it just asks again
          }
          setSkipped(today);
        }}
      >
        Skip today
      </button>
    </section>
  );
}
