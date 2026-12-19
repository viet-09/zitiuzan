// Giáo trình lesson search: every meaningful word of the query must be in the lesson,
// and very common Vietnamese words do not match on their own beside other words.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const { findLessons } = await import('../js/dashboard.js');
const { buildSearchIndex } = await import('../js/learning-engine.js');

const lessons = JSON.parse(readFileSync(new URL('../data/lessons.json', import.meta.url)));
const book = Object.assign({}, ...['grammar', 'vocabulary', 'reading', 'listening'].map((name) => JSON.parse(readFileSync(new URL(`../data/book/${name}.json`, import.meta.url)))));
const vietnamese = Object.assign({}, ...['grammar', 'vocabulary'].map((name) => JSON.parse(readFileSync(new URL(`../data/book/${name}.vietnamese.json`, import.meta.url)))));
const index = buildSearchIndex(lessons, (id) => (book[id] ? { ...book[id], vietnamese: vietnamese[id] || null } : null));

test('a nonsense word next to a common word finds nothing', () => {
  assert.deepEqual(findLessons(index, 'xyzqw không', 12), []);
  assert.deepEqual(findLessons(index, 'qwertz của', 12), []);
});

test('real queries still find their lessons', () => {
  assert.ok(findLessons(index, 'ngữ pháp', 12).length > 0);
  assert.ok(findLessons(index, 'không', 12).length > 0, 'a common word alone is still searched');
  const word = findLessons(index, 'お知らせ', 12);
  assert.ok(word.length > 0);
  // A common word beside a real one does not widen the result.
  assert.deepEqual(findLessons(index, 'お知らせ của', 12).map((item) => item.lessonId), word.map((item) => item.lessonId));
});

test('an empty query finds nothing', () => {
  assert.deepEqual(findLessons(index, '   ', 12), []);
});
