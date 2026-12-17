import test from 'node:test';
import assert from 'node:assert/strict';
import { createFakeStorage } from './helpers/fake-storage.mjs';

const storage = createFakeStorage();
Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true });
const { queueCompletionMutation } = await import('../js/sync.js');
const queue = () => JSON.parse(storage.getItem('n2_completion_queue_v1'));

test('the offline queue keeps every lesson of the curriculum', () => {
  for (let i = 0; i < 233; i += 1) queueCompletionMutation({ lessonId: `l${i}`, categoryId: 'kanji', done: true }, { id: 'a' });
  assert.equal(queue().length, 233);
  assert.equal(queue()[0].lessonId, 'l0');
});

test('requeueing a lesson replaces only that learner\'s entry', () => {
  queueCompletionMutation({ lessonId: 'l0', categoryId: 'kanji', done: true }, { id: 'b' });
  queueCompletionMutation({ lessonId: 'l0', categoryId: 'kanji', done: false }, { id: 'a' });
  const rows = queue().filter((item) => item.lessonId === 'l0');
  assert.deepEqual(rows.map((item) => [item.userId, item.done]), [['b', true], ['a', false]]);
});
