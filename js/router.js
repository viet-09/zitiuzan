// js/router.js
// Minimal hash router.
//   ``, `#`, `#/`      -> routes.dashboard(rootEl)
//   `#/lesson/<id>`    -> routes.lesson(rootEl, id)
//   `#/tutor`          -> routes.tutor(rootEl)
//   `#/voice`          -> routes.voice(rootEl)
//   `#/leaderboard`    -> routes.leaderboard(rootEl)
//   `#/exam[/drill[/<type>]]` -> routes.exam(rootEl, section, type) mock exam; drills by question type
//   `#/review`         -> routes.review(rootEl)
//   `#/session`        -> routes.session(rootEl)   guided daily session
//   `#/placement`      -> routes.placement(rootEl) placement check
//   `#/stats`          -> routes.stats(rootEl)     study statistics
//   `#/mistakes[/drill|/clinic|/cram]` -> routes.mistakes(rootEl, 'drill'|'clinic'|'cram'|'') mistake notebook
//   `#/kanji[/<mode>[/<kanji>]]` -> routes.kanji(rootEl, mode, kanji) kanji drills
//   `#/grammar[/<mode>[/<lesson|pattern>]]` -> routes.grammar(rootEl, mode, focus) grammar drills
//   `#/vocab[/<mode>[/<lesson|word>]]` -> routes.vocab(rootEl, mode, focus) vocabulary drills
// Renderers may return `{ cleanup, preserveScroll }`, or a promise of it (a route
// whose module loads on demand, see js/route-loader.js). Cleanup runs before the
// next route so microphone/audio and event resources cannot outlive their page.

import { controlSelector } from './modal-dialog.js';

let _routes = null;
let _rootEl = null;
let _cleanup = null;
let _currentRoute = { name: 'dashboard', params: [] };
let _renderEpoch = 0;

/** Fired on <window> after every route render, once the new route is active. */
export const ROUTE_CHANGED_EVENT = 'n2:route-changed';

export function parseHash(hash) {
  const raw = String(hash || '').replace(/^#/, '');
  const parts = raw.split('/').filter(Boolean); // '' | '/' -> []

  if (parts.length === 0) return { name: 'dashboard', params: [] };
  if (parts[0] === 'lesson' && parts[1]) {
    let id = parts[1];
    try { id = decodeURIComponent(id); } catch (err) { /* keep encoded id */ }
    return { name: 'lesson', params: [id] };
  }
  if (parts[0] === 'tutor') return { name: 'tutor', params: [] };
  if (parts[0] === 'voice') return { name: 'voice', params: [] };
  if (parts[0] === 'leaderboard') return { name: 'leaderboard', params: [] };
  if (parts[0] === 'exam') return { name: 'exam', params: parts[1] === 'drill' ? ['drill', parts[2] || ''] : [] };
  if (parts[0] === 'profile') return { name: 'profile', params: [] };
  if (parts[0] === 'review') return { name: 'review', params: [] };
  if (parts[0] === 'session') return { name: 'session', params: [] };
  if (parts[0] === 'placement') return { name: 'placement', params: [] };
  if (parts[0] === 'stats') return { name: 'stats', params: [] }; // features: stats page
  if (parts[0] === 'mistakes') return { name: 'mistakes', params: [['drill', 'clinic', 'cram'].includes(parts[1]) ? parts[1] : ''] };
  if (parts[0] === 'curriculum') return { name: 'curriculum', params: [parts[1] || ''] };
  if (parts[0] === 'kanji') return { name: 'kanji', params: [parts[1] || '', parts[2] || ''] };
  if (parts[0] === 'grammar') return { name: 'grammar', params: [parts[1] || '', parts[2] || ''] };
  if (parts[0] === 'vocab') return { name: 'vocab', params: [parts[1] || '', parts[2] || ''] };
  return { name: 'dashboard', params: [] };
}

function updateActiveNav(routeName) {
  try {
    const activeRoute = routeName === 'lesson' ? 'curriculum' : routeName === 'voice' ? 'tutor' : routeName === 'stats' ? 'dashboard'
      : ['mistakes', 'kanji', 'grammar', 'vocab'].includes(routeName) ? 'review' : routeName;
    document.querySelectorAll('.nav-btn').forEach((btn) => {
      const route = btn.getAttribute('data-route');
      const active = route === activeRoute;
      btn.classList.toggle('active', active);
      if (active) btn.setAttribute('aria-current', 'page');
      else btn.removeAttribute('aria-current');
    });
  } catch (err) {
    // No DOM / no nav present — ignore.
  }
}

function scrollAppToTop() {
  try {
    const app = _rootEl || document.getElementById('app');
    if (app) {
      if (typeof app.scrollTo === 'function') app.scrollTo(0, 0);
      app.scrollTop = 0;
    }
    window.scrollTo(0, 0);
  } catch (err) {
    // ignore
  }
}

function updateRouteMetadata(routeName) {
  // Chat-heavy routes restyle the masthead from CSS; keep the active route on
  // the root element so no page has to reach up and mutate the shell itself,
  // and announce the swap so shell-level layout can remeasure.
  try {
    document.documentElement.dataset.route = routeName;
    window.dispatchEvent(new CustomEvent(ROUTE_CHANGED_EVENT, { detail: { route: routeName } }));
  } catch (err) { /* no DOM */ }

  const labels = {
    dashboard: 'Tổng quan',
    curriculum: 'Giáo trình',
    lesson: 'Bài học',
    tutor: 'Gia sư AI',
    voice: 'Luyện nói',
    leaderboard: 'Bảng xếp hạng',
    exam: 'Thi thử',
    profile: 'Hồ sơ cá nhân',
    review: 'Ôn tập',
    session: 'Phiên học',
    placement: 'Kiểm tra đầu vào',
    stats: 'Thống kê học tập',
    mistakes: 'Sổ lỗi sai',
    kanji: 'Luyện Hán tự',
    grammar: 'Luyện ngữ pháp',
    vocab: 'Luyện từ vựng',
  };
  const label = labels[routeName] || labels.dashboard;
  document.title = `${label} – 日本語総まとめ N2`;
  const status = document.getElementById('route-status');
  if (status) status.textContent = `Đã mở ${label}`;
}

function runCleanup() {
  if (typeof _cleanup !== 'function') return;
  try { _cleanup(); } catch (err) { console.warn('[router] route cleanup failed:', err); }
  _cleanup = null;
}

function callRoute(name, params) {
  if (name === 'lesson' && typeof _routes.lesson === 'function') return _routes.lesson(_rootEl, params[0]);
  if (name === 'exam' && typeof _routes.exam === 'function') return _routes.exam(_rootEl, params[0], params[1]);
  if (name === 'curriculum' && typeof _routes.curriculum === 'function') return _routes.curriculum(_rootEl, params[0]);
  if (name === 'mistakes' && typeof _routes.mistakes === 'function') return _routes.mistakes(_rootEl, params[0]);
  if (name === 'kanji' && typeof _routes.kanji === 'function') return _routes.kanji(_rootEl, params[0], params[1]);
  if (name === 'grammar' && typeof _routes.grammar === 'function') return _routes.grammar(_rootEl, params[0], params[1]);
  if (name === 'vocab' && typeof _routes.vocab === 'function') return _routes.vocab(_rootEl, params[0], params[1]);
  if (name !== 'dashboard' && typeof _routes[name] === 'function') return _routes[name](_rootEl);
  if (typeof _routes.dashboard === 'function') return _routes.dashboard(_rootEl);
  return null;
}

function adoptCleanup(result) {
  if (typeof result === 'function') _cleanup = result;
  else if (result && typeof result.cleanup === 'function') _cleanup = result.cleanup;
}

function focusRouteHeading() {
  requestAnimationFrame(() => {
    const target = _rootEl.querySelector('h1, h2, [data-route-heading]') || _rootEl;
    if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
    target.focus({ preventScroll: true });
  });
}

/** The sections the learner has opened in `root`. Call the result once it has been drawn again: they stay open. */
export function rememberOpenDetails(root) {
  const opened = [...root.querySelectorAll('details[open]')].map((details) => details.className).filter(Boolean);
  return () => root.querySelectorAll('details').forEach((details) => { if (opened.includes(details.className)) details.open = true; });
}

function settle(result, held, reopen) {
  adoptCleanup(result);
  _rootEl.setAttribute('aria-busy', 'false');
  if (!(result && result.preserveScroll)) {
    scrollAppToTop();
    focusRouteHeading();
  } else { // the same page, drawn again in place
    reopen();
    if (held) _rootEl.querySelector(held)?.focus({ preventScroll: true });
  }
}

function render() {
  if (!_routes || !_rootEl) return;
  const { name, params } = parseHash(location.hash);
  const held = _rootEl.contains(document.activeElement) ? controlSelector(document.activeElement) : '';
  const reopen = rememberOpenDetails(_rootEl);
  runCleanup();
  _currentRoute = { name, params: [...params] };
  _renderEpoch += 1;
  const epoch = _renderEpoch;
  let result = null;

  _rootEl.setAttribute('aria-busy', 'true');

  try {
    result = callRoute(name, params);
  } catch (err) {
    console.error('[router] failed to render route:', name, err);
  }

  updateActiveNav(name);
  updateRouteMetadata(name);

  // A lazily loaded route answers with a promise of its renderer's result. It
  // shows its own loading state meanwhile; a route left before it settles has
  // its cleanup run at once instead of adopted.
  if (result && typeof result.then === 'function') {
    scrollAppToTop();
    result.then((resolved) => {
      if (epoch !== _renderEpoch) {
        const stale = typeof resolved === 'function' ? resolved : resolved?.cleanup;
        if (typeof stale === 'function') { try { stale(); } catch (err) { /* already gone */ } }
        return;
      }
      settle(resolved, held, reopen);
    }, (err) => {
      console.error('[router] failed to load route:', name, err);
      if (epoch === _renderEpoch) _rootEl.setAttribute('aria-busy', 'false');
    });
    return;
  }

  settle(result, held, reopen);
}

/**
 * @param {{dashboard:Function, lesson:Function, tutor:Function, voice:Function, leaderboard:Function}} routes
 * @param {HTMLElement} rootEl
 */
export function initRouter(routes, rootEl) {
  window.removeEventListener('hashchange', render);
  runCleanup();
  _routes = routes || {};
  _rootEl = rootEl || document.getElementById('app');
  if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
  window.addEventListener('hashchange', render);
  render();
}

export function getCurrentRoute() {
  return { name: _currentRoute.name, params: [..._currentRoute.params], epoch: _renderEpoch };
}

export function isRouteActive(name, param = null, epoch = null) {
  if (_currentRoute.name !== name) return false;
  if (param != null && _currentRoute.params[0] !== param) return false;
  return epoch == null || epoch === _renderEpoch;
}

let lastTap = 0;

/**
 * For what a tap opens once its code has loaded: `fn` runs only if the learner is still on the
 * page they tapped on and has tapped nothing else to open meanwhile (Chrome may finish the second
 * import() of a module still loading before the first). Call it in the tap, around what `.then()` gets.
 */
export function ifStillHere(fn) {
  const here = () => location.hash || '#/'; // no hash is the dashboard too: signing in fills it in
  const tapped = here();
  lastTap += 1;
  const tap = lastTap;
  return (value) => (tap === lastTap && here() === tapped ? fn(value) : null);
}

/**
 * Navigate to a hash route, e.g. navigate('#/lesson/g1d1').
 * @param {string} hash
 */
export function navigate(hash) {
  try {
    const target = String(hash || '#/');
    const normalized = target.startsWith('#') ? target : `#${target}`;
    if (location.hash === normalized) {
      render();
    } else {
      location.hash = normalized;
    }
  } catch (err) {
    // ignore
  }
}
