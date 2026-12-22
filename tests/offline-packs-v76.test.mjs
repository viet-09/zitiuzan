import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  packDataUrls, weekLessonIds, weekTracks, networkWarning, estimatePack, downloadPack, packStatus, deletePackAudio,
} from '../js/offline-packs.js';
import { dueKanjiWordReviews, cleanWord } from '../js/kanji-due.js';

const lessons = { categories: [
  { id: 'kanji', weeks: [{ week: 1, lessons: [{ id: 'k1d1' }] }, { week: 2, lessons: [{ id: 'k2d1' }] }] },
  { id: 'listening', weeks: [{ week: 1, lessons: [{ id: 'l1d1' }, { id: 'l1d2' }] }] },
] };
const listening = {
  l1d1: { audioTracks: [{ src: 'cd1/02.mp3' }], introTracks: [{ src: 'cd1/01.mp3' }] },
  l1d2: { audioTracks: [{ src: 'cd1/02.mp3' }, { src: 'exam/secret.mp3' }] },
};
const manifest = { kanji: { file: 'kanji.json', enrichmentFiles: ['vietnamese.json', 'kanji-words.vietnamese.json'] }, listening: { file: 'listening.json', enrichmentFiles: [] } };

function fakeCaches() {
  const stores = new Map();
  const open = async (name) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const map = stores.get(name);
    return {
      match: async (url) => map.get(String(url)),
      put: async (url, response) => map.set(String(url), response),
      delete: async (url) => map.delete(String(url)),
    };
  };
  return { open, match: async (url) => { for (const map of stores.values()) if (map.has(String(url))) return map.get(String(url)); return undefined; }, stores };
}
const response = (bytes = 10, ok = true) => ({
  ok, headers: { get: (h) => (h === 'content-length' ? String(bytes) : null) },
  clone() { return this; }, blob: async () => ({ size: bytes }),
});

test('v76: a week pack is the book data the app reads plus that week\'s lesson audio, never exam audio', () => {
  assert.deepEqual(weekLessonIds(lessons, 1), ['k1d1', 'l1d1', 'l1d2']);
  assert.deepEqual(weekTracks(listening, weekLessonIds(lessons, 1)), ['cd1/01.mp3', 'cd1/02.mp3']);
  const urls = packDataUrls(manifest);
  assert.ok(urls.includes('data/book/manifest.json'));
  assert.ok(urls.includes('data/book/kanji.json') && urls.includes('data/book/kanji.vietnamese.json'));
  assert.ok(urls.includes('data/book/kanji-words.vietnamese.json'));
  assert.ok(urls.includes('data/book/listening.timings.json'));
  assert.ok(!urls.some((url) => /exam|\.mp3|\.webp/.test(url)));
});

test('v76: size is estimated by HEAD, mobile networks warn, nothing downloads by itself', async () => {
  const calls = [];
  const fetchFn = async (url, options) => { calls.push([url, options?.method]); return response(100); };
  const estimate = await estimatePack({ dataUrls: ['data/book/kanji.json'], tracks: ['cd1/01.mp3'] }, { fetchFn, base: 'https://n2.test/' });
  assert.equal(estimate.bytes, 200);
  assert.equal(estimate.unknown, 0);
  assert.ok(calls.every(([, method]) => method === 'HEAD'));
  assert.match(networkWarning({ saveData: true }), /Wi-Fi/);
  assert.match(networkWarning({ type: 'cellular' }), /di động/);
  assert.match(networkWarning({ effectiveType: '3g' }), /Wi-Fi/);
  assert.equal(networkWarning({ type: 'wifi', effectiveType: '4g' }), '');
  const source = fs.readFileSync(new URL('../js/offline-packs.js', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /setInterval|requestIdleCallback/);
});

test('v76: download, real cache status, partial failure and delete', async () => {
  const caches = fakeCaches();
  const pack = { dataUrls: ['data/book/kanji.json', 'data/book/listening.json'], tracks: ['cd1/01.mp3'] };
  let failListening = true;
  const fetchFn = async (url) => (failListening && String(url).includes('listening.json') ? response(0, false) : response(50));
  const env = { caches, fetchFn, base: 'https://n2.test/' };
  const first = await downloadPack(pack, env);
  assert.equal(first.failed, 1);
  let status = await packStatus(pack, env);
  assert.deepEqual([status.dataCached, status.dataTotal, status.audioCached, status.audioTotal], [1, 2, 1, 1]);
  failListening = false;
  await downloadPack(pack, env);
  status = await packStatus(pack, env);
  assert.equal(status.complete, true);
  // Eviction is seen, not hidden behind a stored flag.
  (await caches.open('n2-data')).delete('https://n2.test/data/book/kanji.json');
  assert.equal((await packStatus(pack, env)).complete, false);
  await deletePackAudio(pack, env);
  assert.equal((await packStatus(pack, env)).audioCached, 0);
});

test('v76: kanji due cards keep their behaviour and kanji-study leaves the first screen', () => {
  assert.deepEqual(cleanWord('無料／ただ', 'むりょう'), { jp: '無料', reading: 'むりょう' });
  const now = new Date('2026-12-21T10:00:00');
  const reviews = [
    { key: 'k1d1:f:word:1', source: 'flashcard', categoryId: 'kanji', prompt: '無料', correctAnswer: 'むりょう · miễn phí', dueAt: '2026-12-20T00:00:00', lastResult: 'wrong' },
    { key: 'k1d1:f:word:2', source: 'flashcard', categoryId: 'kanji', prompt: '無料', correctAnswer: 'むりょう', dueAt: '2027-01-01T00:00:00', lastResult: 'correct' },
  ];
  assert.deepEqual(dueKanjiWordReviews(reviews, now).map((r) => r.key), ['k1d1:f:word:1']);

  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const STATIC = /(?:^|[;\n}])\s*(?:import\s+(?:[\w*{}\s,$]+\s+from\s+)?|export\s+(?:\*(?:\s+as\s+\w+)?|\{[^}]*\})\s+from\s+)['"](\.{1,2}\/[^'"]+)['"]/g;
  const seen = new Set(); const stack = ['js/app.js'];
  while (stack.length) {
    const file = stack.pop().split('?')[0];
    if (seen.has(file)) continue;
    seen.add(file);
    for (const [, sp] of fs.readFileSync(path.join(root, file), 'utf8').matchAll(STATIC)) {
      stack.push(path.posix.normalize(path.posix.join(path.posix.dirname(file), sp)));
    }
  }
  assert.ok(!seen.has('js/kanji-study.js'), 'drills model off the first screen');
  assert.ok(seen.has('js/kanji-due.js'));
  const bytes = [...seen].reduce((sum, file) => sum + fs.statSync(path.join(root, file)).size, 0);
  assert.ok(bytes < 1_010_000, `first screen ${bytes}`);
});

test('v76: CSP lets the learner fetch lesson audio for offline use (v65 download was blocked)', () => {
  for (const file of ['../index.html', '../vercel.json']) {
    const text = fs.readFileSync(new URL(file, import.meta.url), 'utf8');
    const connect = text.match(/connect-src ([^;"]+)/)[1];
    assert.match(connect, /https:\/\/github\.com/);
    assert.match(connect, /githubusercontent/);
  }
});
