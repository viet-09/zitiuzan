import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const audioCache = await import('../js/audio-cache.js');

class FakeCache {
  constructor() { this.map = new Map(); }
  async match(url) { return this.map.get(url)?.clone(); }
  async put(url, response) { this.map.set(url, response); }
  async delete(url) { return this.map.delete(url); }
  async keys() { return [...this.map.keys()].map((url) => ({ url })); }
}

test('v65: learner-initiated audio download stores, reports and deletes one track', async () => {
  const cache = new FakeCache();
  const caches = { open: async () => cache };
  const url = 'https://github.com/viet-09/zitiuzan/releases/download/audio-v1/lesson-cd1-02.mp3';
  let fetches = 0;
  const fetchFn = async () => { fetches += 1; return new Response(new Uint8Array(1536), { headers: { 'content-type': 'audio/mpeg', 'content-length': '1536' } }); };
  assert.equal((await audioCache.audioCacheStatus(url, { caches })).state, 'missing');
  const saved = await audioCache.downloadAudio(url, { caches, fetchFn });
  assert.equal(fetches, 1);
  assert.equal(saved.state, 'cached');
  assert.equal(saved.bytes, 1536);
  assert.equal(audioCache.formatAudioBytes(1536), '1,5 KB');
  assert.equal((await audioCache.audioCacheStatus(url, { caches })).state, 'cached');
  assert.equal(await audioCache.deleteCachedAudio(url, { caches }), true);
  assert.equal((await audioCache.audioCacheStatus(url, { caches })).state, 'missing');
});

test('v65: only project release audio can be cached', async () => {
  await assert.rejects(() => audioCache.downloadAudio('https://example.com/a.mp3', { caches: { open: async () => new FakeCache() }, fetchFn: async () => new Response('x') }), /không hỗ trợ/);
});

test('v113: a download that fails says so in Vietnamese, not in the words of the browser', async () => {
  const url = 'https://github.com/viet-09/zitiuzan/releases/download/audio-v1/lesson-cd1-02.mp3';
  const caches = { open: async () => new FakeCache() };
  for (const fetchFn of [async () => { throw new TypeError('Failed to fetch'); }, async () => new Response('', { status: 503 })]) {
    await assert.rejects(() => audioCache.downloadAudio(url, { caches, fetchFn }), /^Error: Chưa tải được audio lúc này/);
  }
  const full = { open: async () => ({ put: async () => { throw new DOMException('Quota exceeded.', 'QuotaExceededError'); } }) };
  await assert.rejects(() => audioCache.downloadAudio(url, { caches: full, fetchFn: async () => new Response('x') }), /^Error: Chưa lưu được audio vào máy/);
});

test('v65: listening panel and service worker expose durable offline audio', () => {
  const listening = read('js/listening-practice.js');
  assert.match(listening, /Tải audio bài này để nghe ngoại tuyến/);
  assert.match(listening, /Audio CD của sách/);
  assert.match(listening, /data-lp-audio-cache/);
  assert.match(read('sw.js'), /n2-audio-v1/);
  assert.match(read('js/settings-dialog.js'), /Kiểm tra lại giọng tiếng Nhật/);
});
