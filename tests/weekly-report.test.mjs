import test from 'node:test';
import assert from 'node:assert/strict';

const {
  MAX_WEEKS_BACK, MIN_SKILL_ANSWERS, biggestImprovement, buildWeeklyReport, comparisonLabel, minutesText, mistakesFixed,
  nextFocus, rangeTotals, shareText, weakestArea, weekLabel, weekRange,
} = await import('../js/weekly-report.js');
const { tokyoDay } = await import('../js/streak.js');

function day({ minutes = 0, lessons = [], skills = {} } = {}) {
  const entry = { s: minutes * 60, l: lessons, a: 0, c: 0, n: {}, w: {} };
  for (const [skill, [answered, wrong]] of Object.entries(skills)) {
    entry.a += answered;
    entry.c += answered - wrong;
    entry.n[skill] = answered;
    if (wrong) entry.w[skill] = wrong;
  }
  return entry;
}

// Wednesday 10 March 2027 (Tokyo). This week: Mon 8 – Sun 14. Last week: Mon 1 – Sun 7.
const TODAY = '2027-03-10';

test('weeks run Monday to Sunday', () => {
  assert.deepEqual(weekRange(TODAY), { start: '2027-03-08', end: '2027-03-14' });
  assert.deepEqual(weekRange(TODAY, -1), { start: '2027-03-01', end: '2027-03-07' });
  assert.deepEqual(weekRange('2027-03-14'), { start: '2027-03-08', end: '2027-03-14' }); // Sunday
  assert.deepEqual(weekRange('2027-03-08'), { start: '2027-03-08', end: '2027-03-14' }); // Monday
  // Across a year boundary.
  assert.deepEqual(weekRange('2027-01-01'), { start: '2026-12-28', end: '2027-01-03' });
});

test('the Tokyo day decides which week "today" is in', () => {
  // Sunday 14 March 15:30Z is Monday 15 March, 00:30 in Tokyo: a new week.
  const today = tokyoDay(new Date('2027-03-14T15:30:00Z'));
  assert.equal(today, '2027-03-15');
  assert.equal(weekRange(today).start, '2027-03-15');
  assert.equal(weekRange(tokyoDay(new Date('2027-03-14T14:59:00Z'))).start, '2027-03-08');
});

test('totals: minutes, lessons once each, answers, accuracy, active days, per skill', () => {
  const days = {
    '2027-03-08': day({ minutes: 20, lessons: ['g1d1'], skills: { grammar: [10, 2] } }),
    '2027-03-09': day({ minutes: 30, lessons: ['g1d1', 'k1d1'], skills: { kanji: [10, 0] } }),
    '2027-03-10': day({ minutes: 0 }),
    '2027-03-11': day({ minutes: 99 }), // tomorrow: outside the range asked for
    'junk': 'x',
  };
  const totals = rangeTotals(days, '2027-03-08', '2027-03-10');
  assert.equal(totals.minutes, 50);
  assert.equal(totals.lessons, 2);
  assert.equal(totals.answered, 20);
  assert.equal(totals.correct, 18);
  assert.equal(totals.accuracy, 90);
  assert.equal(totals.activeDays, 2);
  assert.equal(totals.days, 3);
  assert.deepEqual(totals.bySkill.grammar, { answered: 10, wrong: 2, accuracy: 80 });
  assert.deepEqual(totals.bySkill.listening, { answered: 0, wrong: 0, accuracy: null });
  assert.equal(rangeTotals(days, '2027-03-10', '2027-03-08').days, 0);
  assert.equal(rangeTotals(null, '2027-03-08', '2027-03-08').accuracy, null);
});

test('mistakes fixed are counted on the local day they were learned (v60: the app\'s day)', () => {
  const entries = [
    { learned: true, learnedAt: new Date(2027, 2, 8, 0, 30).toISOString() }, // Mon 8 March 00:30 local: this week
    { learned: true, learnedAt: new Date(2027, 2, 7, 23, 30).toISOString() }, // Sun 7 March 23:30 local: last week
    { learned: true, learnedAt: 'nope' },
    { learned: false, learnedAt: '2027-03-09T00:00:00Z' },
    null,
  ];
  assert.equal(mistakesFixed(entries, '2027-03-08', '2027-03-14'), 1);
  assert.equal(mistakesFixed(entries, '2027-03-01', '2027-03-07'), 1);
  assert.equal(mistakesFixed(null, '2027-03-01', '2027-03-07'), 0);
});

test('a week in progress is compared with the same days of the week before', () => {
  const days = {
    '2027-03-01': day({ minutes: 30, skills: { grammar: [20, 10] } }),
    '2027-03-02': day({ minutes: 10 }),
    '2027-03-03': day({ minutes: 10 }),
    '2027-03-05': day({ minutes: 300 }), // Friday last week: not in Mon–Wed
    '2027-03-08': day({ minutes: 40, skills: { grammar: [20, 2] } }),
    '2027-03-10': day({ minutes: 30, lessons: ['g2d1'] }),
  };
  const report = buildWeeklyReport({ days, today: TODAY });
  assert.equal(report.isCurrent, true);
  assert.equal(report.elapsedDays, 3);
  assert.equal(report.previousStart, '2027-03-01');
  assert.equal(report.previousEnd, '2027-03-03');
  assert.equal(report.current.minutes, 70);
  assert.equal(report.previous.minutes, 50);
  assert.equal(report.deltas.minutes, 20);
  assert.equal(report.current.activeDays, 2);
  assert.equal(report.restDays, 1);
  assert.equal(report.deltas.accuracy, 90 - 50);
  assert.deepEqual(report.improvement, { kind: 'skill', skill: 'grammar', from: 50, to: 90, delta: 40, text: 'Ngữ pháp: đúng 50% → 90%' });
  assert.equal(comparisonLabel(report), 'cùng 3 ngày đầu tuần trước');
  assert.equal(report.canGoForward, false);
  assert.equal(report.canGoBack, true);
});

test('a past week is compared with the whole week before, and navigation stops at the limits', () => {
  const last = buildWeeklyReport({ days: {}, today: TODAY, offset: -1 });
  assert.equal(last.start, '2027-03-01');
  assert.equal(last.end, '2027-03-07');
  assert.equal(last.lastDay, '2027-03-07');
  assert.equal(last.elapsedDays, 7);
  assert.equal(last.previousStart, '2027-02-22');
  assert.equal(last.previousEnd, '2027-02-28');
  assert.equal(comparisonLabel(last), 'tuần trước');
  assert.equal(last.canGoForward, true);
  assert.equal(last.empty, true);
  assert.equal(last.improvement, null);
  assert.equal(last.focus.href, '#/session');
  const oldest = buildWeeklyReport({ days: {}, today: TODAY, offset: -999 });
  assert.equal(oldest.offset, -MAX_WEEKS_BACK);
  assert.equal(oldest.canGoBack, false);
  assert.equal(buildWeeklyReport({ days: {}, today: TODAY, offset: 5 }).offset, 0);
  assert.equal(buildWeeklyReport({ days: {}, today: TODAY, offset: 'x' }).offset, 0);
});

test('biggest improvement: a skill first, then time, answers, lessons, fixed mistakes', () => {
  const blank = rangeTotals({}, '2027-03-01', '2027-03-01');
  const with_ = (partial) => ({ ...blank, bySkill: { ...blank.bySkill }, ...partial });
  const before = with_({ minutes: 60, answered: 50, lessons: 2 });
  assert.equal(biggestImprovement(with_({ minutes: 90, answered: 50, lessons: 2 }), before).kind, 'minutes');
  assert.equal(biggestImprovement(with_({ minutes: 60, answered: 80, lessons: 2 }), before).kind, 'answered');
  assert.equal(biggestImprovement(with_({ minutes: 60, answered: 50, lessons: 3 }), before).text, 'Học thêm 1 bài so với tuần trước');
  assert.equal(biggestImprovement(with_({ minutes: 60, answered: 50, lessons: 2 }), before, 4).text, 'Sửa được 4 lỗi trong Sổ lỗi sai');
  assert.equal(biggestImprovement(with_({ minutes: 60, answered: 50, lessons: 2 }), before, 0), null);
  // Too few answers in a skill: not compared.
  const few = with_({ bySkill: { ...blank.bySkill, kanji: { answered: MIN_SKILL_ANSWERS - 1, wrong: 0, accuracy: 100 } } });
  const fewBefore = with_({ bySkill: { ...blank.bySkill, kanji: { answered: 20, wrong: 10, accuracy: 50 } } });
  assert.equal(biggestImprovement(few, fewBefore), null);
});

test('weakest area and next focus', () => {
  const totals = rangeTotals({ '2027-03-08': day({ skills: { grammar: [20, 8], listening: [12, 6], kanji: [5, 4] } }) }, '2027-03-08', '2027-03-08');
  const weakest = weakestArea(totals);
  assert.equal(weakest.skill, 'listening');
  assert.equal(weakest.text, 'Nghe hiểu: đúng 50% (12 câu)');
  assert.deepEqual(nextFocus({ current: totals, weakest }), { skill: 'listening', label: 'Luyện Nghe hiểu', href: '#/curriculum/listening', reason: 'Phần có tỉ lệ đúng thấp nhất trong tuần.' });
  // Only a few answers: the skill with most wrong ones (3+).
  const fewTotals = rangeTotals({ '2027-03-08': day({ skills: { kanji: [5, 4], vocabulary: [3, 1] } }) }, '2027-03-08', '2027-03-08');
  assert.equal(weakestArea(fewTotals).skill, 'kanji');
  assert.equal(weakestArea(fewTotals).text, 'Hán tự: 4 câu sai');
  // All good: nothing called weak.
  const good = rangeTotals({ '2027-03-08': day({ minutes: 20, skills: { grammar: [20, 1] } }) }, '2027-03-08', '2027-03-08');
  assert.equal(weakestArea(good), null);
  assert.equal(nextFocus({ current: good, weakest: null }).label, 'Giữ nhịp như tuần này');
  assert.equal(nextFocus({ current: good, weakest: null, notebookActive: 7 }).href, '#/mistakes');
  const timeOnly = rangeTotals({ '2027-03-08': day({ minutes: 20 }) }, '2027-03-08', '2027-03-08');
  assert.equal(nextFocus({ current: timeOnly, weakest: null }).label, 'Thêm vài câu luyện tập');
});

test('shareText holds the numbers only', () => {
  const days = {
    '2027-03-01': day({ minutes: 100, lessons: ['g1d1'], skills: { grammar: [20, 10] } }),
    '2027-03-02': day({ minutes: 100, skills: { listening: [20, 4] } }),
  };
  const report = buildWeeklyReport({ days, today: TODAY, offset: -1, notebookEntries: [{ learned: true, learnedAt: '2027-03-02T03:00:00Z' }] });
  assert.equal(weekLabel(report), '1/3 – 7/3/2027');
  const text = shareText(report);
  assert.equal(text, [
    'Báo cáo tuần 1/3 – 7/3/2027 · JLPT N2',
    'Thời gian học: 3 giờ 20 phút (+200 phút so với tuần trước)',
    'Bài học xong: 1 · Câu trả lời: 40, đúng 65%',
    'Lỗi đã sửa trong Sổ lỗi sai: 1',
    'Ngày có học: 2/7',
    'Tiến bộ nhất: Thời gian học tăng 200 phút',
    'Tuần tới: Luyện Ngữ pháp',
  ].join('\n'));
  assert.doesNotMatch(text, /g1d1|@/);
  assert.equal(minutesText(59), '59 phút');
  assert.equal(minutesText(120), '2 giờ');
  assert.equal(minutesText(-3), '0 phút');
});
