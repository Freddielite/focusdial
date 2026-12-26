import { useState } from "react";
import { createReminder } from "../api.js";
import { formatDuration, formatHour, formatHourRange } from "../format.js";
import { nextWindowStart, reminderFor, WINDOW_REMINDER } from "../insightLead.js";
import { writeSessionPrefs } from "../sessionPrefs.js";
import { haptic } from "../motion.js";

// The one finding Insights opens with (insightLead.js picks it), in plain
// words with one thing to do about it.

function words(lead) {
  const pct = (x) => `${Math.round(x)}%`;
  switch (lead.kind) {
    case "deadline": {
      const d = lead.deadline;
      const more = lead.others > 0 ? ` ${lead.others} more ${lead.others === 1 ? "is" : "are"} in trouble too.` : "";
      return {
        title: d.status === "overdue" ? <><em>{d.title}</em> is past its date.</> : <><em>{d.title}</em> won&apos;t fit at your pace.</>,
        body: `${formatDuration(d.remainingHours * 3600)} of work left${d.status === "overdue" ? "" : `, about ${formatDuration(d.hoursPerDayNeeded * 3600)} a day until it's due`}.${more}`,
        action: "See what would fix it",
      };
    }
    case "peak-missed":
      return {
        title: <>This week missed your <em>best hours.</em></>,
        body: `${pct(lead.weekShare * 100)} of your focus landed ${formatHourRange(lead.peak.startHour, lead.peak.endHour)}. It's usually ${pct(lead.usualShare * 100)}.`,
      };
    case "length":
      return {
        title: <>Try <em>{lead.minutes}-minute</em> sessions.</>,
        body: `${pct(lead.ratePct)} of your sessions around that length feel focused. New ones currently start at ${lead.inUse} minutes.`,
        action: `Use ${lead.minutes} minutes`,
      };
    default:
      return {
        title: lead.peak.best ? (
          <>You&apos;re at your best <em className="fd-nowrap">{formatHourRange(lead.peak.startHour, lead.peak.endHour)}.</em></>
        ) : (
          <>You focus most <em className="fd-nowrap">{formatHourRange(lead.peak.startHour, lead.peak.endHour)}.</em></>
        ),
        body: lead.quality
          ? lead.quality.inPct >= lead.quality.outPct
            ? `${pct(lead.quality.inPct)} of sessions started then feel focused, against ${pct(lead.quality.outPct)} at other times.`
            : `Sessions at other times go a little better, though: ${pct(lead.quality.outPct)} feel focused, against ${pct(lead.quality.inPct)} then.`
          : "More of your focus lands there than in any other two hours.",
      };
  }
}

export default function InsightLead({ lead, onNavigate, reminders = [], onReminderCreated }) {
  const [state, setState] = useState({ status: "idle", text: "" });
  if (!lead) return null;
  const w = words(lead);
  const when = lead.peak ? nextWindowStart(lead.peak) : null;
  const day = when && when.toDateString() === new Date().toDateString() ? "today" : "tomorrow";

  // Already set (this visit or an earlier one): say so instead of offering it.
  const already = when && state.status !== "done" ? reminderFor(reminders, when) : null;

  async function act() {
    if (lead.kind === "deadline") {
      onNavigate?.("deadlines");
      return;
    }
    if (lead.kind === "length") {
      writeSessionPrefs({ plannedMinutes: lead.minutes, lengthPicked: true });
      haptic("success");
      setState({ status: "done", text: `New sessions now start at ${lead.minutes} minutes.` });
      return;
    }
    setState({ status: "busy", text: "" });
    try {
      await createReminder({
        title: `${WINDOW_REMINDER} ${formatHourRange(lead.peak.startHour, lead.peak.endHour)}`,
        note: "Start your most important task now.",
        remind_at: when.toISOString(),
      });
      haptic("success");
      onReminderCreated?.();
      setState({ status: "done", text: `Reminder set for ${formatHour(lead.peak.startHour)} ${day}.` });
    } catch {
      setState({ status: "error", text: "Couldn't set the reminder. Try again in a moment." });
    }
  }

  return (
    <section className="fd-dark-card fd-lead" aria-label="Most useful right now">
      <h2 className="fd-lead__title">{w.title}</h2>
      <p className="fd-lead__body">{w.body}</p>
      {state.status !== "done" && !already && (
        <button type="button" className="fd-lead__btn" onClick={act} disabled={state.status === "busy"}>
          {w.action || (state.status === "busy" ? "Setting it…" : `Remind me at ${formatHour(lead.peak.startHour)} ${day}`)}
        </button>
      )}
      {already && <p className="fd-lead__note">Reminder set for {formatHour(lead.peak.startHour)} {day}.</p>}
      {state.text && <p className="fd-lead__note" role="status">{state.text}</p>}
    </section>
  );
}
