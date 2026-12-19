import test from 'node:test';
import assert from 'node:assert/strict';
import { createFakeStorage } from './helpers/fake-storage.mjs';

process.env.TZ = 'Asia/Tokyo';

const {
  ACTIVITY_STORAGE_KEY, MAX_SECONDS_PER_TICK, applyAnswer, applyLessonToggle, applySeconds, createActivityLog, normalizeDay, normalizeLog, pruneLog,
} = await import('../js/activity-log.js');
const {
  activeStreak, activityLevel, buildHeatmap, dailySeries, estimateDaysFromReviews, recentAccuracy, reviewForecast, weeklyBuckets,
} = await import('../js/study-stats.js');
const { USER_SCOPED_STORAGE_KEYS } = await import('../js/account-storage.js');

const at = (iso) => new Date(iso);

test('activity log is account scoped, so sign-out clears it', () => {
  assert.ok(USER_SCOPED_STORAGE_KEYS.includes(ACTIVITY_STORAGE_KEY));
});

test('answers, lessons and seconds land on the local calendar day', () => {
  const log = normalizeLog(null, at('2026-12-18T00:00:00+09:00'));
  // 15:30Z on the 17th is 00:30 on the 18th in Tokyo.
  applyAnswer(log, { categoryId: 'grammar', correct: false, now: at('2026-12-17T15:30:00Z') });
  applyAnswer(log, { categoryId: 'grammar', correct: true, now: at('2026-12-17T15:31:00Z') });
  applyAnswer(log, { correct: true, now: at('2026-12-17T14:59:00Z') });
  assert.deepEqual(log.days['2026-12-18'], { s: 0, l: [], a: 2, c: 1, n: { grammar: 2 }, w: { grammar: 1 } });
  assert.deepEqual(log.days['2026-12-17'].n, { other: 1 });

  applyLessonToggle(log, { lessonId: 'g1d1', done: true, now: at('2026-12-18T09:00:00+09:00') });
  applyLessonToggle(log, { lessonId: 'g1d1', done: true, now: at('2026-12-18T10:00:00+09:00') });
  assert.deepEqual(log.days['2026-12-18'].l, ['g1d1']);
  applyLessonToggle(log, { lessonId: 'g1d1', done: false, now: at('2026-12-19T10:00:00+09:00') });
  assert.deepEqual(log.days['2026-12-18'].l, []);
  applyLessonToggle(log, { lessonId: '', done: true });

  applySeconds(log, { seconds: 15, now: at('2026-12-18T10:00:00+09:00') });
  applySeconds(log, { seconds: 600, now: at('2026-12-18T10:00:00+09:00') });
  applySeconds(log, { seconds: -5, now: at('2026-12-18T10:00:00+09:00') });
  assert.equal(log.days['2026-12-18'].s, 15 + MAX_SECONDS_PER_TICK);
});

test('stored logs are normalised and pruned', () => {
  const now = at('2026-12-18T12:00:00+09:00');
  const log = normalizeLog({ since: '2030-01-01', days: { '2026-12-01': { s: '30', l: ['a', 'a', 3], a: 2, c: 9, n: { x: '2', y: 0 } }, bad: {} } }, now);
  assert.equal(log.since, '2026-12-01', 'since cannot be after the first recorded day');
  assert.deepEqual(log.days['2026-12-01'], { s: 30, l: ['a'], a: 2, c: 2, n: { x: 2 }, w: {} });
  assert.equal(log.days.bad, undefined);
  assert.deepEqual(normalizeDay('nope'), { s: 0, l: [], a: 0, c: 0, n: {}, w: {} });
  const old = normalizeLog({ since: '2024-01-01', days: { '2024-01-01': { a: 1 }, '2026-12-17': { a: 1 } } }, now);
  pruneLog(old, now, 30);
  assert.deepEqual(Object.keys(old.days), ['2026-12-17']);
  assert.equal(old.since, '2026-11-19');
});

test('the store persists and notifies on every write', () => {
  const storage = createFakeStorage();
  const events = [];
  let clock = at('2026-12-18T09:00:00+09:00');
  const log = createActivityLog(storage, { clock: () => clock, notify: (detail) => events.push(detail) });
  log.recordAnswer({ categoryId: 'kanji', correct: true });
  assert.equal(log.noteLessonToggle('k1d1', true), true);
  assert.equal(log.noteLessonToggle('k1d2', false), false);
  log.addSeconds(30);
  log.addSeconds(0);
  assert.deepEqual(log.today(), { s: 30, l: ['k1d1'], a: 1, c: 1, n: { kanji: 1 }, w: {} });
  assert.deepEqual(events.map((event) => event.kind), ['answer', 'lesson', 'lesson', 'time']);
  assert.equal(events[0].day, '2026-12-18');
  log.setMeta('celebrated', '2026-12-18');
  assert.equal(log.getMeta('celebrated'), '2026-12-18');
  assert.equal(JSON.parse(storage.getItem(ACTIVITY_STORAGE_KEY)).since, '2026-12-18');
  clock = at('2026-12-19T09:00:00+09:00');
  assert.deepEqual(log.today().l, []);
  // Corrupt or blocked storage never throws.
  storage.setItem(ACTIVITY_STORAGE_KEY, '{oops');
  assert.deepEqual(log.read().days, {});
  const blocked = createActivityLog({ getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } }, { notify: () => {} });
  assert.doesNotThrow(() => blocked.recordAnswer({ categoryId: 'kanji', correct: true }));
});

const review = (overrides) => ({
  key: `k:${Math.random()}`, lessonId: 'k1d1', categoryId: 'kanji', source: 'lesson-book', attempts: 1, correctAttempts: 1,
  lastResult: 'correct', lastReviewedAt: '2026-12-01T03:00:00Z', dueAt: '2026-12-20T03:00:00Z', ...overrides,
});

test('days before the log began are estimated from each review\'s latest answer', () => {
  const reviews = [
    review({ lastReviewedAt: '2026-11-30T15:30:00Z', lastResult: 'wrong', categoryId: 'grammar' }), // 1 Dec in Tokyo
    review({ lastReviewedAt: '2026-12-01T03:00:00Z' }),
    review({ lastReviewedAt: '2026-12-10T03:00:00Z' }), // after since: the log is authoritative
    review({ lastReviewedAt: 'nope' }),
    review({ attempts: 0 }),
  ];
  const estimated = estimateDaysFromReviews(reviews, '2026-12-05');
  assert.deepEqual(Object.keys(estimated), ['2026-12-01']);
  assert.deepEqual(estimated['2026-12-01'], { s: 0, l: [], a: 2, c: 1, n: { grammar: 1, kanji: 1 }, w: { grammar: 1 } });

  const log = { since: '2026-12-05', days: { '2026-12-10': { s: 1200, l: ['a'], a: 4, c: 3, n: { kanji: 4 }, w: { kanji: 1 } } } };
  const series = dailySeries(log, reviews, { now: at('2026-12-18T09:00:00+09:00'), days: 21 });
  assert.equal(series.length, 21);
  assert.equal(series[0].day, '2026-11-28');
  assert.equal(series.at(-1).day, '2026-12-18');
  const dec1 = series.find((day) => day.day === '2026-12-01');
  assert.equal(dec1.estimated, true);
  assert.equal(dec1.answered, 2);
  const dec10 = series.find((day) => day.day === '2026-12-10');
  assert.deepEqual([dec10.minutes, dec10.lessons, dec10.answered, dec10.correct, dec10.estimated], [20, 1, 4, 3, false]);
  assert.equal(series.find((day) => day.day === '2026-11-29').estimated, false, 'an empty estimated day is not flagged');
});

test('heatmap levels use fixed thresholds', () => {
  assert.equal(activityLevel({}), 0);
  assert.equal(activityLevel({ minutes: 5 }), 1);
  assert.equal(activityLevel({ answered: 20 }), 2);
  assert.equal(activityLevel({ lessons: 2, minutes: 20 }), 3);
  assert.equal(activityLevel({ minutes: 45 }), 4);
});

test('heatmap: 16 Monday-first columns ending in the current week, future days marked', () => {
  const now = at('2026-12-18T09:00:00+09:00'); // a Friday
  const series = dailySeries({ since: '2026-01-01', days: { '2026-12-18': { s: 3000 }, '2026-08-31': { a: 10 }, '2026-08-30': { a: 10 } } }, [], { now, days: 112 });
  const { columns, totals } = buildHeatmap(series, { now, weeks: 16 });
  assert.equal(columns.length, 16);
  assert.equal(columns.at(-1).start, '2026-12-14');
  assert.equal(columns[0].start, '2026-08-31');
  assert.ok(columns.every((column) => column.cells.length === 7));
  assert.deepEqual(columns.at(-1).cells.map((cell) => cell.future), [false, false, false, false, false, true, true]);
  assert.equal(columns.at(-1).cells[4].level, 4);
  assert.equal(columns[0].cells[0].level, 1);
  assert.equal(totals.days, 15 * 7 + 5);
  assert.equal(totals.activeDays, 2, 'a day outside the 16 columns is not counted');
  assert.equal(totals.minutes, 50);
});

test('heatmap bucketing follows the device time zone', () => {
  const log = { since: '2026-12-01', days: {} };
  const reviews = [review({ lastReviewedAt: '2026-11-30T16:00:00Z' })];
  process.env.TZ = 'America/Los_Angeles';
  try {
    // 08:00 on 30 Nov in Los Angeles: before the log began, so estimated on the 30th.
    const series = dailySeries(log, reviews, { now: new Date(2026, 11, 18, 9), days: 30 });
    assert.equal(series.find((day) => day.day === '2026-11-30').answered, 1);
  } finally {
    process.env.TZ = 'Asia/Tokyo';
  }
  // 01:00 on 1 Dec in Tokyo: inside the log, which has nothing that day.
  const tokyo = dailySeries(log, reviews, { now: at('2026-12-18T09:00:00+09:00'), days: 30 });
  assert.equal(tokyo.find((day) => day.day === '2026-11-30').answered, 0);
  assert.equal(tokyo.find((day) => day.day === '2026-12-01').answered, 0);
});

test('streak of active days tolerates an unfinished today', () => {
  const now = at('2026-12-18T09:00:00+09:00');
  const days = { '2026-12-17': { a: 2 }, '2026-12-16': { a: 2 }, '2026-12-14': { a: 2 } };
  assert.equal(activeStreak(dailySeries({ since: '2026-12-01', days }, [], { now, days: 30 }), now), 2);
  days['2026-12-18'] = { s: 600 };
  assert.equal(activeStreak(dailySeries({ since: '2026-12-01', days }, [], { now, days: 30 }), now), 3);
  assert.equal(activeStreak([], now), 0);
});

test('weekly buckets sum mistakes by skill and accuracy per Monday week', () => {
  const now = at('2026-12-18T09:00:00+09:00');
  const days = {
    '2026-12-14': { a: 10, c: 7, n: { kanji: 10 }, w: { kanji: 3 } },
    '2026-12-18': { a: 10, c: 9, n: { grammar: 10 }, w: { grammar: 1 }, s: 600, l: ['x'] },
    '2026-12-13': { a: 4, c: 2, w: { reading: 2 } }, // Sunday: the previous week
    '2026-10-01': { a: 5, c: 5 }, // outside 8 weeks
  };
  const series = dailySeries({ since: '2026-09-01', days }, [], { now, days: 112 });
  const buckets = weeklyBuckets(series, { now, weeks: 8 });
  assert.equal(buckets.length, 8);
  assert.equal(buckets.at(-1).start, '2026-12-14');
  assert.equal(buckets[0].start, '2026-10-26');
  const current = buckets.at(-1);
  assert.deepEqual([current.answered, current.correct, current.wrong, current.accuracy, current.minutes, current.lessons], [20, 16, 4, 80, 10, 1]);
  assert.deepEqual(current.wrongBy, { kanji: 3, grammar: 1 });
  assert.deepEqual(buckets.at(-2).wrongBy, { reading: 2 });
  assert.equal(buckets.at(-2).accuracy, 50);
  assert.equal(buckets[0].accuracy, null);
  assert.deepEqual(recentAccuracy(series, 30), { answered: 24, correct: 18, accuracy: 75 });
  assert.deepEqual(recentAccuracy([], 30), { answered: 0, correct: 0, accuracy: null });
});

test('7-day review forecast counts overdue items today and ignores non-retention records', () => {
  const now = at('2026-12-18T09:00:00+09:00');
  const reviews = [
    review({ dueAt: '2026-12-01T00:00:00Z' }), // overdue → today
    review({ dueAt: '2026-12-18T14:00:00Z' }), // 23:00 Tokyo today
    review({ dueAt: '2026-12-18T15:30:00Z' }), // 00:30 Tokyo tomorrow
    review({ dueAt: '2026-12-24T10:00:00Z' }), // day 6
    review({ dueAt: '2026-12-25T10:00:00Z' }), // day 7: outside
    review({ dueAt: 'nope' }),
    review({ source: 'mini-test-legacy', dueAt: '2026-12-18T00:00:00Z' }),
    review({ key: 'k1d1:r2', dueAt: '2026-12-18T00:00:00Z' }),
    review({ source: 'flashcard', dueAt: '2026-12-20T01:00:00Z' }),
  ];
  const forecast = reviewForecast(reviews, { now, days: 7 });
  assert.deepEqual(forecast.map((day) => day.day), ['2026-12-18', '2026-12-19', '2026-12-20', '2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24']);
  assert.deepEqual(forecast.map((day) => day.count), [2, 1, 1, 0, 0, 0, 1]);
  assert.deepEqual(reviewForecast(null, { now, days: 2 }).map((day) => day.count), [0, 0]);
});

test('v58: answers recorded inside uncounted() (an exam\'s "Ôn lại các câu sai") are not study answers', () => {
  const storage = createFakeStorage();
  const events = [];
  const log = createActivityLog(storage, { clock: () => at('2026-12-18T10:00:00+09:00'), notify: (detail) => events.push(detail) });
  log.recordAnswer({ categoryId: 'grammar', correct: true });
  const result = log.uncounted(() => {
    log.recordAnswer({ categoryId: 'vocabulary', correct: false });
    log.recordAnswer({ categoryId: 'reading', correct: false });
    return 'filed';
  });
  assert.equal(result, 'filed');
  assert.deepEqual(log.today(), { s: 0, l: [], a: 1, c: 1, n: { grammar: 1 }, w: {} });
  assert.deepEqual(events.map((event) => event.kind), ['answer']);
  // Counting resumes afterwards, also when the callback throws.
  assert.throws(() => log.uncounted(() => { throw new Error('boom'); }), /boom/);
  log.recordAnswer({ categoryId: 'vocabulary', correct: false });
  assert.deepEqual(log.today().w, { vocabulary: 1 });
});
