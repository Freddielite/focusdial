import { useEffect, useRef, useState } from "react";
import { startThemeFade } from "./themeFade.js";

const STORAGE_KEY = "focusdial-accent";

// The accent palettes themselves live in App.css (":root[data-accent=...]").
// `swatch` is only for drawing the picker.
export const ACCENTS = [
  { id: "ember", name: "Ember", swatch: "#ff5a1f" },
  { id: "cobalt", name: "Cobalt", swatch: "#3156f5" },
  { id: "moss", name: "Moss", swatch: "#22a866" },
  { id: "plum", name: "Plum", swatch: "#7c4dff" },
  { id: "rose", name: "Rose", swatch: "#f0466e" },
];

const VALID = new Set(ACCENTS.map((a) => a.id));

// Same shape as useTheme: stored per device in localStorage and applied
// as an attribute on <html>. public/boot-theme.js applies the saved value
// before React mounts so there's no flash of the default colour.
export function useAccent() {
  const [accent, setAccent] = useState(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      return VALID.has(saved) ? saved : "ember";
    } catch {
      return "ember";
    }
  });

  const mounted = useRef(false);

  useEffect(() => {
    // Fade only on a real switch, never on first paint.
    if (mounted.current) startThemeFade();
    mounted.current = true;
    document.documentElement.setAttribute("data-accent", accent);
    try {
      localStorage.setItem(STORAGE_KEY, accent);
    } catch {
      // Private mode etc. - the choice still applies for this visit.
    }
  }, [accent]);

  return [accent, (next) => setAccent(VALID.has(next) ? next : "ember")];
}

// Keeps the browser/OS status-bar colour (<meta name="theme-color">)
// matched to the actual page background, which now depends on both the
// theme and the accent. Reads the resolved CSS value rather than
// duplicating the palette here.
export function useStatusBarColor(theme, accent) {
  useEffect(() => {
    const apply = () => {
      const page = getComputedStyle(document.documentElement).getPropertyValue("--page").trim();
      if (!page) return;
      document.querySelectorAll('meta[name="theme-color"]').forEach((m) => {
        m.setAttribute("content", page);
        m.removeAttribute("media");
      });
    };
    apply();
    const mq = window.matchMedia?.("(prefers-color-scheme: dark)");
    mq?.addEventListener?.("change", apply);
    return () => mq?.removeEventListener?.("change", apply);
  }, [theme, accent]);
}
