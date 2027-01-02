import test from 'node:test';
import assert from 'node:assert/strict';

import {
  mergeReviewCollections,
  reviewFromRow,
  reviewToRow,
} from '../js/review-sync.js';
import { applyAnswerKeyMigration, recordReviewResult, reviewFingerprint } from '../js/learning-engine.js';
import { buildNotebook } from '../js/mistake-notebook.js';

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

const T0 = Date.parse('2027-01-01T03:00:00.000Z');
const DAY = 86_400_000;
const answer = (previous, at, extra = {}) => recordReviewResult(previous, {
  key: 'g1d1:q0', lessonId: 'g1d1', categoryId: 'grammar', source: 'lesson-book', prompt: '問', options: ['一', '二'],
  correctIndex: 0, correctAnswer: '一', selectedAnswer: '一', correct: true, now: new Date(at), ...extra,
});
const overTheWire = (review) => reviewFromRow(JSON.parse(JSON.stringify(reviewToRow(review, 'user-1'))));

test('"Tôi chưa chắc" reaches the other device, in the notebook and its badge, and costs the card nothing', () => {
  const guessed = answer(null, T0, { guessed: true });
  const row = reviewToRow(guessed, 'user-1');
  assert.equal('guessed' in row, false, 'no column of its own: the database needs no migration');
  assert.deepEqual(row.fsrs, { ...guessed.fsrs, guessed: true });
  const there = overTheWire(guessed);
  assert.equal(there.guessed, true);
  assert.deepEqual(there.fsrs, guessed.fsrs, 'the schedule is the same');
  const [entry] = buildNotebook([there], undefined, new Date(T0));
  assert.deepEqual([entry.guessed, entry.streak, entry.learned], [true, 0, false]);
  assert.equal('guessed' in overTheWire(answer(null, T0)), false, 'a confident answer carries no flag');
});

test('a pull of the same answer keeps the flag on the device that set it', () => {
  const guessed = answer(null, T0, { guessed: true });
  assert.equal(mergeReviewCollections([guessed], [overTheWire(guessed)])[0].guessed, true);
  const fromOldVersion = { ...overTheWire(guessed), guessed: undefined };
  assert.equal(mergeReviewCollections([guessed], [fromOldVersion])[0].guessed, true, 'a row written by v111');
});

test('the newest answer decides: a later confident one clears the flag on both devices, an older one does not', () => {
  const guessed = answer(null, T0, { guessed: true });
  const sure = answer(overTheWire(guessed), T0 + DAY);
  for (const [local, remote] of [[guessed, overTheWire(sure)], [sure, overTheWire(guessed)]]) {
    const [merged] = mergeReviewCollections([local], [remote]);
    assert.deepEqual([Boolean(merged.guessed), merged.attempts], [false, 2]);
  }
  const unsure = answer(sure, T0 + 9 * DAY, { guessed: true });
  assert.equal(mergeReviewCollections([sure], [overTheWire(unsure)])[0].guessed, true);
});

test('without an FSRS card (the old scheduler) the flag still travels, and is no card to any version', () => {
  const guessed = answer(null, T0, { guessed: true, scheduler: { fsrs: false } });
  assert.deepEqual(reviewToRow(guessed, 'user-1').fsrs, { at: guessed.lastReviewedAt, guessed: true });
  const there = overTheWire(guessed);
  assert.equal(there.guessed, true);
  assert.equal('fsrs' in there, false);
});

test('a flag left behind by an older answer is not read: versions before v51 update the row without `fsrs`', () => {
  const row = reviewToRow(answer(null, T0, { guessed: true }), 'user-1');
  const stale = reviewFromRow({ ...row, attempts: 2, last_reviewed_at: new Date(T0 + DAY).toISOString() });
  assert.equal('guessed' in stale, false);
});

test('a database without the v51 columns gets no flag and no `fsrs`', () => {
  assert.equal('fsrs' in reviewToRow(answer(null, T0, { guessed: true }), 'user-1', { fsrs: false }), false);
});

test('an answer-key change that resets a card clears its "Tôi chưa chắc" too', () => {
  const old = answer(null, T0, { guessed: true });
  const target = { lessonId: 'g1d1', prompt: '問', options: ['一', '二'], correctIndex: 1 };
  const table = { 'g1d1:q0': { from: reviewFingerprint(old), to: 'g1d1:q0', target } };
  const [moved] = applyAnswerKeyMigration([old], table, new Date(T0 + DAY)).reviews;
  assert.deepEqual([moved.attempts, moved.correctIndex, Boolean(moved.guessed)], [0, 1, false]);
});
