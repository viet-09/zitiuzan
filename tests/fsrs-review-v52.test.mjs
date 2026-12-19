// v52 review: FSRS integration properties (randomized histories with a fixed seed).
import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewCard } from '../js/fsrs.js';
import { dueCutoff, getDueReviews, recordReviewResult } from '../js/learning-engine.js';

process.env.TZ = 'Asia/Ho_Chi_Minh';
const DAY = 86_400_000;
const HOUR = 3_600_000;

test('a due item answered right is never left due: wrong → fixed → right the next morning moves on', () => {
  // Evening: wrong, then fixed a minute later → due again in one day (tomorrow evening).
  const evening = Date.parse('2026-12-01T13:00:00Z'); // 20:00 in Hanoi
  let record = recordReviewResult(null, { key: 'k', source: 'lesson-book', correct: false, now: new Date(evening) });
  record = recordReviewResult(record, { key: 'k', source: 'lesson-book', correct: true, now: new Date(evening + 60_000) });
  assert.equal(record.intervalDays, 1);
  // Next morning (13 h later, < 24 h): the item is due today, and the learner gets it right.
  const morning = evening + 13 * HOUR;
  assert.equal(getDueReviews([record], new Date(morning)).length, 1, 'due today');
  record = recordReviewResult(record, { key: 'k', source: 'lesson-book', correct: true, now: new Date(morning) });
  assert.ok(Date.parse(record.dueAt) > dueCutoff(new Date(morning)), `still due today: ${record.dueAt}`);
  assert.ok(record.fsrs.s > 0.6, 'the review strengthened the memory');
});

test('an early right answer on a different calendar day within 24 h still keeps the schedule', () => {
  const evening = Date.parse('2026-12-01T15:00:00Z'); // 22:00 in Hanoi
  const first = reviewCard(null, 'good', { now: new Date(evening) });
  const next = reviewCard(first.card, 'good', { now: new Date(evening + 10 * HOUR), previousDueAt: first.dueAt, dayEnd: dueCutoff(new Date(evening + 10 * HOUR)) });
  assert.equal(next.dueAt, first.dueAt);
  assert.equal(next.card.s, first.card.s);
});

// Deterministic PRNG (mulberry32).
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('property: random answer histories keep every invariant', () => {
  const random = rng(52);
  const start = Date.parse('2026-10-01T00:00:00Z');
  for (let item = 0; item < 300; item += 1) {
    let record = null;
    let now = start + Math.floor(random() * DAY);
    for (let step = 0; step < 25; step += 1) {
      const correct = random() < 0.8;
      const grade = correct ? ['hard', 'good', 'good', 'easy'][Math.floor(random() * 4)] : 'again';
      const before = record;
      record = recordReviewResult(record, { key: `item-${item}`, source: 'flashcard', correct, grade, now: new Date(now) });
      const due = Date.parse(record.dueAt);
      const { s, d } = record.fsrs;
      assert.ok(Number.isFinite(s) && s > 0 && s <= 36500, `stability ${s}`);
      assert.ok(d >= 1 && d <= 10, `difficulty ${d}`);
      assert.ok(record.intervalDays >= 0 && record.intervalDays <= 366, `interval ${record.intervalDays}`);
      if (!correct) {
        // Mistakes always come back today.
        assert.ok(due <= now, 'a wrong answer is due now');
      } else {
        // A right answer never leaves the item due today…
        assert.ok(due > dueCutoff(new Date(now)), `right answer left the item due: item ${item} step ${step}`);
        // …and never brings a due date forward.
        if (before && Date.parse(before.dueAt) > dueCutoff(new Date(now))) assert.ok(due >= Date.parse(before.dueAt));
      }
      // The learner comes back at a random time: early, on time, or late.
      const wait = Math.max(0.5, (due - now) / DAY) * (0.3 + random() * 1.6);
      now += Math.max(10 * 60_000, wait * DAY * (correct ? 1 : random()));
    }
  }
});

// ---------- daily load plan ----------
const { planReviewLoad } = await import('../js/review-load.js');

/**
 * Days of study under a daily cap: each day the learner answers what the plan offers
 * (or a share of it). Returns the longest run of days any due item went unoffered.
 */
function simulateLoad({ n = 600, days = 60, cap = 30, answerShare = 1, seed = 1, newPerDay = 0, backlogDays = 7 }) {
  const random = rng(seed);
  const start = Date.parse('2026-09-01T02:00:00Z');
  let reviews = [];
  let next = 0;
  const add = (time) => {
    const key = `k${next++}`;
    reviews.push(recordReviewResult(null, { key, lessonId: 'l', categoryId: 'grammar', source: 'flashcard', prompt: key, correctAnswer: 'x', correct: random() < 0.85, now: new Date(time) }));
  };
  for (let i = 0; i < n; i += 1) add(start - Math.floor(random() * 30 * DAY));
  const waiting = new Map();
  let maxWait = 0;
  for (let day = 0; day < days; day += 1) {
    const now = start + day * DAY + 8 * HOUR;
    for (let i = 0; i < newPerDay; i += 1) add(now - HOUR);
    const plan = planReviewLoad(reviews, { now: new Date(now), settings: { reviewsPerDay: cap, backlogDays } });
    assert.ok(plan.offered.length <= cap + plan.offered.filter((r) => r.lastResult === 'wrong').length, 'the cap holds');
    const offered = new Set(plan.offered.map((review) => review.key));
    for (const review of getDueReviews(reviews, new Date(now))) {
      if (offered.has(review.key)) { waiting.delete(review.key); continue; }
      const wait = (waiting.get(review.key) || 0) + 1;
      waiting.set(review.key, wait);
      maxWait = Math.max(maxWait, wait);
    }
    const answer = new Set(plan.offered.filter(() => random() < answerShare).map((review) => review.key));
    let time = now;
    reviews = reviews.map((review) => (answer.has(review.key)
      ? recordReviewResult(review, { key: review.key, source: 'flashcard', correct: random() < 0.85, now: new Date(time += 30_000) })
      : review));
  }
  return maxWait;
}

test('load plan: no due item waits for ever when today\'s own reviews fill the cap', () => {
  // 300 items and 5 new a day under a cap of 30: today's own reviews often fill the cap. Before
  // v52 the backlog then got nothing and its oldest items waited the whole 90 days.
  for (const seed of [1, 2, 3]) {
    const wait = simulateLoad({ n: 300, cap: 30, newPerDay: 5, days: 90, seed });
    assert.ok(wait < 80, `an item waited ${wait} days (seed ${seed})`);
  }
});

test('load plan: a learner who answers only half of what is offered still sees every item', () => {
  const wait = simulateLoad({ n: 200, cap: 50, answerShare: 0.5, newPerDay: 3, days: 90, seed: 7 });
  assert.ok(wait < 85, `an item waited ${wait} days`);
});

test('load plan: answering items that were not due does not use up today\'s reviews', () => {
  const now = new Date('2026-12-19T10:00:00+07:00');
  const base = (i, patch) => ({ key: `x${i}`, lessonId: 'l', categoryId: 'grammar', source: 'flashcard', prompt: 'p', correctAnswer: 'a', attempts: 2, correctAttempts: 2, lapses: 0, lastResult: 'correct', intervalDays: 3, ...patch });
  const due = Array.from({ length: 40 }, (_, i) => base(i, { lastReviewedAt: new Date(now - 3 * DAY).toISOString(), dueAt: new Date(now - HOUR).toISOString() }));
  // 20 items re-answered this morning in a lesson, none of them due (they were due next week).
  const early = Array.from({ length: 20 }, (_, i) => base(100 + i, { attempts: 3, lastReviewedAt: new Date(now - HOUR).toISOString(), prevDueAt: new Date(now.getTime() + 6 * DAY).toISOString(), dueAt: new Date(now.getTime() + 6 * DAY).toISOString() }));
  const plan = planReviewLoad([...due, ...early], { now, settings: { reviewsPerDay: 30 } });
  assert.equal(plan.doneToday, 0);
  assert.equal(plan.offered.length, 30);
});
