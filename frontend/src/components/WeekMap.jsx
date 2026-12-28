import { formatDuration, formatHour } from "../format.js";
import { hoursOf, mainPart, mondayBack } from "../weekMap.js";

// One week close up, inside the Consistency card (CalendarHeatmap.jsx): the same
// Monday-to-Sunday columns as the month view, with the hours running down.
// weekMap.js works it all out; tapping a day opens the card's own day details.
const HEIGHT = 340;
const LETTERS = ["M", "T", "W", "T", "F", "S", "S"];
const MAX_BACK = 11; // the 12 weeks the card covers

const range = (monday) => {
  const last = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 6);
  const f = (d) => d.toLocaleDateString(undefined, { day: "numeric", month: "short" });
  return `${f(monday)} – ${f(last)}`;
};
const short = (seconds) => (seconds < 60 ? "" : seconds < 3600 ? `${Math.round(seconds / 60)}m` : `${Math.round(seconds / 360) / 10}h`);
const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export default function WeekMap({ map, back, onBack, now, onOpenDay, weak, avoiding, brainOn, onAvoid, onUndoAvoid, calendarFailed }) {
  const { days, from, to } = map;
  const y = (h) => ((Math.min(to, Math.max(from, h)) - from) / (to - from)) * HEIGHT;
  const box = (x) => ({ top: y(x.from), height: Math.max(5, y(x.to) - y(x.from) - 1) });
  const visible = (x) => x.to > from && x.from < to;
  const step = to - from > 14 ? 4 : 3;
  const hours = [];
  for (let h = Math.ceil(from / step) * step; h <= to; h += step) hours.push(h);
  const has = (k) => days.some((d) => d[k].some(visible));
  const main = mainPart(days);
  const nowHour = now.getHours() + now.getMinutes() / 60;

  return (
    <div className="fd-wmap">
      <div className="fd-wmap__nav">
        <button type="button" aria-label="Week before" onClick={() => onBack(back + 1)} disabled={back >= MAX_BACK}>
          ‹
        </button>
        <span aria-live="polite">{back === 0 ? "This week" : back === 1 ? "Last week" : range(mondayBack(now, back))}</span>
        <button type="button" aria-label="Week after" onClick={() => onBack(back - 1)} disabled={back === 0}>
          ›
        </button>
      </div>

      <div className="fd-wmap__grid">
        <div className="fd-wmap__hours" style={{ height: HEIGHT }} aria-hidden="true">
          {hours.map((h) => (
            <span key={h} style={{ top: y(h) }}>
              {formatHour(h % 24)}
            </span>
          ))}
        </div>
        {days.map((d, i) => {
          const name = d.date.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
          const pulled = d.focus.reduce((a, f) => a + f.pulled.length, 0);
          const label = [
            `${name}: ${formatDuration(d.seconds)} focused`,
            d.missed.length && `${count(d.missed.length, "planned session")} missed`,
            d.ahead.length && `${d.ahead.length} still planned`,
            d.busy.length && count(d.busy.length, "calendar event"),
            pulled && `pulled away ${count(pulled, "time")}`,
          ]
            .filter(Boolean)
            .join(", ");
          return (
            <button key={d.key} type="button" className={`fd-wmap__day${d.isToday ? " is-today" : ""}`} aria-label={label} onClick={(e) => onOpenDay(d, e.currentTarget)} disabled={d.future && d.busy.length === 0}>
              <span className="fd-wmap__letter">{LETTERS[i]}</span>
              <span className="fd-wmap__col" style={{ height: HEIGHT }}>
                {hours.map((h) => (
                  <i key={h} className="fd-wmap__line" style={{ top: y(h) }} />
                ))}
                {d.busy.filter(visible).map((x, k) => (
                  <i key={`b${k}`} className="fd-wmap__busy" style={box(x)} />
                ))}
                {d.missed.map((x) => (
                  <i key={`m${x.start}`} className="fd-wmap__missed" style={box(x)} />
                ))}
                {d.ahead.map((x) => (
                  <i key={`a${x.start}`} className="fd-wmap__ahead" style={box(x)} />
                ))}
                {d.focus.map((x) => (
                  <i key={x.id} className="fd-wmap__focus" style={{ ...box(x), background: x.color || "var(--accent-session)" }} />
                ))}
                {d.focus.flatMap((x) => x.pulled.map((h, k) => <i key={`${x.id}-${k}`} className="fd-wmap__pulled" style={{ top: y(h) }} />))}
                {d.isToday && nowHour >= from && nowHour <= to && <i className="fd-wmap__now" style={{ top: y(nowHour) }} />}
              </span>
              <span className="fd-wmap__sum">{short(d.seconds)}</span>
            </button>
          );
        })}
      </div>

      <div className="fd-wmap__legend">
        <span>
          <i className="fd-wmap__focus" /> Focus
        </span>
        {has("missed") && (
          <span>
            <i className="fd-wmap__missed" /> Planned, missed
          </span>
        )}
        {has("ahead") && (
          <span>
            <i className="fd-wmap__ahead" /> Still planned
          </span>
        )}
        {has("busy") && (
          <span>
            <i className="fd-wmap__busy" /> Calendar
          </span>
        )}
        {days.some((d) => d.focus.some((f) => f.pulled.length)) && (
          <span>
            <i className="fd-wmap__pulled" /> Pulled away
          </span>
        )}
      </div>
      {calendarFailed && <p className="fd-wmap__small">Couldn&apos;t load your calendar just now.</p>}

      {avoiding && brainOn ? (
        <div className="fd-wmap__say">
          <p>I&apos;m planning fewer {avoiding.name} sessions.</p>
          <button type="button" className="fd-text-link" onClick={onUndoAvoid}>
            Undo
          </button>
        </div>
      ) : weak ? (
        <div className="fd-wmap__say">
          <p>
            <strong>Planned {weak.worst.part.name} sessions rarely happen.</strong> In the last 4 weeks you did {weak.worst.done} of {weak.worst.n}. In the {weak.best.part.name} it was {weak.best.done} of {weak.best.n}.
          </p>
          {brainOn && (
            <button type="button" className="fd-btn fd-btn--start fd-btn--sm" onClick={() => onAvoid(hoursOf(weak.worst.part))}>
              Plan fewer {weak.worst.part.plural}
            </button>
          )}
        </div>
      ) : (
        main && (
          <p className="fd-wmap__say">
            Most of {back === 0 ? "this" : "that"} week&apos;s focus was in the {main.part.name}: {formatDuration(main.seconds)} of {formatDuration(main.total)}.
          </p>
        )
      )}
    </div>
  );
}
