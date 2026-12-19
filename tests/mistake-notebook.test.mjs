import test from 'node:test';
import assert from 'node:assert/strict';
import { createFakeStorage } from './helpers/fake-storage.mjs';

process.env.TZ = 'Asia/Ho_Chi_Minh';

const engine = await import('../js/learning-engine.js');
// These tests pin the notebook to the multiplier scheduler's 1 → 3 → 7 intervals; the
// FSRS scheduler's interplay with the notebook is tested at the end of this file.
const recordReviewResult = (previous, input) => engine.recordReviewResult(previous, { scheduler: { fsrs: false }, ...input });
const {
  CLEAR_AFTER, LEECH_LAPSES, NOTEBOOK_CAPACITY, NOTEBOOK_STORAGE_KEY, applyAnswer, buildNotebook, compareEntries, createNotebookStore, drillKind,
  emptyNotebook, filterNotebook, normalizeNotebook, pickDrillRound, requeueAfterMistake, restoreItem, streakFromInterval, summarizeNotebook,
} = await import('../js/mistake-notebook.js');

const question = (overrides = {}) => ({
  key: 'g1d1:q0', lessonId: 'g1d1', categoryId: 'grammar', source: 'lesson-book', prompt: '帰れる＿＿', options: ['ものなら', 'ものの', 'ものか'],
  correctIndex: 0, correctAnswer: 'ものなら', ...overrides,
});

/** Answers `item` with each result in turn through the real scheduler, feeding the notebook as the app does. */
function play(results, { start = '2026-12-01T09:00:00+07:00', stepHours = 0, item = question(), notebook = emptyNotebook(), record = null } = {}) {
  let review = record;
  let now = new Date(start);
  const cleared = [];
  for (const correct of results) {
    review = recordReviewResult(review, { ...item, correct, selectedAnswer: correct ? item.correctAnswer : 'ものの', now });
    cleared.push(applyAnswer(notebook, review, now).cleared);
    now = new Date(now.getTime() + stepHours * 3_600_000);
  }
  return { review, notebook, cleared, now };
}

test('interval to streak', () => {
  assert.deepEqual([0, 0.5, 1, 2, 3, 6, 7, 60].map(streakFromInterval), [0, 0, 1, 1, 2, 2, 3, 3]);
  assert.equal(streakFromInterval(undefined), 0);
  assert.equal(streakFromInterval('x'), 0);
});

test('a wrong answer files the item; three right in a row in one sitting move it to learned', () => {
  const { review, notebook, cleared } = play([false, true, true, true]);
  assert.deepEqual(cleared, [false, false, false, true]);
  const [entry] = buildNotebook([review], notebook, new Date('2026-12-01T10:00:00+07:00'));
  assert.equal(entry.learned, true);
  assert.equal(entry.streak, CLEAR_AFTER);
  assert.equal(entry.wrongTimes, 1);
  // The scheduler kept its own pace: early right answers do not stretch the interval.
  assert.equal(review.intervalDays, 1);
});

test('a mistake in the middle starts the count again', () => {
  const { review, notebook } = play([false, true, true, false, true, true]);
  const [entry] = buildNotebook([review], notebook);
  assert.equal(entry.learned, false);
  assert.equal(entry.streak, 2);
  assert.equal(entry.wrongTimes, 2);
  assert.equal(notebook.items['g1d1:q0'].w, 2);
});

test('right answers to an item never answered wrong are not filed', () => {
  const { review, notebook } = play([true, true]);
  assert.deepEqual(notebook.items, {});
  assert.deepEqual(buildNotebook([review], notebook), []);
});

test('a learned item answered wrong again comes back', () => {
  const { review, notebook } = play([false, true, true, true, false], { stepHours: 1 });
  const [entry] = buildNotebook([review], notebook);
  assert.equal(entry.learned, false);
  assert.equal(entry.streak, 0);
});

test('a right answer to a learned item keeps it learned', () => {
  const { review, notebook, cleared } = play([false, true, true, true, true]);
  assert.deepEqual(cleared, [false, false, false, true, false]);
  assert.equal(buildNotebook([review], notebook)[0].learned, true);
});

test('another device: the synced record decides when this device did not see the latest answer', () => {
  // Filed here, then answered on another device three days running: interval 1 → 3 → 7.
  const here = play([false]);
  const elsewhere = play([true, true, true], { record: here.review, start: '2026-12-02T09:00:00+07:00', stepHours: 24 * 5, notebook: emptyNotebook() });
  assert.equal(elsewhere.review.intervalDays, 7);
  const [entry] = buildNotebook([elsewhere.review], here.notebook);
  assert.equal(entry.learned, true);
  assert.equal(entry.learnedAt, elsewhere.review.lastReviewedAt);
  // Wrong on the other device: the latest answer is wrong whatever this device remembers.
  const wrongThere = play([false], { record: elsewhere.review, start: '2026-12-20T09:00:00+07:00' });
  assert.equal(buildNotebook([wrongThere.review], here.notebook)[0].learned, false);
});

test('records wrong before the notebook existed are listed from their lapses', () => {
  const legacy = { ...question(), attempts: 3, correctAttempts: 2, lapses: 1, intervalDays: 3, lastResult: 'correct', lastReviewedAt: '2026-11-01T00:00:00Z', dueAt: '2026-11-04T00:00:00Z' };
  const [entry] = buildNotebook([legacy], emptyNotebook(), new Date('2026-12-01T00:00:00Z'));
  assert.equal(entry.streak, 2);
  assert.equal(entry.learned, false);
  assert.equal(entry.due, true);
  // One more right answer here finishes it: the streak continues from the interval.
  const next = recordReviewResult(legacy, { ...question(), correct: true, now: new Date('2026-12-01T00:00:00Z') });
  const notebook = emptyNotebook();
  assert.equal(applyAnswer(notebook, next, new Date('2026-12-01T00:00:00Z')).cleared, true);
});

test('AI revision questions, retired and legacy records stay out', () => {
  const nb = emptyNotebook();
  for (const review of [
    question({ key: 'g1d1:r0', lastResult: 'wrong', lapses: 1 }),
    question({ source: 'retired', lastResult: 'wrong', lapses: 1 }),
    question({ source: 'lesson', lastResult: 'wrong', lapses: 1 }),
    { lastResult: 'wrong' },
  ]) {
    assert.equal(applyAnswer(nb, review).cleared, false);
    assert.deepEqual(buildNotebook([review], nb), []);
  }
  assert.deepEqual(nb.items, {});
});

test('restoring a learned item puts it back with a fresh count, even when its interval is long', () => {
  const learned = { ...question(), lapses: 2, intervalDays: 16, lastResult: 'correct', lastReviewedAt: '2026-12-01T00:00:00Z', dueAt: '2026-12-17T00:00:00Z' };
  const notebook = emptyNotebook();
  assert.equal(buildNotebook([learned], notebook)[0].learned, true);
  restoreItem(notebook, learned.key, new Date('2026-12-02T00:00:00Z'));
  const [entry] = buildNotebook([learned], notebook);
  assert.equal(entry.learned, false);
  assert.equal(entry.streak, 0);
});

test('leeches are flagged from the lapse count', () => {
  const leech = question({ lapses: LEECH_LAPSES, lastResult: 'wrong', lastReviewedAt: '2026-12-01T00:00:00Z' });
  const almost = question({ key: 'g1d1:q1', lapses: LEECH_LAPSES - 1, lastResult: 'wrong', lastReviewedAt: '2026-12-01T00:00:00Z' });
  const entries = buildNotebook([almost, leech]);
  assert.deepEqual(entries.map((entry) => [entry.key, entry.leech]), [['g1d1:q0', true], ['g1d1:q1', false]]);
  assert.equal(summarizeNotebook(entries).leeches, 1);
});

test('drill kinds', () => {
  assert.equal(drillKind(question()), 'choice');
  assert.equal(drillKind(question({ categoryId: 'reading' })), '');
  assert.equal(drillKind(question({ correctIndex: -1, key: 'g1d1:q4' })), 'form');
  assert.equal(drillKind(question({ correctIndex: 7 })), '');
  assert.equal(drillKind(question({ options: ['x'] })), '');
  assert.equal(drillKind({ source: 'flashcard', key: 'g1d1:f:grammar:1', prompt: 'p', correctAnswer: 'a' }), 'card');
  assert.equal(drillKind({ source: 'flashcard', key: 'g1d1:f:grammar:1', prompt: 'p' }), '');
});

test('summary, filters and ordering', () => {
  const at = (minutes) => new Date(Date.UTC(2026, 11, 1, 0, minutes)).toISOString();
  const reviews = [
    question({ key: 'k1d1:q0', lessonId: 'k1d1', categoryId: 'kanji', lapses: 1, lastResult: 'wrong', lastReviewedAt: at(1) }),
    question({ key: 'k1d1:q1', lessonId: 'k1d1', categoryId: 'kanji', lapses: 1, lastResult: 'wrong', lastReviewedAt: at(5) }),
    question({ key: 'g1d1:q0', lapses: 2, intervalDays: 7, lastResult: 'correct', lastReviewedAt: at(3) }),
    question({ key: 'r1d1:q0', lessonId: 'r1d1', categoryId: 'reading', lapses: 1, lastResult: 'wrong', lastReviewedAt: at(2) }),
    question({ key: 'k1d1:q0', lessonId: 'k1d1', categoryId: 'kanji', lapses: 9, lastResult: 'wrong', lastReviewedAt: at(9) }),
  ];
  const entries = buildNotebook(reviews);
  // A duplicate key counts once (the first record, as getReviews() keeps the latest first).
  assert.equal(entries.length, 4);
  assert.deepEqual(entries.map((entry) => entry.key), ['k1d1:q1', 'r1d1:q0', 'k1d1:q0', 'g1d1:q0']);
  assert.deepEqual(summarizeNotebook(entries), {
    active: 3, learned: 1, leeches: 0, drillable: 2,
    byCategory: { kanji: { active: 2, learned: 0 }, grammar: { active: 0, learned: 1 }, reading: { active: 1, learned: 0 } },
  });
  assert.deepEqual(filterNotebook(entries, { categoryId: 'kanji' }).map((entry) => entry.key), ['k1d1:q1', 'k1d1:q0']);
  assert.deepEqual(filterNotebook(entries, { status: 'learned' }).map((entry) => entry.key), ['g1d1:q0']);
  assert.deepEqual(filterNotebook(entries, { lessonId: 'r1d1' }).map((entry) => entry.key), ['r1d1:q0']);
  assert.equal(compareEntries(entries[0], entries[0]), 0);
});

test('a drill round takes items it can ask here, at most two leeches', () => {
  const reviews = Array.from({ length: 6 }, (_, index) => question({
    key: `g1d1:q${index}`, lapses: index < 4 ? LEECH_LAPSES : 1, lastResult: 'wrong', lastReviewedAt: new Date(Date.UTC(2026, 11, 1, index)).toISOString(),
  }));
  reviews.push(question({ key: 'r1d1:q0', categoryId: 'reading', lapses: 1, lastResult: 'wrong' }));
  const round = pickDrillRound(buildNotebook(reviews), { size: 10 });
  assert.equal(round.length, 4);
  assert.equal(round.filter((entry) => entry.leech).length, 2);
  assert.ok(round.every((entry) => entry.drill));
  assert.equal(pickDrillRound(buildNotebook(reviews), { size: 1 }).length, 1);
  assert.deepEqual(pickDrillRound([], {}), []);
});

test('a missed item comes back a few questions later, once', () => {
  const queue = ['a', 'b', 'c', 'd', 'e'].map((key) => ({ key }));
  assert.deepEqual(requeueAfterMistake(queue, 0).map((item) => item.key), ['a', 'b', 'c', 'd', 'a', 'e']);
  assert.deepEqual(requeueAfterMistake(queue, 3).map((item) => item.key), ['a', 'b', 'c', 'd', 'e', 'd']);
  assert.equal(requeueAfterMistake(queue, 3)[5].retry, true);
  assert.equal(requeueAfterMistake(queue, 1, { alreadyRequeued: true }), queue);
  assert.equal(requeueAfterMistake(queue, 9), queue);
});

test('stored notebooks are normalized', () => {
  assert.deepEqual(normalizeNotebook(null), emptyNotebook());
  assert.deepEqual(normalizeNotebook({ items: 'x' }), emptyNotebook());
  const notebook = normalizeNotebook({ items: { a: { s: '2', w: -1, t: 'nope', c: '2026-12-01T00:00:00Z' }, b: null, '': { s: 1 } } });
  assert.deepEqual(notebook.items, { a: { s: 2, w: 0, t: '1970-01-01T00:00:00.000Z', c: '2026-12-01T00:00:00.000Z' } });
});

test('the store writes only on change, notifies, and caps its size', () => {
  const storage = createFakeStorage();
  const events = [];
  const store = createNotebookStore(storage, { notify: (detail) => events.push(detail) });
  const wrong = recordReviewResult(null, { ...question(), correct: false, now: new Date('2026-12-01T00:00:00Z') });
  assert.equal(store.record(wrong, new Date('2026-12-01T00:00:00Z')), false);
  assert.equal(events.length, 1);
  assert.equal(JSON.parse(storage.getItem(NOTEBOOK_STORAGE_KEY)).items['g1d1:q0'].w, 1);
  // A right answer to something never wrong writes nothing.
  store.record(recordReviewResult(null, { ...question({ key: 'g1d1:q9' }), correct: true }));
  assert.equal(events.length, 1);
  let review = wrong;
  let last = false;
  for (let i = 1; i <= 3; i += 1) {
    const now = new Date(Date.UTC(2026, 11, 1, 0, i));
    review = recordReviewResult(review, { ...question(), correct: true, now });
    last = store.record(review, now);
  }
  assert.equal(last, true);
  assert.equal(events.at(-1).cleared, true);
  store.restore('g1d1:q0', new Date('2026-12-02T00:00:00Z'));
  assert.deepEqual(events.at(-1), { key: 'g1d1:q0', restored: true });
  assert.equal(store.read().items['g1d1:q0'].c, null);
  // Corrupt storage reads as empty.
  storage.setItem(NOTEBOOK_STORAGE_KEY, '{');
  assert.deepEqual(store.read(), emptyNotebook());

  const big = emptyNotebook();
  for (let i = 0; i <= NOTEBOOK_CAPACITY; i += 1) big.items[`k${i}`] = { s: 0, w: 1, t: new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString(), c: null };
  applyAnswer(big, recordReviewResult(null, { ...question({ key: 'newest' }), correct: false, now: new Date('2027-01-01T00:00:00Z') }), new Date('2027-01-01T00:00:00Z'));
  assert.equal(Object.keys(big.items).length, NOTEBOOK_CAPACITY);
  assert.ok(big.items.newest);
  assert.equal(big.items.k0, undefined);
});

test('a store without storage still answers', () => {
  const store = createNotebookStore(null, { notify: () => {} });
  assert.deepEqual(store.read(), emptyNotebook());
  assert.equal(store.record(question({ lastResult: 'wrong', lapses: 1 })), false);
});

test('across local midnight: the scheduler spaces the next answer, and both counts agree', () => {
  // Asia/Ho_Chi_Minh (set above): 23:50, 23:55, then 00:05 the next calendar day.
  const notebook = emptyNotebook();
  let review = null;
  for (const [at, correct] of [['2026-12-01T23:50:00+07:00', false], ['2026-12-01T23:55:00+07:00', true], ['2026-12-02T00:05:00+07:00', true]]) {
    const now = new Date(at);
    review = recordReviewResult(review, { ...question(), correct, now });
    applyAnswer(notebook, review, now);
  }
  // The 00:05 answer falls on the day the review was due, so the interval grows 1 → 3.
  assert.equal(review.intervalDays, 3);
  assert.equal(notebook.items['g1d1:q0'].s, 2);
  assert.equal(streakFromInterval(review.intervalDays), 2);
  const [entry] = buildNotebook([review], notebook, new Date('2026-12-02T00:06:00+07:00'));
  assert.deepEqual([entry.streak, entry.learned, entry.due], [2, false, false]);
});

test('FSRS scheduler: a mistake then three spaced right answers reads as learned on another device too', () => {
  const notebook = emptyNotebook();
  let review = null;
  let now = new Date('2026-12-01T09:00:00+07:00');
  review = engine.recordReviewResult(review, { ...question(), correct: false, now });
  applyAnswer(notebook, review, now);
  for (let i = 0; i < 3; i += 1) {
    // Each answer on the day it falls due.
    now = new Date(Math.max(Date.parse(review.dueAt), now.getTime() + 3_600_000));
    review = engine.recordReviewResult(review, { ...question(), correct: true, now });
    applyAnswer(notebook, review, now);
  }
  assert.equal(notebook.items['g1d1:q0'].s, 3);
  assert.equal(review.fsrs.run, 3);
  // Another device sees only the synced record and agrees.
  assert.equal(buildNotebook([review], emptyNotebook(), now)[0].learned, true);
});
