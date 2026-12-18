import { cloneElement } from "react";
import { motion } from "framer-motion";
import { spring } from "../motion.js";
import { formatDuration } from "../format.js";
import { WEEKDAYS, hourLabel } from "../profile.js";

// The "You" page: the focus profile (profile.js) as a portrait rather
// than a dashboard. Plain statements in the display serif, each with the
// evidence behind it and how sure the app is. Only findings that clear
// their minimum-data gate appear; everything else waits until it can be
// said honestly.

const CONFIDENCE = {
  low: { label: "Early read", dots: 1 },
  medium: { label: "Fairly sure", dots: 2 },
  high: { label: "Confident", dots: 3 },
};

function Confidence({ level }) {
  const c = CONFIDENCE[level] || CONFIDENCE.low;
  return (
    <span className="fd-you__conf" title={`Confidence: ${c.label}`}>
      <span className="fd-you__dots" aria-hidden="true">
        {[1, 2, 3].map((i) => (
          <span key={i} className={i <= c.dots ? "fd-you__dot fd-you__dot--on" : "fd-you__dot"} />
        ))}
      </span>
      {c.label}
    </span>
  );
}

function Note({ statement, evidence, confidence, children, index }) {
  return (
    <motion.article
      className="fd-card fd-you__note"
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ ...spring.smooth, delay: Math.min(index, 6) * 0.04 }}
    >
      <h3 className="fd-you__statement">{statement}</h3>
      {children}
      <div className="fd-you__evidence">
        <span>{evidence}</span>
        {confidence && <Confidence level={confidence} />}
      </div>
    </motion.article>
  );
}

const h = (hours) => formatDuration(Math.max(0, hours) * 3600);
// "45m" / "2.3h": fits seven columns on a phone.
const compactHours = (hours) => (hours < 1 ? `${Math.round(hours * 60)}m` : `${hours.toFixed(1).replace(/\.0$/, "")}h`);
const pct = (x) => `${Math.round(x * 100)}%`;
const window2 = (p) => `${hourLabel(p.startHour)}–${hourLabel(p.endHour)}`;

export default function YouView({ profile, userName }) {
  if (!profile) return null;
  const { weekday, sweetSpot, peakWindow, estimates, followThrough, warnings, forecast, changes, weeklyNote } = profile;
  const notes = [];

  if (peakWindow) {
    notes.push(
      <Note
        key="peak"
        statement={
          peakWindow.basis === "ratings" ? (
            <>
              You do your best work <em>{window2(peakWindow)}</em>.
            </>
          ) : (
            <>
              Most of your focus lands <em>{window2(peakWindow)}</em>.
            </>
          )
        }
        evidence={`${pct(peakWindow.share)} of your ${peakWindow.basis === "ratings" ? "well-rated " : ""}focus time falls in those two hours · last 90 days, ${peakWindow.sessions} sessions`}
        confidence={peakWindow.confidence}
      />
    );
  }

  if (sweetSpot) {
    notes.push(
      <Note
        key="sweet"
        statement={
          sweetSpot.basis === "ratings" ? (
            <>
              Your focus holds for about <em>{sweetSpot.minutes} minutes</em>.
            </>
          ) : (
            <>
              Your sessions usually run about <em>{sweetSpot.minutes} minutes</em>.
            </>
          )
        }
        evidence={
          sweetSpot.basis === "ratings"
            ? `${pct(sweetSpot.focusedRate)} of sessions around that length feel focused${
                sweetSpot.dropsAfter && sweetSpot.longerRate != null ? `, ${pct(sweetSpot.longerRate)} past ${sweetSpot.dropsAfter} min` : ""
              } · ${sweetSpot.rated} rated sessions. New sessions start at this length.`
            : `From your last ${sweetSpot.sessions} timer sessions. Rate sessions at the end to learn where your focus actually holds.`
        }
        confidence={sweetSpot.confidence}
      />
    );
  }

  if (weekday) {
    const max = Math.max(...weekday.hours, 0.01);
    // Monday-first, like the rest of the app.
    const order = [1, 2, 3, 4, 5, 6, 0];
    notes.push(
      <Note
        key="week"
        statement={
          weekday.varied ? (
            <>
              <em>{WEEKDAYS[weekday.busiest.weekday]}s</em> are your big day; {WEEKDAYS[weekday.quietest.weekday]}s your lightest.
            </>
          ) : (
            <>
              Your days are fairly even: about <em>{h(weekday.avgHours)}</em> each.
            </>
          )
        }
        evidence={`Your usual hours for each weekday, from the last ${weekday.days} active days. Deadlines are planned around these.`}
        confidence={weekday.confidence}
      >
        <div className="fd-you__week" aria-label="Usual hours by weekday">
          {order.map((d) => (
            <div key={d} className="fd-you__week-day">
              <span className="fd-you__week-val">{compactHours(weekday.hours[d])}</span>
              <span className="fd-you__week-track">
                <motion.span
                  className={d === weekday.busiest.weekday ? "fd-you__week-bar fd-you__week-bar--top" : "fd-you__week-bar"}
                  initial={{ height: 0 }}
                  animate={{ height: `${Math.max(4, (weekday.hours[d] / max) * 100)}%` }}
                  transition={spring.fill}
                />
              </span>
              <span className="fd-you__week-label">{WEEKDAYS[d].slice(0, 1)}</span>
            </div>
          ))}
        </div>
      </Note>
    );
  }

  if (estimates) {
    const w = estimates.worst;
    notes.push(
      <Note
        key="est"
        statement={
          w ? (
            w.ratio > 1 ? (
              <>
                <em>{w.name}</em> takes about {Math.round((w.ratio - 1) * 100)}% longer than you estimate.
              </>
            ) : (
              <>
                <em>{w.name}</em> takes about {Math.round((1 - w.ratio) * 100)}% less time than you estimate.
              </>
            )
          ) : (
            <>Your time estimates are about right.</>
          )
        }
        evidence={`From ${estimates.n} finished tasks and deadlines with an estimate${
          w ? ". New deadlines on this tag will warn you" : ""
        }.`}
        confidence={estimates.confidence}
      />
    );
  }

  if (followThrough.planned || followThrough.deadlines) {
    const parts = [];
    if (followThrough.planned) parts.push(`finish ${pct(followThrough.planned.rate)} of the blocks you plan`);
    if (followThrough.deadlines) parts.push(`meet ${pct(followThrough.deadlines.rate)} of your deadlines`);
    notes.push(
      <Note
        key="follow"
        statement={<>You {parts.join(" and ")}.</>}
        evidence={[
          followThrough.planned && `${followThrough.planned.n} planned sessions in the last 60 days`,
          followThrough.deadlines && `${followThrough.deadlines.n} finished deadlines`,
        ]
          .filter(Boolean)
          .join(" · ")}
        confidence={(followThrough.planned?.n || 0) + (followThrough.deadlines?.n || 0) >= 20 ? "high" : "medium"}
      />
    );
  }

  if (forecast && forecast.weekEndHours > 0) {
    notes.push(
      <Note
        key="forecast"
        statement={
          <>
            At your usual pace, you&apos;ll end this week around <em>{h(forecast.weekEndHours)}</em>
            {forecast.milestone ? (
              <>
                , and pass {forecast.milestone.hours} hours on{" "}
                {forecast.milestone.date.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })}
              </>
            ) : null}
            .
          </>
        }
        evidence={`${h(forecast.weekSoFarHours)} so far this week, plus your usual hours for the days left.`}
        confidence={weekday ? weekday.confidence : "low"}
      />
    );
  }

  const nothingYet = notes.length === 0 && warnings.length === 0 && changes.length === 0;

  return (
    <div className="fd-you">
      <h1 className="fd-display">
        How you
        <br />
        <em>actually work.</em>
      </h1>
      <p className="fd-lede">
        {userName ? `${userName}, this` : "This"} is built from {profile.sessionCount} sessions
        {profile.ratedCount ? `, ${profile.ratedCount} of them rated` : ""}. It only says what your data backs up, and the planner
        and suggestions use it.
      </p>

      {nothingYet && (
        <div className="fd-card fd-you__empty">
          Keep logging. Your profile starts filling in after about two weeks of sessions, and gets sharper if you rate how focused
          each one felt.
        </div>
      )}

      {weeklyNote && (
        <section className="fd-card fd-you__letter" aria-label="This week's note">
          <span className="fd-eyebrow fd-you__letter-eyebrow">This week&apos;s note</span>
          <ul>
            {weeklyNote.findings.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
          {weeklyNote.suggestion && (
            <p className="fd-you__suggestion">
              <span>Try this:</span> {weeklyNote.suggestion}
            </p>
          )}
        </section>
      )}

      {warnings.length > 0 && (
        <section className="fd-you__warnings" aria-label="Worth a look">
          {warnings.map((w) => (
            <div key={w.key} className="fd-card fd-you__warning">
              <h3>{w.title}</h3>
              <p>{w.body}</p>
            </div>
          ))}
        </section>
      )}

      {notes.length > 0 && (
        <>
          <h2 className="fd-section-title fd-section-title--spaced">
            <em>Field</em> notes
          </h2>
          <div className="fd-you__notes">{notes.map((n, i) => cloneElement(n, { index: i }))}</div>
        </>
      )}

      {changes.length > 0 && (
        <>
          <h2 className="fd-section-title fd-section-title--spaced">
            <em>What</em> changed this month
          </h2>
          <div className="fd-card fd-you__changes">
            {changes.map((c) => (
              <div key={c.key} className="fd-you__change">
                <span className={`fd-you__arrow fd-you__arrow--${c.direction}`} aria-hidden="true">
                  {c.direction === "up" ? "▲" : "▼"}
                </span>
                <span>{c.text}</span>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
