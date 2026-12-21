import { useEffect, useMemo, useState } from "react";
import { createReminder } from "../api.js";
import { buildForecast, hourLabel, windowLabel, nextPeakStart, peakAdvice, dipAdvice } from "../forecast.js";

// The Focus Forecast lives inside the "Today so far" card (TodayTimeline):
// the model's hour-by-hour curve is a soft shape behind the day's strip, with
// the peak and dip as tinted windows. This file has the two pieces that card
// needs: the hook that builds the forecast, and the details panel (advice per
// window + the reminder button) that opens when the person taps the summary
// line. Logic and its assumptions: forecast.js.

export function useFocusForecast({ model, history = [], sessions = [], startH, endH }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 60000);
    return () => clearInterval(t);
  }, []);

  // Everything finished, from history and today, once.
  const all = useMemo(() => {
    const seen = new Set(history.map((s) => s.id));
    return [...history, ...sessions.filter((s) => s.ended_at && !seen.has(s.id))];
  }, [history, sessions]);

  const day = now.getDate();
  const forecast = useMemo(() => {
    const opts = { sessions: all, startHour: startH, endHour: endH };
    const tomorrow = new Date(now);
    tomorrow.setDate(tomorrow.getDate() + 1);
    const today = buildForecast(model, { ...opts, date: now });
    return { today, tomorrow: buildForecast(model, { ...opts, date: tomorrow }) };
  }, [model, all, startH, endH, day]); // eslint-disable-line react-hooks/exhaustive-deps

  const nextPeak = useMemo(() => nextPeakStart(now, forecast.today, forecast.tomorrow), [now, forecast]);
  return { today: forecast.today, nextPeak, sessionCount: all.filter((s) => s.ended_at).length };
}

// Advice for the peak and the dip, and a button that sets a reminder for the
// next peak. Shown under the strip when the summary line is open.
export function ForecastDetails({ today, nextPeak, sessionCount, tags = [] }) {
  const [remind, setRemind] = useState({ status: "idle", text: "" });
  if (today.state !== "ready") return null;

  const topTag = tags.find((t) => t.id === today.typical.tagId)?.name || "your deep work";
  const outOf10 = Math.round(today.peak.p * 10);
  const when = nextPeak ? hourLabel(nextPeak.window.start) : null;

  async function setReminder() {
    if (!nextPeak || remind.status === "busy") return;
    setRemind({ status: "busy", text: "" });
    try {
      await createReminder({
        title: `Protect your peak: ${windowLabel(nextPeak.window.start, nextPeak.window.end)}`,
        note: "Your forecast says this is your strongest window. Start your most important task.",
        remind_at: nextPeak.when.toISOString(),
      });
      setRemind({ status: "done", text: `Reminder set for ${when.n} ${when.suffix} ${nextPeak.day}.` });
    } catch {
      setRemind({ status: "error", text: "Couldn't set the reminder. Try again in a moment." });
    }
  }

  const points = Math.max(1, Math.round(today.spread * 100));
  return (
    <div className="fd-forecast">
      {today.strength === "slight" && (
        <p className="fd-forecast__note">
          Your hours differ only a little (about {points} {points === 1 ? "point" : "points"} between best and worst), so treat this as a gentle guide,
          not a rule. It sharpens as you rate more sessions.
        </p>
      )}
      <div className="fd-forecast__win fd-forecast__win--peak">
        <strong>
          {windowLabel(today.peak.start, today.peak.end)} <span>Peak</span>
        </strong>
        <p>{peakAdvice(today.peak, { tagName: topTag, outOf10 })}</p>
      </div>
      <div className="fd-forecast__win fd-forecast__win--dip">
        <strong>
          {windowLabel(today.dip.start, today.dip.end)} <span>Dip</span>
        </strong>
        <p>{dipAdvice(today.dip, today.peak)}</p>
      </div>

      {nextPeak && remind.status !== "done" && (
        <button type="button" className="fd-btn fd-btn--start fd-forecast__cta" onClick={setReminder} disabled={remind.status === "busy"}>
          {remind.status === "busy" ? "Setting it..." : `Remind me at ${when.n} ${when.suffix} ${nextPeak.day}`}
        </button>
      )}
      {remind.text && (
        <p className={`fd-forecast__note ${remind.status === "error" ? "is-error" : ""}`} role="status">
          {remind.text}
        </p>
      )}
      <p className="fd-forecast__fine">Learned from {sessionCount} of your sessions. It sharpens as you rate more.</p>
    </div>
  );
}
