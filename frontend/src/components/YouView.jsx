import { cloneElement } from "react";
import { motion } from "framer-motion";
import { spring, haptic } from "../motion.js";
import { formatDuration, formatHour, formatHourRange, ordinal } from "../format.js";
import { WEEKDAYS, rhythmShiftText } from "../profile.js";
import { isCorrected, signatureFor, describeRankingShift, knowsNoBetter } from "../learning.js";
import { describeTrackRecord } from "../trackRecord.js";
import TrackRecord from "./TrackRecord.jsx";
import { clockText } from "../oddsText.js";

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

// "That's not right": tells the app a finding is wrong (backend
// routes/learning.js). The finding is set aside and stops steering
// anything it steered, and the app looks again with fresher data later.
function CorrectButton({ onCorrect }) {
  if (!onCorrect) return null;
  return (
    <button type="button" className="fd-you__correct" onClick={onCorrect}>
      That&apos;s not right
    </button>
  );
}

function Note({ statement, evidence, confidence, children, index, onCorrect }) {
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
        <CorrectButton onCorrect={onCorrect} />
      </div>
    </motion.article>
  );
}

const h = (hours) => formatDuration(Math.max(0, hours) * 3600);
// "45m" / "2.3h": fits seven columns on a phone.
const compactHours = (hours) => (hours < 1 ? `${Math.round(hours * 60)}m` : `${hours.toFixed(1).replace(/\.0$/, "")}h`);
const pct = (x) => `${Math.round(x * 100)}%`;
const window2 = (p) => formatHourRange(p.startHour, p.endHour);

// Plain names for Next up's factors, for "how I rank for you".
const FACTOR_LABEL = {
  urgency: "deadlines",
  staleness: "tasks that have been waiting",
  categoryBalance: "tags you've neglected",
  effortFit: "tasks that fit their usual time",
  energyFit: "the kind of work you usually do at that hour",
  predictedQuality: "when your focus tends to be good",
  peakFit: "your peak hours",
};

// A fitted model's confidence (0..1) as the page's three-dot scale.
function modelConfidence(c) {
  return c >= 0.65 ? "high" : c >= 0.35 ? "medium" : "low";
}

const CORRECTED_LABEL = {
  peakWindow: "your peak hours",
  sweetSpot: "your best session length",
  weekday: "your usual hours by weekday",
  estimates: "how your estimates run",
  followThrough: "your follow-through",
  rhythmShift: "a change in your rhythm",
  lengthToday: "today's session length",
  planLoad: "how many blocks you finish",
  planLate: "when your plans stop happening",
  stopPoint: "when your focus dips",
  distractions: "what pulls you away",
  dayStart: "early days holding more focus",
  checkins: "what sleep and energy do",
  meetings: "what meetings do",
  device: "phone or computer",
  greatPart: "when your great sessions come",
  pullApps: "which app pulls you away",
  missReason: "why sessions are missed",
};

export default function YouView({ profile, userName, learned = null }) {
  if (!profile) return null;
  const { weekday, sweetSpot, peakWindow, estimates, followThrough, warnings, forecast, changes, weeklyNote, rhythmShift } = profile;
  const notes = [];
  const corrections = learned?.corrections || null;
  // Findings set aside by "That's not right", listed at the bottom with Undo.
  const correctedKeys = [];
  // True if this finding should show; records it as corrected otherwise.
  const shows = (key, value) => {
    if (!value) return false;
    if (isCorrected(corrections, key, signatureFor[key](value))) {
      correctedKeys.push(key);
      return false;
    }
    return true;
  };
  const correct = (key, value) =>
    learned?.onCorrect
      ? () => {
          haptic("light");
          learned.onCorrect(key, signatureFor[key](value));
        }
      : undefined;

  // ---- What the app is picking up: things learned from reactions and
  // from the fitted models, as opposed to the summaries below. ----
  const learning = [];
  if (rhythmShift && !rhythmShift.ignored && shows("rhythmShift", rhythmShift)) {
    learning.push(
      <Note
        key="shift"
        statement={<>{rhythmShiftText(rhythmShift)}.</>}
        evidence={`Compared ${rhythmShift.activeDaysAfter} active days since then with the weeks before.${
          rhythmShift.kind === "time" && peakWindow?.sinceShift ? " Your peak hours are now learned from the new pattern only." : ""
        }`}
        confidence={rhythmShift.confidence}
        onCorrect={correct("rhythmShift", rhythmShift)}
      />
    );
  } else if (rhythmShift?.ignored) {
    correctedKeys.push("rhythmShift");
  }

  const { check: dayCheck = null, start: dayStart = null } = learned?.dayInsight || {};
  if (dayCheck) {
    learning.push(
      <Note
        key="day-check"
        statement={
          <>
            My range for your day held on <em>{dayCheck.inRange} of the last {dayCheck.n}</em> days.
          </>
        }
        evidence={`Those days replayed as they stood at ${clockText(16 * 60)}, knowing only the days before them. The range is meant to hold about 6 times in 10.${
          dayCheck.goal ? ` On reaching your goal I'd have been right ${dayCheck.right} times; guessing the same every day, ${dayCheck.usualRight}.` : ""
        }`}
      />
    );
  }
  if (dayStart && shows("dayStart", dayStart)) {
    learning.push(
      <Note
        key="day-start"
        statement={
          <>
            Days you start before <em>{formatHour(dayStart.hour)}</em> hold more focus.
          </>
        }
        evidence={`About ${formatDuration(Math.round(dayStart.early / 5) * 300)} against ${formatDuration(Math.round(dayStart.late / 5) * 300)} on later starts, from ${dayStart.days} days. It shows they go together, not that starting early causes it.`}
        confidence={dayStart.t >= 4 ? "high" : dayStart.t >= 3 ? "medium" : "low"}
        onCorrect={correct("dayStart", dayStart)}
      />
    );
  }

  const lengthToday = learned?.lengthToday || null;
  if (lengthToday) {
    learning.push(
      <Note
        key="length-today"
        statement={
          lengthToday.shortDay ? (
            <>
              Right now, <em>short sessions</em> are landing best.
            </>
          ) : (
            <>
              Today looks like a <em>{lengthToday.minutes}-minute</em> day.
            </>
          )
        }
        evidence={`You finish about ${pct(lengthToday.probability)} of ${lengthToday.minutes}-minute sessions at this time of day, after the day you've had so far. New sessions start at this length.`}
        confidence={modelConfidence(lengthToday.confidence)}
        onCorrect={correct("lengthToday", lengthToday)}
      />
    );
  }

  const habits = learned?.planHabits || null;
  if (habits?.load && shows("planLoad", habits.load)) {
    const l = habits.load;
    learning.push(
      <Note
        key="plan-load"
        statement={
          <>
            You finish about <em>{l.kept < 1 ? "one block" : `${l.kept.toFixed(1).replace(/\.0$/, "")} blocks`}</em> a day, not {Math.round(l.planned)}.
          </>
        }
        evidence={`From ${l.days} planned days in the last four weeks. Your day plan now stops at ${l.max}, so finishing it is realistic.`}
        confidence={l.days >= 14 ? "high" : l.days >= 9 ? "medium" : "low"}
        onCorrect={correct("planLoad", l)}
      />
    );
  }
  if (habits?.late && shows("planLate", habits.late)) {
    const l = habits.late;
    learning.push(
      <Note
        key="plan-late"
        statement={
          <>
            Plans after <em>{formatHour(l.hour)}</em> rarely happen.
          </>
        }
        evidence={`${l.kept} of ${l.planned} blocks planned from then on got done. Your day plan now ends there.`}
        confidence={l.planned >= 12 ? "high" : l.planned >= 8 ? "medium" : "low"}
        onCorrect={correct("planLate", l)}
      />
    );
  }

  const stop = learned?.limits?.stop || null;
  if (stop && shows("stopPoint", stop)) {
    learning.push(
      <Note
        key="stop"
        statement={
          <>
            Your focus dips after the <em>{ordinal(stop.after)} session</em> of a day.
          </>
        }
        evidence={`${Math.round(stop.beforePct)}% feel focused up to then, ${Math.round(stop.afterPct)}% after, from ${stop.rated} rated sessions. Your day plan now stops there.`}
        confidence={stop.rated >= 60 ? "high" : stop.rated >= 30 ? "medium" : "low"}
        onCorrect={correct("stopPoint", stop)}
      />
    );
  }

  const away = learned?.limits?.away || null;
  if (away && shows("distractions", away)) {
    const { tag, minute } = away;
    const often = tag && `It happened in ${pct(tag.share)} of ${tag.name} sessions, ${pct(tag.otherShare)} of the rest.`;
    learning.push(
      <Note
        key="away"
        statement={
          minute ? (
            <>
              You usually get pulled away around <em>minute {minute.at}</em>.
            </>
          ) : (
            <>
              <em>{tag.name}</em> is where you get pulled away most.
            </>
          )
        }
        evidence={[
          often,
          minute?.suggest ? `A ${minute.suggest}-minute session would end before it.` : null,
          `From ${away.sessions} sessions where the app had to bring you back.`,
        ]
          .filter(Boolean)
          .join(" ")}
        confidence={away.sessions >= 20 ? "high" : away.sessions >= 10 ? "medium" : "low"}
        onCorrect={correct("distractions", away)}
      />
    );
  }

  const ranking = describeRankingShift(learned?.nextup);
  if (ranking && (ranking.more.length || ranking.less.length)) {
    const more = ranking.more.slice(0, 2).map((r) => FACTOR_LABEL[r.key]);
    const less = ranking.less.slice(0, 2).map((r) => FACTOR_LABEL[r.key]);
    learning.push(
      <Note
        key="ranking"
        statement={
          more.length && less.length ? (
            <>
              When you pick what&apos;s next, you go for <em>{more.join(" and ")}</em> over <em>{less.join(" or ")}</em>.
            </>
          ) : more.length ? (
            <>
              When you pick what&apos;s next, you lean toward <em>{more.join(" and ")}</em>.
            </>
          ) : (
            <>
              When you pick what&apos;s next, <em>{less.join(" and ")}</em> matter less to you than the defaults assumed.
            </>
          )
        }
        evidence={`Learned from ${ranking.picks} picks and ${ranking.skips} skips in Next up, which now ranks your tasks this way.`}
        confidence={ranking.reactions >= 25 ? "high" : ranking.reactions >= 12 ? "medium" : "low"}
      />
    );
  }

  const qm = learned?.qualityModel || null;
  const record = describeTrackRecord({ score: learned?.predictionScore, focusModel: qm, finishModel: learned?.completionModel });
  if (record) {
    // First: how far to trust everything below it.
    learning.unshift(
      <Note
        key="record"
        statement={
          record.live ? (
            <>
              I called <em>{record.right} of your last {record.n}</em> sessions right.
            </>
          ) : (
            <>
              Tested on {record.n} past sessions, I&apos;d have called <em>{record.right} right</em>.
            </>
          )
        }
        evidence={record.evidence}
      >
        <TrackRecord record={record} />
      </Note>
    );
  } else if (qm) {
    const parts = [];
    if (qm.ratings) parts.push(`${qm.ratings} focus rating${qm.ratings === 1 ? "" : "s"}`);
    if (qm.implicit) parts.push(`${qm.implicit} timer session${qm.implicit === 1 ? "" : "s"} you finished or stopped early`);
    learning.push(
      <Note
        key="model"
        statement={
          knowsNoBetter(qm) ? (
            <>
              I can&apos;t tell yet <em>when your sessions go well</em>.
            </>
          ) : qm.confidence >= 0.65 ? (
            <>
              I know <em>when your sessions go well</em>, and Next up leans on it.
            </>
          ) : (
            <>
              I&apos;m still learning <em>when your sessions go well</em>.
            </>
          )
        }
        evidence={`From ${parts.join(" and ") || "your sessions"}, recent ones counting most. It updates a few seconds after every session.`}
        confidence={modelConfidence(qm.confidence)}
      />
    );
  }

  // ---- What goes with good and bad days (whys.js) ----
  const w = learned?.whys || {};
  const why = (key, value, statement, evidence) => {
    if (shows(key, value)) learning.push(<Note key={key} onCorrect={correct(key, value)} statement={statement(value)} evidence={evidence(value)} />);
  };
  const t = (m) => formatDuration(m * 60);
  const STATE = { sleep: ["a bad night", "an OK night", "a good night"], energy: ["low-energy mornings", "OK mornings", "high-energy mornings"] };
  why(
    "checkins",
    w.checkins,
    (c) => (
      <>
        You get the most done {c.what === "sleep" ? "after" : "on"} <em>{STATE[c.what][c.best.key - 1]}</em>.
      </>
    ),
    (c) => `About ${t(c.best.minutes)} a day, against ${t(c.worst.minutes)} ${c.what === "sleep" ? "after" : "on"} ${STATE[c.what][c.worst.key - 1]} · ${c.best.n + c.worst.n} days`
  );
  why(
    "meetings",
    w.meetings,
    (m) => (
      <>
        You focus {m.best.key === "light" ? "less" : "more"} on days with <em>2 hours of meetings or more</em>.
      </>
    ),
    (m) => {
      const [heavy, light] = m.best.key === "heavy" ? [m.best, m.worst] : [m.worst, m.best];
      return `About ${t(heavy.minutes)} on those days, ${t(light.minutes)} on the others · ${heavy.n} and ${light.n} weekdays in 8 weeks`;
    }
  );
  why(
    "missReason",
    w.missReason,
    (x) => (
      <>
        When you miss a session, it&apos;s mostly because <em>{x.text}</em>.
      </>
    ),
    (x) => `${x.count} of ${x.n} times. ${x.tip}`
  );
  why(
    "greatPart",
    w.greatPart,
    (g) => (
      <>
        Your great sessions come mostly <em>{g.part.key === "night" ? "at night" : `in the ${g.part.name}`}</em>.
      </>
    ),
    (g) => `${g.great} of ${g.n} rated Great then, ${g.others.great} of ${g.others.n} at other times`
  );
  why(
    "device",
    w.device,
    (d) => (
      <>
        Sessions started on your <em>{d.best.key}</em> go better.
      </>
    ),
    (d) => {
      const say = (x) => `${x.key}: ${x.focused} of ${x.n} focused${x.great ? `, ${x.great} great` : ""}`;
      return `By your ratings. ${say(d.best)[0].toUpperCase()}${say(d.best).slice(1)} · ${say(d.worst)}`;
    }
  );
  why(
    "pullApps",
    w.pullApps,
    (a) => (
      <>
        <em>{a.app}</em> pulls you away the most.
      </>
    ),
    (a) => `${a.count} of ${a.n} times in the last 60 days`
  );
  if (w.waiting?.length) learning.push(<Note key="why-waiting" statement={<>I&apos;m still learning <em>why some days go better</em>.</>} evidence={w.waiting.join(" · ")} />);

  if (shows("peakWindow", peakWindow)) {
    notes.push(
      <Note
        key="peak"
        onCorrect={correct("peakWindow", peakWindow)}
        statement={
          peakWindow.best ? (
            <>
              You do your best work <em>{window2(peakWindow)}</em>.
            </>
          ) : (
            <>
              Most of your focus lands <em>{window2(peakWindow)}</em>.
            </>
          )
        }
        evidence={`${pct(peakWindow.share)} of your ${peakWindow.best ? "well-rated " : ""}focus time falls in those two hours · ${
          peakWindow.sinceShift ? "since your rhythm changed" : "last 90 days"
        }, ${peakWindow.sessions} sessions${
          peakWindow.inPct != null && !peakWindow.best
            ? ` · ${Math.round(peakWindow.inPct)}% of sessions started then feel focused, ${Math.round(peakWindow.outPct)}% at other times`
            : ""
        }`}
        confidence={peakWindow.confidence}
      />
    );
  }

  if (shows("sweetSpot", sweetSpot)) {
    notes.push(
      <Note
        onCorrect={correct("sweetSpot", sweetSpot)}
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

  if (shows("weekday", weekday)) {
    const max = Math.max(...weekday.hours, 0.01);
    // Monday-first, like the rest of the app.
    const order = [1, 2, 3, 4, 5, 6, 0];
    notes.push(
      <Note
        key="week"
        onCorrect={correct("weekday", weekday)}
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

  if (shows("estimates", estimates)) {
    const w = estimates.worst;
    notes.push(
      <Note
        key="est"
        onCorrect={correct("estimates", estimates)}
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

  if ((followThrough.planned || followThrough.deadlines) && shows("followThrough", followThrough)) {
    const parts = [];
    if (followThrough.planned) parts.push(`finish ${pct(followThrough.planned.rate)} of the sessions you set a length for`);
    if (followThrough.deadlines) parts.push(`meet ${pct(followThrough.deadlines.rate)} of your deadlines`);
    notes.push(
      <Note
        key="follow"
        onCorrect={correct("followThrough", followThrough)}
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

  const nothingYet = notes.length === 0 && learning.length === 0 && warnings.length === 0 && changes.length === 0;

  return (
    <div className="fd-you">
      <h1 className="fd-display">
        How you
        <br />
        <em>actually work.</em>
      </h1>
      <p className="fd-lede">
        {userName ? `${userName}, this` : "This"} is built from {profile.sessionCount} sessions
        {profile.ratedCount ? `, ${profile.ratedCount} of them rated` : ""}. It only says what your data backs up, keeps learning as
        you go, and the planner and suggestions use it. If something here is wrong, say so and it&apos;ll stop using it.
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

      {learning.length > 0 && (
        <>
          <h2 className="fd-section-title fd-section-title--spaced">
            <em>What</em> I&apos;m picking up
          </h2>
          <div className="fd-you__notes">{learning.map((n, i) => cloneElement(n, { index: i }))}</div>
        </>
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

      {correctedKeys.length > 0 && learned?.onUndoCorrection && (
        <div className="fd-card fd-you__corrected" aria-label="Things you corrected">
          <p>
            You said {correctedKeys.length === 1 ? "this wasn't" : "these weren't"} right, so the app has stopped using{" "}
            {correctedKeys.length === 1 ? "it" : "them"} and will look again with fresher data:
          </p>
          <ul>
            {[...new Set(correctedKeys)].map((k) => (
              <li key={k}>
                <span>{CORRECTED_LABEL[k] || k}</span>
                <button type="button" onClick={() => learned.onUndoCorrection(k)}>
                  Undo
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
