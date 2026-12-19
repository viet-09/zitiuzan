// v52 review: "studied today" for the streak means the server's Asia/Tokyo day, not the device's.
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.TZ = 'Asia/Ho_Chi_Minh'; // UTC+7: the Tokyo day starts at 22:00 here
const { studiedThisStreakDay, streakView, tokyoDay } = await import('../js/streak.js');

const active = { s: 0, l: [], a: 5, c: 4 };
const idle = { s: 0, l: [], a: 0, c: 0 };

test('in Hanoi after 22:00 the evening\'s earlier study belongs to the Tokyo day that has ended', () => {
  const now = new Date('2026-12-19T15:30:00Z'); // 22:30 Hanoi, 00:30 Dec 20 Tokyo
  assert.equal(tokyoDay(now), '2026-12-20');
  const earlier = [{ lastReviewedAt: '2026-12-19T13:00:00Z' }]; // 20:00 Hanoi = 22:00 Tokyo Dec 19
  assert.equal(studiedThisStreakDay({ todayEntry: active, reviews: earlier, now }), false);
  // An answer after Tokyo midnight counts.
  assert.equal(studiedThisStreakDay({ todayEntry: active, reviews: [{ lastReviewedAt: '2026-12-19T15:10:00Z' }], now }), true);
  // So the estimate does not add a day the server will not count.
  const status = { userId: 'u', streak: 5, coveredThrough: '2026-12-19', lastStudyDate: '2026-12-19', today: '2026-12-20', studiedToday: false, freezes: 0, freezeProgress: 0, restDays: true };
  const view = streakView({ status, ownerId: 'u', studiedToday: studiedThisStreakDay({ todayEntry: active, reviews: earlier, now }), now });
  assert.equal(view.value, 5);
  assert.equal(view.source, 'server');
});

test('during the shared part of the day the device log counts (lessons and time too)', () => {
  const now = new Date('2026-12-19T05:00:00Z'); // 12:00 Hanoi, 14:00 Tokyo, both Dec 19
  assert.equal(studiedThisStreakDay({ todayEntry: { s: 0, l: ['g1d1'], a: 0, c: 0 }, reviews: [], now }), true);
  assert.equal(studiedThisStreakDay({ todayEntry: { s: 120, l: [], a: 0, c: 0 }, reviews: [], now }), true);
  assert.equal(studiedThisStreakDay({ todayEntry: idle, reviews: [], now }), false);
});
