import { useEffect, useRef, useState } from "react";
import { startThemeFade } from "./themeFade.js";

const STORAGE_KEY = "focusdial-theme";

// Three states: 'system' (default - no override, CSS's own
// prefers-color-scheme media query handles it with zero JS), 'light',
// and 'dark' (both applied via a data-theme attribute on <html>, which
// wins over the media query in App.css purely through CSS specificity - // see the comment there).
export function useTheme() {
  const [theme, setTheme] = useState(() => {
    if (typeof window === "undefined") return "system";
    return localStorage.getItem(STORAGE_KEY) || "system";
  });

  const mounted = useRef(false);

  useEffect(() => {
    // Fade only on a real switch, never on first paint.
    if (mounted.current) startThemeFade();
    mounted.current = true;
    const root = document.documentElement;
    if (theme === "system") {
      root.removeAttribute("data-theme");
      localStorage.removeItem(STORAGE_KEY);
    } else {
      root.setAttribute("data-theme", theme);
      localStorage.setItem(STORAGE_KEY, theme);
    }
  }, [theme]);

  return [theme, setTheme];
}
