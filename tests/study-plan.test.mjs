import test from 'node:test';
import assert from 'node:assert/strict';

process.env.TZ = 'Asia/Tokyo';

const {
  buildStudyPlan, firstSunday, recentPace, remainingByCategory, reserveDays, splitWeek, suggestedSessionMinutes, upcomingJlptDates,
} = await import('../js/study-plan.js');
const { dayKey, addDays, diffDays, isDayKey, weekStart, weekdayMonday, longDate, dayNumber, keyFromDayNumber, parseDayKey } = await import('../js/local-days.js');

const at = (iso) => new Date(iso);

test('local-days: keys, arithmetic and Monday weeks in local time', () => {
  // 00:30 in Tokyo is still the previous day in UTC: the key follows the device clock.
  assert.equal(dayKey(at('2026-12-17T15:30:00Z')), '2026-12-18');
  assert.equal(dayKey(new Date('invalid')), '');
  assert.equal(isDayKey('2026-02-29'), false);
  assert.equal(isDayKey('2028-02-29'), true);
  assert.equal(isDayKey('2026-13-01'), false);
  assert.equal(parseDayKey('nope'), null);
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2027-03-01', -1), '2027-02-28');
  assert.equal(addDays('bad', 1), '');
  assert.equal(diffDays('2026-12-18', '2027-07-04'), 198);
  assert.equal(keyFromDayNumber(dayNumber('2026-12-18')), '2026-12-18');
  assert.equal(weekdayMonday('2026-12-21'), 0); // Monday
  assert.equal(weekdayMonday('2026-12-20'), 6); // Sunday
  assert.equal(weekStart('2026-12-20'), '2026-12-14');
  assert.equal(weekStart('2026-12-21'), '2026-12-21');
  assert.equal(longDate('2027-07-04'), 'Chủ Nhật, 4/7/2027');
  assert.equal(longDate('x'), '');
});

test('local-days: day arithmetic is unaffected by a DST change', () => {
  process.env.TZ = 'America/New_York';
  try {
    assert.equal(diffDays('2026-03-07', '2026-03-09'), 2);
    assert.equal(addDays('2026-11-01', 1), '2026-11-02');
    assert.equal(dayKey(new Date(2026, 2, 8, 12)), '2026-03-08');
  } finally {
    process.env.TZ = 'Asia/Tokyo';
  }
});

test('JLPT dates are the first Sunday of July and December', () => {
  assert.equal(dayKey(firstSunday(2026, 6)), '2026-07-05');
  assert.equal(dayKey(firstSunday(2026, 11)), '2026-12-06');
  assert.equal(dayKey(firstSunday(2027, 6)), '2027-07-04');
  assert.equal(dayKey(firstSunday(2027, 11)), '2027-12-05');
  // A month that starts on a Sunday keeps day 1.
  assert.equal(dayKey(firstSunday(2029, 6)), '2029-07-01');
});

test('upcoming JLPT dates roll over into the next year', () => {
  assert.deepEqual(upcomingJlptDates(at('2026-03-10T09:00:00+09:00')), ['2026-07-05', '2026-12-06']);
  assert.deepEqual(upcomingJlptDates(at('2026-07-05T09:00:00+09:00')), ['2026-12-06', '2027-07-04'], 'exam day itself is not upcoming');
  assert.deepEqual(upcomingJlptDates(at('2026-07-04T23:59:00+09:00')), ['2026-07-05', '2026-12-06']);
  assert.deepEqual(upcomingJlptDates(at('2026-12-18T09:00:00+09:00')), ['2027-07-04', '2027-12-05']);
  assert.deepEqual(upcomingJlptDates(at('2026-12-31T23:00:00+09:00'), 3), ['2027-07-04', '2027-12-05', '2028-07-02']);
  assert.deepEqual(upcomingJlptDates(at('2026-12-06T00:10:00+09:00'), 1), ['2027-07-04']);
});

const lessons = {
  categories: [
    { id: 'kanji', name: 'Hán tự', weeks: [{ week: 1, lessons: [{ id: 'k1' }, { id: 'k2' }] }, { week: 2, lessons: [{ id: 'k3' }, { id: 'k4' }] }] },
    { id: 'grammar', name: 'Ngữ pháp', weeks: [{ week: 1, lessons: [{ id: 'g1' }, { id: 'g2' }, { id: 'g3' }] }] },
    { id: 'listening', name: 'Nghe hiểu', weeks: [{ week: 1, lessons: [{ id: 'l1' }, null] }] },
  ],
};

test('remaining lessons per skill leave out placement-skipped weeks', () => {
  const rows = remainingByCategory(lessons, { k1: true, g1: true }, { kanji: 2 });
  assert.deepEqual(rows, [
    { id: 'kanji', name: 'Hán tự', total: 4, done: 1, skipped: 1, remaining: 2 },
    { id: 'grammar', name: 'Ngữ pháp', total: 3, done: 1, skipped: 0, remaining: 2 },
    { id: 'listening', name: 'Nghe hiểu', total: 1, done: 0, skipped: 0, remaining: 1 },
  ]);
  assert.deepEqual(remainingByCategory(null), []);
});

test('the real curriculum has 233 lessons across five skills', async () => {
  const { readFile } = await import('node:fs/promises');
  const data = JSON.parse(await readFile(new URL('../data/lessons.json', import.meta.url), 'utf8'));
  const rows = remainingByCategory(data, {});
  assert.equal(rows.length, 5);
  assert.equal(rows.reduce((sum, row) => sum + row.remaining, 0), 233);
});

test('weekly split is proportional, sums to the target and never exceeds what is left', () => {
  const split = splitWeek([
    { id: 'kanji', remaining: 56 }, { id: 'vocabulary', remaining: 56 }, { id: 'grammar', remaining: 56 },
    { id: 'reading', remaining: 42 }, { id: 'listening', remaining: 23 },
  ], 9);
  assert.equal(split.reduce((sum, row) => sum + row.count, 0), 9);
  assert.deepEqual(split.map((row) => row.count), [2, 2, 2, 2, 1]);
  const small = splitWeek([{ id: 'a', remaining: 1 }, { id: 'b', remaining: 0 }, { id: 'c', remaining: 10 }], 20);
  assert.deepEqual(small.map((row) => row.count), [1, 0, 10]);
  assert.deepEqual(splitWeek([{ id: 'a', remaining: 3 }], 0).map((row) => row.count), [0]);
  assert.deepEqual(splitWeek([], 5), []);
});

test('reserve days and session suggestions', () => {
  assert.equal(reserveDays(200), 14);
  assert.equal(reserveDays(45), 7);
  assert.equal(reserveDays(10), 0);
  assert.equal(suggestedSessionMinutes(0.2), 15);
  assert.equal(suggestedSessionMinutes(1.2), 30);
  assert.equal(suggestedSessionMinutes(2.5), 60);
  assert.equal(suggestedSessionMinutes(5), 90);
  assert.equal(suggestedSessionMinutes(20), 90);
});

test('recent pace counts unique lessons in the window, measured from when the log began', () => {
  const now = at('2026-12-18T10:00:00+09:00');
  const days = {
    '2026-12-18': { l: ['a', 'b'] },
    '2026-12-10': { l: ['c', 'a'] },
    '2026-12-04': { l: ['old'] }, // outside 14 days
    '2026-12-19': { l: ['future'] },
  };
  assert.deepEqual(recentPace({ days, since: '2026-11-01' }, now), { lessons: 3, measuredDays: 14, perDay: 3 / 14 });
  const short = recentPace({ days, since: '2026-12-16' }, now);
  assert.equal(short.measuredDays, 3);
  assert.equal(short.lessons, 2);
  assert.deepEqual(recentPace(undefined, now), { lessons: 0, measuredDays: 14, perDay: 0 });
});

const fullCats = [
  { id: 'kanji', name: 'Hán tự', total: 56, done: 0, skipped: 0, remaining: 56 },
  { id: 'vocabulary', name: 'Từ vựng', total: 56, done: 0, skipped: 0, remaining: 56 },
  { id: 'grammar', name: 'Ngữ pháp', total: 56, done: 0, skipped: 0, remaining: 56 },
  { id: 'reading', name: 'Đọc hiểu', total: 42, done: 0, skipped: 0, remaining: 42 },
  { id: 'listening', name: 'Nghe hiểu', total: 23, done: 0, skipped: 0, remaining: 23 },
];
const now = at('2026-12-18T10:00:00+09:00');

test('plan: no date, invalid date, past and exam day', () => {
  assert.equal(buildStudyPlan({ categories: fullCats, now }).status, 'unset');
  assert.equal(buildStudyPlan({ categories: fullCats, targetDate: '2027-02-30', now }).status, 'unset');
  const past = buildStudyPlan({ categories: fullCats, targetDate: '2026-12-06', now });
  assert.equal(past.status, 'past');
  assert.equal(past.daysLeft, -12);
  assert.equal(buildStudyPlan({ categories: fullCats, targetDate: '2026-12-18', now }).status, 'exam-day');
});

test('plan: pace, reserve, weekly split and on-track judgement', () => {
  const recent = { lessons: 20, measuredDays: 14, perDay: 20 / 14 };
  const plan = buildStudyPlan({ categories: fullCats, targetDate: '2027-07-04', now, recent });
  assert.equal(plan.daysLeft, 198);
  assert.equal(plan.reserveDays, 14);
  assert.equal(plan.lessonDays, 184);
  assert.equal(plan.finishBy, '2027-06-20');
  assert.ok(Math.abs(plan.perDay - 233 / 184) < 1e-9);
  assert.equal(plan.weekly.target, 9);
  assert.equal(plan.weekly.split.reduce((sum, row) => sum + row.count, 0), 9);
  assert.equal(plan.suggestedMinutes, 30);
  assert.equal(plan.status, 'on-track');
  assert.equal(plan.projectedFinish, addDays('2026-12-18', Math.ceil(233 / (20 / 14))));

  const slow = buildStudyPlan({ categories: fullCats, targetDate: '2027-07-04', now, recent: { lessons: 14, measuredDays: 14, perDay: 1 } });
  assert.equal(slow.status, 'slightly-behind');
  const behind = buildStudyPlan({ categories: fullCats, targetDate: '2027-07-04', now, recent: { lessons: 3, measuredDays: 14, perDay: 3 / 14 } });
  assert.equal(behind.status, 'behind');
  const none = buildStudyPlan({ categories: fullCats, targetDate: '2027-07-04', now, recent: { lessons: 0, measuredDays: 14, perDay: 0 } });
  assert.equal(none.status, 'behind');
  assert.equal(none.projectedFinish, '');
});

test('plan: a short record is still "measuring" unless the pace is already met', () => {
  const measuring = buildStudyPlan({ categories: fullCats, targetDate: '2027-07-04', now, recent: { lessons: 0, measuredDays: 2, perDay: 0 } });
  assert.equal(measuring.status, 'measuring');
  const fast = buildStudyPlan({ categories: fullCats, targetDate: '2027-07-04', now, recent: { lessons: 6, measuredDays: 2, perDay: 3 } });
  assert.equal(fast.status, 'on-track');
});

test('plan: all lessons done, and very little time left', () => {
  const done = fullCats.map((row) => ({ ...row, done: row.total, remaining: 0 }));
  const complete = buildStudyPlan({ categories: done, targetDate: '2027-07-04', now });
  assert.equal(complete.status, 'complete');
  assert.equal(complete.weekly.target, 0);
  const crunch = buildStudyPlan({ categories: fullCats, targetDate: '2026-12-25', now });
  assert.equal(crunch.status, 'crunch');
  assert.equal(crunch.reserveDays, 0);
  assert.equal(crunch.weekly.target, 233);
  // Few lessons left a week out is still a plan, not a crunch.
  const few = fullCats.map((row, index) => ({ ...row, remaining: index === 0 ? 3 : 0 }));
  assert.equal(buildStudyPlan({ categories: few, targetDate: '2026-12-25', now, recent: { measuredDays: 14, perDay: 1 } }).status, 'on-track');
  // A month out with the whole book left needs more than six a day.
  assert.equal(buildStudyPlan({ categories: fullCats, targetDate: '2027-01-20', now, recent: { measuredDays: 14, perDay: 1 } }).status, 'crunch');
});
