// js/boot.js — before first paint (classic script; CSP allows no inline script).
// Resolves theme/text size, reserves preview-bar height, redirects the GitHub
// Pages copy to the real site, starts web fonts without blocking render.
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
  // offline.html only: ping before any reload, so a flaky link cannot loop.
  // The booted app has no such button and is never auto-reloaded from here.
  window.addEventListener('DOMContentLoaded', function () {
    var button = document.querySelector('[data-offline-retry]');
    if (!button) return;
    var status = document.querySelector('[data-offline-status]');
    var ping = function () {
      button.disabled = true;
      if (status) status.textContent = 'Đang kiểm tra kết nối…';
      // HEAD: sw.js answers a GET from its cache, connection or not.
      fetch('./manifest.webmanifest', { method: 'HEAD', cache: 'no-store' }).then(function (response) {
        if (response.ok) location.reload();
        else throw new Error('offline');
      }).catch(function () {
        button.disabled = false;
        if (status) status.textContent = 'Vẫn chưa có mạng. Hãy thử lại sau.';
      });
    };
    button.addEventListener('click', ping);
    window.addEventListener('online', ping);
  });
}());
