import { useMemo, useState } from "react";
import { formatDuration, formatHour, formatHourRange } from "../format.js";
import { pickInsightLead, qualityByWindow } from "../insightLead.js";
import InsightLead from "./InsightLead.jsx";
import Fold from "./Fold.jsx";
import ShareWeek from "./ShareWeek.jsx";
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

const dayName = (d) => new Date(2023, 0, 1 + d.day).toLocaleDateString(undefined, { weekday: "long" }) + "s"; // 1 Jan 2023 was a Sunday

// The small pictures on the closed groups.
function HoursPicture({ hourly, peak }) {
  const max = Math.max(...hourly.map((h) => h.seconds), 1);
  const inPeak = (h) => !!peak && (peak.endHour > peak.startHour ? h >= peak.startHour && h < peak.endHour : h >= peak.startHour || h < peak.endHour);
  return (
    <svg viewBox="0 0 72 36">
      {hourly.map((h) => {
        const len = h.seconds > 0 ? 4 + (h.seconds / max) * 30 : 2;
        return <rect key={h.hour} x={h.hour * 3} y={36 - len} width="2" height={len} rx="1" className={inPeak(h.hour) ? "is-hot" : ""} />;
      })}
    </svg>
  );
}

function TagsPicture({ byTag }) {
  const total = byTag.reduce((sum, t) => sum + t.seconds, 0) || 1;
  let x = 0;
  return (
    <svg viewBox="0 0 72 36">
      {byTag.map((t) => {
        const w = (t.seconds / total) * 72;
        const at = x;
        x += w;
        return <rect key={t.tagId || "none"} x={at} y="10" width={Math.max(0.5, w - 1.5)} height="16" rx="3" style={{ fill: t.color }} />;
      })}
    </svg>
  );
}

function WeeksPicture({ weeks }) {
  const last = weeks.slice(-8);
  const max = Math.max(...last.map((w) => w.seconds), 1);
  return (
    <svg viewBox="0 0 72 36">
      {last.map((w, i) => {
        const len = 2 + (w.seconds / max) * 32;
        return <rect key={i} x={i * 9} y={36 - len} width="7" height={len} rx="2" className={i === last.length - 1 ? "is-hot" : ""} />;
      })}
    </svg>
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
  deadlines = [],
  lengthInUse = null,
  onNavigate,
  reminders = [],
  onReminderCreated,
  weekMap = null,
}) {
  const [period, setPeriod] = useState("week");
  // Which groups are open. All closed at first: the screen opens on the
  // week, one finding and three one-line answers.
  const [open, setOpen] = useState({});
  const toggle = (k) => setOpen((o) => ({ ...o, [k]: !o[k] }));
  const peak = learned ? learned.peakWindow : profile?.peakWindow || null;
  const sweetSpot = learned ? learned.sweetSpot : profile?.sweetSpot || null;
  // Today's learned length already sets new sessions, and can rightly differ
  // from the long-run sweet spot, so don't argue with it here.
  const spot = learned?.lengthToday ? null : sweetSpot;
  const lead = useMemo(
    () => pickInsightLead({ history, deadlines, peakWindow: peak, sweetSpot: spot, lengthInUse }),
    [history, deadlines, peak, spot, lengthInUse]
  );
  const windowQuality = useMemo(() => qualityByWindow(history, peak), [history, peak]);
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
        <div className="fd-insights-hero__label">logged this {periodWord} so far, {formatDuration(summary.allTimeSeconds)} all time</div>
        <DeltaPill deltaPct={review.deltaPct} previousSeconds={previousSeconds} periodWord={periodWord} />
        {period === "week" && weeklyReview.totalSeconds > 0 && <ShareWeek history={history} streakDays={summary.streakDays} />}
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

      <InsightLead key={lead?.kind} lead={lead} onNavigate={onNavigate} reminders={reminders} onReminderCreated={onReminderCreated} />

      <div className="fd-folds">
        <Fold
          title="When"
          summary={
            peak
              ? `${peak.best ? "Best" : "Mostly"} ${formatHourRange(peak.startHour, peak.endHour)}, busiest on ${dayName(summary.bestWeekday)}`
              : summary.bestHour.seconds > 0
                ? `Mostly around ${formatHour(summary.bestHour.hour)}`
                : "Your hours and days"
          }
          picture={<HoursPicture hourly={summary.hourly} peak={peak} />}
          open={!!open.when}
          onToggle={() => toggle("when")}
        >
          <CalendarHeatmap daily={summary.daily} streakDays={summary.streakDays} history={history} weekMap={weekMap} />
          <HourDial hourly={summary.hourly} bestHour={summary.bestHour} peak={peak} quality={windowQuality} />
          <WeekdayBreakdown weekday={summary.weekday} bestWeekday={summary.bestWeekday} history={history} />
          <ComparativeInsightsCard insights={summary.comparativeInsights} />
        </Fold>

        <Fold
          title="What"
          summary={summary.byTag.length ? `Mostly ${summary.byTag.slice(0, 2).map((t) => t.name).join(" and ")}` : "Your tags, deadlines and estimates"}
          picture={<TagsPicture byTag={summary.byTag} />}
          open={!!open.what}
          onToggle={() => toggle("what")}
        >
          <TagBreakdown byTag={summary.byTag} mostSustainedTag={summary.mostSustainedTag} />
          <RiskDigestCard digest={riskDigest} />
          <WeeklyReviewCard review={weeklyReview} upcomingOnly />
          <DeadlineTrackRecordCard trackRecord={deadlineTrackRecord} />
          <EstimateAccuracyCard stats={tagEstimateStats} tags={allTags} />
        </Fold>

        <Fold
          title="How well"
          summary={
            [
              summary.quality.ratedCount >= MIN_RATED ? `${Math.round(summary.quality.focusRatePct)}% focused` : null,
              summary.consistency ? `steadiness ${summary.consistency.score}` : null,
            ]
              .filter(Boolean)
              .join(", ") || "Focus, steadiness and records"
          }
          picture={<WeeksPicture weeks={summary.weeklyTotals} />}
          open={!!open.how}
          onToggle={() => toggle("how")}
        >
          <FocusQualityCard quality={summary.quality} window={windowQuality ? { ...windowQuality, peak } : null} />
          <ConsistencyCard consistency={summary.consistency} />
          <TrendChart
            weeklyTotals={summary.weeklyTotals}
            monthlyTotals={summary.monthlyTotals}
            weekOverWeek={summary.weekOverWeek}
            history={history}
          />
          <MilestonesCard milestones={summary.milestones} />
        </Fold>
      </div>
        </>
      )}
    </div>
  );
}
