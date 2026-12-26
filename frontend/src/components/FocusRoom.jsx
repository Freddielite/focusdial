import { useEffect, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion, useAnimationControls } from "framer-motion";
import { prefersReducedMotion, spring } from "../motion.js";
import { formatDuration, formatHour } from "../format.js";
import { SOUNDSCAPES } from "../focusAudio.js";
import RollingClock from "./RollingClock.jsx";
import { freezeScroll } from "../scrollLock.js";
import Collapse from "./Collapse.jsx";
import SessionImpact from "./SessionImpact.jsx";

// The full-screen "focus room" shown while a session runs, and the
// wrap-up step after Stop & save. Purely presentational: TimerPanel owns
// the session, the timers and every API call, and passes state and
// handlers in. Rendered through a portal to <body> so it covers the
// whole app (nav included) regardless of any transformed ancestor.

const TICKS = 60;
const VIEW = 400;
const C = VIEW / 2;
const OUTER_R = 192;
const INNER_R = 142;

function ChevronDown() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M6 9l6 6 6-6" />
    </svg>
  );
}

function PencilIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 20h7" />
      <path d="M15.5 4.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4 10.5-10.5Z" />
    </svg>
  );
}

function SoundIcon({ on }) {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M11 5 6 9H3v6h3l5 4V5Z" />
      {on ? (
        <>
          <path d="M15.5 8.5a5 5 0 0 1 0 7" />
          <path d="M18.5 5.5a9 9 0 0 1 0 13" />
        </>
      ) : (
        <path d="m22 9-6 6M16 9l6 6" />
      )}
    </svg>
  );
}

function StopGlyph() {
  return <span className="fd-room__stop-glyph" aria-hidden="true" />;
}

// 60 ticks around a circle, clockwise from 12 o'clock. Every 15th tick is
// longest and every 5th a little longer, like a watch bezel. Ticks up to
// `progress` (0..1) are lit. The newest lit tick is the "head": it's drawn
// brighter, and a small dot orbits just outside the ring at that spot, so
// the current position reads clearly without covering any tick.
function TickDial({ progress }) {
  const p = Math.min(1, Math.max(0, progress));
  // Every tick at or behind the current position is lit, so the dot
  // always sits right at the end of the lit run, never ahead of a gap.
  const lit = p > 0 ? Math.min(TICKS, Math.floor(p * TICKS) + 1) : 0;
  const dotAngle = (p * 360 - 90) * (Math.PI / 180);
  const DOT_R = OUTER_R + 13; // just outside the tick tips
  const head = lit - 1;
  return (
    <svg className="fd-room__dial-svg" viewBox={`0 0 ${VIEW} ${VIEW}`} aria-hidden="true">
      <circle cx={C} cy={C} r={INNER_R} fill="none" className="fd-room__dial-ring" />
      {Array.from({ length: TICKS }, (_, i) => {
        const len = i % 15 === 0 ? 38 : i % 5 === 0 ? 32 : 26;
        const a = (i * (360 / TICKS) - 90) * (Math.PI / 180);
        const r1 = OUTER_R - len;
        return (
          <line
            key={i}
            x1={C + r1 * Math.cos(a)}
            y1={C + r1 * Math.sin(a)}
            x2={C + OUTER_R * Math.cos(a)}
            y2={C + OUTER_R * Math.sin(a)}
            className={
              i === head ? "fd-room__tick fd-room__tick--lit fd-room__tick--head" : i < lit ? "fd-room__tick fd-room__tick--lit" : "fd-room__tick"
            }
          />
        );
      })}
      {progress > 0 && (
        <circle cx={C + DOT_R * Math.cos(dotAngle)} cy={C + DOT_R * Math.sin(dotAngle)} r="6" className="fd-room__dial-dot" />
      )}
    </svg>
  );
}

function ordinal(n) {
  const v = n % 100;
  if (v >= 11 && v <= 13) return `${n}th`;
  return `${n}${{ 1: "st", 2: "nd", 3: "rd" }[n % 10] || "th"}`;
}

function bigClock(totalSeconds) {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`;
}

const QUALITY_OPTIONS = [
  { value: "focused", label: "Focused" },
  { value: "neutral", label: "Neutral" },
  { value: "distracted", label: "Distracted" },
];

function NextMove({ move, breakMinutes, busy, onMove }) {
  const { next, pick, why } = move;
  const long = { go: next && `Save & start ${next.title}, ${next.minutes}m`, break: `Save & take a ${breakMinutes}-min break`, stop: "Save & stop here" };
  const short = { go: next && `Start ${next.title}, ${next.minutes}m`, break: `${breakMinutes}-min break`, stop: "Stop here" };
  return (
    <div className="fd-room__next" role="group" aria-label="What next?">
      <p>{why}</p>
      <button type="button" className="fd-room__primary" onClick={() => onMove(pick)} disabled={busy}>
        <span>{busy ? "Saving…" : long[pick]}</span>
      </button>
      <div className="fd-room__pair">
        {["go", "break", "stop"]
          .filter((m) => m !== pick && short[m])
          .map((m) => (
            <button key={m} type="button" onClick={() => onMove(m)} disabled={busy}>
              <span>{short[m]}</span>
            </button>
          ))}
      </div>
    </div>
  );
}

export default function FocusRoom({
  open,
  title,
  tag,
  estimateMinutes,
  targetMinutes = null,
  targetKind = null,
  timeUp = false,
  dndOn = false,
  onKeepGoing,
  sound = "off",
  onCycleSound,
  breakMinutes = 5,
  onDoneWithBreak,
  // The brain's "What next?" (nextMove.js): its pick is the big button.
  nextMove = null,
  onMove,
  startedAt,
  elapsed,
  beforeThisSeconds,
  sessionOrdinal,
  peakHour,
  peakLabel = "best hours",
  // wrap-up
  wrap,
  todayAfterSeconds,
  quality,
  onQuality,
  note,
  onNote,
  linkedTask,
  markTaskDone,
  onMarkTaskDone,
  // editing while running
  editing,
  onToggleEdit,
  tags,
  onRetag,
  retagBusy,
  // banners
  awayPrompt,
  onKeepAway,
  onTrimAway,
  runaway,
  error,
  busy,
  // actions
  onMinimize,
  onStop,
  onExtend = null,
  onPause = null,
  onDone,
  onBackToTimer,
}) {
  // Minimizing is a two-beat motion that follows the arrow: the chevron
  // dips down first (a quick "press" toward where the room is going),
  // then the whole room slides down off the screen (see the exit below).
  // The ref stops a double tap from firing onMinimize twice mid-animation.
  const chevron = useAnimationControls();
  const minimizingRef = useRef(false);
  useEffect(() => {
    if (open) {
      minimizingRef.current = false;
      chevron.set({ y: 0 });
    }
  }, [open, chevron]);
  async function minimize() {
    if (minimizingRef.current) return;
    minimizingRef.current = true;
    await chevron.start({ y: 10, transition: { duration: 0.15, ease: [0.4, 0, 1, 1] } });
    onMinimize();
  }

  // Escape minimizes (or backs out of the wrap-up), and the page under
  // the room shouldn't scroll while it's up.
  useEffect(() => {
    if (!open) return undefined;
    function onKey(e) {
      if (e.key !== "Escape") return;
      if (wrap) onBackToTimer();
      else minimize();
    }
    window.addEventListener("keydown", onKey);
    // Shared counter (scrollLock.js), not save-and-restore: restoring a
    // saved value once left the whole app unable to scroll.
    const release = freezeScroll();
    return () => {
      window.removeEventListener("keydown", onKey);
      release();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, wrap, onMinimize, onBackToTimer]);

  // The room's dial grows out of the day dial on Today, when that's on
  // screen: measured as the room opens, played once on the dial element
  // (a one-off, so it can't cause the per-second repaint described in
  // HANDOVER "Focus room flickered every second").
  const dialRef = useRef(null);
  const wasOpen = useRef(false);
  const fromDial = useRef(null);
  if (open && !wasOpen.current) {
    const r = prefersReducedMotion() ? null : document.querySelector("[data-day-dial]")?.getBoundingClientRect();
    fromDial.current = r && r.width > 0 && r.bottom > 80 && r.top < window.innerHeight - 80 ? r : null;
  }
  useLayoutEffect(() => {
    const opened = open && !wasOpen.current;
    wasOpen.current = open;
    const from = fromDial.current;
    const el = dialRef.current;
    if (!opened || !from || !el?.animate) return;
    const to = el.getBoundingClientRect();
    const size = Math.min(to.width, to.height);
    if (!size) return;
    const dx = from.left + from.width / 2 - (to.left + to.width / 2);
    const dy = from.top + from.height / 2 - (to.top + to.height / 2);
    el.animate(
      [{ transform: `translate(${dx}px, ${dy}px) scale(${from.width / size}) rotate(-40deg)` }, { transform: "none" }],
      { duration: 620, easing: "cubic-bezier(0.22, 1.15, 0.36, 1)" }
    );
  }, [open]);

  const targetSeconds = targetMinutes ? targetMinutes * 60 : null;
  const shown = wrap ? wrap.elapsed : elapsed;
  // With a planned length (or a task estimate) the ring fills toward it
  // and the big clock counts *down*; once past it, it shows the overtime.
  // Open-ended sessions count up, and the ring sweeps once an hour like
  // a minute hand.
  const progress = targetSeconds ? shown / targetSeconds : (shown % 3600) / 3600;
  const over = targetSeconds ? shown - targetSeconds : 0;
  const complete = !!targetSeconds && over >= 0;
  const startedText = new Date(startedAt).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  let clockValue;
  let caption;
  if (targetSeconds && targetKind === "plan") {
    clockValue = complete ? `+${bigClock(over)}` : bigClock(targetSeconds - shown);
    caption = complete ? `${formatDuration(targetSeconds)} done · ${bigClock(shown)} in all` : `left of ${formatDuration(targetSeconds)} · started ${startedText}`;
  } else if (targetSeconds) {
    clockValue = bigClock(shown);
    const leftMin = Math.round((targetSeconds - shown) / 60);
    caption =
      leftMin > 0
        ? `${leftMin} min left of your estimate`
        : leftMin === 0
          ? "Right on your estimate"
          : `${formatDuration(-leftMin * 60)} past your estimate`;
  } else {
    clockValue = bigClock(shown);
    caption = `Started at ${startedText}`;
  }

  const metaParts = [tag?.name || "No tag"];
  if (estimateMinutes && targetKind !== "estimate") metaParts.push(`${formatDuration(estimateMinutes * 60)} estimate`);
  const soundLabel = SOUNDSCAPES.find((x) => x.id === sound)?.label || "Sound off";

  const room = (
    <AnimatePresence>
      {open && (
        <motion.div
          // fd-room--running: the timer screen, which always fits the
          // screen exactly and never scrolls (App.css "One screen, no
          // scrolling"). The wrap-up screen and the edit panel may scroll.
          className={`fd-room ${complete && !wrap ? "fd-room--complete" : ""} ${wrap ? `fd-room--wrap ${wrap.impact?.length ? "fd-room--impact" : ""}` : "fd-room--running"} ${
            editing ? "fd-room--editing" : ""
          }`}
          role="dialog"
          aria-modal="true"
          aria-label="Focus room"
          // Opens like an app surface expanding up out of the Start
          // button: rises and scales up with a bounce, shrinks back down
          // on close.
          initial={fromDial.current ? { opacity: 0, y: 0, scale: 1 } : { opacity: 0, y: 60, scale: 0.9 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          // Closes by sliding straight down off the screen, the way the
          // chevron points - like a sheet being pulled down - instead of
          // fading in place. Ease-in so it starts gently and leaves fast.
          exit={{ y: "100%", transition: { duration: 0.38, ease: [0.55, 0, 0.75, 0.2] } }}
          transition={spring.bouncy}
        >
          {/* Living backdrop: slow drifting blobs of the accent colours
              that "breathe" and grow stronger as the session goes on
              (full strength at 50 minutes). Pure CSS transforms on
              gradient layers, so it stays on the compositor. */}
          <div
            className="fd-room__aura"
            aria-hidden="true"
            style={{ "--aura": Math.min(1, (wrap ? wrap.elapsed : elapsed) / (50 * 60)).toFixed(3) }}
          >
            <span className="fd-room__aura-blob fd-room__aura-blob--a" />
            <span className="fd-room__aura-blob fd-room__aura-blob--b" />
            <span className="fd-room__aura-blob fd-room__aura-blob--c" />
          </div>
          <div className="fd-room__inner">
            <div className="fd-room__top">
              <button
                type="button"
                className="fd-room__round-btn"
                onClick={wrap ? onBackToTimer : minimize}
                aria-label={wrap ? "Back to the timer" : "Minimize focus room"}
              >
                <motion.span className="fd-room__chevron" animate={chevron}>
                  <ChevronDown />
                </motion.span>
              </button>
              <button
                type="button"
                className={`fd-room__sound ${sound !== "off" ? "fd-room__sound--on" : ""}`}
                onClick={onCycleSound}
                aria-label={`Background sound: ${soundLabel}. Tap to change.`}
                disabled={!onCycleSound}
              >
                <SoundIcon on={sound !== "off"} />
                <span>{sound === "off" ? "Focus room" : soundLabel}</span>
              </button>
              <button
                type="button"
                className={`fd-room__round-btn ${editing ? "fd-room__round-btn--on" : ""}`}
                onClick={onToggleEdit}
                aria-label="Edit this session"
                aria-pressed={editing}
                disabled={!!wrap}
              >
                <PencilIcon />
              </button>
            </div>

            <h1 className="fd-room__title">{title}</h1>
            <div className="fd-room__meta">
              <span className="fd-tag-dot" style={{ background: tag?.color || "var(--on-ink-dim)" }} />
              {metaParts.join(" · ")}
            </div>
            {dndOn && !wrap && (
              <div className="fd-room__dnd">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                  <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z" />
                </svg>
                Do Not Disturb on
              </div>
            )}

            <AnimatePresence initial={false}>
              {editing && !wrap && (
                <Collapse
                  className="fd-room__edit"
                >
                  <div className="fd-room__edit-inner">
                    <div className="fd-room__edit-label">Tag</div>
                    <div className="fd-chip-row">
                      {tags.map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          className={`fd-chip ${tag?.id === t.id ? "fd-chip--on" : ""}`}
                          onClick={() => onRetag(tag?.id === t.id ? "" : t.id)}
                          disabled={retagBusy}
                        >
                          <span className="fd-tag-dot" style={{ background: t.color }} />
                          {t.name}
                        </button>
                      ))}
                    </div>
                    <div className="fd-room__edit-label">What you&rsquo;re working on</div>
                    <input
                      className="fd-room__input"
                      type="text"
                      placeholder="Add a note (optional)"
                      value={note}
                      onChange={(e) => onNote(e.target.value)}
                      maxLength={200}
                    />
                    {linkedTask && (
                      <label className="fd-room__check">
                        <input type="checkbox" checked={markTaskDone} onChange={(e) => onMarkTaskDone(e.target.checked)} />
                        Mark &ldquo;{linkedTask.title}&rdquo; done when I stop
                      </label>
                    )}
                  </div>
                </Collapse>
              )}
            </AnimatePresence>

            {!wrap ? (
              <>
                <div className="fd-room__dial" ref={dialRef}>
                  <TickDial progress={progress} />
                  <div className="fd-room__dial-center">
                    <div className="fd-room__clock"><RollingClock value={clockValue} /></div>
                    <div className="fd-room__caption">{caption}</div>
                  </div>
                </div>

                {/* Spare height goes here, above the bottom group, so the
                    notice, the stats and Stop & save sit together with the
                    same gap between each (App.css "bottom group"). */}
                <div className="fd-room__spacer" />

                <AnimatePresence>
                  {timeUp && (
                    <motion.div
                      className="fd-room__notice fd-room__notice--done"
                      initial={{ opacity: 0, y: 10, scale: 0.97 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: 6 }}
                      transition={spring.bouncy}
                      role="status"
                    >
                      <span>
                        <strong>{formatDuration(targetSeconds)} done.</strong> Nice block. Take a break, or keep going if
                        you&rsquo;re in the zone.
                      </span>
                      <div className="fd-room__notice-actions">
                        <button type="button" onClick={onStop}>
                          Wrap up
                        </button>
                        <button type="button" onClick={onKeepGoing}>
                          Keep going
                        </button>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>

                {awayPrompt && (
                  <div className="fd-room__notice">
                    <span>You were away for {formatDuration(awayPrompt.awayMs / 1000)}. Keep it in this session?</span>
                    <div className="fd-room__notice-actions">
                      <button type="button" onClick={onKeepAway}>Keep it</button>
                      <button type="button" onClick={onTrimAway}>Trim {formatDuration(awayPrompt.awayMs / 1000)}</button>
                    </div>
                  </div>
                )}
                {runaway && (
                  <div className="fd-room__notice">
                    This has been running for {Math.floor(elapsed / 3600)}h+. Still going, or did you forget to stop it?
                  </div>
                )}

                <div className="fd-room__stats">
                  <div className="fd-room__stat">
                    <span className="fd-room__stat-value">{formatDuration(Math.max(0, beforeThisSeconds))}</span>
                    <span className="fd-room__stat-label">before this</span>
                  </div>
                  <div className="fd-room__stat">
                    <span className="fd-room__stat-value">{ordinal(Math.max(1, sessionOrdinal))}</span>
                    <span className="fd-room__stat-label">session today</span>
                  </div>
                  <div className="fd-room__stat">
                    <span className="fd-room__stat-value">{peakHour != null ? formatHour(peakHour) : "—"}</span>
                    <span className="fd-room__stat-label">{peakLabel}</span>
                  </div>
                </div>

                {error && <div className="fd-room__error">{error}</div>}
                {(onExtend || onPause) && (
                  <div className="fd-room__pair">
                    <button type="button" onClick={onExtend} disabled={busy}>
                      +10 min
                    </button>
                    <button type="button" onClick={onPause} disabled={busy}>
                      Pause
                    </button>
                  </div>
                )}
                <button type="button" className="fd-room__primary fd-room__primary--group" onClick={onStop} disabled={busy}>
                  <StopGlyph />
                  Stop &amp; save
                </button>
              </>
            ) : (
              <>
                <div className="fd-room__wrap">
                  <motion.div
                    className="fd-room__saved"
                    initial={{ scale: 0.6, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    transition={spring.bouncy}
                  >
                    {formatDuration(wrap.elapsed)}
                  </motion.div>
                  <div className="fd-room__saved-caption">
                    {tag ? `saved to ${tag.name}` : "saved to your log"} · today is now {formatDuration(todayAfterSeconds)}
                  </div>

                  <SessionImpact rows={wrap.impact} color={tag?.color} />
                  {wrap.stopNote && <p className="fd-room__stop-note">{wrap.stopNote}</p>}

                  <h2 className="fd-room__question">
                    <em>How focused</em> were you?
                  </h2>
                  <div className="fd-room__rating">
                    {QUALITY_OPTIONS.map((o) => (
                      <button
                        key={o.value}
                        type="button"
                        className={`fd-room__rate ${quality === o.value ? "fd-room__rate--on" : ""}`}
                        onClick={() => onQuality(quality === o.value ? null : o.value)}
                        aria-pressed={quality === o.value}
                      >
                        {o.label}
                      </button>
                    ))}
                  </div>
                  <input
                    className="fd-room__input"
                    type="text"
                    placeholder="Add a note (optional)"
                    value={note}
                    onChange={(e) => onNote(e.target.value)}
                    maxLength={200}
                  />
                  {linkedTask && (
                    <label className="fd-room__check">
                      <input type="checkbox" checked={markTaskDone} onChange={(e) => onMarkTaskDone(e.target.checked)} />
                      Mark &ldquo;{linkedTask.title}&rdquo; done
                    </label>
                  )}
                </div>

                <div className="fd-room__spacer" />
                {error && <div className="fd-room__error">{error}</div>}
                {nextMove ? (
                  <NextMove move={nextMove} breakMinutes={breakMinutes} busy={busy} onMove={onMove} />
                ) : (
                  <>
                {onDoneWithBreak && (
                  <button
                    type="button"
                    className="fd-room__primary"
                    onClick={() => onDoneWithBreak(breakMinutes)}
                    disabled={busy}
                  >
                    {busy ? "Saving…" : `Save & take a ${breakMinutes}-min break`}
                  </button>
                )}
                <button
                  type="button"
                  className={onDoneWithBreak ? "fd-room__secondary" : "fd-room__primary"}
                  onClick={onDone}
                  disabled={busy}
                >
                  {busy && !onDoneWithBreak ? "Saving…" : onDoneWithBreak ? "Save, no break" : "Done"}
                </button>
                  </>
                )}
                <button type="button" className="fd-room__back" onClick={onBackToTimer} disabled={busy}>
                  Back to the timer
                </button>
              </>
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );

  return createPortal(room, document.body);
}
