import { formatHourRange, windowName } from "../format.js";

function trendTone(deltaPct) {
  if (deltaPct == null) return "dim";
  if (deltaPct > 0) return "focus-green";
  if (deltaPct < 0) return "rust";
  return "dim";
}

// Surfaces the one thing the Focused/Neutral/Distracted rating on each
// session was actually collected for -- until this card existed, that
// rating fed nothing: it was captured on every session and never once
// aggregated or shown back. This is "how good were my sessions," a
// different question from every other Insights card, which all answer
// "how much" or "when," never "how well."
// `window`: { peak, inPct, outPct } from insightLead.js qualityByWindow.
export default function FocusQualityCard({ quality, window = null }) {
  // Same bar as the Focus rate tile (InsightsView): a rate from one or
  // two ratings is noise.
  const MIN_RATED = 3;
  const hasData = quality.ratedCount >= MIN_RATED;

  return (
    <div className="fd-panel fd-quality-panel">
      <div className="fd-panel__label">Focus quality</div>
      {!hasData ? (
        <div className="fd-empty">
          {quality.ratedCount > 0
            ? `${MIN_RATED - quality.ratedCount} more rated session${MIN_RATED - quality.ratedCount === 1 ? "" : "s"} and your focus rate appears here.`
            : "Rate a few sessions Focused / Neutral / Distracted (at the end of a session) to see your focus rate here."}
        </div>
      ) : (
        <>
          <div className="fd-quality-panel__headline">
            <span className="fd-quality-panel__rate">{Math.round(quality.focusRatePct)}%</span>
            <span className="fd-quality-panel__rate-label">of all-time rated sessions were Focused</span>
          </div>
          {quality.deltaPct != null && (
            <div className={`fd-quality-panel__trend fd-quality-panel__trend--${trendTone(quality.deltaPct)}`}>
              {quality.deltaPct > 0 ? "▲" : quality.deltaPct < 0 ? "▼" : "•"} {Math.abs(Math.round(quality.deltaPct))} pts
              vs. last week ({quality.lastWeekFocusRatePct != null ? `${Math.round(quality.lastWeekFocusRatePct)}%` : "n/a"})
            </div>
          )}
          {window && (
            <div className="fd-quality-panel__best-hour">
              In your {windowName(window.peak)}, <strong>{formatHourRange(window.peak.startHour, window.peak.endHour)}</strong>, {Math.round(window.inPct)}% are
              focused, vs {Math.round(window.outPct)}% at other times.
            </div>
          )}
          {quality.byDuration && Math.round(quality.byDuration.best.ratePct - quality.byDuration.worst.ratePct) >= 10 && (
            <div className="fd-quality-panel__best-hour">
              Your <strong>{quality.byDuration.best.label}</strong> sessions are focused{" "}
              {Math.round(quality.byDuration.best.ratePct)}% of the time, vs{" "}
              {Math.round(quality.byDuration.worst.ratePct)}% for your{" "}
              <strong>{quality.byDuration.worst.label}</strong> ones.
            </div>
          )}
          <div className="fd-quality-panel__coverage">
            {quality.ratedCount} of {quality.totalCount} sessions rated
          </div>
        </>
      )}
    </div>
  );
}
