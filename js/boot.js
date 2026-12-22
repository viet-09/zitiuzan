// js/boot.js — runs before first paint: a classic, blocking script in <head>
// (the CSP allows no inline script), so it must stay tiny.
//  · Resolves the saved appearance choice, or the system's, onto
//    <html data-theme> so the page never flashes the wrong theme, and the text
//    size onto <html data-text>. js/theme.js owns both choices after that.
//  · A tab that chose "Xem thử" and holds no session will show the preview
//    bar once the app has checked the account; <html data-preview-boot> keeps
//    its height free meanwhile, so the page does not jump down when it lands.
//  · The copy that GitHub Pages publishes of this repository sends its visitors to the
//    real site: sign-in, AI and exam grading do not work there.
//  · Starts the web fonts without blocking the first render: a stylesheet
//    inserted by script does not hold up painting, and font-display: swap shows
//    the fallback stack (system serif / sans / Japanese) until they arrive.
(function () {
  if (window.location.hostname === 'viet-09.github.io') window.location.replace('https://zitiuzan.vercel.app/' + window.location.hash);
  var root = document.documentElement;
  var dark = false;
  try {
    var size = window.localStorage.getItem('n2_text_size_v1');
    if (size === 'large' || size === 'larger') root.setAttribute('data-text', size);
    var choice = window.localStorage.getItem('n2_theme_v1');
    dark = choice === 'dark' || (choice !== 'light' && !!window.matchMedia
      && window.matchMedia('(prefers-color-scheme: dark)').matches);
  } catch (error) { /* storage blocked: follow the light default */ }
  root.setAttribute('data-theme', dark ? 'dark' : 'light');

  try {
    if (window.sessionStorage.getItem('n2_preview_v1') === '1' && !window.localStorage.getItem('n2_sb_session')) {
      root.setAttribute('data-preview-boot', 'true');
      // Never hold the space for good if the bar does not come (an unexpected sign-in state).
      window.addEventListener('load', function () {
        window.setTimeout(function () {
          if (!document.querySelector('.preview-bar')) root.removeAttribute('data-preview-boot');
        }, 8000);
      });
    }
  } catch (error) { /* storage blocked: no preview to expect */ }

  var fonts = document.createElement('link');
  fonts.rel = 'stylesheet';
  fonts.href = 'https://fonts.googleapis.com/css2?family=Fraunces:ital,opsz,wght@0,9..144,400;0,9..144,600;0,9..144,900;1,9..144,400'
    + '&family=Space+Grotesk:wght@400;500;600;700&family=Zen+Kaku+Gothic+New:wght@400;700;900&display=swap';
  document.head.appendChild(fonts);
}());
