import test from 'node:test';
import assert from 'node:assert/strict';

// Local calendar days: pin a zone so the tests mean the same thing on every machine.
process.env.TZ = 'Asia/Ho_Chi_Minh';

const {
  BACKLOG_TRIGGER, RECENT_MISTAKE_DAYS, SCHEDULER_DEFAULTS, averageRecall, newLessonAllowance, normalizeScheduler, planReviewLoad, plannedForecast, visibleReviews,
} = await import('../js/review-load.js');
const { recordReviewResult } = await import('../js/learning-engine.js');
const { buildStudySession } = await import('../js/study-session.js');

const DAY = 86_400_000;
const now = new Date('2026-12-19T10:00:00+07:00');
const item = (i, patch = {}) => ({
  key: `g${(i % 20) + 1}d1:q${i}`, lessonId: `g${(i % 20) + 1}d1`, categoryId: 'grammar', source: 'lesson-book',
  prompt: `問${i}`, options: ['あ', 'い'], correctIndex: 0, correctAnswer: 'あ',
  attempts: 3, correctAttempts: 3, lapses: 0, intervalDays: 7, lastResult: 'correct',
  lastReviewedAt: new Date(now.getTime() - 20 * DAY).toISOString(), dueAt: new Date(now.getTime() - 13 * DAY).toISOString(), ...patch,
});

test('settings: defaults, and only the offered choices are kept', () => {
  assert.deepEqual(normalizeScheduler(null), { ...SCHEDULER_DEFAULTS });
  assert.deepEqual(normalizeScheduler({ fsrs: false, retention: 0.85, reviewsPerDay: 50, newLessonsPerDay: 1, spreadBacklog: false, backlogDays: 14 }),
    { fsrs: false, retention: 0.85, reviewsPerDay: 50, newLessonsPerDay: 1, spreadBacklog: false, backlogDays: 14 });
  assert.deepEqual(normalizeScheduler({ retention: 0.99, reviewsPerDay: 7, newLessonsPerDay: 'x', backlogDays: 2 }), { ...SCHEDULER_DEFAULTS });
});

test('a normal day: everything due is offered, nothing deferred', () => {
  const reviews = Array.from({ length: 12 }, (_, i) => item(i, { dueAt: new Date(now.getTime() + 3_600_000).toISOString() }));
  const plan = planReviewLoad(reviews, { now });
  assert.equal(plan.total, 12);
  assert.equal(plan.offered.length, 12);
  assert.equal(plan.deferred.length, 0);
  assert.equal(plan.spread, false);
  assert.equal(visibleReviews(reviews, plan), reviews);
});

test('a 300-item backlog is spread over the chosen days, today\'s own reviews first', () => {
  const backlog = Array.from({ length: 300 }, (_, i) => item(i));
  const todays = Array.from({ length: 10 }, (_, i) => item(1000 + i, { dueAt: new Date(now.getTime() - 3_600_000).toISOString() }));
  const plan = planReviewLoad([...backlog, ...todays], { now, settings: { backlogDays: 7 } });
  assert.equal(plan.backlog, 300);
  assert.equal(plan.spread, true);
  assert.equal(plan.perDay, 43);
  assert.equal(plan.quota, 53);
  assert.equal(plan.offered.length, 53);
  assert.deepEqual(plan.offered.slice(0, 10).map((r) => r.key), todays.map((r) => r.key));
  assert.equal(plan.deferred.length, 257);
  assert.equal(plan.daysToClear, 7);
  assert.equal(visibleReviews([...backlog, ...todays], plan).length, 53);
});

test('spreading can be turned off; the daily cap still holds', () => {
  const backlog = Array.from({ length: 300 }, (_, i) => item(i));
  const off = planReviewLoad(backlog, { now, settings: { spreadBacklog: false, reviewsPerDay: 200 } });
  assert.equal(off.spread, false);
  assert.equal(off.offered.length, 200);
  const small = planReviewLoad(backlog.slice(0, BACKLOG_TRIGGER - 1), { now });
  assert.equal(small.spread, false);
  assert.equal(small.offered.length, BACKLOG_TRIGGER - 1);
});

test('the quota holds through the day: answering backlog items does not raise it', () => {
  let reviews = Array.from({ length: 140 }, (_, i) => item(i));
  const first = planReviewLoad(reviews, { now, settings: { backlogDays: 7 } });
  assert.equal(first.quota, 20);
  // Answer the 20 offered, right; the plan then has nothing left today.
  const later = new Date(now.getTime() + 3_600_000);
  const answered = new Map(first.offered.map((review) => [review.key, recordReviewResult(review, { ...review, correct: true, now: later })]));
  reviews = reviews.map((review) => answered.get(review.key) || review);
  const after = planReviewLoad(reviews, { now: later, settings: { backlogDays: 7 } });
  assert.equal(after.doneToday, 20);
  assert.equal(after.backlog, 140);
  assert.equal(after.quota, 20);
  assert.equal(after.remaining, 0);
  assert.equal(after.offered.length, 0);
});

test('today\'s mistakes always come back and are not counted against the cap', () => {
  const backlog = Array.from({ length: 100 }, (_, i) => item(i));
  const mistake = item(500, { lastResult: 'wrong', lastReviewedAt: new Date(now.getTime() - 600_000).toISOString(), dueAt: new Date(now.getTime() - 600_000).toISOString() });
  const plan = planReviewLoad([...backlog, mistake], { now, settings: { reviewsPerDay: 30, spreadBacklog: false } });
  assert.equal(plan.offered[0].key, mistake.key);
  assert.equal(plan.offered.length, 31);
});

test('v58: a mistake of the last two days is never deferred by the spread, and is not charged to the cap', () => {
  assert.equal(RECENT_MISTAKE_DAYS, 2);
  const backlog = Array.from({ length: 200 }, (_, i) => item(i));
  const yesterday = item(900, { lastResult: 'wrong', lapses: 1, intervalDays: 1,
    lastReviewedAt: new Date(now.getTime() - 1.2 * DAY).toISOString(), dueAt: new Date(now.getTime() - 0.2 * DAY).toISOString() });
  const older = item(901, { lastResult: 'wrong', lapses: 1, intervalDays: 1,
    lastReviewedAt: new Date(now.getTime() - (RECENT_MISTAKE_DAYS + 1) * DAY).toISOString(), dueAt: new Date(now.getTime() - RECENT_MISTAKE_DAYS * DAY).toISOString() });
  const settings = { reviewsPerDay: 30, spreadBacklog: true, backlogDays: 14 };
  const without = planReviewLoad([...backlog, older], { now, settings });
  const plan = planReviewLoad([...backlog, yesterday, older], { now, settings });
  assert.ok(plan.offered.some((review) => review.key === yesterday.key), 'yesterday\'s mistake is offered');
  assert.ok(!plan.deferredKeys.has(yesterday.key));
  assert.ok(visibleReviews([...backlog, yesterday, older], plan).includes(yesterday));
  // Offered with the mistakes, ahead of the scheduled reviews, and on top of the cap's share.
  assert.ok(plan.offered.findIndex((review) => review.key === yesterday.key) < plan.offered.findIndex((review) => review.lastResult === 'correct'));
  assert.equal(plan.offered.length, without.offered.length + 1);
  // An older mistake follows the plan like any other overdue item.
  assert.equal(plan.offered.some((review) => review.key === older.key), without.offered.some((review) => review.key === older.key));
});

test('the backlog is worked from the items most worth saving: earlier mistakes, then the best remembered', () => {
  const weak = item(1, { intervalDays: 1, lastReviewedAt: new Date(now.getTime() - 40 * DAY).toISOString(), dueAt: new Date(now.getTime() - 39 * DAY).toISOString() });
  const strong = item(2, { intervalDays: 30, lastReviewedAt: new Date(now.getTime() - 40 * DAY).toISOString(), dueAt: new Date(now.getTime() - 10 * DAY).toISOString() });
  const wrong = item(3, { lastResult: 'wrong', intervalDays: 0, lastReviewedAt: new Date(now.getTime() - 5 * DAY).toISOString(), dueAt: new Date(now.getTime() - 5 * DAY).toISOString() });
  const filler = Array.from({ length: 40 }, (_, i) => item(100 + i));
  const plan = planReviewLoad([weak, strong, wrong, ...filler], { now, settings: { backlogDays: 14 } });
  const order = plan.offered.map((review) => review.key);
  assert.equal(order[0], wrong.key);
  assert.ok(order.indexOf(strong.key) < order.indexOf(weak.key) || !order.includes(weak.key));
});

test('new lessons: the daily cap counts lessons finished today', () => {
  assert.equal(newLessonAllowance({ settings: { newLessonsPerDay: 3 }, lessonsToday: 1 }), 2);
  assert.equal(newLessonAllowance({ settings: { newLessonsPerDay: 3 }, lessonsToday: 5 }), 0);
  assert.equal(newLessonAllowance({}), 3);
});

test('forecast: the backlog share and the cap shape the next days', () => {
  const backlog = Array.from({ length: 70 }, (_, i) => item(i));
  const tomorrow = Array.from({ length: 5 }, (_, i) => item(900 + i, { dueAt: new Date(now.getTime() + DAY).toISOString() }));
  const forecast = plannedForecast([...backlog, ...tomorrow], { now, settings: { backlogDays: 7 } });
  assert.equal(forecast.length, 7);
  assert.equal(forecast[0].count, 10);
  assert.equal(forecast[1].count, 15);
  assert.equal(forecast[6].count, 10);
  assert.equal(forecast.reduce((sum, day) => sum + day.count, 0), 75);
  // With a low cap the overflow moves on, it never disappears.
  const capped = plannedForecast([...backlog, ...tomorrow], { now, settings: { spreadBacklog: false, reviewsPerDay: 30 } });
  assert.deepEqual(capped.slice(0, 3).map((day) => day.count), [30, 30, 15]);
});

test('average recall comes from the FSRS cards', () => {
  assert.equal(averageRecall([], now), null);
  const fresh = item(1, { lastReviewedAt: now.toISOString(), dueAt: new Date(now.getTime() + 7 * DAY).toISOString() });
  const old = item(2);
  const value = averageRecall([fresh, old], now);
  assert.ok(value > 0.8 && value < 1);
});

test('the study session uses the plan: deferred items stay out, new lessons follow the cap', () => {
  const lessons = { categories: [{ id: 'grammar', weeks: [{ week: 1, lessons: Array.from({ length: 20 }, (_, i) => ({ id: `g${i + 1}d1`, title: `L${i}`, day: 1 })) }] },
    { id: 'kanji', weeks: [{ week: 1, lessons: [{ id: 'k1d1', title: 'K', day: 1 }] }] }] };
  const backlog = Array.from({ length: 300 }, (_, i) => item(i));
  const session = buildStudySession({ lessons, reviews: backlog, minutes: 90, now, scheduler: { backlogDays: 7, newLessonsPerDay: 3 } });
  assert.equal(session.load.spread, true);
  assert.equal(session.load.deferred, 300 - 43);
  const keys = session.steps.flatMap((step) => step.items || []).map((entry) => entry.reviewKey);
  const offered = new Set(planReviewLoad(backlog, { now, settings: { backlogDays: 7 } }).offered.map((r) => r.key));
  assert.ok(keys.length > 0 && keys.every((key) => offered.has(key)));
  assert.ok(session.steps.filter((step) => step.phase === 'new').length <= 3);
  const calm = buildStudySession({ lessons, reviews: [], minutes: 90, now, scheduler: { newLessonsPerDay: 1 }, lessonsToday: 0 });
  assert.equal(calm.steps.filter((step) => step.phase === 'new').length, 1);
  const done = buildStudySession({ lessons, reviews: [], minutes: 90, now, scheduler: { newLessonsPerDay: 1 }, lessonsToday: 1 });
  assert.equal(done.steps.filter((step) => step.phase === 'new').length, 0);
});
