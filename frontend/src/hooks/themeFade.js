// Adds .fd-theming to <html> for the length of a theme/accent switch so
// colours cross-fade (see the matching rule in App.css). Outside that
// window nothing carries a slow colour transition, which keeps taps
// feeling instant.
let timer = null;

export function startThemeFade() {
  const root = document.documentElement;
  root.classList.add("fd-theming");
  clearTimeout(timer);
  timer = setTimeout(() => root.classList.remove("fd-theming"), 450);
}

// The OS flipping light/dark (sunset, Control Centre) should fade too.
try {
  window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", startThemeFade);
} catch {
  // Old Safari without addEventListener on MediaQueryList - just snaps.
}
