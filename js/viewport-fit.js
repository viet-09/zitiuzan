// Publishes the height actually left for #app between the masthead and the
// fixed bottom nav as `--app-viewport-height`.
//
// Chat pages (gia sư AI, luyện nói) need to fill that space exactly: a chat
// column sized in `vh` overflows past the fold, which turns one conversation
// into two nested scrollbars — the page and the message list. Measuring the
// real offset instead keeps the whole conversation inside one viewport on any
// masthead height, any phone chrome and any route.

import { ROUTE_CHANGED_EVENT } from './router.js';

const MIN_HEIGHT = 280;
/** With the software keyboard up the visible strip can be shorter than MIN_HEIGHT. */
const KEYBOARD_MIN_HEIGHT = 180;

/**
 * Height left for #app: the visual viewport (what is actually visible, software
 * keyboard included) minus the masthead offset and the bottom nav. Pure for tests.
 */
export function appViewportHeight({ innerHeight = 0, visualHeight = 0, top = 0, navHeight = 0 } = {}) {
  const visible = Number(visualHeight) > 0 ? Number(visualHeight) : Number(innerHeight) || 0;
  const available = visible - (Number(top) || 0) - (Number(navHeight) || 0);
  const floor = visible && visible < Number(innerHeight) ? KEYBOARD_MIN_HEIGHT : MIN_HEIGHT;
  return Math.max(floor, Math.round(available));
}
/** Routes whose layout reads --app-viewport-height (.chat-wrap). */
const CHAT_ROUTES = new Set(['tutor', 'voice']);

function readBottomNavHeight(root) {
  // On installed iPhones the fixed navigation includes the Home Indicator
  // safe-area padding, which is taller than the CSS token alone.
  const nav = document.querySelector('.bottom-nav');
  // Wide screens turn the nav into a full-height left rail: no height to give back.
  if (nav && nav.getBoundingClientRect().top < window.innerHeight / 2) return 0;
  const measured = nav?.getBoundingClientRect().height;
  if (Number.isFinite(measured) && measured > 0) return measured;
  const raw = getComputedStyle(root).getPropertyValue('--bottom-nav-height');
  const value = Number.parseFloat(raw);
  return Number.isFinite(value) ? value : 76;
}

/**
 * Keep `--app-viewport-height` in sync with the live layout.
 * @param {HTMLElement} app the routed content host (`#app`)
 * @returns {{ measure: () => void, destroy: () => void }}
 */
export function mountAppViewportFit(app) {
  const root = document.documentElement;
  let written = '';
  const measure = () => {
    if (!app?.isConnected) return;
    // Only the conversation pages read the value. Measuring forces a layout of
    // the page just rendered, so every other route skips it; entering a chat
    // route measures (ROUTE_CHANGED_EVENT) before the browser paints it.
    if (!CHAT_ROUTES.has(root.dataset.route)) return;
    // getBoundingClientRect is viewport-relative, so add the scroll offset to
    // get the distance from the top of the document to #app.
    const top = app.getBoundingClientRect().top + window.scrollY;
    const value = `${appViewportHeight({ innerHeight: window.innerHeight, visualHeight: window.visualViewport?.height, top, navHeight: readBottomNavHeight(root) })}px`;
    // A custom property on <html> restyles the whole document; skip a no-op write.
    if (value === written) return;
    written = value;
    root.style.setProperty('--app-viewport-height', value);
  };

  // The masthead reflows with the viewport (its title is clamp()-sized) and
  // with font loading, so remeasure on both rather than only at boot.
  const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
  const masthead = document.querySelector('.masthead');
  if (masthead) observer?.observe(masthead);
  // A route swap restyles the masthead through CSS. getBoundingClientRect
  // flushes pending layout, so measuring straight away already sees the new
  // masthead — and unlike requestAnimationFrame it also runs in a background
  // tab, where the first render often happens.
  window.addEventListener('resize', measure);
  window.addEventListener('orientationchange', measure);
  // v67: iOS Safari resizes the visual viewport (not the window) for the keyboard.
  window.visualViewport?.addEventListener?.('resize', measure);
  window.addEventListener(ROUTE_CHANGED_EVENT, measure);
  measure();

  return {
    measure,
    destroy() {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
      window.removeEventListener('orientationchange', measure);
      window.visualViewport?.removeEventListener?.('resize', measure);
      window.removeEventListener(ROUTE_CHANGED_EVENT, measure);
    },
  };
}
