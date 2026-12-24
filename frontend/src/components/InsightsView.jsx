import { useState } from "react";
import { formatDuration } from "../format.js";
import YouView from "./YouView.jsx";
import HourDial from "./HourDial.jsx";
import CalendarHeatmap from "./CalendarHeatmap.jsx";
import TagBreakdown from "./TagBreakdown.jsx";
import TrendChart from "./TrendChart.jsx";
import WeekdayBreakdown from "./WeekdayBreakdown.jsx";
import ComparativeInsightsCard from "./ComparativeInsightsCard.jsx";
import FocusQualityCard from "./FocusQualityCard.jsx";
import ConsistencyCard from "./ConsistencyCard.jsx";
import RiskDigestCard from "./RiskDigestCard.jsx";
import WeeklyReviewCard from "./WeeklyReviewCard.jsx";
import DeadlineTrackRecordCard from "./DeadlineTrackRecordCard.jsx";
import EstimateAccuracyCard from "./EstimateAccuracyCard.jsx";
import MilestonesCard from "./MilestonesCard.jsx";

function DeltaPill({ deltaPct, previousSeconds, periodWord }) {
  if (deltaPct == null) return null;
  const pct = Math.abs(Math.round(deltaPct * 100));
  if (pct === 0) {
    return (
      <span className="fd-delta-pill">
        Level with this point last {periodWord} ({formatDuration(previousSeconds)})
      </span>
    );
  }
  const up = deltaPct > 0;
  return (
    <span className={`fd-delta-pill ${up ? "fd-delta-pill--up" : "fd-delta-pill--down"}`}>
      <span aria-hidden="true">{up ? "▲" : "▼"}</span>
      {pct}% {up ? "ahead of" : "behind"} this point last {periodWord} ({formatDuration(previousSeconds)})
    </span>
  );
}

// A percentage from one or two ratings is noise ("0%" after a single
// Distracted), so rates wait for a few ratings first.
const MIN_RATED = 3;

function Tile({ tone, label, value, sub }) {
  return (
    <div className={`fd-tile fd-tile--${tone}`}>
      <div className="fd-tile__label">{label}</div>
      {/* Quantities ("0%", "2 days") use the number face; words
          ("Friday", "Deep Work") stay in the display serif. */}
      <div className={/\d/.test(String(value)) ? "fd-tile__value fd-tile__value--num" : "fd-tile__value"}>{value}</div>
      <div className="fd-tile__sub">{sub}</div>
    </div>
  );
}

export default function InsightsView({
  summary,
  riskDigest,
  weeklyReview,
  monthlyReview,
  deadlineTrackRecord,
  history,
  userName,
  tagEstimateStats,
  allTags,
  profile = null,
  learned = null,
}) {
  const [period, setPeriod] = useState("week");
  const review = period === "month" ? monthlyReview : weeklyReview;
  const previousSeconds = period === "month" ? monthlyReview.lastPeriodSeconds : weeklyReview.lastWeekSeconds;
  const periodWord = period === "month" ? "month" : "week";

  return (
    <div className="fd-view fd-view--insights">
      <div className="fd-screen-head">
        <span className="fd-eyebrow">
          {userName ? `${userName}'s` : "Your"} {period === "you" ? "profile" : period === "week" ? "weekly review" : "monthly review"}
        </span>
        <div className="fd-segmented" role="tablist" aria-label="Review period">
          {["week", "month", "you"].map((p) => (
            <button
              key={p}
              type="button"
              role="tab"
              aria-selected={period === p}
              className={`fd-segmented__btn ${period === p ? "fd-segmented__btn--on" : ""}`}
              onClick={() => setPeriod(p)}
            >
              {p === "week" ? "Week" : p === "month" ? "Month" : "You"}
            </button>
          ))}
        </div>
      </div>

      {period === "you" ? (
        <YouView profile={profile} userName={userName} learned={learned} />
      ) : (
        <>
      <section className="fd-insights-hero">
        <h1 className="fd-display">
          Your {periodWord},
          <br />
          <em>in focus.</em>
        </h1>
        <div className="fd-insights-hero__total">{formatDuration(review.totalSeconds)}</div>
        <div className="fd-insights-hero__label">logged this {periodWord} so far</div>
        <DeltaPill deltaPct={review.deltaPct} previousSeconds={previousSeconds} periodWord={periodWord} />
        {period === "week" && profile?.forecast?.weekEndHours > 0 && (
          <p className="fd-insights-hero__forecast">
            At your usual pace, about <strong>{formatDuration(profile.forecast.weekEndHours * 3600)}</strong> by Sunday.
          </p>
        )}
      </section>

      <div className="fd-tiles">
        <Tile
          tone="orange"
          label="Best day"
          value={review.bestDay ? review.bestDay.label : "Not yet"}
          sub={review.bestDay ? formatDuration(review.bestDay.seconds) : `no sessions this ${periodWord}`}
        />
        <Tile
          tone="yellow"
          label="Top tag"
          value={review.topTag ? review.topTag.name : "None yet"}
          sub={review.topTag ? `${formatDuration(review.topTag.seconds)} this ${periodWord}` : "tag a session to see this"}
        />
        <Tile
          tone="blue"
          label="Focus rate"
          value={review.qualityRatePct != null && review.qualityRatedCount >= MIN_RATED ? `${Math.round(review.qualityRatePct)}%` : "—"}
          sub={
            review.qualityRatePct != null && review.qualityRatedCount >= MIN_RATED
              ? `of ${review.qualityRatedCount} rated session${review.qualityRatedCount === 1 ? "" : "s"}`
              : `rate ${Math.max(1, MIN_RATED - (review.qualityRatedCount || 0))} more session${
                  MIN_RATED - (review.qualityRatedCount || 0) === 1 ? "" : "s"
                } to see this`
          }
        />
        <Tile
          tone="ink"
          label="Streak"
          value={`${summary.streakDays} day${summary.streakDays === 1 ? "" : "s"}`}
          sub={summary.streakDays > 0 ? "keep it going" : "log a session to start one"}
        />
      </div>

      <HourDial hourly={summary.hourly} bestHour={summary.bestHour} history={history} tags={allTags} streakDays={summary.streakDays} userName={userName} />
      <CalendarHeatmap daily={summary.daily} streakDays={summary.streakDays} history={history} />
      <TagBreakdown byTag={summary.byTag} mostSustainedTag={summary.mostSustainedTag} />

      <h2 className="fd-section-title fd-section-title--spaced">
        <em>More</em> patterns
      </h2>
      <div className="fd-main__insights">
        <WeeklyReviewCard review={weeklyReview} upcomingOnly />
        <RiskDigestCard digest={riskDigest} />
        <WeekdayBreakdown weekday={summary.weekday} bestWeekday={summary.bestWeekday} history={history} />
        <ComparativeInsightsCard insights={summary.comparativeInsights} />
        <FocusQualityCard quality={summary.quality} />
        <ConsistencyCard consistency={summary.consistency} />
        <DeadlineTrackRecordCard trackRecord={deadlineTrackRecord} />
        <EstimateAccuracyCard stats={tagEstimateStats} tags={allTags} />
        <MilestonesCard milestones={summary.milestones} />
      </div>
      <TrendChart
        weeklyTotals={summary.weeklyTotals}
        monthlyTotals={summary.monthlyTotals}
        weekOverWeek={summary.weekOverWeek}
        history={history}
      />
        </>
      )}
    </div>
  );
}
