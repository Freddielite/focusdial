// Applies the saved theme and accent before the app's first paint, so a
// reload doesn't flash the default (light, Ember) look. A separate file
// rather than an inline <script> because the site's CSP only allows
// same-origin scripts (vercel.json). Keys match hooks/useTheme.js and
// hooks/useAccent.js.
//
// "system" (match the phone's accent) and "custom" accents are generated
// palettes: hooks/useAccent.js caches the generated CSS, and this injects
// that cached copy so even those look right from the first frame. The
// hook then regenerates it (e.g. if the OS accent changed meanwhile).
(function () {
  var root = document.documentElement;
  try {
    var theme = localStorage.getItem("focusdial-theme");
    if (theme === "light" || theme === "dark") root.setAttribute("data-theme", theme);
    var accent = localStorage.getItem("focusdial-accent");
    var presets = { ember: 1, cobalt: 1, moss: 1, plum: 1, rose: 1 };
    if (presets[accent]) {
      root.setAttribute("data-accent", accent);
      return;
    }
    var css = localStorage.getItem("focusdial-accent-css");
    if ((accent === "system" || accent === "custom") && css) {
      var style = document.createElement("style");
      style.id = "fd-accent-dynamic";
      style.textContent = css;
      document.head.appendChild(style);
      root.setAttribute("data-accent", "dynamic");
      return;
    }
    root.setAttribute("data-accent", "ember");
  } catch (e) {
    root.setAttribute("data-accent", "ember");
  }
})();
