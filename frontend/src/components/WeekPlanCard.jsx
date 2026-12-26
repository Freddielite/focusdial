import { useMemo, useRef, useState } from "react";
import { formatDuration } from "../format.js";
import { haptic } from "../motion.js";
import { moveWork } from "../weekPlan.js";

// The next seven days as columns (weekPlan.js): what's left on deadlines and
// budgets, spread by how much you usually do each day. The outline is your
// usual day. Drag a block sideways to another day, or tap it and use the
// buttons (also the keyboard and screen-reader way).

const HEIGHT = 190;
const mins = (m) => formatDuration(m * 60);

// "1h of Payments refactor and 12h of budget time don't fit your usual days."
// Deadlines by name, budgets together: a list of every leftover said nothing.
function unplacedText(unplaced) {
  const parts = [];
  const deadlines = unplaced.filter((u) => u.key.startsWith("deadline:")).sort((a, b) => b.minutes - a.minutes);
  for (const u of deadlines.slice(0, 2)) parts.push(`${mins(u.minutes)} of ${u.title}`);
  const rest = deadlines.slice(2).reduce((a, u) => a + u.minutes, 0);
  if (rest) parts.push(`${mins(rest)} of other deadlines`);
  const budget = unplaced.filter((u) => u.key.startsWith("budget:")).reduce((a, u) => a + u.minutes, 0);
  if (budget) parts.push(`${mins(budget)} of budget time`);
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : parts[0];
  return `${list} won't fit your usual days.`;
}

export default function WeekPlanCard({ plan, hasPins, onMove, onReset }) {
  const [picked, setPicked] = useState(null); // { key, day }
  const [drag, setDrag] = useState(null); // { key, day, dx, over }
  const gridRef = useRef(null);
  const startRef = useRef(null);
  const scale = useMemo(() => Math.max(60, ...plan.days.map((d) => Math.max(d.total, d.capacity))), [plan]);
  if (!plan.days.some((d) => d.items.length) && plan.unplaced.length === 0) return null;

  const pickedDay = plan.days.findIndex((d) => d.key === picked?.day);
  const item = pickedDay >= 0 ? plan.days[pickedDay].items.find((i) => i.key === picked.key) : null;
  const lastFor = (key) => plan.sources.get(key)?.last ?? plan.days.length - 1;
  const active = drag || (item ? picked : null);

  function move(key, fromIdx, toIdx) {
    if (toIdx < 0 || toIdx > lastFor(key) || toIdx === fromIdx) return;
    haptic("light");
    onMove(moveWork(plan, key, plan.days[fromIdx].key, plan.days[toIdx].key));
    setPicked({ key, day: plan.days[toIdx].key });
  }
  function columnAt(x) {
    const cols = [...(gridRef.current?.children || [])];
    return cols.findIndex((c) => {
      const r = c.getBoundingClientRect();
      return x >= r.left - 3 && x <= r.right + 3;
    });
  }
  const handlers = (key, i) => ({
    onPointerDown: (e) => {
      if (e.button) return;
      startRef.current = { x: e.clientX, id: e.pointerId };
      e.currentTarget.setPointerCapture(e.pointerId);
    },
    onPointerMove: (e) => {
      const s = startRef.current;
      if (!s || s.id !== e.pointerId) return;
      const dx = e.clientX - s.x;
      if (!drag && Math.abs(dx) < 8) return;
      const over = columnAt(e.clientX);
      if (over !== drag?.over && over >= 0) haptic("tick");
      setDrag({ key, day: plan.days[i].key, dx, over: over >= 0 && over <= lastFor(key) ? over : null });
    },
    onPointerUp: () => {
      const d = drag;
      startRef.current = null;
      setDrag(null);
      if (!d) setPicked((p) => (p?.key === key && p.day === plan.days[i].key ? null : { key, day: plan.days[i].key }));
      else if (d.over != null) move(key, i, d.over);
    },
    onPointerCancel: () => {
      startRef.current = null;
      setDrag(null);
    },
    onKeyDown: (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        setPicked({ key, day: plan.days[i].key });
      } else if (e.key === "ArrowLeft") move(key, i, i - 1);
      else if (e.key === "ArrowRight") move(key, i, i + 1);
    },
  });
  const legend = [...plan.sources.values()].filter((s) => plan.days.some((d) => d.items.some((i) => i.key === s.key)));

  return (
    <section className="fd-dark-card fd-week" aria-label="The next seven days">
      <div className="fd-dark-card__head">
        <h2 className="fd-section-title fd-section-title--on-ink">
          <em>Next</em> seven days
        </h2>
        {hasPins && (
          <button type="button" className="fd-week__reset" onClick={onReset}>
            Undo my moves
          </button>
        )}
      </div>
      <div className="fd-week__grid" ref={gridRef}>
        {plan.days.map((d, i) => {
          const blocked = active && i > lastFor(active.key);
          return (
            <div key={d.key} className={`fd-week__col ${blocked ? "is-off" : ""} ${drag?.over === i ? "is-target" : ""}`}>
              <div className="fd-week__slot" style={{ height: HEIGHT }}>
                <div className="fd-week__stack" style={{ height: `${(d.total / scale) * 100}%` }}>
                  {d.items.map((it) => {
                    const dragging = drag?.key === it.key && drag.day === d.key;
                    return (
                      <div
                        key={it.key}
                        role="button"
                        tabIndex={0}
                        aria-label={`${it.title}, ${mins(it.minutes)} on ${d.date.toLocaleDateString(undefined, { weekday: "long" })}. Arrow keys move it.`}
                        className={`fd-week__item ${it.kind === "budget" ? "is-budget" : ""} ${item && picked.key === it.key && picked.day === d.key ? "is-on" : ""} ${dragging ? "is-dragging" : ""}`}
                        style={{ flexGrow: it.minutes, "--c": it.color || "var(--on-ink-dim)", transform: dragging ? `translateX(${drag.dx}px) scale(1.06)` : undefined }}
                        {...handlers(it.key, i)}
                      />
                    );
                  })}
                </div>
                <span className="fd-week__cap" style={{ height: `${(d.capacity / scale) * 100}%` }} />
              </div>
              <span className={`fd-week__total ${d.over ? "is-over" : ""}`}>{d.total ? (d.total < 60 ? `${d.total}m` : `${(d.total / 60).toFixed(1).replace(/\.0$/, "")}h`) : "–"}</span>
              <span className={`fd-week__day ${i === 0 ? "is-today" : ""}`}>{d.date.toLocaleDateString(undefined, { weekday: "short" }).slice(0, 2)}</span>
            </div>
          );
        })}
      </div>
      <div className="fd-dd__legend">
        {legend.map((s) => (
          <span key={s.key}>
            <i className={s.kind === "budget" ? "fd-week__key-budget" : ""} style={{ "--c": s.color || "var(--on-ink-dim)", background: s.kind === "budget" ? undefined : s.color || "var(--on-ink-dim)" }} />
            {s.title}
          </span>
        ))}
        <span><i className="fd-week__key-cap" />Your usual day</span>
      </div>
      <div className="fd-dd__row fd-week__row" aria-live="polite">
        {item ? (
          <>
            <span className="fd-dd__row-main">
              <strong>{item.title}</strong>
              <span>
                {mins(item.minutes)} on {plan.days[pickedDay].date.toLocaleDateString(undefined, { weekday: "long" })}
                {plan.days[pickedDay].over ? `, ${mins(Math.round(plan.days[pickedDay].total - plan.days[pickedDay].capacity))} over your usual` : ""}
              </span>
            </span>
            <span className="fd-week__steps">
              <button type="button" aria-label="A day earlier" onClick={() => move(item.key, pickedDay, pickedDay - 1)} disabled={pickedDay === 0}>←</button>
              <button type="button" aria-label="A day later" onClick={() => move(item.key, pickedDay, pickedDay + 1)} disabled={pickedDay >= lastFor(item.key)}>→</button>
            </span>
          </>
        ) : plan.unplaced.length ? (
          <span className="fd-dd__row-main">
            <span className="fd-dd__plan">
              {unplacedText(plan.unplaced)}
            </span>
          </span>
        ) : (
          <span className="fd-dd__row-main">
            <span className="fd-dd__plan">It all fits. Drag a block sideways to move it.</span>
          </span>
        )}
      </div>
    </section>
  );
}
