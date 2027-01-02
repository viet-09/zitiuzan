// v60 quality budgets, enforced so they cannot regress quietly:
//   · the JavaScript the first screen loads (index.html's classic scripts and the static import
//     graph of js/app.js, the vendored Supabase client included) stays under a fixed budget;
//   · the routes that load on first visit (js/route-loader.js lazyRoute) stay out of that graph,
//     and every one of their chunks is precached in sw.js APP_SHELL under the URL it is imported
//     by, so each route opens offline after one visit;
//   · the stylesheets stay under a fixed total;
//   · every module is imported under one URL across js/, index.html and sw.js.
// Raise a budget only with a reason in the comment beside it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const size = (file) => fs.statSync(path.join(root, file)).size;

/** First-screen JS, bytes uncompressed: 1.01 MB at v60; v80 dropped 85 KB of the vendored Supabase client. */
export const FIRST_SCREEN_JS_BUDGET = 975_000;
/** All stylesheets, bytes uncompressed: 352 KB at v60. */
export const CSS_BUDGET = 370_000;

const STATIC_IMPORT = /(?:^|[;\n}])\s*(?:import\s+(?:[\w*{}\s,$]+\s+from\s+)?|export\s+(?:\*(?:\s+as\s+\w+)?|\{[^}]*\})\s+from\s+)['"](\.{1,2}\/[^'"]+)['"]/g;
const DYNAMIC_IMPORT = /\bimport\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)/g;

/** Module files reachable from `entry` (a repo path) by the given import patterns. */
function graph(entry, patterns) {
  const seen = new Set();
  const stack = [entry];
  while (stack.length) {
    const file = stack.pop().split('?')[0];
    if (seen.has(file)) continue;
    seen.add(file);
    const source = read(file);
    for (const pattern of patterns) {
      for (const [, specifier] of source.matchAll(pattern)) stack.push(path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier)));
    }
  }
  return seen;
}

const index = read('index.html');
const entry = index.match(/<script type="module" src="([^"]+)"/)[1].split('?')[0];
const classicScripts = [...index.matchAll(/<script src="([^"]+)"><\/script>/g)].map((match) => match[1].split('?')[0]);
const staticGraph = graph(entry, [STATIC_IMPORT]);

test('v60 budget: the first screen loads at most 975 KB of JavaScript (uncompressed)', () => {
  assert.ok(staticGraph.has('vendor/supabase.js'), 'the import graph is followed through ../ paths');
  const bytes = [...staticGraph, ...classicScripts].reduce((sum, file) => sum + size(file), 0);
  assert.ok(bytes < FIRST_SCREEN_JS_BUDGET, `first-screen JS is ${bytes} bytes (budget ${FIRST_SCREEN_JS_BUDGET})`);
});

test('v80: the vendored Supabase client has what the app uses and leaves out realtime and storage', async () => {
  assert.ok(size('vendor/supabase.js') < 118_000, `${size('vendor/supabase.js')} bytes: rebuild it with npm run build:vendor`);
  const { createClient } = await import('../vendor/supabase.js');
  const client = createClient('https://fixture.supabase.co', 'key', { auth: { persistSession: false, autoRefreshToken: false } });
  for (const used of [client.from, client.rpc, client.functions.invoke, client.auth.getSession, client.auth.signInWithOAuth]) assert.equal(typeof used, 'function');
  // The client tells realtime about every new token and every sign-out.
  assert.doesNotThrow(() => { client._handleTokenChanged('SIGNED_IN', 'CLIENT', 'token'); client._handleTokenChanged('SIGNED_OUT', 'CLIENT'); });
  assert.throws(() => client.channel('x'), TypeError);
});

test('v113: without passkeys and wallets the client still signs in with Google, keeps a session and signs out', async () => {
  const { createClient } = await import('../vendor/supabase.js');
  const key = 'sb-fixture-auth-token';
  const session = { access_token: 'a.b.c', refresh_token: 'r', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 'user-1' } };
  const store = new Map([[key, JSON.stringify(session)]]);
  const storage = { getItem: (name) => store.get(name) ?? null, setItem: (name, value) => store.set(name, value), removeItem: (name) => store.delete(name) };
  const requests = [];
  const client = createClient('https://fixture.supabase.co', 'key', {
    auth: { storage, storageKey: key, persistSession: true, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: async (url, init) => { requests.push(`${init.method} ${new URL(url).pathname}`); return new Response(null, { status: 204 }); } },
  });
  const events = [];
  client.auth.onAuthStateChange((event) => { events.push(event); });
  assert.equal((await client.auth.getSession()).data.session.user.id, 'user-1');
  const { data, error } = await client.auth.signInWithOAuth({ provider: 'google', options: { skipBrowserRedirect: true } });
  assert.equal(error, null);
  assert.match(data.url, /\/auth\/v1\/authorize\?provider=google/);
  // Signing out goes through the admin part of the library, so that part must stay in the build.
  assert.equal((await client.auth.signOut()).error, null);
  assert.deepEqual(requests, ['POST /auth/v1/logout']);
  assert.equal(store.has(key), false, 'the session is gone from this device');
  assert.ok(events.includes('SIGNED_OUT'));
});

/** The routes app.js loads on first visit: [specifier, module file]. */
function lazyChunks() {
  const app = read('js/app.js');
  const chunks = [...app.matchAll(DYNAMIC_IMPORT)].map(([, specifier]) => [specifier, path.posix.join('js', specifier.split('?')[0])]);
  return [...new Map(chunks).entries()];
}

test('v60 budget: every lazily loaded route stays off the first screen and is listed in the full shell under its import URL', () => {
  const chunks = lazyChunks();
  assert.ok(chunks.length >= 12, `found ${chunks.length} lazy route chunks`);
  const worker = read('sw.js');
  const shell = new Set([...worker.matchAll(/'\.\/(?:js|css|vendor|assets|data)\/[^']+'/g)].map((match) => match[0].slice(1, -1)));
  for (const [specifier, file] of chunks) {
    assert.ok(!staticGraph.has(file), `${file} is a lazy route but the first screen imports it statically`);
    assert.ok(shell.has(`./js/${specifier.replace(/^\.\//, '')}`), `${specifier} (a route chunk) is not in sw.js APP_SHELL`);
    // What the chunk itself imports is precached too (offline on first visit of the route).
    for (const dependency of graph(file, [STATIC_IMPORT])) {
      const listed = [...shell].some((url) => url.split('?')[0] === `./${dependency}`);
      assert.ok(listed, `${dependency} (imported by the ${file} route) is not in sw.js APP_SHELL`);
    }
  }
  for (const name of ['lesson', 'exam', 'tutor', 'voice', 'review', 'stats-page', 'profile-page', 'notebook-page', 'kanji-drills', 'grammar-drills', 'vocab-drills', 'session-page', 'leaderboard']) {
    assert.ok(chunks.some(([, file]) => file === `js/${name}.js`), `js/${name}.js loads on first visit`);
  }
});

test('v60 budget: all stylesheets together stay under 370 KB (uncompressed)', () => {
  const sheets = fs.readdirSync(path.join(root, 'css')).filter((name) => name.endsWith('.css'));
  const bytes = sheets.reduce((sum, name) => sum + size(`css/${name}`), 0);
  assert.ok(bytes < CSS_BUDGET, `CSS is ${bytes} bytes (budget ${CSS_BUDGET})`);
  // Every stylesheet is either linked by index.html or loaded by the app, never orphaned.
  for (const name of sheets) {
    const used = index.includes(`css/${name}`) || fs.readdirSync(path.join(root, 'js')).some((file) => read(`js/${file}`).includes(`css/${name}`));
    assert.ok(used, `css/${name} is never loaded`);
  }
});

test('v60 budget: no module or stylesheet is loaded under two URLs (index.html, sw.js and every import)', () => {
  const uses = new Map();
  const note = (file, url, where) => {
    if (!uses.has(file)) uses.set(file, new Map());
    const byUrl = uses.get(file);
    if (!byUrl.has(url)) byUrl.set(url, new Set());
    byUrl.get(url).add(where);
  };
  for (const name of fs.readdirSync(path.join(root, 'js')).filter((file) => file.endsWith('.js'))) {
    const source = read(`js/${name}`);
    for (const pattern of [STATIC_IMPORT, DYNAMIC_IMPORT]) {
      for (const [, specifier] of source.matchAll(pattern)) {
        const file = path.posix.normalize(path.posix.join('js', specifier.split('?')[0]));
        note(file, specifier.includes('?') ? specifier.slice(specifier.indexOf('?')) : '', `js/${name}`);
      }
    }
  }
  for (const [, url] of index.matchAll(/(?:src|href)="((?:js|css)\/[^"]+)"/g)) note(url.split('?')[0], url.includes('?') ? url.slice(url.indexOf('?')) : '', 'index.html');
  const worker = read('sw.js');
  for (const [, url] of worker.matchAll(/'\.\/((?:js|css|vendor)\/[^']+)'/g)) note(url.split('?')[0], url.includes('?') ? url.slice(url.indexOf('?')) : '', 'sw.js');
  const split = [...uses].filter(([, byUrl]) => byUrl.size > 1)
    .map(([file, byUrl]) => `${file}: ${[...byUrl].map(([query, where]) => `"${query || '(no query)'}" in ${[...where].join(', ')}`).join(' vs ')}`);
  assert.deepEqual(split, []);
});

test('v113: no comment was flattened or cut to win bytes, and no dead dictation rule came back', () => {
  const files = ['sw.js', ...['js', 'css'].flatMap((dir) => fs.readdirSync(path.join(root, dir)).filter((name) => /\.(js|css)$/.test(name)).map((name) => `${dir}/${name}`))];
  for (const file of files) assert.doesNotMatch(read(file), /\/\*\*? +\* /, `${file}: a JSDoc block joined into one line`);
  // Three comments of css/styles.css once ended in the middle of a word.
  assert.doesNotMatch(read('css/styles.css'), /the masth \*\/|on the da \*\/|choose-all question \*\//);
  // The line-by-line dictation these styled went away in v93.
  assert.doesNotMatch(read('css/learning.css'), /\.lp-(?:dots?|speaker|dict__nav|dict__head|field__total|hint--small)\b/);
});
