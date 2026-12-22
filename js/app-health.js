// js/app-health.js — keeps the app dependable when something goes wrong.
//
// 1. Updates. sw.js installs a new version in the background and waits. This
//    shows a small "Có bản cập nhật · Tải lại" bar; only the learner's click
//    activates the new version (SKIP_WAITING) and reloads. While a mock-exam
//    sitting is on screen the bar waits, so a deploy never interrupts an exam.
// 2. Errors. An uncaught error or rejected promise shows one non-blocking
//    toast, "Có lỗi, thử tải lại", at most once every 30 s and three times per
//    page. "Báo lỗi" opens the feedback form (js/notices.js) with the error
//    ready to send. A visitor without an account gets a short diagnostic to
//    paste instead (app version, screen, error message, time). Neither carries
//    anything personal, and nothing is sent until the learner taps "Gửi".
// 3. Full storage. When the browser refuses to store progress that has not
//    synced yet (js/account-storage.js announces it), a gentle warning says it
//    is kept for now and asks the learner to get online.
//
// Mounted once from js/app.js (installAppHealth). The pure parts are exported
// for tests/app-health.test.mjs.

import { isExamSittingActive } from './exam-session.js';
import { STORAGE_QUOTA_EVENT } from './account-storage.js';
import { isPreview } from './preview-mode.js';

/** sw.js looks for this cache to know a page can offer updates. */
export const UPDATE_UI_CACHE = 'n2-update-ui';

export const ERROR_TOAST_INTERVAL_MS = 30_000;
export const ERROR_TOAST_MAX_PER_PAGE = 3;
export const UPDATE_CHECK_INTERVAL_MS = 30 * 60_000;
const QUOTA_TOAST_INTERVAL_MS = 5 * 60_000;
const DEFER_RECHECK_MS = 15_000;
/** How long "Tải lại" waits for the new worker to take over before it reloads anyway. */
const TAKEOVER_WAIT_MS = 4_000;

// ---
// Pure helpers
// ---

/** The release number from the app's own script URL (…/js/app.js?v=N), or ''. */
export function appVersion(doc = globalThis.document) {
  try {
    const src = doc?.querySelector?.('script[src*="js/app.js"]')?.getAttribute('src') || '';
    return /[?&]v=([\w.-]{1,16})/.exec(src)?.[1] || '';
  } catch {
    return '';
  }
}

/** The screen, as a route pattern: "#/lesson/g1d1" stays, anything odd becomes "#/…". */
export function routeLabel(hash = '') {
  const value = String(hash || '').split('?')[0];
  if (!value || value === '#' || value === '#/') return '#/';
  return /^#\/[\w/-]{0,80}$/.test(value) ? value : '#/…';
}

/**
 * An error message with anything that could identify the learner or a session
 * taken out: e-mail addresses, ids, tokens, long numbers, and URL queries.
 */
export function scrubMessage(message, max = 300) {
  return String(message ?? '')
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '<email>')
    .replace(/\b(https?:\/\/[^\s?#'"]+)[?#][^\s'"]*/g, '$1')
    .replace(/\beyJ[\w-]+\.[\w-]+\.[\w-]*/g, '<token>')
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '<id>')
    .replace(/\b[A-Za-z0-9_-]{32,}\b/g, '<token>')
    .replace(/\d{8,}/g, '<n>')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

/** Where an error happened: the first frames of its stack, without the site's address. */
export function errorWhere(stack, origin = '') {
  return String(stack || '').split('\n').filter((line) => /:\d+:\d+/.test(line)).slice(0, 3)
    .map((line) => line.trim().replaceAll(`${origin}/`, '')).join(' < ');
}

let lastError = '';
/** The last uncaught error of this page load: its screen, message and place in the code, or ''. */
export const lastErrorReport = () => lastError;

/** The text "Báo lỗi" copies. No user id, name, e-mail, storage or URL query. */
export function buildDiagnostic({ version = '', hash = '', message = '', now = new Date(), online = true, standalone = false } = {}) {
  return [
    `N2 Study Journal${version ? ` v${version}` : ''}`,
    `Màn hình: ${routeLabel(hash)}`,
    `Lỗi: ${scrubMessage(message) || '(không có nội dung)'}`,
    `Thời điểm: ${new Date(now).toISOString()}`,
    `Mạng: ${online ? 'có' : 'mất kết nối'} · ${standalone ? 'ứng dụng đã cài' : 'trình duyệt'}`,
  ].join('\n');
}

const IGNORED_MESSAGES = [
  /^Script error\.?$/i, // a cross-origin script: nothing to tell
  /ResizeObserver loop/i,
  /^(?:Uncaught )?AbortError/i,
  /The play\(\) request was interrupted/i,
  /The user aborted a request/i,
];

/** The message of an error event or a rejection reason. */
export function errorMessage(value) {
  if (value == null) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'object') {
    const name = typeof value.name === 'string' ? value.name : '';
    const message = typeof value.message === 'string' ? value.message : '';
    if (message) return name && name !== 'Error' && !message.startsWith(name) ? `${name}: ${message}` : message;
    try { return JSON.stringify(value).slice(0, 300); } catch { return String(value); }
  }
  return String(value);
}

/**
 * Whether an error is noise the learner cannot act on: a browser extension's,
 * a cross-origin script's, an aborted request or blocked autoplay, or a
 * network failure while offline (the app already says it is offline).
 */
export function shouldIgnoreError({ message = '', name = '', filename = '', origin = '', online = true } = {}) {
  if (name === 'AbortError' || name === 'NotAllowedError') return true;
  if (!message && !name) return true;
  if (IGNORED_MESSAGES.some((pattern) => pattern.test(message))) return true;
  if (filename && /^(?:chrome|moz|safari|safari-web)-extension:/.test(filename)) return true;
  if (filename && origin && /^https?:/.test(filename) && !filename.startsWith(origin)) return true;
  if (!online && /Failed to fetch|NetworkError|Load failed|network/i.test(message)) return true;
  return false;
}

/** Rate limit: at most one toast per `interval`, and `max` per page. */
export function createErrorGate({ interval = ERROR_TOAST_INTERVAL_MS, max = ERROR_TOAST_MAX_PER_PAGE, now = () => Date.now() } = {}) {
  let shown = 0;
  let last = -Infinity;
  return {
    allow() {
      const at = now();
      if (shown >= max || at - last < interval) return false;
      shown += 1;
      last = at;
      return true;
    },
    get shown() { return shown; },
  };
}

/**
 * The update decision, apart from the DOM: a waiting worker is offered unless
 * an exam is on screen, in which case it is offered once the exam is not.
 */
/** Whether the optional shell may download in the background on this connection. */
export function shouldCacheOptionalShell({ online = true, connection = null } = {}) {
  if (!online || connection?.saveData) return false;
  return !['slow-2g', '2g'].includes(connection?.effectiveType || '');
}

/** Ask the active worker to cache exam/tutor/voice once the app is idle. */
export function scheduleOptionalShell(win = globalThis.window) {
  const sw = win?.navigator?.serviceWorker;
  if (!sw || !shouldCacheOptionalShell({ online: win.navigator?.onLine !== false, connection: win.navigator?.connection })) return false;
  const send = () => sw.controller?.postMessage({ type: 'CACHE_OPTIONAL_SHELL' });
  if (typeof win.requestIdleCallback === 'function') win.requestIdleCallback(send, { timeout: 10_000 });
  else win.setTimeout(send, 5_000);
  return true;
}

export function createUpdateController({ isBusy = () => false, show = () => {}, hide = () => {} } = {}) {
  let waiting = null;
  let visible = false;
  let dismissed = false;
  const evaluate = () => {
    if (!waiting || dismissed) {
      if (visible) { hide(); visible = false; }
      return 'idle';
    }
    if (isBusy()) {
      if (visible) { hide(); visible = false; }
      return 'deferred';
    }
    if (!visible) { show(waiting); visible = true; }
    return 'shown';
  };
  return {
    /** A new version finished installing and waits for the learner. */
    offer(worker) { if (worker && worker !== waiting) { waiting = worker; dismissed = false; } return evaluate(); },
    /** Re-check after a route change or the end of an exam. */
    evaluate,
    /** "Để sau": hide until the next new version. */
    dismiss() { dismissed = true; return evaluate(); },
    /** The learner chose to reload: activate the waiting version. */
    accept() {
      // Another tab may have activated it already: then a plain reload is what is left to do.
      if (!waiting || ['activating', 'activated', 'redundant'].includes(waiting.state)) return false;
      waiting.postMessage({ type: 'SKIP_WAITING' });
      return true;
    },
    get waiting() { return waiting; },
    get visible() { return visible; },
  };
}

// ---
// DOM
// ---

function ensureStyles(doc) {
  if (doc.querySelector('link[data-app-health]')) return;
  const link = doc.createElement('link');
  link.rel = 'stylesheet';
  link.href = './css/app-health.css';
  link.dataset.appHealth = '';
  doc.head.append(link);
}

function region(doc) {
  let el = doc.getElementById('app-health');
  if (!el) {
    el = doc.createElement('div');
    el.id = 'app-health';
    el.className = 'app-health';
    doc.body.append(el);
  }
  return el;
}

/** A toast with plain-text content; `actions` are [label, onClick] pairs. */
function toast(doc, { kind, text, detail = '', actions = [], timeout = 0 }) {
  doc.querySelector(`.app-health__toast[data-kind="${kind}"]`)?.remove();
  const el = doc.createElement('div');
  el.className = `app-health__toast app-health__toast--${kind}`;
  el.dataset.kind = kind;
  el.setAttribute('role', kind === 'error' ? 'alert' : 'status');
  const body = doc.createElement('div');
  body.className = 'app-health__text';
  const strong = doc.createElement('strong');
  strong.textContent = text;
  body.append(strong);
  if (detail) {
    const small = doc.createElement('span');
    small.textContent = detail;
    body.append(small);
  }
  el.append(body);
  const buttons = doc.createElement('div');
  buttons.className = 'app-health__actions';
  for (const [label, onClick, primary] of actions) {
    const button = doc.createElement('button');
    button.type = 'button';
    button.className = primary ? 'app-health__btn app-health__btn--primary' : 'app-health__btn';
    button.textContent = label;
    button.addEventListener('click', () => onClick(button, el));
    buttons.append(button);
  }
  const close = doc.createElement('button');
  close.type = 'button';
  close.className = 'app-health__close';
  close.setAttribute('aria-label', 'Đóng thông báo');
  close.textContent = '×';
  close.addEventListener('click', () => el.remove());
  buttons.append(close);
  el.append(buttons);
  region(doc).append(el);
  if (timeout) setTimeout(() => el.remove(), timeout);
  return el;
}

async function copyText(doc, text) {
  try {
    await globalThis.navigator?.clipboard?.writeText(text);
    return true;
  } catch { /* fall back below */ }
  try {
    const area = doc.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.className = 'app-health__copy';
    doc.body.append(area);
    area.select();
    const ok = doc.execCommand?.('copy');
    area.remove();
    return Boolean(ok);
  } catch {
    return false;
  }
}

export function isStandalone(win) {
  try {
    return Boolean(win.matchMedia?.('(display-mode: standalone)').matches || win.navigator?.standalone);
  } catch {
    return false;
  }
}

function installErrorBoundary(win, doc) {
  const gate = createErrorGate();
  const report = (message, name, filename, stack) => {
    const online = win.navigator?.onLine !== false;
    const origin = win.location?.origin || '';
    if (shouldIgnoreError({ message, name, filename, origin, online })) return;
    lastError = `${routeLabel(win.location?.hash)} ${scrubMessage(message)} @ ${scrubMessage(errorWhere(stack, origin)) || '?'}`;
    if (!gate.allow()) return;
    const diagnostic = () => buildDiagnostic({
      version: appVersion(doc), hash: win.location?.hash, message, now: new Date(), online, standalone: isStandalone(win),
    });
    toast(doc, {
      kind: 'error',
      text: 'Có lỗi, thử tải lại',
      detail: 'Tiến độ đã lưu không bị mất.',
      timeout: 20_000,
      actions: [
        ['Tải lại', () => win.location.reload(), true],
        ['Báo lỗi', async (button, el) => {
          if (!isPreview()) {
            try {
              const { openNotices } = await import('./notices.js');
              el.remove(); // it would lie over the dialog
              openNotices({ report: 'App báo có lỗi.' });
              return;
            } catch { /* the form did not load: copy the diagnostic instead */ }
          }
          const ok = await copyText(doc, diagnostic());
          button.textContent = ok ? 'Đã chép' : 'Không chép được';
        }],
      ],
    });
  };
  win.addEventListener('error', (event) => {
    // Resource load failures (an <img>, a <script>) bubble here with no error object.
    if (!event.error && event.target && event.target !== win) return;
    report(errorMessage(event.error) || event.message || '', event.error?.name || '', event.filename || '', event.error?.stack);
  });
  win.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason;
    report(errorMessage(reason), reason?.name || '', '', reason?.stack);
  });
}

function installQuotaWarning(win, doc) {
  let last = -Infinity;
  win.addEventListener(STORAGE_QUOTA_EVENT, () => {
    const now = Date.now();
    if (now - last < QUOTA_TOAST_INTERVAL_MS) return;
    last = now;
    toast(doc, {
      kind: 'storage',
      text: 'Bộ nhớ trình duyệt đã đầy',
      detail: 'Tiến độ chưa đồng bộ đang được giữ tạm trong trang này. Hãy kết nối mạng để đồng bộ trước khi đóng ứng dụng.',
    });
  });
}

function installUpdatePrompt(win, doc) {
  const sw = win.navigator?.serviceWorker;
  if (!sw || win.location?.protocol === 'file:') return null;
  // Tells sw.js that this page can offer an update, so it waits for the click.
  win.caches?.open?.(UPDATE_UI_CACHE).catch(() => {});

  let reloading = false;
  let requested = false;
  const isBusy = () => isExamSittingActive({ doc, hash: win.location?.hash || '' });
  const reload = () => {
    // An exam may have started since the tap; the offer comes back after it.
    if (reloading || isBusy()) return;
    reloading = true;
    win.location.reload();
  };
  const controller = createUpdateController({
    isBusy,
    show: () => {
      toast(doc, {
        kind: 'update',
        text: 'Có bản cập nhật',
        detail: 'Tải lại để dùng phiên bản mới.',
        actions: [
          ['Tải lại', (button) => {
            button.disabled = true;
            requested = true;
            // The browser keeps the old worker until its downloads end, minutes on a slow network.
            // It reads code from the network first, so a plain reload brings the new version too.
            if (controller.accept()) win.setTimeout(reload, TAKEOVER_WAIT_MS);
            else reload();
          }, true],
          ['Để sau', () => controller.dismiss()],
        ],
      });
    },
    hide: () => doc.querySelector('.app-health__toast[data-kind="update"]')?.remove(),
  });

  sw.addEventListener('controllerchange', () => {
    // Only the learner's click reloads; the very first install also changes
    // the controller (clients.claim) and must not.
    if (requested) reload();
  });

  const watch = (registration) => {
    if (!registration) return;
    const offerIfWaiting = () => {
      if (registration.waiting && sw.controller) controller.offer(registration.waiting);
    };
    offerIfWaiting();
    registration.addEventListener('updatefound', () => {
      const installing = registration.installing;
      installing?.addEventListener('statechange', () => {
        if (installing.state === 'installed') offerIfWaiting();
      });
    });
    const check = () => { if (win.navigator.onLine !== false) registration.update().catch(() => {}); };
    win.setInterval(check, UPDATE_CHECK_INTERVAL_MS);
    doc.addEventListener('visibilitychange', () => { if (doc.visibilityState === 'visible') check(); });
  };
  sw.ready.then(watch).catch(() => {});

  // A deferred offer is re-checked when the screen changes or the exam ends.
  win.addEventListener('hashchange', () => controller.evaluate());
  win.setInterval(() => { if (controller.waiting) controller.evaluate(); }, DEFER_RECHECK_MS);
  return controller;
}

let installed = null;

/**
 * Mount the update prompt, the error boundary and the storage warning. Safe to
 * call more than once; returns the update controller (null without a service
 * worker) for tests.
 */
export function installAppHealth({ win = globalThis.window, doc = globalThis.document } = {}) {
  if (installed || !win || !doc?.body) return installed?.update ?? null;
  installed = { update: null };
  try { ensureStyles(doc); } catch { /* unstyled is still usable */ }
  installErrorBoundary(win, doc);
  installQuotaWarning(win, doc);
  try { installed.update = installUpdatePrompt(win, doc); } catch { /* no update prompt */ }
  // v67: actually ask for the optional shell (exam/tutor/voice) in the
  // background; scheduleOptionalShell existed but was never wired up.
  try { scheduleOptionalShell(win); } catch { /* optional routes runtime-cache on visit */ }
  return installed.update;
}
