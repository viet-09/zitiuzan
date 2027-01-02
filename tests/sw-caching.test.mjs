// Runs sw.js in a sandbox with an in-memory CacheStorage and a scripted fetch, to check the
// caching rules themselves rather than the text of the worker.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ORIGIN = 'https://n2.test';
const source = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
const VERSION = source.match(/const CACHE_NAME = '(n2-journal-v\d+)'/)[1];

const keyOf = (request) => new URL(typeof request === 'string' ? request : request.url, `${ORIGIN}/`).href;

class FakeCache {
  constructor() { this.entries = new Map(); }
  async match(request) { return this.entries.get(keyOf(request))?.clone(); }
  // Like the real Cache, put() replaces an entry by appending it, so keys() stays in write order.
  async put(request, response) {
    const key = keyOf(request);
    this.entries.delete(key);
    this.entries.set(key, response);
  }
  async addAll(requests) {
    for (const request of requests) {
      const response = await sandbox.fetch({ url: keyOf(request), method: 'GET', mode: 'cors', destination: '' });
      if (!response.ok) throw new TypeError(`addAll: ${request} ${response.status}`);
      await this.put(request, response);
    }
  }
  async keys() { return [...this.entries.keys()].map((url) => ({ url })); }
  async delete(request) { return this.entries.delete(keyOf(request)); }
}

class FakeCacheStorage {
  constructor() { this.stores = new Map(); }
  async open(name) {
    if (!this.stores.has(name)) this.stores.set(name, new FakeCache());
    return this.stores.get(name);
  }
  async keys() { return [...this.stores.keys()]; }
  async has(name) { return this.stores.has(name); }
  async delete(name) { return this.stores.delete(name); }
  async match(request) {
    for (const store of this.stores.values()) {
      const hit = await store.match(request);
      if (hit) return hit;
    }
    return undefined;
  }
}

function reply(body, status = 200) {
  const response = new Response(body, { status });
  Object.defineProperty(response, 'type', { value: 'basic' });
  return response;
}

let sandbox;
let network;
function loadWorker() {
  const listeners = {};
  network = { calls: [], handler: (request) => reply(`net:${request.url}`) };
  sandbox = {
    URL, Response, Promise, console,
    caches: new FakeCacheStorage(),
    fetch: async (request) => {
      network.calls.push(keyOf(request));
      return network.handler(request);
    },
    self: {
      location: { origin: ORIGIN },
      addEventListener: (type, fn) => { listeners[type] = fn; },
      skipWaiting: () => { sandbox.self.skipped = (sandbox.self.skipped || 0) + 1; },
      clients: { claim: async () => {} },
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(`${source}\n;self.__shell = APP_SHELL; self.__core = CORE_SHELL; self.__optional = OPTIONAL_SHELL; self.__imageLimit = IMAGE_CACHE_LIMIT;`, sandbox);
  return { listeners, caches: sandbox.caches, shell: sandbox.self.__shell, core: sandbox.self.__core, optional: sandbox.self.__optional, imageLimit: sandbox.self.__imageLimit };
}

/** Fires a fetch event; resolves once the response and every waitUntil promise have settled. */
async function dispatch(listeners, path, { destination = '', mode = 'cors', method = 'GET' } = {}) {
  const waits = [];
  let responded = null;
  const event = {
    request: { url: new URL(path, `${ORIGIN}/`).href, destination, mode, method },
    respondWith: (promise) => { responded = Promise.resolve(promise); },
    waitUntil: (promise) => { waits.push(promise); },
  };
  listeners.fetch(event);
  if (!responded) return { handled: false };
  let response = null;
  let error = null;
  try { response = await responded; } catch (caught) { error = caught; }
  for (let settled = 0; settled < waits.length; settled += 1) await Promise.allSettled(waits.slice(settled));
  return { handled: true, response, error, text: response ? await response.text() : null };
}

async function lifecycle(listeners, type) {
  const waits = [];
  listeners[type]({ waitUntil: (promise) => waits.push(promise) });
  await Promise.all(waits);
}

test('install precaches the core shell; optional routes cache on request', async () => {
  const { listeners, caches, shell, core, optional } = loadWorker();
  await lifecycle(listeners, 'install');
  const cache = caches.stores.get(VERSION);
  assert.equal(cache.entries.size, core.length);
  assert.ok(core.length < shell.length);
  assert.ok(await cache.match('./data/lessons.json'));
  const waits = [];
  listeners.message({ data: { type: 'CACHE_OPTIONAL_SHELL' }, waitUntil: (promise) => waits.push(promise) });
  await Promise.all(waits);
  assert.equal(cache.entries.size, shell.length);
  assert.ok(optional.length > 0);
});

test('a version bump drops old app shells but keeps the image and data caches', async () => {
  const { listeners, caches } = loadWorker();
  for (const name of ['n2-journal-v1', 'n2-images', 'n2-data', 'unrelated']) await caches.open(name);
  await lifecycle(listeners, 'activate');
  assert.deepEqual((await caches.keys()).sort(), ['n2-data', 'n2-images', 'unrelated']);
});

test('book scans and pet skins are cache-first in their own capped image cache', async () => {
  const { listeners, caches, imageLimit } = loadWorker();
  assert.ok(imageLimit >= 200 && imageLimit <= 1000);
  const scan = 'data/book/images/grammar/g1d1_p14_1.webp';

  const first = await dispatch(listeners, scan, { destination: 'image' });
  assert.equal(first.text, `net:${ORIGIN}/${scan}`);
  assert.ok(caches.stores.get('n2-images').entries.has(`${ORIGIN}/${scan}`));
  assert.equal(caches.stores.has(VERSION), false, 'images stay out of the versioned cache');

  network.handler = () => { throw new TypeError('offline'); };
  const again = await dispatch(listeners, scan, { destination: 'image' });
  assert.equal(again.text, `net:${ORIGIN}/${scan}`, 'served from the image cache with no network');
  assert.equal(network.calls.length, 1);

  // A skin loaded as a CSS background is matched by its extension too.
  network.handler = (request) => reply(`net:${request.url}`);
  await dispatch(listeners, 'assets/pets/skins/fox-high-noon.webp');
  assert.ok(caches.stores.get('n2-images').entries.has(`${ORIGIN}/assets/pets/skins/fox-high-noon.webp`));
});

test('the image cache keeps the most recently used entries up to its cap', async () => {
  const { listeners, caches, imageLimit } = loadWorker();
  const image = (n) => `data/book/images/vocabulary/v${n}.webp`;
  for (let n = 0; n < imageLimit; n += 1) await dispatch(listeners, image(n), { destination: 'image' });
  // Touch the oldest entry, then overflow the cap by five.
  await dispatch(listeners, image(0), { destination: 'image' });
  for (let n = imageLimit; n < imageLimit + 5; n += 1) await dispatch(listeners, image(n), { destination: 'image' });

  const entries = caches.stores.get('n2-images').entries;
  assert.equal(entries.size, imageLimit);
  assert.ok(entries.has(`${ORIGIN}/${image(0)}`), 'a recently viewed image survives the trim');
  for (let n = 1; n <= 5; n += 1) assert.equal(entries.has(`${ORIGIN}/${image(n)}`), false, `${image(n)} should be evicted`);
  assert.ok(entries.has(`${ORIGIN}/${image(imageLimit + 4)}`));
});

test('lesson data is network-first, falling back to the cache only when the network fails', async () => {
  const { listeners, caches } = loadWorker();
  const url = 'data/book/grammar.json';
  const cached = await caches.open('n2-data');
  await cached.put(url, reply('old deploy'));

  network.handler = () => reply('new deploy');
  assert.equal((await dispatch(listeners, url)).text, 'new deploy', 'a fresh copy beats the cached one');
  assert.equal(await (await cached.match(url)).text(), 'new deploy', 'and replaces it for offline use');

  network.handler = () => { throw new TypeError('offline'); };
  assert.equal((await dispatch(listeners, url)).text, 'new deploy', 'offline falls back to the cache');

  network.handler = () => reply('down', 503);
  assert.equal((await dispatch(listeners, url)).text, 'new deploy', 'a server error falls back to the cache');

  network.handler = () => reply('missing', 404);
  assert.equal((await dispatch(listeners, url)).response.status, 404, 'a 404 is passed on, not masked');

  network.handler = () => { throw new TypeError('offline'); };
  const uncached = await dispatch(listeners, 'data/kanji-strokes.json');
  assert.ok(uncached.error, 'with nothing cached an offline fetch fails as a network error');
});

test('the precached lessons index answers offline before any runtime copy exists', async () => {
  const { listeners } = loadWorker();
  await lifecycle(listeners, 'install');
  network.handler = () => { throw new TypeError('offline'); };
  assert.equal((await dispatch(listeners, 'data/lessons.json')).text, `net:${ORIGIN}/data/lessons.json`);
});

test('config.json, cross-origin and non-GET requests are left to the network, uncached', async () => {
  const { listeners, caches } = loadWorker();
  assert.equal((await dispatch(listeners, 'config.json')).handled, false);
  assert.equal((await dispatch(listeners, 'https://abc.supabase.co/rest/v1/x')).handled, false);
  assert.equal((await dispatch(listeners, 'https://fonts.gstatic.com/a.woff2', { destination: 'font' })).handled, false);
  assert.equal((await dispatch(listeners, 'data/lessons.json', { method: 'POST' })).handled, false);
  // How js/boot.js and js/route-loader.js ask whether the network is really back.
  assert.equal((await dispatch(listeners, 'manifest.webmanifest', { method: 'HEAD' })).handled, false);
  assert.equal(caches.stores.size, 0);
});

test('offline navigation falls back to the cached index.html', async () => {
  const { listeners } = loadWorker();
  await lifecycle(listeners, 'install');
  network.handler = () => { throw new TypeError('offline'); };
  const page = await dispatch(listeners, 'some/route', { mode: 'navigate' });
  assert.equal(page.text, `net:${ORIGIN}/index.html`);
});

/** Every module js/app.js loads, as the exact specifier URL ('./js/x.js?v=N'). */
function moduleGraph() {
  const found = new Set();
  const visit = (url) => {
    if (found.has(url)) return;
    found.add(url);
    const file = path.join(root, url.split('?')[0]);
    const code = fs.readFileSync(file, 'utf8');
    const specifiers = [
      ...code.matchAll(/^\s*(?:import|export)\s[^'"`;]*?\sfrom\s*['"](\.[^'"]+)['"]/gm),
      ...code.matchAll(/^\s*import\s*['"](\.[^'"]+)['"]/gm),
      ...code.matchAll(/\bimport\(\s*['"](\.[^'"]+)['"]\s*\)/g),
    ].map((match) => match[1]);
    for (const specifier of specifiers) {
      const target = new URL(specifier, `${ORIGIN}/${url.replace(/^\.\//, '')}`);
      visit(`.${target.pathname}${target.search}`);
    }
  };
  const index = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const entry = index.match(/<script type="module" src="([^"]+)"/)[1];
  visit(`./${entry}`);
  // Classic scripts in <head> (js/boot.js) run before the module graph and are shell too.
  for (const [, src] of index.matchAll(/<script src="([^"]+)"><\/script>/g)) found.add(`./${src}`);
  return found;
}

test('the app shell holds the whole module graph, so the app starts offline after one visit', () => {
  const { shell } = loadWorker();
  const graph = moduleGraph();
  assert.ok(graph.size > 20);
  const shellModules = new Set(shell.filter((url) => /\.m?js(\?|$)/.test(url)));
  for (const url of graph) assert.ok(shellModules.has(url), `${url} is imported but not precached in sw.js`);
  for (const url of shellModules) assert.ok(graph.has(url), `${url} is precached but nothing imports it`);
  for (const url of shell) {
    assert.ok(fs.existsSync(path.join(root, url === './' ? 'index.html' : url.split('?')[0])), `${url} does not exist`);
  }
  const stylesheets = [...fs.readFileSync(path.join(root, 'index.html'), 'utf8').matchAll(/rel="stylesheet" href="(css\/[^"]+)"/g)].map((match) => match[1]);
  assert.ok(stylesheets.length >= 1);
  for (const stylesheet of stylesheets) assert.ok(shell.includes(`./${stylesheet}`), `${stylesheet} is not precached`);
});

test('the app shell stays small: no book data, page scans or cosmetic skins', () => {
  const { shell } = loadWorker();
  let bytes = 0;
  for (const url of shell) bytes += fs.statSync(path.join(root, url === './' ? 'index.html' : url.split('?')[0])).size;
  // 2.1 MB since v52 (js/study-state-sync.js, +35 KB uncompressed); 2.2 MB since v53, whose
  // listening practice (dictation, transcript aids, shadowing: ~95 KB uncompressed) must open
  // offline too; 2.35 MB since v54, whose kanji detail sheet and drills (~85 KB uncompressed
  // with their styles) must open offline too; 2.5 MB since v55, whose grammar drills (model,
  // pattern table, page and styles: ~115 KB uncompressed) must open offline too; 2.6 MB since
  // v56, whose vocabulary drills and pronunciation (model, page, speech and styles: ~75 KB
  // uncompressed) must open offline too; 2.75 MB since v57, whose mock exam scoring, results,
  // progress chart and pass estimate (~90 KB uncompressed with their styles) must open
  // offline too; 2.8 MB since v58, whose tutor context, practice questions and their
  // styles (~30 KB uncompressed) must open offline too; 2.9 MB since v59, whose exam
  // readiness, weekly report and achievements (models, views and styles: ~85 KB
  // uncompressed, none of it on the first screen) must open offline too; 2.95 MB since
  // the v61 explanation producer and its deriver (~43 KB uncompressed, lazy routes only,
  // core and gzip budgets in tests/phone-light-v62.test.mjs unchanged) must explain a
  // wrong answer offline too. Still no data, scans or skins.
  assert.ok(bytes < 2_950_000, `app shell is ${bytes} bytes`);
  for (const url of shell) assert.doesNotMatch(url, /data\/book\/|assets\/pets\/skins\/|\.png$(?<!icons\/[\w-]+\.png)/);
});


// ── updates wait for the learner (js/app-health.js shows the prompt) ─────────

test('a new version waits for the learner once pages can offer the update', async () => {
  const { listeners, caches } = loadWorker();
  await caches.open('n2-update-ui');
  await lifecycle(listeners, 'install');
  assert.equal(sandbox.self.skipped || 0, 0, 'no skipWaiting on install');
  listeners.message({ data: { type: 'SOMETHING_ELSE' } });
  assert.equal(sandbox.self.skipped || 0, 0);
  listeners.message({ data: { type: 'SKIP_WAITING' } });
  assert.equal(sandbox.self.skipped, 1, 'the click activates it');
});

test('a page from before the prompt existed still gets the update at once', async () => {
  const { listeners } = loadWorker();
  await lifecycle(listeners, 'install');
  assert.equal(sandbox.self.skipped, 1);
});

test('activation drops every retired app cache but keeps images, data and the prompt marker', async () => {
  const { listeners, caches } = loadWorker();
  for (const name of ['n2-journal-v1', 'n2-journal-v47', 'n2-fonts-old', 'n2-images', 'n2-data', 'n2-update-ui', 'unrelated']) await caches.open(name);
  await caches.open(VERSION);
  await lifecycle(listeners, 'activate');
  assert.deepEqual((await caches.keys()).sort(), [VERSION, 'n2-data', 'n2-images', 'n2-update-ui', 'unrelated'].sort());
});

test('activation trims the image cache to its limit, oldest first', async () => {
  const { listeners, caches, imageLimit } = loadWorker();
  const images = await caches.open('n2-images');
  for (let i = 0; i < imageLimit + 5; i += 1) await images.put(`${ORIGIN}/img${i}.webp`, reply('x'));
  await lifecycle(listeners, 'activate');
  const keys = await images.keys();
  assert.equal(keys.length, imageLimit);
  assert.equal(keyOf(keys[0]), `${ORIGIN}/img5.webp`);
});
