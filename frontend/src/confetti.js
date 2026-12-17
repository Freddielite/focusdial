// Tiny dependency-free confetti burst in the current accent colours.
// Creates a full-screen canvas above everything, runs ~2.4s of simple
// physics (initial burst, gravity, air drag, flutter), then removes
// itself. Skipped entirely for "reduce motion" users.
import { prefersReducedMotion } from "./motion.js";

function cssVar(name, fallback) {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}

export function fireConfetti({ x = 0.5, y = 0.32, count = 140 } = {}) {
  if (prefersReducedMotion()) return;
  const colors = [
    cssVar("--orange", "#ff5a1f"),
    cssVar("--orange-bright", "#ff8a5c"),
    cssVar("--blue", "#2c3fe0"),
    cssVar("--yellow", "#f2b640"),
    cssVar("--pink", "#ee6aa7"),
    cssVar("--green", "#2fb673"),
  ];

  const canvas = document.createElement("canvas");
  canvas.className = "fd-confetti";
  canvas.setAttribute("aria-hidden", "true");
  document.body.appendChild(canvas);
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const W = window.innerWidth;
  const H = window.innerHeight;
  canvas.width = W * dpr;
  canvas.height = H * dpr;
  const ctx = canvas.getContext("2d");
  ctx.scale(dpr, dpr);

  const ox = W * x;
  const oy = H * y;
  const parts = Array.from({ length: count }, () => {
    const angle = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.1;
    const speed = 7 + Math.random() * 9;
    return {
      x: ox,
      y: oy,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      w: 6 + Math.random() * 6,
      h: 9 + Math.random() * 8,
      rot: Math.random() * Math.PI,
      vr: (Math.random() - 0.5) * 0.35,
      flutter: Math.random() * Math.PI * 2,
      color: colors[(Math.random() * colors.length) | 0],
      round: Math.random() < 0.3,
    };
  });

  const DURATION = 2400;
  const start = performance.now();
  let last = start;

  function frame(now) {
    const t = now - start;
    // Normalise to 60fps steps so slow devices don't get slow-motion.
    const k = Math.min(3, (now - last) / 16.67);
    last = now;
    ctx.clearRect(0, 0, W, H);
    const fade = t > DURATION - 600 ? Math.max(0, (DURATION - t) / 600) : 1;
    for (const p of parts) {
      p.vx *= Math.pow(0.985, k);
      p.vy = p.vy * Math.pow(0.985, k) + 0.32 * k;
      p.flutter += 0.12 * k;
      p.x += (p.vx + Math.sin(p.flutter) * 0.8) * k;
      p.y += p.vy * k;
      p.rot += p.vr * k;
      ctx.save();
      ctx.globalAlpha = fade;
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      // Scale Y by a cosine to fake a tumbling ribbon.
      ctx.scale(1, Math.cos(p.flutter));
      ctx.fillStyle = p.color;
      if (p.round) {
        ctx.beginPath();
        ctx.arc(0, 0, p.w / 2, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      }
      ctx.restore();
    }
    if (t < DURATION) requestAnimationFrame(frame);
    else canvas.remove();
  }
  requestAnimationFrame(frame);
  // Belt and braces: if rAF is throttled (backgrounded tab), still clean up.
  setTimeout(() => canvas.remove(), DURATION + 1500);
}
