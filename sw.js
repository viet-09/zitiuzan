const CACHE_NAME = 'n2-journal-v47';
const APP_SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icons/app-icon.svg',
  './icons/app-icon-192.png',
  './icons/app-icon-512.png',
  './icons/apple-touch-icon.png',
  './css/styles.css?v=47',
  './js/app.js?v=47',
  './js/exam-content.js',
  './js/review-recovery.js',
  './js/pet.js?v=47',
  './js/pet-art.js?v=47',
  './js/pet-companion.js?v=47',
  './js/pet-companion-state.js?v=47',
  './js/pet-motion.js?v=47',
  './js/kanji-writing.js?v=47',
  './js/viewport-fit.js?v=47',
  './js/profile-avatar.js',
  './assets/pets/fox-motion-atlas.webp',
  './assets/pets/rabbit-motion-atlas.webp',
  // The cosmetic skin atlases are deliberately NOT precached. They total
  // ~13.6 MB and a learner typically equips one, so precaching them all
  // made the very first app load download a dozen unused megabytes over
  // mobile data — and any single failed asset aborts `cache.addAll`,
  // which fails the whole service worker install. The fetch handler below
  // runtime-caches a skin the first time it is actually shown.
  './vendor/supabase.js',
  './data/lessons.json',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith('n2-journal-v') && key !== CACHE_NAME).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.endsWith('/config.json')) return;

  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).catch(() => caches.match('./index.html')));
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
