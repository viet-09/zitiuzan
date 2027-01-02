// js/route-loader.js — routes whose code loads on first visit.
//
// The first screen only needs the dashboard. Lessons, the tutor, voice, exams
// and the other pages load their modules the first time they are opened, with
// a skeleton of the page meanwhile. sw.js precaches those modules all the same
// (tests/sw-caching.test.mjs follows dynamic import() too), so after one visit
// every route still opens offline.

import { isPreview } from './preview-mode.js';
import { getCurrentRoute } from './router.js';
import { learnerBusy } from './study-state-sync.js';

// The route whose error page already reloaded by itself; forgotten once a route opens.
const RETRIED_KEY = 'n2_route_retry';

const SKELETONS = Object.freeze({
  // Toolbar, a display headline and the first paragraphs of a page.
  page: `
    <div class="route-skeleton__bar"></div>
    <div class="route-skeleton__title"></div>
    <div class="route-skeleton__line"></div>
    <div class="route-skeleton__line route-skeleton__line--short"></div>
    <div class="route-skeleton__block"></div>
    <div class="route-skeleton__line"></div>
    <div class="route-skeleton__line route-skeleton__line--short"></div>`,
  // A conversation: two bubbles and the composer.
  chat: `
    <div class="route-skeleton__bar"></div>
    <div class="route-skeleton__bubble"></div>
    <div class="route-skeleton__bubble route-skeleton__bubble--user"></div>
    <div class="route-skeleton__bubble"></div>
    <div class="route-skeleton__composer"></div>`,
  // A list of rows (leaderboard, review queue).
  list: `
    <div class="route-skeleton__title"></div>
    ${'<div class="route-skeleton__row"></div>'.repeat(5)}`,
});

export function routeSkeleton(kind = 'page') {
  return `<div class="route-skeleton route-skeleton--${kind}" role="status" aria-label="Đang tải trang…">${SKELETONS[kind] || SKELETONS.page}<span class="sr-only">Đang tải trang…</span></div>`;
}

function routeError(root) {
  root.innerHTML = `
    <section class="route-error" role="alert">
      <p class="eyebrow"><span lang="ja">接続</span> · Chưa tải được</p>
      <h1 class="route-error__title" data-route-heading>Không mở được trang này</h1>
      <p>Có vẻ mạng đang chập chờn và trang này chưa được lưu sẵn trên máy. Kiểm tra kết nối rồi thử lại nhé.</p>
      <div class="route-error__actions">
        <button type="button" class="complete-modal-btn" data-route-retry>Thử lại</button>
        <a class="study-btn" href="#/">Về trang Hôm nay</a>
      </div>
    </section>`;
  // A reload, not a second import(): the browser may remember that a module failed to load.
  root.querySelector('[data-route-retry]').addEventListener('click', () => location.reload());
  return { cleanup: retryOnceWhenOnline() };
}

/** One reload by itself when the connection returns. Returns what stops waiting for it. */
function retryOnceWhenOnline() {
  let isGone = false;
  const stop = () => {
    isGone = true;
    window.removeEventListener('online', retry);
  };
  async function retry() {
    // A reload would drop a preview's answers, or what is open or typed in a dialog.
    if (isPreview() || learnerBusy()) return;
    try {
      // HEAD: sw.js answers a GET from its cache, connection or not.
      const response = await fetch('./manifest.webmanifest', { method: 'HEAD', cache: 'no-store' });
      if (!response.ok || isGone || learnerBusy()) return;
      sessionStorage.setItem(RETRIED_KEY, location.hash);
    } catch { return; /* still offline, or nowhere to note that it was tried */ }
    stop();
    location.reload();
  }
  try {
    if (sessionStorage.getItem(RETRIED_KEY) !== location.hash) window.addEventListener('online', retry);
  } catch { /* storage blocked: the button is still there */ }
  return stop;
}

/**
 * A route renderer that imports its module on first use.
 * `load` is a function returning a dynamic import of the route module; `exportName` names the
 * renderer in it. Once loaded, later visits render synchronously.
 */
export function lazyRoute(load, exportName, { skeleton = 'page', ready = null } = {}) {
  let loadedModule = null;
  let pending = null;
  const fetchModule = () => {
    pending ||= load().then((loaded) => { loadedModule = loaded; return loaded; }, (error) => { pending = null; throw error; });
    return pending;
  };
  const renderer = (root, ...args) => {
    if (loadedModule) return loadedModule[exportName](root, ...args);
    const { epoch } = getCurrentRoute();
    root.innerHTML = routeSkeleton(skeleton);
    // `ready(...args)` names data the first render should wait for together with
    // the code, so the page paints once, complete, instead of twice.
    const waitFor = typeof ready === 'function' ? Promise.resolve(ready(...args)).catch(() => null) : null;
    return Promise.all([fetchModule(), waitFor]).then(([loaded]) => {
      // Left before the code arrived: the new route owns the page now.
      if (getCurrentRoute().epoch !== epoch) return null;
      try { sessionStorage.removeItem(RETRIED_KEY); } catch { /* storage blocked */ }
      return loaded[exportName](root, ...args);
    }, (error) => {
      console.warn('[route] module failed to load:', error?.message || error);
      return getCurrentRoute().epoch === epoch ? routeError(root) : null;
    });
  };
  renderer.preload = () => fetchModule().catch(() => null);
  return renderer;
}
