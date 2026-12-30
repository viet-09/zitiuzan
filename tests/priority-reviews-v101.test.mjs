import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// v101: priority reviews on the Today page — the weak/new items inside what
// today's plan will actually offer, said calmly, without touching the schedule.
process.env.TZ = 'Asia/Ho_Chi_Minh';

const { priorityReviewSummary } = await import('../js/review-load.js');

const DAY = 86_400_000;
const now = new Date('2026-12-30T10:00:00+07:00');
const item = (i, patch = {}) => ({
  key: `g${(i % 20) + 1}d1:q${i}`, lessonId: `g${(i % 20) + 1}d1`, categoryId: 'grammar', source: 'lesson-book',
  prompt: `問${i}`, options: ['あ', 'い'], correctIndex: 0, correctAnswer: 'あ',
  attempts: 5, correctAttempts: 5, lapses: 0, intervalDays: 21, lastResult: 'correct',
  lastReviewedAt: new Date(now.getTime() - 21 * DAY).toISOString(),
  dueAt: new Date(now.getTime() - 3_600_000).toISOString(), ...patch,
});

test('v101: priority counts only weak/new items inside today\'s offered plan', () => {
  const reviews = [
    item(1), // retained: not priority
    item(2, { attempts: 3, correctAttempts: 3, intervalDays: 7 }), // consolidating: not priority
    item(3, { lastResult: 'wrong', lastReviewedAt: new Date(now.getTime() - 5 * DAY).toISOString() }),
    item(4, { attempts: 2, correctAttempts: 2, intervalDays: 2 }), // still new
    item(5, { attempts: 4, correctAttempts: 4, intervalDays: 1 }), // short interval
    item(6, { lastResult: 'wrong', lastReviewedAt: new Date(now.getTime() - DAY).toISOString() }),
  ];
  const summary = priorityReviewSummary(reviews, { now });
  assert.equal(summary.due, 6);
  assert.equal(summary.today, 6);
  assert.equal(summary.priority, 4);
  assert.equal(summary.recentMistakes, 1);
  assert.equal(summary.deferred, 0);
});

test('v101: a spread backlog reports what is deferred, calmly and exactly', () => {
  const backlog = Array.from({ length: 300 }, (_, i) => item(i, {
    dueAt: new Date(now.getTime() - 13 * DAY).toISOString(),
    lastReviewedAt: new Date(now.getTime() - 34 * DAY).toISOString(),
  }));
  const summary = priorityReviewSummary(backlog, { now, settings: { backlogDays: 7 } });
  assert.equal(summary.due, 300);
  assert.equal(summary.today, 43);
  assert.equal(summary.deferred, 257);
  assert.equal(summary.spread, true);
  assert.equal(summary.daysToClear, 7);
  // Retained items are not priority even when the queue is long.
  assert.equal(summary.priority, 0);
});

test('v101: empty or damaged data is all zeros, never a throw', () => {
  for (const reviews of [[], null, undefined, [null, {}, { key: 'x' }]]) {
    const summary = priorityReviewSummary(reviews, { now });
    assert.equal(summary.due, 0);
    assert.equal(summary.today, 0);
    assert.equal(summary.priority, 0);
    assert.equal(summary.recentMistakes, 0);
    assert.equal(summary.deferred, 0);
  }
});

test('v101: the Today page shows the priority line from the summary', () => {
  const dashboard = fs.readFileSync(new URL('../js/dashboard.js', import.meta.url), 'utf8');
  assert.match(dashboard, /priorityReviewSummary/);
  assert.match(dashboard, /data-priority-reviews/);
  assert.match(dashboard, /Ôn ưu tiên hôm nay/);
  assert.match(dashboard, /để tối vẫn ổn/);
});
