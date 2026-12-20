import test from 'node:test';
import assert from 'node:assert/strict';

import { buildBookViewerModel, renderBookViewerStrip } from '../js/book-viewer.js';

test('book pages render as one continuous strip in stable reading order', () => {
  const model = buildBookViewerModel([
    { src: 'images/p15_2.png', kind: 'image', page: 15 },
    { src: 'images/p14_1.png', kind: 'image', page: 14 },
    { src: 'images/p15_1.png', kind: 'image', page: 15 },
    { src: 'images/p14_2.png', kind: 'image', page: 14 },
  ]);

  assert.deepEqual(model.map((entry) => entry.src), [
    'data/book/images/p14_1.png',
    'data/book/images/p14_2.png',
    'data/book/images/p15_1.png',
    'data/book/images/p15_2.png',
  ]);

  const html = renderBookViewerStrip(model);
  assert.match(html, /<figure class="book-viewer-strip"/);
  assert.equal((html.match(/class="book-viewer-page"/g) || []).length, 4);
  assert.doesNotMatch(html, /book-viewer-page-num|<figcaption/);
  assert.ok(html.indexOf('p14_1.png') < html.indexOf('p15_1.png'));
});

test('book viewer ignores unsafe or unsupported image entries', () => {
  const model = buildBookViewerModel([
    null,
    { src: 'https://example.com/page.png', kind: 'image', page: 1 },
    { src: 'images/page.svg', kind: 'other', page: 1 },
    { src: '/data/book/images/page.png', kind: 'page', page: 2 },
  ]);

  assert.deepEqual(model.map((entry) => entry.src), ['/data/book/images/page.png']);
});

test('book viewer images carry their real pixel size so the strip does not jump while loading', () => {
  const model = buildBookViewerModel([
    { src: 'images/grammar/g1d1_p14_1.webp', kind: 'image', page: 14, width: 1652, height: 388 },
    { src: 'images/grammar/g1d1_p14_2.webp', kind: 'image', page: 14, width: '15', height: -3 },
  ]);
  assert.deepEqual(model.map(({ width, height }) => [width, height]), [[1652, 388], [15, null]]);

  const html = renderBookViewerStrip(model);
  assert.match(html, /src="data\/book\/images\/grammar\/g1d1_p14_1\.webp" width="1652" height="388"/);
  // An entry without a usable size renders no width/height rather than a wrong one.
  assert.match(html, /g1d1_p14_2\.webp" alt=/);
  assert.match(html, /loading="lazy" decoding="async"/);
});

test('every book page image in the manifests is WebP with its real size recorded', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const root = fileURLToPath(new URL('..', import.meta.url));
  const manifests = fs.readdirSync(path.join(root, 'data/book')).filter((name) => name.endsWith('.images.json'));
  assert.ok(manifests.length >= 5);
  for (const name of manifests) {
    const data = JSON.parse(fs.readFileSync(path.join(root, 'data/book', name), 'utf8'));
    for (const [lessonId, entries] of Object.entries(data)) {
      for (const entry of entries) {
        assert.match(entry.src, /\.webp$/, `${name} ${lessonId} ${entry.src}`);
        assert.ok(Number.isInteger(entry.width) && entry.width > 0, `${entry.src} width`);
        assert.ok(Number.isInteger(entry.height) && entry.height > 0, `${entry.src} height`);
        const file = Buffer.alloc(12);
        const fd = fs.openSync(path.join(root, 'data/book', entry.src), 'r');
        fs.readSync(fd, file, 0, 12, 0);
        fs.closeSync(fd);
        assert.equal(file.subarray(0, 4).toString(), 'RIFF', `${entry.src} is not a RIFF file`);
        assert.equal(file.subarray(8, 12).toString(), 'WEBP', `${entry.src} is not WebP`);
      }
    }
  }
});
