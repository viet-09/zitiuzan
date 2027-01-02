// v52 review: "studied today" for the streak means the server's streak day, not the device's.
// Since v114 that day is counted in the account's time zone; Asia/Tokyo until it has sent one.
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.TZ = 'Asia/Ho_Chi_Minh'; // UTC+7: the Tokyo day starts at 22:00 here
const { statusFromServer, streakDay, studiedThisStreakDay, streakView, tokyoDay } = await import('../js/streak.js');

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

test('v114: on the learner\'s own zone an evening after 22:00 is still the same streak day', () => {
  const now = new Date('2026-12-19T15:30:00Z'); // 22:30 Hanoi
  const timeZone = 'Asia/Saigon'; // the name Chrome gives for Việt Nam
  assert.equal(streakDay(now, timeZone), '2026-12-19');
  const at = (lastReviewedAt, todayEntry = idle) => studiedThisStreakDay({ todayEntry, reviews: [{ lastReviewedAt }], now, timeZone });
  assert.equal(at('2026-12-19T13:00:00Z'), true, '20:00 this evening');
  assert.equal(at('2026-12-18T16:30:00Z'), false, '23:30 the evening before');
  assert.equal(at('', active), true, 'lessons and time count too');

  const status = statusFromServer({ streak: 5, last_study_date: '2026-12-18', covered_through: '2026-12-18', today: '2026-12-19', studied_today: false, time_zone: timeZone }, { userId: 'u' });
  assert.equal(status.timeZone, timeZone);
  const view = streakView({ status, ownerId: 'u', studiedToday: true, now });
  assert.deepEqual([view.value, view.timeZone], [6, timeZone]);
});

test('v114: an account still on the Tokyo day, seen from a zone east of it', () => {
  process.env.TZ = 'Australia/Sydney';
  try {
    const now = new Date('2026-12-19T14:00:00Z'); // 01:00 Dec 20 in Sydney, 23:00 Dec 19 in Tokyo
    assert.equal(studiedThisStreakDay({ todayEntry: active, now }), true, 'the whole local day so far is inside the streak day');
    assert.equal(studiedThisStreakDay({ todayEntry: active, now: new Date('2026-12-19T15:30:00Z') }), false, 'part of it was the streak day before');
  } finally {
    process.env.TZ = 'Asia/Ho_Chi_Minh';
  }
});
