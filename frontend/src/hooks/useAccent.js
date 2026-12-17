import { useCallback, useEffect, useRef, useState } from "react";
import { startThemeFade } from "./themeFade.js";
import { buildAccentCss, isValidHex, readSystemAccent } from "../dynamicColor.js";
import { getNativeSystemAccent, isNativeApp, setNativeBarsFor } from "../native.js";

const STORAGE_KEY = "focusdial-accent";
// For "custom": the colour the person picked.
const SEED_KEY = "focusdial-accent-seed";
// The generated palette CSS for "system"/"custom", cached so
// public/boot-theme.js can apply it before first paint (no flash).
const CSS_KEY = "focusdial-accent-css";
const STYLE_ID = "fd-accent-dynamic";

// Hand-tuned presets: their palettes live in App.css
// (":root[data-accent=...]"). `swatch` is only for drawing the picker.
export const ACCENTS = [
  { id: "ember", name: "Ember", swatch: "#ff5a1f" },
  { id: "cobalt", name: "Cobalt", swatch: "#3156f5" },
  { id: "moss", name: "Moss", swatch: "#22a866" },
  { id: "plum", name: "Plum", swatch: "#7c4dff" },
  { id: "rose", name: "Rose", swatch: "#f0466e" },
];

const PRESETS = new Set(ACCENTS.map((a) => a.id));
// "system" follows the phone/OS accent (Material You) where the browser
// shares it; "custom" is any colour from the picker. Both are generated
// at runtime by dynamicColor.js and applied as [data-accent="dynamic"].
const VALID = new Set([...PRESETS, "system", "custom"]);

function store(key, value) {
  try {
    if (value == null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Private mode etc. - still applies for this visit.
  }
}

function read(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function applyDynamic(seed) {
  const css = buildAccentCss(seed);
  let el = document.getElementById(STYLE_ID);
  if (!el) {
    el = document.createElement("style");
    el.id = STYLE_ID;
    document.head.appendChild(el);
  }
  el.textContent = css;
  document.documentElement.setAttribute("data-accent", "dynamic");
  store(CSS_KEY, css);
}

// Returns [accent, setAccent, extras] where extras is
// { seed, setSeed, systemColor, systemAvailable }.
export function useAccent() {
  const [accent, setAccentState] = useState(() => {
    const saved = read(STORAGE_KEY);
    return VALID.has(saved) ? saved : "ember";
  });
  const [seed, setSeedState] = useState(() => {
    const saved = read(SEED_KEY);
    return isValidHex(saved) ? saved : "#6750a4";
  });
  // The OS accent as last read; null where the browser doesn't share it.
  // In the Android app the browser keyword is useless (WebView doesn't
  // share it either), so start empty and ask the native plugin instead.
  const [systemColor, setSystemColor] = useState(() => (isNativeApp() ? null : readSystemAccent()));
  const mounted = useRef(false);

  // The OS accent can change while the app is backgrounded (new
  // wallpaper) - re-read whenever it comes back to the foreground.
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState !== "visible") return;
      if (isNativeApp()) {
        getNativeSystemAccent().then((c) => setSystemColor(c));
      } else {
        setSystemColor(readSystemAccent());
      }
    };
    refresh();
    document.addEventListener("visibilitychange", refresh);
    return () => document.removeEventListener("visibilitychange", refresh);
  }, []);

  useEffect(() => {
    if (mounted.current) startThemeFade();
    mounted.current = true;
    store(STORAGE_KEY, accent);

    if (PRESETS.has(accent)) {
      document.documentElement.setAttribute("data-accent", accent);
      store(CSS_KEY, null);
      return;
    }
    const dynamicSeed = accent === "system" ? systemColor : seed;
    if (dynamicSeed) {
      applyDynamic(dynamicSeed);
    } else {
      // "Match system" chosen on a browser that won't share the colour:
      // keep the choice (it starts working if they switch browsers or
      // the browser adds support) but render the default look.
      document.documentElement.setAttribute("data-accent", "ember");
      store(CSS_KEY, null);
    }
  }, [accent, seed, systemColor]);

  const setAccent = useCallback((next) => setAccentState(VALID.has(next) ? next : "ember"), []);
  const setSeed = useCallback((hex) => {
    if (!isValidHex(hex)) return;
    setSeedState(hex);
    store(SEED_KEY, hex);
    setAccentState("custom");
  }, []);

  return [accent, setAccent, { seed, setSeed, systemColor, systemAvailable: Boolean(systemColor) }];
}

// Keeps the browser/OS status-bar colour (<meta name="theme-color">)
// matched to the actual page background, which depends on both the
// theme and the accent. Reads the resolved CSS value rather than
// duplicating the palette here.
export function useStatusBarColor(theme, accent, seed) {
  useEffect(() => {
    const apply = () => {
      const page = getComputedStyle(document.documentElement).getPropertyValue("--page").trim();
      if (!page) return;
      document.querySelectorAll('meta[name="theme-color"]').forEach((m) => {
        m.setAttribute("content", page);
        m.removeAttribute("media");
      });
      setNativeBarsFor(page);
    };
    apply();
    const mq = window.matchMedia?.("(prefers-color-scheme: dark)");
    mq?.addEventListener?.("change", apply);
    return () => mq?.removeEventListener?.("change", apply);
  }, [theme, accent, seed]);
}
