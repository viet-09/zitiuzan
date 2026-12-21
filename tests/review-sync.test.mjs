import test from 'node:test';
import assert from 'node:assert/strict';

import {
  mergeReviewCollections,
  reviewFromRow,
  reviewToRow,
} from '../js/review-sync.js';

test('review sync rows round-trip the complete answerable weakness', () => {
  const review = {
    key: 'g1d1:q0', lessonId: 'g1d1', categoryId: 'grammar', prompt: '雨が降る（　）。',
    correctAnswer: 'に違いない', options: ['ために', 'に違いない'], correctIndex: 1,
    selectedAnswer: 'ために', source: 'mini-test', attempts: 3, correctAttempts: 1,
    lapses: 2, intervalDays: 1, lastResult: 'correct',
    lastReviewedAt: '2026-08-18T00:00:00.000Z', dueAt: '2026-08-19T00:00:00.000Z',
  };
  const row = reviewToRow(review, 'user-1');
  assert.equal(row.user_id, 'user-1');
  assert.equal(row.review_key, review.key);
  assert.deepEqual(reviewFromRow(row), review);
});

test('review sync merge keeps the newest review per key across devices', () => {
  const local = [
    { key: 'shared', prompt: 'local old', lastReviewedAt: '2026-08-17T00:00:00Z' },
    { key: 'local-only', prompt: 'local', lastReviewedAt: '2026-08-18T00:00:00Z' },
  ];
  const remote = [
    { key: 'shared', prompt: 'remote new', lastReviewedAt: '2026-08-18T00:00:00Z' },
    { key: 'remote-only', prompt: 'remote', lastReviewedAt: '2026-08-16T00:00:00Z' },
  ];
  const merged = mergeReviewCollections(local, remote);
  assert.equal(merged.length, 3);
  assert.equal(merged.find((item) => item.key === 'shared').prompt, 'remote new');
  assert.deepEqual(merged.map((item) => item.key), ['local-only', 'shared', 'remote-only']);
});

test('review sync clamps malformed legacy counters to database invariants', () => {
  const row = reviewToRow({
    key: 'legacy', lessonId: 'g1d1', categoryId: 'grammar', attempts: 2,
    correctAttempts: 99, lapses: 99, correctIndex: 42,
    lastResult: 'wrong', lastReviewedAt: 'bad-date', dueAt: 'bad-date',
  }, 'user-1');
  assert.equal(row.attempts, 2);
  assert.equal(row.correct_attempts, 2);
  assert.equal(row.lapses, 2);
  assert.equal(row.correct_index, -1);
  assert.equal(row.last_reviewed_at, '1970-01-01T00:00:00.000Z');
});

test('v61 patch: sync merge rescues local explanation fields only for the same question', () => {
  const base = {
    key: 'g1d1:q0', lessonId: 'g1d1', categoryId: 'grammar', prompt: '問', correctAnswer: 'A',
    options: ['A', 'B'], correctIndex: 0, selectedAnswer: 'B', source: 'lesson-book',
    attempts: 1, correctAttempts: 0, lapses: 1, intervalDays: 0, lastResult: 'wrong',
    lastReviewedAt: '2026-12-21T00:00:00.000Z', dueAt: '2026-12-21T00:00:00.000Z',
  };
  const local = [{ ...base, explanation: 'Vì A.', evidence: { text: '証拠', lang: 'ja' }, knowledge: { title: 'A', meaningVi: 'nghĩa' } }];
  const remote = [{ ...base, attempts: 2, lastReviewedAt: '2026-12-21T01:00:00.000Z' }];
  const [merged] = mergeReviewCollections(local, remote);
  assert.equal(merged.attempts, 2);
  assert.equal(merged.explanation, 'Vì A.');
  assert.equal(merged.evidence.text, '証拠');
  assert.equal(merged.knowledge.title, 'A');
  const [changed] = mergeReviewCollections(local, [{ ...remote[0], prompt: '別の問', correctAnswer: 'B' }]);
  assert.equal(changed.explanation, undefined);
  const row = reviewToRow(local[0], 'user-1');
  assert.equal('explanation' in row, false);
  assert.equal('evidence' in row, false);
  assert.equal('knowledge' in row, false);
});
