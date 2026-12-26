// Runs before the page paints (a blocking script in <head>), so a device in night mode never flashes light.
// Same rule as core/consoleSurface.js: this device's saved choice, else the device's colour scheme, else day.
// Kept as its own file because the site's CSP allows scripts from 'self' only (no inline script).
(function () {
  var saved = null;
  try {
    saved = localStorage.getItem('seduh.consoleSurface');
  } catch {
    saved = null; // storage blocked: follow the device
  }
  try {
    if (/^#\/(live|register|info)\//.test(location.hash)) return; // audience screens and the registration form set their own
    var dark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    if (saved === 'night' || (saved !== 'day' && dark)) {
      document.documentElement.setAttribute('data-surface', 'stage');
    }
  } catch {
    // no matchMedia: stay in day
  }
})();
