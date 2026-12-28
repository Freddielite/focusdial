import { useEffect, useMemo } from "react";
import { API_BASE_URL } from "../api.js";
import { minuteOfDay } from "../dialGeometry.js";
import { localDayKey } from "../learning.js";
import { syncHomeWidget } from "../native.js";
import { effectivePlannedMinutes } from "../sessionPrefs.js";

export function useHomeWidget({ loaded, history, allTags, ranked, planFor, planInputs, todaySessions, runningSession, peak, defaultLength, todaySeconds, goalSeconds, dayKey }) {
  // The home-screen widget and Quick Settings tile (native.js): today's
  // total, what's next, and what a one-tap Start should use (the tag of
  // your last session, today's length). Sent only when it changes;
  // rounded to the minute so a running timer doesn't resend every second.
  const lastTagId = useMemo(() => {
    for (let i = history.length - 1; i >= 0; i--) if (history[i].tag_id) return history[i].tag_id;
    return null;
  }, [history]);
  const nextUpTitle = ranked[0]?.task?.title || null;
  const todayMinuteBucket = Math.floor(todaySeconds / 60) * 60;
  // The day dial widget: [from minute, to minute, colour, 1 if planned], as
  // a string so it's only resent when a block really moves.
  const widgetDial = useMemo(() => {
    const plan = planFor(ranked);
    const seg = (a, b, c, p) => [Math.round(minuteOfDay(a, planInputs.now)), Math.round(minuteOfDay(b, planInputs.now)), c || "#a39b8e", p];
    return JSON.stringify({
      segments: [
        ...plan.blocks.map((b) => seg(b.start, b.end, b.color, 1)),
        ...todaySessions
          .filter((s) => s.id !== runningSession?.id)
          .map((s) => seg(new Date(s.started_at).getTime(), new Date(s.ended_at).getTime(), s.tag_color, 0)),
      ],
      peak: peak ? [peak.startHour, peak.endHour] : null,
    });
  }, [planFor, planInputs, ranked, todaySessions, runningSession, peak]);
  useEffect(() => {
    if (!loaded) return;
    const tag = allTags.find((t) => t.id === lastTagId) || null;
    syncHomeWidget(
      {
        signedIn: true,
        tagId: tag?.id || null,
        tagName: tag?.name || null,
        plannedMinutes: defaultLength || effectivePlannedMinutes() || null,
        todaySeconds: todayMinuteBucket,
        dayKey: localDayKey(new Date()),
        nextUpTitle,
        goalSeconds: goalSeconds || 0,
        dial: widgetDial,
      },
      API_BASE_URL
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, lastTagId, allTags, defaultLength, todayMinuteBucket, nextUpTitle, dayKey, widgetDial, goalSeconds]);
}
