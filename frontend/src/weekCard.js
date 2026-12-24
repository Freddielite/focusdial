// "My focus week": the last seven days boiled down to a dial and three
// numbers, drawn as a picture the person can share. weekStats and drawWeekCard
// are pure (drawWeekCard takes a canvas context, so it can be tested with a
// stand-in); renderWeekCardBlob and shareWeekCard use the browser.
import { formatDuration, formatHour } from "./format.js";

const MS_HOUR = 3600000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function weekStats(sessions, { now = new Date(), tags = [], streakDays = 0 } = {}) {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6).getTime();
  const end = now.getTime();
  const hours = new Array(24).fill(0);
  const days = new Set();
  const byTag = new Map();
  let total = 0;
  let count = 0;
  let longest = 0;
  for (const s of sessions) {
    const a = Math.max(start, new Date(s.started_at).getTime());
    const b = Math.min(end, s.ended_at ? new Date(s.ended_at).getTime() : end);
    if (!(b > a)) continue;
    count += 1;
    total += (b - a) / 1000;
    longest = Math.max(longest, (b - a) / 1000);
    days.add(new Date(a).toDateString());
    if (s.tag_id) byTag.set(s.tag_id, (byTag.get(s.tag_id) || 0) + (b - a) / 1000);
    // Split across the hours it covers.
    let t = a;
    while (t < b) {
      const hourStart = new Date(t);
      hourStart.setMinutes(0, 0, 0);
      const next = Math.min(b, hourStart.getTime() + MS_HOUR);
      hours[hourStart.getHours()] += (next - t) / 1000;
      t = next;
    }
  }
  const max = Math.max(...hours);
  const bestHour = max > 0 ? hours.indexOf(max) : null;
  let topTag = null;
  for (const [id, seconds] of byTag) {
    if (!topTag || seconds > topTag.seconds) topTag = { id, seconds, name: tags.find((t) => t.id === id)?.name || "Focus" };
  }
  return { from: new Date(start), to: now, totalSeconds: total, sessionCount: count, longestSeconds: longest, activeDays: days.size, hours, bestHour, topTag, streakDays };
}

export function rangeText(from, to) {
  const a = `${MONTHS[from.getMonth()]} ${from.getDate()}`;
  return from.getMonth() === to.getMonth() ? `${a} - ${to.getDate()}` : `${a} - ${MONTHS[to.getMonth()]} ${to.getDate()}`;
}

export const CARD_W = 1080;
export const CARD_H = 1350;

// Draws the card on a 2D context sized CARD_W x CARD_H.
export function drawWeekCard(ctx, stats, { name = "" } = {}) {
  const W = CARD_W;
  const H = CARD_H;
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, "#1d1a26");
  bg.addColorStop(1, "#0f0f14");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  const SERIF = "'Instrument Serif', 'Iowan Old Style', Georgia, serif";
  const SANS = "Inter, system-ui, -apple-system, 'Segoe UI', sans-serif";
  ctx.textBaseline = "alphabetic";

  ctx.textAlign = "left";
  ctx.fillStyle = "#F3F1EA";
  ctx.font = `400 92px ${SERIF}`;
  ctx.fillText("My focus week", 72, 150);
  ctx.fillStyle = "rgba(243,241,234,0.62)";
  ctx.font = `500 34px ${SANS}`;
  ctx.fillText(rangeText(stats.from, stats.to) + (name ? `  ·  ${name}` : ""), 72, 208);

  // The dial: one spoke per hour, midnight at the top, clockwise.
  const cx = W / 2;
  const cy = 640;
  const inner = 130;
  const max = Math.max(...stats.hours, 1);
  ctx.lineCap = "round";
  for (let h = 0; h < 24; h++) {
    const angle = (h / 24) * Math.PI * 2 - Math.PI / 2;
    const sec = stats.hours[h];
    const len = sec > 0 ? 24 + (sec / max) * 200 : 8;
    const isBest = stats.bestHour === h;
    ctx.beginPath();
    ctx.lineWidth = sec > 0 ? 20 : 8;
    ctx.strokeStyle = isBest ? "#9B86FF" : sec > 0 ? "rgba(243,241,234,0.62)" : "rgba(243,241,234,0.2)";
    ctx.moveTo(cx + (inner + 14) * Math.cos(angle), cy + (inner + 14) * Math.sin(angle));
    ctx.lineTo(cx + (inner + 14 + len) * Math.cos(angle), cy + (inner + 14 + len) * Math.sin(angle));
    ctx.stroke();
  }
  ctx.fillStyle = "rgba(243,241,234,0.55)";
  ctx.font = `500 28px ${SANS}`;
  ctx.textAlign = "center";
  for (const hour of [0, 6, 12, 18]) {
    const angle = (hour / 24) * Math.PI * 2 - Math.PI / 2;
    ctx.fillText(formatHour(hour), cx + 400 * Math.cos(angle), cy + 400 * Math.sin(angle) + 10);
  }
  ctx.fillStyle = "rgba(243,241,234,0.62)";
  ctx.font = `600 28px ${SANS}`;
  ctx.fillText("PEAK", cx, cy - 18);
  ctx.fillStyle = "#F3F1EA";
  ctx.font = `400 76px ${SERIF}`;
  ctx.fillText(stats.bestHour == null ? "-" : formatHour(stats.bestHour), cx, cy + 56);

  // Three numbers.
  const cols = [
    [formatDuration(stats.totalSeconds), "focused"],
    [String(stats.sessionCount), stats.sessionCount === 1 ? "session" : "sessions"],
    [formatDuration(stats.longestSeconds), "longest"],
  ];
  cols.forEach(([value, label], i) => {
    const x = 180 + i * 360;
    ctx.fillStyle = "#F3F1EA";
    ctx.font = `400 84px ${SERIF}`;
    ctx.fillText(value, x, 1085);
    ctx.fillStyle = "rgba(243,241,234,0.62)";
    ctx.font = `500 30px ${SANS}`;
    ctx.fillText(label, x, 1130);
  });

  ctx.fillStyle = "rgba(243,241,234,0.85)";
  ctx.font = `500 34px ${SANS}`;
  const line = [
    stats.topTag ? `Most time on ${stats.topTag.name}: ${formatDuration(stats.topTag.seconds)}` : null,
    stats.activeDays > 0 ? `${stats.activeDays} active ${stats.activeDays === 1 ? "day" : "days"}` : null,
    stats.streakDays > 1 ? `${stats.streakDays}-day streak` : null,
  ]
    .filter(Boolean)
    .join("   ·   ");
  if (line) ctx.fillText(line, cx, 1215);

  ctx.fillStyle = "rgba(243,241,234,0.45)";
  ctx.font = `600 30px ${SANS}`;
  ctx.fillText("FocusDial", cx, 1295);
}

// ---- browser side ----

export async function renderWeekCardBlob(stats, opts) {
  const canvas = document.createElement("canvas");
  canvas.width = CARD_W;
  canvas.height = CARD_H;
  // The card fonts load with the app; wait so the picture isn't drawn in a fallback.
  try {
    await document.fonts?.load("400 40px 'Instrument Serif'");
    await document.fonts?.load("500 20px Inter");
  } catch {
    // fall back to the system fonts
  }
  drawWeekCard(canvas.getContext("2d"), stats, opts);
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("couldn't draw the card"))), "image/png"));
}

// Shares the card with the phone's share sheet when the browser can share
// files; otherwise returns { blob } so the caller can show it to save.
export async function shareWeekCard(stats, opts) {
  const blob = await renderWeekCardBlob(stats, opts);
  const file = new File([blob], "focusdial-week.png", { type: "image/png" });
  try {
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file], title: "My focus week" });
      return { shared: true, blob };
    }
  } catch (err) {
    if (err?.name === "AbortError") return { shared: false, cancelled: true, blob };
  }
  return { shared: false, blob };
}
