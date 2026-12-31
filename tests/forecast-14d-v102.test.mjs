import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

process.env.TZ = 'Asia/Ho_Chi_Minh';

const { forecastOutlook } = await import('../js/review-load.js');

const DAY = 86_400_000;
const now = new Date('2026-12-31T10:00:00+07:00');
const item = (i, dueInDays) => ({
  key: `g1d1:q${i}`, lessonId: 'g1d1', categoryId: 'grammar', source: 'lesson-book',
  prompt: `問${i}`, options: ['あ', 'い'], correctIndex: 0, correctAnswer: 'あ',
  attempts: 3, correctAttempts: 3, lapses: 0, intervalDays: 7, lastResult: 'correct',
  lastReviewedAt: new Date(now.getTime() - 20 * DAY).toISOString(),
  dueAt: new Date(now.getTime() + dueInDays * DAY).toISOString(),
});
const due = (count, day, from = 0) => Array.from({ length: count }, (_, i) => item(from + i, day));

test('v102: outlook splits the planned load into this week and next week', () => {
  const reviews = [...due(10, 0), ...due(5, 3, 100), ...due(20, 9, 200), ...due(7, 13, 300), ...due(4, 20, 400)];
  const outlook = forecastOutlook(reviews, { now });
  assert.equal(outlook.forecast.length, 14);
  assert.equal(outlook.week1Total, 15);
  assert.equal(outlook.week2Total, 27);
  assert.equal(outlook.peakWeek2.count, 20);
  assert.equal(outlook.capDaysWeek2, 0);
});

test('v102: a saturated second week is counted against the daily cap', () => {
  // 40 due on day 9 with a 30/day cap: 30 that day, 10 carried to day 10.
  const outlook = forecastOutlook(due(40, 9), { now, settings: { reviewsPerDay: 30 } });
  assert.equal(outlook.week2Total, 40);
  assert.equal(outlook.peakWeek2.count, 30);
  assert.equal(outlook.capDaysWeek2, 1);
});

test('v102: empty or broken data reads as no load, never throws', () => {
  for (const reviews of [[], null, undefined, [null, {}, { dueAt: 'x' }]]) {
    const outlook = forecastOutlook(reviews, { now });
    assert.equal(outlook.week1Total, 0);
    assert.equal(outlook.week2Total, 0);
    assert.equal(outlook.peakWeek2, null);
    assert.equal(outlook.capDaysWeek2, 0);
  }
});

test('v102: stats shows the second week with neutral pacing copy', () => {
  const page = readFileSync(new URL('../js/stats-page.js', import.meta.url), 'utf8');
  assert.match(page, /forecastOutlook/);
  assert.match(page, /data-stats-forecast-week2/);
  assert.match(page, /Tuần sau nữa \(8–14 ngày tới\)/);
  assert.match(page, /cân nhắc giảm bài mới/);
  assert.doesNotMatch(page, /đừng học bài mới|phải giảm/);
});
