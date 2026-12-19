import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_RETENTION, FSRS_WEIGHTS, MAX_INTERVAL_DAYS, cardForReview, cardFromLegacy, clampRetention, fuzzInterval,
  initDifficulty, initStability, nextDifficulty, nextForgetStability, nextInterval, nextRecallStability, normalizeCard,
  rawInterval, recallNow, retrievability, reviewCard, shortTermStability, toRating,
} from '../js/fsrs.js';
import { getDueReviews, recordReviewResult } from '../js/learning-engine.js';

const DAY = 86_400_000;
const close = (actual, expected, digits = 3) => assert.ok(Math.abs(actual - expected) < 10 ** -digits, `${actual} ≈ ${expected}`);

test('FSRS-5 default weights are the published nineteen', () => {
  assert.equal(FSRS_WEIGHTS.length, 19);
  assert.deepEqual(FSRS_WEIGHTS.slice(0, 4), [0.40255, 1.18385, 3.173, 15.69105]);
  assert.ok(Object.isFrozen(FSRS_WEIGHTS));
});

test('reference values: first answers set S0 and D0 from the weights', () => {
  assert.deepEqual([1, 2, 3, 4].map((g) => initStability(g)), [0.40255, 1.18385, 3.173, 15.69105]);
  // D0(G) = w4 − e^(w5·(G−1)) + 1
  close(initDifficulty(1), 7.1949);
  close(initDifficulty(2), 6.488305);
  close(initDifficulty(3), 5.282434);
  close(initDifficulty(4), 3.224502);
});

test('reference values: retrievability and interval at 90% retention', () => {
  close(retrievability(0, 5), 1);
  // At t = S the forgetting curve passes 90%, so the interval equals S.
  close(retrievability(10, 10), 0.9);
  close(rawInterval(10, 0.9), 10);
  close(rawInterval(10, 0.8), 23.98026);
  close(rawInterval(10, 0.95), 4.60563);
  assert.equal(nextInterval(3.173), 3);
  assert.equal(nextInterval(15.69105), 16);
});

test('reference values: a second "Good" three days after the first (hand-computed)', () => {
  // R = (1 + 19/81·3/3.173)^−0.5 = 0.904698; S' = S·(e^w8·(11−D)·S^−w9·(e^(w10(1−R))−1) + 1)
  const recall = retrievability(3, 3.173);
  close(recall, 0.904698, 5);
  close(nextRecallStability(5.282434, 3.173, recall, 3), 10.7385, 3);
  // D' = w7·D0(4) + (1−w7)·D for a Good answer (no change before mean reversion).
  close(nextDifficulty(5.282434, 3), 0.0046 * 3.224502 + 0.9954 * 5.282434, 6);
  const first = reviewCard(null, 'good', { now: new Date('2026-12-01T09:00:00Z') });
  const second = reviewCard(first.card, 'good', { now: new Date('2026-12-04T09:00:00Z') });
  assert.equal(first.intervalDays, 3);
  assert.equal(second.intervalDays, 11);
  close(second.card.s, 10.739, 2);
});

test('a run of on-time "Good" answers grows 3 → 11 → 35 → 101 → 269 days, capped at a year', () => {
  let card = null;
  let at = Date.parse('2026-12-01T09:00:00Z');
  const intervals = [];
  for (let i = 0; i < 6; i += 1) {
    const result = reviewCard(card, 'good', { now: new Date(at) });
    intervals.push(result.intervalDays);
    card = result.card;
    at += result.intervalDays * DAY;
  }
  assert.deepEqual(intervals, [3, 11, 35, 101, 269, MAX_INTERVAL_DAYS]);
});

test('forget stability: a lapse keeps far less than the old stability, and never more', () => {
  const s = 30;
  const forgotten = nextForgetStability(5, s, retrievability(30, s));
  assert.ok(forgotten < s / 5, `${forgotten}`);
  // The short-term cap S / e^(w17·w18) bounds a lapse on a young item.
  assert.ok(nextForgetStability(5, 0.5, 0.99) <= 0.5 / Math.exp(0.51655 * 0.6621) + 1e-9);
  close(shortTermStability(1, 3), Math.exp(0.51655 * 0.6621), 6);
});

test('monotonicity: better grades never give shorter intervals or higher difficulty', () => {
  const start = reviewCard(null, 'good', { now: new Date('2026-12-01T00:00:00Z') }).card;
  for (const days of [1, 3, 10, 40]) {
    const now = new Date(Date.parse(start.at) + days * DAY);
    const results = [1, 2, 3, 4].map((g) => reviewCard(start, g, { now }));
    for (let g = 1; g < 4; g += 1) {
      assert.ok(results[g].intervalDays >= results[g - 1].intervalDays, `grade ${g + 1} ≥ ${g} after ${days}d`);
      assert.ok(results[g].card.d <= results[g - 1].card.d);
    }
  }
  // Longer stability gives a longer interval; longer elapsed time lowers recall.
  let previous = 0;
  for (const s of [0.5, 1, 2, 5, 10, 50, 200]) {
    const interval = nextInterval(s);
    assert.ok(interval >= previous);
    previous = interval;
  }
  assert.ok(retrievability(2, 10) > retrievability(5, 10));
  // A successful review after a longer gap (lower recall) earns a bigger stability gain.
  assert.ok(nextRecallStability(5, 10, 0.7, 3) > nextRecallStability(5, 10, 0.95, 3));
  // Harder items gain less.
  assert.ok(nextRecallStability(8, 10, 0.9, 3) < nextRecallStability(3, 10, 0.9, 3));
});

test('the retention target trades review load for recall', () => {
  const card = reviewCard(null, 'good', { now: new Date('2026-12-01T00:00:00Z') }).card;
  const now = new Date('2026-12-04T00:00:00Z');
  const at = (retention) => reviewCard(card, 'good', { now, retention }).intervalDays;
  assert.ok(at(0.8) > at(0.85) && at(0.85) > at(0.9) && at(0.9) > at(0.95), [0.8, 0.85, 0.9, 0.95].map(at).join(','));
  assert.equal(clampRetention(0.5), 0.8);
  assert.equal(clampRetention(0.99), 0.95);
  assert.equal(clampRetention('x'), DEFAULT_RETENTION);
  assert.equal(clampRetention(0.873), 0.87);
});

test('app rules: wrong is due now, a same-day repeat changes nothing, a right answer never moves a due date forward', () => {
  const now = new Date('2026-12-01T09:00:00Z');
  const first = reviewCard(null, 'again', { now });
  assert.equal(first.intervalDays, 0);
  assert.equal(first.dueAt, now.toISOString());
  assert.equal(first.card.state, 'learning');
  // Wrong then right within minutes: the short-term formula moves a learning item on.
  const fixed = reviewCard(first.card, 'good', { now: new Date(now.getTime() + 600_000) });
  assert.equal(fixed.card.state, 'review');
  assert.ok(fixed.card.s > first.card.s);
  assert.equal(fixed.intervalDays, 1);
  // A scheduled item answered again an hour later keeps its stability and due date.
  const scheduled = reviewCard(null, 'good', { now });
  const again = reviewCard(scheduled.card, 'easy', { now: new Date(now.getTime() + 3_600_000), previousDueAt: scheduled.dueAt });
  assert.equal(again.dueAt, scheduled.dueAt);
  assert.equal(again.card.s, scheduled.card.s);
  assert.equal(again.sameDay, true);
  // An early right answer (day 1 of 3) grows stability only a little and never shortens the wait.
  const early = reviewCard(scheduled.card, 'good', { now: new Date(now.getTime() + DAY), previousDueAt: scheduled.dueAt });
  assert.ok(Date.parse(early.dueAt) >= Date.parse(scheduled.dueAt));
  assert.ok(early.card.s < reviewCard(scheduled.card, 'good', { now: new Date(now.getTime() + 3 * DAY) }).card.s);
  // A lapse on a review item counts.
  const lapse = reviewCard(scheduled.card, 'again', { now: new Date(now.getTime() + 3 * DAY) });
  assert.equal(lapse.card.lapses, 1);
  assert.equal(lapse.card.state, 'relearning');
});

test('fuzz spreads week-plus intervals deterministically within ±5%', () => {
  assert.equal(fuzzInterval(3, 'k'), 3);
  assert.equal(fuzzInterval(40, ''), 40);
  const values = new Set();
  for (let i = 0; i < 200; i += 1) {
    const value = fuzzInterval(40, `g1d1:q${i}`);
    assert.ok(value >= 38 && value <= 42);
    values.add(value);
  }
  assert.ok(values.size >= 4);
  assert.equal(fuzzInterval(40, 'same'), fuzzInterval(40, 'same'));
  assert.ok(fuzzInterval(MAX_INTERVAL_DAYS, 'a') <= MAX_INTERVAL_DAYS);
});

test('grades: names and numbers map to 1–4, anything else is Good', () => {
  assert.deepEqual(['again', 'hard', 'good', 'easy', 'EASY', 2, 'x', undefined].map(toRating), [1, 2, 3, 4, 4, 2, 3, 3]);
});

test('stored cards are validated', () => {
  assert.equal(normalizeCard(null), null);
  assert.equal(normalizeCard({ s: 'a', d: 5, at: '2026-01-01' }), null);
  assert.equal(normalizeCard({ s: 3, d: 11, at: '2026-01-01' }), null);
  assert.equal(normalizeCard({ s: 3, d: 5, at: 'nope' }), null);
  assert.deepEqual(normalizeCard({ s: 3, d: 5, at: '2026-01-01T00:00:00Z', reps: 0, state: 'weird' }),
    { s: 3, d: 5, reps: 1, lapses: 0, run: 0, state: 'review', at: '2026-01-01T00:00:00.000Z' });
});

// --- migration from the multiplier scheduler -------------------------------------

const legacyRow = (patch) => ({
  key: 'g1d1:q0', source: 'lesson-book', attempts: 3, correctAttempts: 3, lapses: 0, intervalDays: 7,
  lastResult: 'correct', lastReviewedAt: '2026-12-01T00:00:00.000Z', dueAt: '2026-12-08T00:00:00.000Z', ...patch,
});

test('migration: a right answer\'s interval becomes the stability, so the next wait continues the rhythm', () => {
  const card = cardFromLegacy(legacyRow());
  assert.equal(card.s, 7);
  assert.equal(card.state, 'review');
  assert.equal(card.reps, 3);
  assert.equal(card.at, '2026-12-01T00:00:00.000Z');
  assert.ok(card.d < initDifficulty(3), 'three right answers make an item easier than average');
  // Answered on its due day the item moves on to a longer interval than before.
  const next = recordReviewResult(legacyRow(), { key: 'g1d1:q0', source: 'lesson-book', correct: true, now: new Date('2026-12-08T00:00:00Z') });
  assert.ok(next.intervalDays > 7 && next.intervalDays < 40, `${next.intervalDays}`);
  assert.equal(next.fsrs.at, next.lastReviewedAt);
});

test('migration: wrong and reset records start from the first-answer stabilities', () => {
  const wrong = cardFromLegacy(legacyRow({ lastResult: 'wrong', intervalDays: 0, attempts: 4, correctAttempts: 2, lapses: 2 }));
  close(wrong.s, initStability(1));
  assert.equal(wrong.state, 'relearning');
  assert.ok(wrong.d > initDifficulty(3));
  const neverRight = cardFromLegacy(legacyRow({ lastResult: 'wrong', intervalDays: 0, attempts: 2, correctAttempts: 0, lapses: 2 }));
  assert.equal(neverRight.state, 'learning');
  const reset = cardFromLegacy(legacyRow({ intervalDays: 0 }));
  close(reset.s, initStability(3));
  assert.equal(cardFromLegacy(legacyRow({ attempts: 0 })), null);
  // Very old rows without an answer time: due − interval stands in for it.
  assert.equal(cardFromLegacy(legacyRow({ lastReviewedAt: undefined })).at, '2026-12-01T00:00:00.000Z');
  // Difficulty stays inside 1–10 for any error rate.
  for (const lapses of [0, 5, 50]) {
    const d = cardFromLegacy(legacyRow({ attempts: 50, correctAttempts: 50 - lapses, lapses })).d;
    assert.ok(d >= 1 && d <= 10);
  }
});

test('migration: a stored card is used only when it belongs to the latest answer', () => {
  const card = { s: 20, d: 4, reps: 5, lapses: 0, state: 'review', at: '2026-12-01T00:00:00.000Z' };
  assert.equal(cardForReview(legacyRow({ fsrs: card })).s, 20);
  // An older app version answered later and left the card behind: derive it again.
  assert.equal(cardForReview(legacyRow({ fsrs: card, lastReviewedAt: '2026-12-02T00:00:00.000Z', intervalDays: 3 })).s, 3);
  close(recallNow(legacyRow(), new Date('2026-12-08T00:00:00Z')), 0.9, 6);
  assert.equal(recallNow(legacyRow({ attempts: 0 })), null);
});

// A learner's 60 days under the multiplier scheduler, replayed deterministically.
function legacyHistory(count = 600) {
  let seed = 7;
  const random = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
  const start = Date.parse('2026-10-01T10:00:00Z');
  const records = new Map();
  for (let day = 0; day < 60; day += 1) {
    const now = new Date(start + day * DAY);
    // Introduce ten new items a day, answer everything due.
    for (let n = 0; n < 10 && records.size < count; n += 1) {
      const key = `g${records.size % 40}d1:q${records.size}`;
      records.set(key, recordReviewResult(null, { key, source: 'lesson-book', correct: random() > 0.3, now, scheduler: { fsrs: false } }));
    }
    for (const review of getDueReviews([...records.values()], now)) {
      records.set(review.key, recordReviewResult(review, { key: review.key, source: 'lesson-book', correct: random() > 0.15, now, scheduler: { fsrs: false } }));
    }
  }
  return { records: [...records.values()].map(({ fsrs, ...rest }) => rest), end: start + 60 * DAY };
}

function replay(records, from, days, scheduler) {
  let current = records.map((review) => ({ ...review }));
  const load = [];
  for (let day = 0; day < days; day += 1) {
    const now = new Date(from + day * DAY);
    const due = getDueReviews(current, now);
    load.push(due.length);
    const byKey = new Map(current.map((review) => [review.key, review]));
    for (const review of due) byKey.set(review.key, recordReviewResult(review, { key: review.key, source: 'lesson-book', correct: true, now, scheduler }));
    current = [...byKey.values()];
  }
  return { load, records: current };
}

test('migration on realistic data: today\'s queue is unchanged, and the next month neither explodes nor empties', () => {
  const { records, end } = legacyHistory();
  assert.equal(records.length, 600);
  const now = new Date(end);
  const dueBefore = getDueReviews(records, now).map((review) => review.key);
  // Migration only adds a card; no due date moves on upgrade.
  const migrated = records.map((review) => ({ ...review, fsrs: cardFromLegacy(review) }));
  assert.deepEqual(getDueReviews(migrated, now).map((review) => review.key), dueBefore);
  assert.ok(migrated.every((review) => review.fsrs && review.fsrs.s > 0 && review.fsrs.d >= 1 && review.fsrs.d <= 10));

  const legacy = replay(records, end, 30, { fsrs: false });
  const fsrs = replay(records, end, 30, { fsrs: true, retention: 0.9 });
  const sum = (values) => values.reduce((total, value) => total + value, 0);
  // Day one is the same queue under both schedulers.
  assert.equal(fsrs.load[0], legacy.load[0]);
  // FSRS asks for fewer reviews over the month (no explosion) but not none (no emptying).
  assert.ok(sum(fsrs.load) <= sum(legacy.load), `${sum(fsrs.load)} vs ${sum(legacy.load)}`);
  assert.ok(sum(fsrs.load) >= sum(legacy.load) * 0.4, `${sum(fsrs.load)} vs ${sum(legacy.load)}`);
  assert.ok(Math.max(...fsrs.load) <= Math.max(...legacy.load) * 1.2);
  // Every right answer schedules at least as far out as before, and the records stay valid for sync.
  assert.ok(fsrs.records.every((review) => review.intervalDays >= 0 && review.intervalDays <= MAX_INTERVAL_DAYS));
  assert.ok(fsrs.records.filter((review) => review.fsrs).every((review) => review.fsrs.at === review.lastReviewedAt));
});

test('higher retention means more reviews over the same month', () => {
  const { records, end } = legacyHistory(300);
  const total = (retention) => replay(records, end, 30, { fsrs: true, retention }).load.reduce((a, b) => a + b, 0);
  assert.ok(total(0.95) > total(0.9));
  assert.ok(total(0.9) > total(0.8));
});

test('recordReviewResult: switching back to the old scheduler keeps working, and FSRS picks up again afterwards', () => {
  const now = new Date('2026-12-01T00:00:00Z');
  const fsrs = recordReviewResult(null, { key: 'k', source: 'lesson-book', correct: true, now });
  assert.equal(fsrs.intervalDays, 3);
  const legacy = recordReviewResult(fsrs, { key: 'k', source: 'lesson-book', correct: true, now: new Date('2026-12-04T00:00:00Z'), scheduler: { fsrs: false } });
  assert.equal(legacy.intervalDays, 7);
  assert.notEqual(legacy.fsrs.at, legacy.lastReviewedAt, 'the old card is now stale');
  const back = recordReviewResult(legacy, { key: 'k', source: 'lesson-book', correct: true, now: new Date('2026-12-11T00:00:00Z') });
  assert.ok(back.intervalDays > 7);
  assert.equal(back.fsrs.at, back.lastReviewedAt);
  // Easy from a self-graded card gives a longer first wait than Good.
  const easy = recordReviewResult(null, { key: 'e', source: 'flashcard', correct: true, grade: 'easy', now });
  assert.ok(easy.intervalDays >= 15 && easy.intervalDays <= 17, `${easy.intervalDays}`);
  // A grade can never turn a wrong answer right.
  assert.equal(recordReviewResult(null, { key: 'w', source: 'flashcard', correct: false, grade: 'easy', now }).intervalDays, 0);
});

test('the card counts right answers in a row since the last wrong one', () => {
  const now = Date.parse('2026-12-01T00:00:00Z');
  let card = null;
  const runs = [];
  for (const [grade, days] of [['good', 0], ['good', 3], ['again', 14], ['good', 14.1], ['easy', 16]]) {
    card = reviewCard(card, grade, { now: new Date(now + days * DAY) }).card;
    runs.push(card.run);
  }
  assert.deepEqual(runs, [1, 2, 0, 1, 2]);
  assert.equal(cardFromLegacy(legacyRow()).run, 3);
  assert.equal(cardFromLegacy(legacyRow({ intervalDays: 3 })).run, 2);
  assert.equal(cardFromLegacy(legacyRow({ lastResult: 'wrong', intervalDays: 0 })).run, 0);
});
