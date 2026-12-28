import { useEffect, useMemo, useState } from "react";
import { getCalendarLoad, saveCheckin } from "../api.js";
import { MIN_CHECKINS, MIN_REASONS, appFinding, checkinFinding, deviceFinding, greatFinding, meetingFinding, reasonFinding } from "../whys.js";

// The morning check-ins, and everything whys.js finds in them, the calendar and
// the sessions. loadedCheckins: as they last came from the server.
export function useWhys({ history, settings, brain, loadedCheckins, insightsOpen, calendar, dayKey, toast }) {
  const [checkins, setCheckins] = useState(loadedCheckins);
  const [lastLoaded, setLastLoaded] = useState(loadedCheckins);
  if (lastLoaded !== loadedCheckins) {
    setLastLoaded(loadedCheckins);
    setCheckins(loadedCheckins);
  }
  const [meetings, setMeetings] = useState([]);
  // What goes with good and bad days (whys.js), as found; You leaves out what
  // was corrected. The calendar is asked once a day, when Insights is opened.
  useEffect(() => {
    if (!insightsOpen || !calendar) return;
    getCalendarLoad()
      .then((d) => d.events && setMeetings(d.events))
      .catch(() => {});
  }, [insightsOpen, calendar, dayKey]);
  const reasons = brain?.reasons;
  const whys = useMemo(() => {
    const now = new Date();
    const base = { history, now, restDay: settings.rest_day_of_week ?? null, skipBreaks: settings.skip_breaks !== false };
    const waiting = [];
    if (checkins.length > 0 && checkins.length < MIN_CHECKINS) waiting.push(`${checkins.length} of ${MIN_CHECKINS} mornings answered`);
    if (reasons?.length > 0 && reasons.length < MIN_REASONS) waiting.push(`${reasons.length} of ${MIN_REASONS} missed sessions explained`);
    return {
      checkins: checkinFinding({ ...base, checkins }),
      meetings: meetingFinding({ ...base, events: meetings, activeStart: settings.active_hours_start ?? 9, activeEnd: settings.active_hours_end ?? 21 }),
      device: deviceFinding(base),
      greatPart: greatFinding(base),
      pullApps: appFinding(base),
      missReason: reasonFinding(reasons),
      waiting,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [history, checkins, meetings, reasons, settings.rest_day_of_week, settings.skip_breaks, settings.active_hours_start, settings.active_hours_end, dayKey]);
  async function handleCheckin(day, answer) {
    try {
      const row = await saveCheckin(day, answer);
      setCheckins((list) => [...list.filter((c) => c.day !== row.day), row]);
      return true;
    } catch {
      toast({ title: "Couldn't save that", body: "Try again in a moment.", tone: "danger" });
      return false;
    }
  }

  return { whys, checkins, handleCheckin };
}
