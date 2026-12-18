// js/boot.js — runs before first paint: a classic, blocking script in <head>
// (the CSP allows no inline script), so it must stay tiny.
//  · Resolves the saved appearance choice, or the system's, onto
//    <html data-theme> so the page never flashes the wrong theme. js/theme.js
//    owns the choice after that.
//  · Starts the web fonts without blocking the first render: a stylesheet
//    inserted by script does not hold up painting, and font-display: swap shows
//    the fallback stack (system serif / sans / Japanese) until they arrive.
(function () {
  var root = document.documentElement;
  var dark = false;
  try {
    var choice = window.localStorage.getItem('n2_theme_v1');
    dark = choice === 'dark' || (choice !== 'light' && !!window.matchMedia
      && window.matchMedia('(prefers-color-scheme: dark)').matches);
  } catch (error) { /* storage blocked: follow the light default */ }
  root.setAttribute('data-theme', dark ? 'dark' : 'light');

  var fonts = document.createElement('link');
  fonts.rel = 'stylesheet';
  fonts.href = 'https://fonts.googleapis.com/css2?family=Fraunces:ital,opsz,wght@0,9..144,400;0,9..144,600;0,9..144,900;1,9..144,400'
    + '&family=Space+Grotesk:wght@400;500;600;700&family=Zen+Kaku+Gothic+New:wght@400;700;900&display=swap';
  document.head.appendChild(fonts);
}());
