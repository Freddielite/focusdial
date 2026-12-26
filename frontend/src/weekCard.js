// The weekly card: one image of the week's seven dials and totals, drawn on
// a canvas in the browser. Nothing is uploaded. Used by ShareWeek.jsx.

import { formatDuration } from "./format.js";
import { DAY_MIN, minuteOfDay, point } from "./dialGeometry.js";

export const CARD_W = 1080;
export const CARD_H = 1350;
const INK = "#16130f";
const INK2 = "#2e2923";
const CREAM = "#f2eee6";
const DIM = "#a39b8e";
const SERIF = '"Instrument Serif", Georgia, serif';
const SANS = 'Inter, "Segoe UI", system-ui, sans-serif';

const secondsOf = (s) => (new Date(s.ended_at) - new Date(s.started_at)) / 1000;

/** What goes on the card, from finished sessions. Monday to Sunday. Pure. */
export function weekCardData(history, now = new Date()) {
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7));
  const days = Array.from({ length: 7 }, (_, i) => ({
    date: new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i),
    seconds: 0,
    segments: [],
  }));
  const tags = new Map();
  let sessions = 0;
  for (const s of history) {
    if (!s.ended_at) continue;
    const a = new Date(s.started_at);
    const b = new Date(s.ended_at);
    let counted = false;
    for (const d of days) {
      const next = new Date(d.date.getFullYear(), d.date.getMonth(), d.date.getDate() + 1);
      const from = Math.max(a, d.date);
      const to = Math.min(b, next);
      if (to <= from) continue;
      counted = true;
      d.seconds += (to - from) / 1000;
      d.segments.push({ from: minuteOfDay(from, d.date), to: minuteOfDay(to, d.date), color: s.tag_color || DIM });
    }
    if (!counted) continue;
    sessions += 1;
    const key = s.tag_id || "none";
    const t = tags.get(key) || { name: s.tag_name || "No tag", color: s.tag_color || DIM, seconds: 0 };
    t.seconds += secondsOf(s);
    tags.set(key, t);
  }
  return {
    monday,
    sunday: days[6].date,
    days,
    sessions,
    total: days.reduce((a, d) => a + d.seconds, 0),
    activeDays: days.filter((d) => d.seconds > 0).length,
    tags: [...tags.values()].sort((x, y) => y.seconds - x.seconds),
  };
}

function ring(ctx, x, y, r, w, segments, today) {
  const angle = (m) => (m / DAY_MIN) * Math.PI * 2 - Math.PI / 2;
  ctx.lineWidth = w;
  ctx.strokeStyle = INK2;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.stroke();
  for (const s of segments) {
    ctx.strokeStyle = s.color;
    ctx.beginPath();
    ctx.arc(x, y, r, angle(s.from), angle(Math.max(s.to, s.from + 12)));
    ctx.stroke();
  }
  if (today) {
    ctx.fillStyle = CREAM;
    const [px, py] = point(0, r - w, 0);
    ctx.beginPath();
    ctx.arc(x + px, y + py, 4, 0, Math.PI * 2);
    ctx.fill();
  }
}

export async function drawWeekCard(canvas, data, { showTags = true, streakDays = 0, accent = "#ff5a1f" } = {}) {
  await Promise.all(
    [`400 120px ${SERIF}`, `italic 400 120px ${SERIF}`, `800 150px ${SANS}`, `600 30px ${SANS}`, `400 30px ${SANS}`].map((f) => document.fonts.load(f).catch(() => {}))
  );
  canvas.width = CARD_W;
  canvas.height = CARD_H;
  const ctx = canvas.getContext("2d");
  const text = (t, x, y, font, color, align = "left") => {
    ctx.font = font;
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.fillText(t, x, y);
    return ctx.measureText(t).width;
  };
  ctx.fillStyle = INK;
  ctx.fillRect(0, 0, CARD_W, CARD_H);
  const M = 84;
  const fmt = (d) => d.toLocaleDateString(undefined, { day: "numeric", month: "short" });
  text(`${fmt(data.monday)} – ${fmt(data.sunday)}`, M, 118, `600 30px ${SANS}`, DIM);
  text("My week,", M, 236, `400 124px ${SERIF}`, CREAM);
  text("in focus.", M, 346, `italic 400 124px ${SERIF}`, CREAM);
  text(formatDuration(data.total), M - 6, 528, `800 150px ${SANS}`, accent);
  const facts = [`${data.sessions} session${data.sessions === 1 ? "" : "s"}`, `${data.activeDays} day${data.activeDays === 1 ? "" : "s"}`];
  if (streakDays > 1) facts.push(`${streakDays}-day streak`);
  text(facts.join("   ·   "), M, 588, `600 32px ${SANS}`, CREAM);

  // Seven dials: four, then three.
  const cell = (CARD_W - M * 2) / 4;
  const todayKey = new Date().toDateString();
  data.days.forEach((d, i) => {
    const row = i < 4 ? 0 : 1;
    const x = M + cell * ((row ? i - 4 : i) + 0.5) + (row ? cell / 2 : 0);
    const y = 740 + row * 262;
    ring(ctx, x, y, 74, 22, d.segments, d.date.toDateString() === todayKey);
    text(d.date.toLocaleDateString(undefined, { weekday: "short" }), x, y + 128, `600 27px ${SANS}`, d.seconds ? CREAM : DIM, "center");
    text(d.seconds ? formatDuration(d.seconds) : "–", x, y + 10, `700 25px ${SANS}`, d.seconds ? CREAM : DIM, "center");
  });

  // Tags as one bar, named only if the person wants them named.
  const barY = 1184;
  const full = CARD_W - M * 2;
  const tagTotal = data.tags.reduce((a, t) => a + t.seconds, 0) || 1;
  let bx = M;
  for (const t of data.tags) {
    const w = (t.seconds / tagTotal) * full;
    ctx.fillStyle = t.color;
    ctx.fillRect(bx, barY, Math.max(2, w - 6), 26);
    bx += w;
  }
  if (showTags) {
    let lx = M;
    ctx.font = `600 27px ${SANS}`;
    for (const t of data.tags.slice(0, 4)) {
      const w = ctx.measureText(t.name).width + 60;
      if (lx + w > CARD_W - M) break;
      ctx.fillStyle = t.color;
      ctx.beginPath();
      ctx.arc(lx + 9, barY + 62, 9, 0, Math.PI * 2);
      ctx.fill();
      text(t.name, lx + 28, barY + 72, `600 27px ${SANS}`, CREAM);
      lx += w;
    }
  }
  text("FocusDial", CARD_W - M, 118, `600 30px ${SANS}`, DIM, "right");
  return canvas;
}
