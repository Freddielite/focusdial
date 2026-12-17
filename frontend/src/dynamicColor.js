// Material You-style dynamic colour: one seed colour in, a complete
// light + dark palette for every FocusDial token out.
//
// Built on Google's own material-color-utilities (HCT colour space and
// tonal palettes), the same maths Android uses to theme apps from the
// wallpaper. Differences from a stock M3 scheme, on purpose:
//   - The action colour keeps the seed's own chroma (like M3's
//     "fidelity" scheme) instead of muting it, so picking a hot colour
//     gives a hot button, matching FocusDial's hand-tuned presets.
//   - Surfaces are tinted gently toward the seed's hue (neutral palette,
//     low chroma), the same "paper tinted by the accent" idea the presets
//     use.
//
// The output is CSS text with the same selector shapes as the preset
// blocks in App.css, scoped to [data-accent="dynamic"], so light/dark
// switching (manual or OS) needs no JS at all.
import { Hct, TonalPalette, argbFromHex, hexFromArgb } from "@material/material-color-utilities";

const DEFAULT_SECOND = "#2c3fe0"; // the app's default "blue" category colour

function tone(palette, t) {
  return hexFromArgb(palette.tone(t));
}

function rgba(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}

function hueDistance(a, b) {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

// Returns { light: {var: value}, dark: {var: value} }.
export function buildPalette(seedHex) {
  const seed = Hct.fromInt(argbFromHex(seedHex));
  const hue = seed.hue;
  // Keep vivid seeds vivid; lift very dull seeds (grey wallpapers) so the
  // action colour still reads as a colour.
  const chroma = Math.max(seed.chroma, 40);
  const primary = TonalPalette.fromHueAndChroma(hue, chroma);
  const neutral = TonalPalette.fromHueAndChroma(hue, 4);
  const neutralVariant = TonalPalette.fromHueAndChroma(hue, 8);
  // Soft fills (selected chips, streak badge) use a calmer palette so a
  // vivid seed doesn't produce neon pastel backgrounds.
  const soft = TonalPalette.fromHueAndChroma(hue, Math.min(chroma, 18));

  // Action tone: the seed's own tone if it's in a usable band, else 55.
  const actionTone = seed.tone >= 35 && seed.tone <= 72 ? seed.tone : 55;
  const action = hexFromArgb(Hct.from(hue, chroma, actionTone).toInt());
  const hover = tone(primary, Math.min(actionTone + 6, 80));
  const bright = tone(primary, Math.min(actionTone + 14, 85));
  // Text on the action colour: dark on light-ish actions, white otherwise.
  const onAccent = actionTone >= 56 ? tone(neutral, 8) : "#ffffff";

  // The second accent (--blue) must stay distinguishable from the main
  // one: the default blue unless the seed is itself bluish, then rotate.
  const blueHue = Hct.fromInt(argbFromHex(DEFAULT_SECOND)).hue;
  const second =
    hueDistance(hue, blueHue) < 50 ? hexFromArgb(Hct.from((hue + 230) % 360, 55, 42).toInt()) : DEFAULT_SECOND;

  const shared = {
    "--orange": action,
    "--brass": action,
    "--grad-brass": action,
    "--accent-deadline": action,
    "--orange-hover": hover,
    "--brass-strong": hover,
    "--grad-brass-hover": hover,
    "--orange-bright": bright,
    "--on-accent": onAccent,
    "--blue": second,
  };

  const light = {
    ...shared,
    "--orange-soft": tone(soft, 91),
    "--orange-ink": tone(primary, 35),
    "--page": tone(neutral, 95),
    "--walnut": tone(neutral, 95),
    "--grad-bg": tone(neutral, 95),
    "--grad-header": tone(neutral, 95),
    "--card": tone(neutral, 99),
    "--walnut-panel": tone(neutral, 99),
    "--glass-bg": tone(neutral, 99),
    "--grad-panel": tone(neutral, 99),
    "--hero-grad": tone(neutral, 99),
    "--chip": tone(neutralVariant, 89),
    "--walnut-raised": tone(neutralVariant, 92),
    "--grad-input": tone(neutralVariant, 92),
    "--ink": tone(neutral, 7),
    "--ink-2": tone(neutral, 14),
    "--room-bg": tone(neutral, 7),
    "--room-raised": tone(neutral, 11),
    "--room-input": tone(neutral, 15),
    "--room-line": tone(neutral, 24),
  };

  const dark = {
    ...shared,
    "--orange-soft": rgba(action, 0.22),
    "--orange-ink": tone(primary, 78),
    "--page": tone(neutral, 5),
    "--walnut": tone(neutral, 5),
    "--grad-bg": tone(neutral, 5),
    "--grad-header": tone(neutral, 5),
    "--card": tone(neutral, 10),
    "--walnut-panel": tone(neutral, 10),
    "--glass-bg": tone(neutral, 10),
    "--grad-panel": tone(neutral, 10),
    "--hero-grad": tone(neutral, 10),
    "--chip": tone(neutralVariant, 15),
    "--walnut-raised": tone(neutralVariant, 15),
    "--grad-input": tone(neutralVariant, 15),
    "--ink": tone(neutral, 13),
    "--ink-2": tone(neutral, 18),
    "--room-bg": tone(neutral, 7),
    "--room-raised": tone(neutral, 11),
    "--room-input": tone(neutral, 15),
    "--room-line": tone(neutral, 24),
  };

  return { light, dark };
}

function block(selector, vars) {
  return `${selector} {\n${Object.entries(vars)
    .map(([k, v]) => `  ${k}: ${v};`)
    .join("\n")}\n}`;
}

// CSS for [data-accent="dynamic"], same selector shapes as App.css's
// preset accent blocks (manual theme wins over the OS preference).
export function buildAccentCss(seedHex) {
  const { light, dark } = buildPalette(seedHex);
  const a = ':root[data-accent="dynamic"]';
  return [
    block(`${a}[data-theme="light"]`, light),
    `@media not all and (prefers-color-scheme: dark) {\n${block(`${a}:not([data-theme])`, light)}\n}`,
    block(`${a}[data-theme="dark"]`, dark),
    `@media (prefers-color-scheme: dark) {\n${block(`${a}:not([data-theme])`, dark)}\n}`,
  ].join("\n");
}

// The phone's / OS accent colour, where the browser shares it.
// CSS Color 4's `AccentColor` system colour: Firefox on Android exposes
// the Material You colour; Chrome exposes it on desktop for installed
// apps; Chrome on Android currently doesn't (privacy: it's derived from
// the wallpaper). Returns a hex string, or null when unavailable.
export function readSystemAccent() {
  try {
    if (!window.CSS?.supports?.("color", "AccentColor")) return null;
    const probe = document.createElement("span");
    probe.style.color = "AccentColor";
    probe.style.display = "none";
    document.body.appendChild(probe);
    const rgb = getComputedStyle(probe).color;
    probe.remove();
    const m = rgb.match(/\d+(\.\d+)?/g);
    if (!m || m.length < 3) return null;
    const hex = `#${m
      .slice(0, 3)
      .map((n) => Math.round(Number(n)).toString(16).padStart(2, "0"))
      .join("")}`;
    return hex;
  } catch {
    return null;
  }
}

export const isValidHex = (v) => typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v);
