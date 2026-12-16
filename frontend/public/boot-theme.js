// Applies the saved theme and accent before the app's first paint, so a
// reload doesn't flash the default (light, Ember) look. A separate file
// rather than an inline <script> because the site's CSP only allows
// same-origin scripts (vercel.json). Keys match hooks/useTheme.js and
// hooks/useAccent.js.
(function () {
  try {
    var root = document.documentElement;
    var theme = localStorage.getItem("focusdial-theme");
    if (theme === "light" || theme === "dark") root.setAttribute("data-theme", theme);
    var accent = localStorage.getItem("focusdial-accent");
    var allowed = { ember: 1, cobalt: 1, moss: 1, plum: 1, rose: 1 };
    root.setAttribute("data-accent", allowed[accent] ? accent : "ember");
  } catch (e) {
    document.documentElement.setAttribute("data-accent", "ember");
  }
})();
