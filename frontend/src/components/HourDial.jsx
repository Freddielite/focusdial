import { formatDuration, formatHour, formatHourRange } from "../format.js";

// "Your best hours": a 24-hour clock face (midnight at the top, hours
// running clockwise) with one spoke per hour whose length is how much
// focus you've logged starting in that hour. The peak hour is drawn in
// orange and named in the middle. Hand-rolled SVG, no chart library.

const VIEW = 320;
const C = VIEW / 2;
const INNER_R = 50;
const MAX_LEN = 56;

function angleFor(hour) {
  return ((hour / 24) * 360 - 90) * (Math.PI / 180);
}

// `peak` is the shared best-hours window (profile.js computePeakWindow), the
// same one the day dial, You and Next up use. Without one yet, the single
// busiest hour stands in.
export default function HourDial({ hourly, bestHour, peak = null, quality = null }) {
  const maxSeconds = Math.max(...hourly.map((h) => h.seconds), 1);
  const hasData = bestHour.seconds > 0;
  const inPeak = (h) =>
    peak ? (peak.endHour > peak.startHour ? h >= peak.startHour && h < peak.endHour : h >= peak.startHour || h < peak.endHour) : h === bestHour.hour;
  const range = peak ? formatHourRange(peak.startHour, peak.endHour) : hasData ? formatHour(bestHour.hour) : "—";
  const [centerA, centerB] = peak ? [formatHour(peak.startHour), formatHour(peak.endHour)] : [range, null];

  return (
    <section className="fd-dark-card fd-dial-panel">
      <div className="fd-dark-card__head">
        <h2 className="fd-section-title fd-section-title--on-ink">
          <em>Your</em> {peak?.best ? "best hours" : "hours"}
        </h2>
        <span className="fd-dark-card__aside">all time</span>
      </div>
      <svg viewBox={`0 0 ${VIEW} ${VIEW}`} className="fd-dial" role="img" aria-label="Focus time by hour of day">
        {hourly.map((h) => {
          const a = angleFor(h.hour);
          const isBest = hasData && inPeak(h.hour);
          if (h.seconds === 0) {
            const r1 = INNER_R + 10;
            const r2 = INNER_R + 16;
            return (
              <line
                key={h.hour}
                x1={C + r1 * Math.cos(a)}
                y1={C + r1 * Math.sin(a)}
                x2={C + r2 * Math.cos(a)}
                y2={C + r2 * Math.sin(a)}
                className="fd-dial__tick"
              />
            );
          }
          const len = 10 + (h.seconds / maxSeconds) * MAX_LEN;
          const r1 = INNER_R + 8;
          const r2 = r1 + len;
          return (
            <line
              key={h.hour}
              x1={C + r1 * Math.cos(a)}
              y1={C + r1 * Math.sin(a)}
              x2={C + r2 * Math.cos(a)}
              y2={C + r2 * Math.sin(a)}
              className={isBest ? "fd-dial__spoke fd-dial__spoke--best" : "fd-dial__spoke"}
            >
              <title>
                {formatHour(h.hour)}: {formatDuration(h.seconds)}
              </title>
            </line>
          );
        })}
        {[0, 6, 12, 18].map((hour) => {
          const a = angleFor(hour);
          const r = C - 12;
          return (
            <text
              key={hour}
              x={C + r * Math.cos(a)}
              y={C + r * Math.sin(a)}
              className="fd-dial-label"
              textAnchor="middle"
              dominantBaseline="middle"
            >
              {formatHour(hour).replace(":00", "")}
            </text>
          );
        })}
        <text x={C} y={centerB ? C - 4 : C + 12} textAnchor="middle" className="fd-dial-center-value fd-dial-center-value--range">
          {centerB ? `${centerA}–` : centerA}
        </text>
        {centerB && (
          <text x={C} y={C + 26} textAnchor="middle" className="fd-dial-center-value fd-dial-center-value--range">
            {centerB}
          </text>
        )}
      </svg>
      <p className="fd-dark-card__caption">
        {!hasData
          ? "Log a few sessions to see when you focus best."
          : peak
            ? `${peak.best ? `${range} is your strongest stretch.` : `You focus most ${range}.`}${quality ? ` ${Math.round(quality.inPct)}% of sessions started then feel focused, against ${Math.round(quality.outPct)}% at other times.` : ""}`
            : `Most of your focus so far lands around ${range}.`}
      </p>
    </section>
  );
}
