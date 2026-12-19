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
