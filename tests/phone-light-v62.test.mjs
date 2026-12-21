import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const size = (file) => fs.statSync(path.join(root, file)).size;
const gzipSize = (file) => zlib.gzipSync(fs.readFileSync(path.join(root, file)), { level: 9 }).length;

function shellLists() {
  const source = read('sw.js');
  const sandbox = { self: { addEventListener() {}, location: { origin: 'https://n2.test' } }, caches: {}, URL, Promise, console };
  vm.createContext(sandbox);
  vm.runInContext(`${source}\n;self.__core = CORE_SHELL; self.__optional = OPTIONAL_SHELL; self.__all = APP_SHELL;`, sandbox);
  return { core: sandbox.self.__core, optional: sandbox.self.__optional, all: sandbox.self.__all, source };
}

test('v62: curriculum search focus does not download the whole book corpus', () => {
  const dashboard = read('js/dashboard.js');
  const focus = dashboard.slice(dashboard.indexOf("searchInput.addEventListener('focus'"), dashboard.indexOf("searchInput.addEventListener('input'"));
  assert.doesNotMatch(focus, /ensureAllBookContent/);
  assert.match(dashboard, /query\.length >= 2\) upgradeSearchIndex\(\);/);
  assert.match(dashboard, /const upgradeSearchIndex[\s\S]{0,300}ensureAllBookContent/);
});

test('v62: install precaches a smaller core shell and optional routes load in the background', () => {
  const { core, optional, all, source } = shellLists();
  assert.ok(core.length < all.length);
  assert.ok(optional.length >= 8);
  assert.deepEqual(new Set(all), new Set([...core, ...optional]));
  for (const required of ['./index.html', './js/dashboard.js', './js/session-page.js', './js/review.js', './js/lesson.js', './data/lessons.json']) {
    assert.ok(core.some((url) => url.split('?')[0] === required), `${required} stays in the core shell`);
  }
  for (const deferred of ['./js/exam.js', './js/tutor.js', './js/voice.js', './assets/pets/rabbit-motion-atlas.webp']) {
    assert.ok(optional.includes(deferred), `${deferred} is deferred`);
    assert.ok(!core.includes(deferred), `${deferred} is not installed up front`);
  }
  assert.match(source, /cache\.addAll\(CORE_SHELL\)/);
  assert.match(source, /CACHE_OPTIONAL_SHELL/);
  const bytes = core.reduce((sum, url) => sum + size(url === './' ? 'index.html' : url.slice(2).split('?')[0]), 0);
  const gz = core.reduce((sum, url) => sum + gzipSize(url === './' ? 'index.html' : url.slice(2).split('?')[0]), 0);
  assert.ok(bytes < 2_450_000, `core shell is ${bytes} bytes`);
  assert.ok(gz < 900_000, `core shell gzip is ${gz} bytes`);
});

test('v62: compressed first-screen budgets are locked', () => {
  const css = fs.readdirSync(path.join(root, 'css')).filter((name) => name.endsWith('.css'));
  const cssGzip = css.reduce((sum, name) => sum + gzipSize(`css/${name}`), 0);
  assert.ok(cssGzip < 70_000, `CSS gzip is ${cssGzip} bytes`);
  const appHealth = read('js/app-health.js');
  assert.match(appHealth, /CACHE_OPTIONAL_SHELL/);
  assert.match(appHealth, /saveData/);
  assert.match(appHealth, /requestIdleCallback|setTimeout/);
});

test('v62: offline copy distinguishes core readiness from optional downloads', () => {
  const allJs = fs.readdirSync(path.join(root, 'js')).filter((f) => f.endsWith('.js')).map((f) => read(`js/${f}`)).join('\n');
  assert.match(allJs, /Phần học cốt lõi đã sẵn sàng ngoại tuyến/);
  assert.match(allJs, /Thi thử, gia sư và luyện nói sẽ tải khi mạng tốt hoặc khi bạn mở lần đầu/);
});
