const CACHE_NAME = 'n2-journal-v112';
// Runtime caches that outlive a version bump. Page scans and pet skins never change
// under the same URL, and lesson data is always fetched network-first, so neither has
// to be thrown away (and downloaded again) each time the app shell changes.
const IMAGE_CACHE = 'n2-images';
const DATA_CACHE = 'n2-data';
const AUDIO_CACHE = 'n2-audio-v1';
// ~400 images is about 20 MB of WebP page strips: a few lessons' worth of book pages.
const IMAGE_CACHE_LIMIT = 400;
// Exists once a page that can show the "Có bản cập nhật" prompt (js/app-health.js)
// has run. Until then an update cannot be offered, so it activates at once as before.
const UPDATE_UI_CACHE = 'n2-update-ui';
// Everything else this app ever cached is dropped when a new version activates.
const KEPT_CACHES = new Set([IMAGE_CACHE, DATA_CACHE, UPDATE_UI_CACHE, AUDIO_CACHE]);

// Everything the app needs to start offline after one visit: the page, the styles, the
// boot script and the whole module graph of js/app.js — the routes it imports on first
// visit (js/route-loader.js) and the pet companion it imports on mount included.
// The URLs must match the import specifiers exactly, ?v= included, or the cache misses.
// tests/sw-caching.test.mjs recomputes the graph and fails if a module is missing here.
const CORE_SHELL = [
  './',
  './index.html',
  './offline.html',
  './manifest.webmanifest',
  './icons/app-icon.svg',
  './icons/app-icon-192.png',
  './icons/app-icon-512.png',
  './icons/apple-touch-icon.png',
  './icons/app-icon-maskable-192.png',
  './icons/app-icon-maskable-512.png',
  './css/styles.css?v=112',
  './css/ux.css?v=112',
  './css/learning.css?v=112',
  './js/boot.js?v=112',
  './js/app.js?v=112',
  './js/account-storage.js',
  './js/answer-explanation.js',
  './js/answer-explanation-producer.js',
  './js/explanation-derive.js',
  './js/audio-source.js',
  './js/audio-cache.js',
  './js/auth.js',
  './js/book-content.js?v=112',
  './js/book-layout.js',
  './js/book-viewer.js',
  './js/completion-service.js',
  './js/completion.js',
  './js/config.js',
  './js/dashboard-state.js',
  './js/dashboard.js',
  './js/exam-chart.js',
  './js/exam-content.js',
  './js/exam-history.js',
  './js/exam-review-items.js',
  './js/exam-score.js',
  './js/exam-session.js',
  './js/fsrs.js',
  './js/furigana.js',
  './js/gemini.js',
  './js/kanji-hanviet.js',
  './js/kanji-readings.js',
  './js/kanji-sheet-store.js',
  './js/kanji-sheet.js?v=112',
  './js/kanji-stroke-match.js',
  './js/kanji-strokes.js',
  './js/kanji-writing.js?v=112',
  './js/knowledge-items.js',
  './js/learning-engine.js',
  './js/learning-diagnostics.js',
  './js/leech-clinic.js',
  './js/cram.js',
  './js/confusable-pairs.js',
  './js/calibration.js',
  './js/learning-state.js',
  './js/lesson-audio.js',
  './js/lesson-review.js',
  './js/lesson.js',
  './js/modal-dialog.js',
  './js/pet.js?v=112',
  './js/pet-art.js?v=112',
  './js/pet-companion.js?v=112',
  './js/pet-companion-state.js?v=112',
  './js/pet-motion.js?v=112',
  './js/placement.js',
  './js/profile-avatar.js',
  './js/profile-page.js',
  './js/profile.js',
  './js/question-types.js',
  './js/quiz-items.js',
  './js/review-migrations.js',
  './js/review-recovery.js',
  './js/review-sync.js',
  './js/review.js',
  './js/router.js',
  './js/session-page.js',
  './js/store.js',
  './js/review-load.js',
  './js/study-session.js',
  './js/session-plan.js',
  './js/type-progress.js',
  './js/dictation-records.js',
  './js/study-time.js',
  './js/supabase.js',
  './js/sync.js',
  './js/tutor-prompt.js',
  './js/ai-practice.js',
  './js/activity-log.js',
  './js/local-days.js',
  './js/feature-panels.js',
  './js/study-plan.js',
  './js/daily-goal.js',
  './js/feature-runtime.js',
  './js/stats-page.js',
  './js/streak.js',
  './js/streak-view.js',
  './js/study-stats.js',
  './js/readiness.js',
  './js/weekly-report.js',
  './js/achievements.js',
  './js/achievement-watch.js',
  './js/progress-views.js',
  './js/viewport-fit.js?v=112',
  './js/preview-mode.js',
  './js/auth-gate.js',
  './js/route-loader.js',
  './js/theme.js',
  './js/settings-dialog.js',
  './js/onboarding.js',
  './js/resume.js',
  './js/study-state-sync.js',
  './js/study-state-adapters.js',
  './js/mined-store.js',
  './js/shadowing-store.js',
  './js/app-health.js',
  './js/release-notes.js',
  './css/app-health.css',
  './js/learning-features.js',
  './js/learning-prefs.js',
  './js/mistake-notebook.js',
  './js/notebook-page.js',
  './js/listening-tools.js',
  './js/listening-practice.js',
  './js/jp-compare.js',
  './js/dictation.js',
  './js/transcript-tools.js',
  './js/word-lookup.js',
  './js/shadowing.js',
  './js/quick-search.js',
  './js/search-index.js',
  './js/kanji-study.js',
  './js/kanji-due.js',
  './js/kanji-data.js',
  './js/kanji-detail.js',
  './js/grammar-due.js',
  './js/grammar-meta.js',
  './js/grammar-study.js',
  './js/html.js',
  './js/vocab-due.js',
  './js/vocab-study.js',
  './js/speech.js',
  './vendor/supabase.js',
  './assets/pets/fox-motion-atlas.webp',
  './data/lessons.json',
];

// Optional routes are part of the full shell, but they do not block install or
// spend mobile data up front. The page asks for them when the network is suitable;
// opening one directly still runtime-caches it through the fetch handler below.
const OPTIONAL_SHELL = [
  './js/exam-drill.js',
  './js/exam-question.js',
  './js/exam-results.js',
  './js/exam.js',
  './js/leaderboard.js',
  './js/live.js',
  './js/notices.js',
  './js/tutor.js',
  './js/tutor-context.js',
  './js/voice.js',
  './js/shadowing-session.js',
  './js/sentence-mining.js',
  './js/data-transfer.js',
  './js/offline-packs.js',
  './js/kanji-drills.js',
  './js/grammar-drills.js',
  './js/vocab-drills.js',
  './assets/pets/rabbit-motion-atlas.webp',
];

const APP_SHELL = [...CORE_SHELL, ...OPTIONAL_SHELL];

// A new version installs in the background and then waits: the page offers
// "Có bản cập nhật · Tải lại" and only the learner's click (a SKIP_WAITING
// message) swaps it in, so a deploy never reloads a lesson or an exam under them.
// A page from before that prompt existed cannot offer it, so for one of those
// the new version takes over at once, as every version used to.
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(CORE_SHELL))
      .then(() => caches.has(UPDATE_UI_CACHE))
      .then((pagesCanPrompt) => { if (!pagesCanPrompt) return self.skipWaiting(); })
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
  if (event.data && event.data.type === 'CACHE_OPTIONAL_SHELL') {
    event.waitUntil?.(caches.open(CACHE_NAME).then((cache) => Promise.allSettled(
      OPTIONAL_SHELL.map((url) => (cache.add ? cache.add(url) : fetch(url).then((response) => response.ok && cache.put(url, response)))),
    )).catch(() => {}));
  }
});

/** Old app-shell versions and any retired cache go; the image LRU and lesson data stay. */
function isStaleCache(key) {
  return key !== CACHE_NAME && !KEPT_CACHES.has(key) && key.startsWith('n2-');
}

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter(isStaleCache).map((key) => caches.delete(key))))
      .then(() => trimImageCache())
      .catch(() => {})
      .then(() => self.clients.claim())
  );
});

const isImage = (request, url) => request.destination === 'image'
  || /\.(?:webp|png|jpe?g|gif|svg|avif)$/i.test(url.pathname);
const isData = (url) => /\/data\/.+\.json$/.test(url.pathname);

/** Drops the oldest entries (Cache keys keep insertion order) beyond the limit. */
let trimming = null;
function trimImageCache() {
  trimming ||= caches.open(IMAGE_CACHE)
    .then((cache) => cache.keys().then((keys) => Promise.all(
      keys.slice(0, Math.max(0, keys.length - IMAGE_CACHE_LIMIT)).map((key) => cache.delete(key)),
    )))
    .finally(() => { trimming = null; });
  return trimming;
}

/**
 * Cache-first from IMAGE_CACHE (or the precached shell). A hit is written back so it
 * moves to the end of the key order, which makes the trim drop the least recently used.
 */
function imageResponse(event, request) {
  return caches.open(IMAGE_CACHE).then((cache) => cache.match(request).then((cached) => {
    if (cached) {
      event.waitUntil(cache.put(request, cached.clone()).catch(() => {}));
      return cached;
    }
    return caches.match(request).then((shell) => shell || fetch(request).then((response) => {
      if (response.ok && response.type === 'basic') {
        const copy = response.clone();
        event.waitUntil(cache.put(request, copy).then(trimImageCache).catch(() => {}));
      }
      return response;
    }));
  }));
}

/**
 * Lesson data is network-first: after a deploy the new modules must read the new JSON,
 * never a cached copy from before it. The cache only answers when the network fails
 * (offline, or a server error).
 */
function dataResponse(event, request) {
  const fallback = (otherwise) => caches.match(request).then((cached) => cached || otherwise());
  return fetch(request).then((response) => {
    if (response.ok) {
      const copy = response.clone();
      event.waitUntil(caches.open(DATA_CACHE).then((cache) => cache.put(request, copy)).catch(() => {}));
      return response;
    }
    return response.status >= 500 ? fallback(() => response) : response;
  }, (error) => fallback(() => Promise.reject(error)));
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.endsWith('/config.json')) return;

  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).catch(() => caches.match('./index.html').then((cached) => cached || caches.match('./offline.html'))));
    return;
  }
  if (isData(url)) {
    event.respondWith(dataResponse(event, request));
    return;
  }
  if (isImage(request, url)) {
    event.respondWith(imageResponse(event, request));
    return;
  }

  event.respondWith(caches.match(request).then((cached) => {
    const fresh = fetch(request).then((response) => {
      // Clone before handing the response on: once the page starts reading the
      // body a later clone() throws, and the file silently never reaches the
      // cache — which is what kept runtime-loaded modules from working offline.
      if (response.ok) {
        const copy = response.clone();
        event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)).catch(() => {}));
      }
      return response;
    });
    // Cached content works offline. Ignore background revalidation failures
    // rather than producing unhandled promise rejections when the phone is offline.
    // A stale module can import symbols that changed in another deployment.
    // Keep offline fallback while checking the code graph together online.
    if (cached && ['script', 'style'].includes(request.destination)) {
      return fresh.then(response => response.ok ? response : cached).catch(() => cached);
    }
    if (cached) {
      event.waitUntil(fresh.catch(() => {}));
      return cached;
    }
    return fresh;
  }));
});
