import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

// js/book-content.js talks to the network and to js/store.js, which reads
// localStorage. Both are stubbed here so the load-ordering rules can be
// asserted without a browser.
const store = await import('../js/store.js');
const requested = [];
let responses = new Map();
globalThis.fetch = async (url) => {
  requested.push(String(url));
  const body = responses.get(String(url));
  if (body === undefined) return { ok: false, status: 404, json: async () => ({}) };
  return { ok: true, status: 200, json: async () => body };
};

const book = await import('../js/book-content.js');

const MANIFEST = {
  version: 1,
  categories: {
    kanji: { file: 'kanji.json', lessonIds: ['k1d1', 'k1d2'], enrichmentFiles: ['classification.json'] },
    vocabulary: { file: 'vocabulary.json', lessonIds: ['v1d1'], enrichmentFiles: [] },
  },
};

function reset(manifest = MANIFEST) {
  requested.length = 0;
  responses = new Map([['data/book/manifest.json', manifest]]);
  book.resetLoadedCategories();
  store.resetBookContent();
}

test('a lesson visit fetches only its own category', async () => {
  reset();
  responses.set('data/book/kanji.json', { k1d1: { title: 'Kanji 1' }, k1d2: { title: 'Kanji 2' } });
  responses.set('data/book/kanji.classification.json', { k1d1: { questions: [{ index: 0, type: 'x', descriptionVi: 'y' }] } });

  const status = await book.ensureLessonContent('k1d1');
  assert.equal(status, 'loaded');
  assert.ok(store.getBookContent('k1d1'), 'the lesson body is resident');
  assert.equal(store.getQuestionClassification('k1d1', 0)?.type, 'x');
  assert.equal(store.getBookContent('v1d1'), null, 'the other category was not loaded');

  const fetched = requested.filter((url) => url.includes('.json') && !url.includes('manifest'));
  assert.deepEqual(fetched.sort(), ['data/book/kanji.classification.json', 'data/book/kanji.json']);
});

test('kanji word Vietnamese glosses load with the kanji category', async () => {
  reset({
    version: 1,
    categories: {
      kanji: { file: 'kanji.json', lessonIds: ['k1d1'], enrichmentFiles: ['kanji-words.vietnamese.json'] },
    },
  });
  responses.set('data/book/kanji.json', { k1d1: { title: 'Kanji 1' } });
  responses.set('data/book/kanji-words.vietnamese.json', { k1d1: ['cấm đoán', 'khói'] });

  const status = await book.ensureLessonContent('k1d1');
  assert.equal(status, 'loaded');
  assert.equal(store.getKanjiWordVietnamese('k1d1', 0), 'cấm đoán');
  assert.equal(store.getKanjiWordVietnamese('k1d1', 1), 'khói');
  assert.equal(store.getKanjiWordVietnamese('k1d1', 9), null);
});

test('a resident category is not refetched', async () => {
  reset();
  responses.set('data/book/kanji.json', { k1d1: { title: 'Kanji 1' } });

  await book.ensureLessonContent('k1d1');
  const after = requested.length;
  await book.ensureLessonContent('k1d2');

  assert.equal(requested.length, after, 'no further request for an already-loaded category');
});

test('concurrent loads of one category share a single request', async () => {
  reset();
  responses.set('data/book/kanji.json', { k1d1: { title: 'Kanji 1' } });

  await Promise.all([
    book.ensureLessonContent('k1d1'),
    book.ensureLessonContent('k1d2'),
    book.ensureLessonContent('k1d1'),
  ]);

  const mainRequests = requested.filter((url) => url.endsWith('kanji.json'));
  assert.equal(mainRequests.length, 1, 'three concurrent loads must issue one fetch');
});

test('an unknown lesson id is reported as missing, not failed', async () => {
  reset();
  const status = await book.ensureLessonContent('does-not-exist');
  assert.equal(status, 'missing');
});

test('a failed fetch is reported as failed so the UI can say so', async () => {
  reset();
  // manifest.json resolves, but kanji.json is deliberately absent from the
  // response map, so the fetch 404s.
  const status = await book.ensureLessonContent('k1d1');
  assert.equal(status, 'failed');
});

test('ensureAllBookContent pulls every category', async () => {
  reset();
  responses.set('data/book/kanji.json', { k1d1: { title: 'Kanji 1' } });
  responses.set('data/book/vocabulary.json', { v1d1: { title: 'Vocab 1' } });

  await book.ensureAllBookContent();
  assert.ok(store.getBookContent('k1d1'));
  assert.ok(store.getBookContent('v1d1'));
  assert.equal(book.loadedCategoryCount(), 2);
});

test('the boot path no longer pulls the whole book payload', () => {
  const app = read('js/app.js');
  assert.doesNotMatch(app, /data\/book\//, 'app.js must not fetch book files at boot');

  // lessons.json is the only payload the first paint needs.
  const sw = read('sw.js');
  assert.match(sw, /'\.\/data\/lessons\.json',/, 'lessons.json stays in the app shell');
  assert.doesNotMatch(sw, /data\/book\/kanji\.json/, 'no book payload is precached');
});

test('ensureLessonImages waits for the category before reporting the scans', async () => {
  reset({
    version: 1,
    categories: {
      reading: { file: 'reading.json', lessonIds: ['r1d1'], enrichmentFiles: ['images.json'] },
    },
  });
  responses.set('data/book/reading.json', { r1d1: { title: 'Reading 1' } });
  responses.set('data/book/reading.images.json', { r1d1: [{ src: 'images/r1d1_p1.webp', page: 1 }] });

  assert.equal(store.getLessonImages('r1d1'), null, 'nothing is resident before the load');
  const result = await book.ensureLessonImages('r1d1');
  assert.equal(result.status, 'loaded');
  assert.equal(result.images.length, 1, 'the scans arrive with the category');

  requested.length = 0;
  const again = await book.ensureLessonImages('r1d1');
  assert.equal(again.images.length, 1);
  assert.deepEqual(requested, [], 'resident scans are not refetched');
});

test('ensureLessonImages reports a failed load with no scans', async () => {
  reset({
    version: 1,
    categories: { reading: { file: 'reading.json', lessonIds: ['r1d1'], enrichmentFiles: [] } },
  });
  const result = await book.ensureLessonImages('r1d1');
  assert.equal(result.status, 'failed');
  assert.deepEqual(result.images, []);
});

test('the book viewer waits for content instead of alerting', () => {
  const source = read('js/lesson.js');
  assert.ok(!/alert\(/.test(source), 'no blocking alert in the lesson page');
  assert.match(source, /await ensureLessonImages\(id\)/);
  assert.match(source, /role', 'status'/);
});

test('a lesson paints with its glosses without waiting for the page-scan list', async () => {
  reset({
    version: 1,
    categories: {
      reading: { file: 'reading.json', lessonIds: ['r1d1'], enrichmentFiles: ['images.json', 'vietnamese.json'] },
    },
  });
  responses.set('data/book/reading.json', { r1d1: { title: 'Reading 1' } });
  responses.set('data/book/reading.vietnamese.json', { r1d1: ['giải thích'] });
  let releaseImages;
  const imagesGate = new Promise((resolve) => { releaseImages = resolve; });
  const plainFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).endsWith('reading.images.json')) {
      await imagesGate;
      requested.push(String(url));
      return { ok: true, status: 200, json: async () => ({ r1d1: [{ src: 'images/r1d1_p1.webp', page: 1 }] }) };
    }
    return plainFetch(url);
  };
  try {
    const status = await book.ensureLessonContent('r1d1');
    assert.equal(status, 'loaded', 'the body resolves while the scan list is still in flight');
    assert.ok(store.getVietnameseExplanation('r1d1', 0), 'the glosses are resident with the body');
    assert.equal(store.getLessonImages('r1d1'), null, 'the scan list has not landed yet');

    const imagesPromise = book.ensureLessonImages('r1d1');
    releaseImages();
    const result = await imagesPromise;
    assert.equal(result.images.length, 1, 'the viewer waits for the scan list');
  } finally {
    globalThis.fetch = plainFetch;
  }
});

test('an unreadable page-scan list is fetched again on the next viewer open', async () => {
  reset({
    version: 1,
    categories: { reading: { file: 'reading.json', lessonIds: ['r1d1'], enrichmentFiles: ['images.json'] } },
  });
  responses.set('data/book/reading.json', { r1d1: { title: 'Reading 1' } });
  const first = await book.ensureLessonImages('r1d1');
  assert.deepEqual(first.images, [], 'offline: no scans yet');
  responses.set('data/book/reading.images.json', { r1d1: [{ src: 'images/r1d1_p1.webp', page: 1 }] });
  const second = await book.ensureLessonImages('r1d1');
  assert.equal(second.images.length, 1, 'back online: the list loads');
});
