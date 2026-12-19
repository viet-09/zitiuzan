import test from 'node:test';
import assert from 'node:assert/strict';

const {
  ACCURACY_WINDOW_DAYS, BANDS, LEVELS, MIN_ACCURACY_ANSWERS, MIN_RECALL_ITEMS, READINESS_SKILLS,
  accuracyBySkill, accuracyScore, assessReadiness, assessSkill, coverageScore, examTiming, levelFor, mockScore,
  mockSections, recallBySkill, retentionScore, suggestActions, summaryText,
} = await import('../js/readiness.js');
const { tokyoDay } = await import('../js/streak.js');

const NOW = new Date('2027-03-10T03:00:00Z'); // 12:00 in Tokyo
const TODAY = '2027-03-10';
const DAY = 86_400_000;

/** A graded item whose recall now is 0.9 (FSRS: R(S) = 0.9 after S days), or ~1 just answered. */
function item(categoryId, index, { stability = 20, elapsedDays = stability, source = 'lesson-book' } = {}) {
  const at = new Date(NOW.getTime() - elapsedDays * DAY).toISOString();
  return {
    key: `${categoryId}:${index}`, source, categoryId, attempts: 2, correctAttempts: 2, lastResult: 'correct',
    lastReviewedAt: at, dueAt: new Date(NOW.getTime() + DAY).toISOString(), fsrs: { s: stability, d: 5, reps: 2, state: 'review', at },
  };
}
const items = (categoryId, count, options) => Array.from({ length: count }, (_, i) => item(categoryId, i, options));

/** Activity-log days with `answered` answers, `wrong` of them wrong, for `skill` on `day`. */
function days(entries) {
  const out = {};
  for (const [day, skill, answered, wrong] of entries) {
    const entry = out[day] ||= { s: 0, l: [], a: 0, c: 0, n: {}, w: {} };
    entry.a += answered;
    entry.c += answered - wrong;
    entry.n[skill] = (entry.n[skill] || 0) + answered;
    if (wrong) entry.w[skill] = (entry.w[skill] || 0) + wrong;
  }
  return out;
}

function attempt(id, daysAgo, { language, reading, listening }, mode = 'real') {
  return {
    id, jlpt_level: 'N2', mode, created_at: new Date(NOW.getTime() - daysAgo * DAY).toISOString(),
    score: { percentage: '50%' },
    estimate: { v: 1, sections: { language: { scaled: language }, reading: { scaled: reading }, listening: { scaled: listening } } },
  };
}

const categories = (done) => READINESS_SKILLS.map((id) => ({ id, total: 40, done, skipped: 0, remaining: 40 - done }));

test('the ramps map each signal to 0–1 and the levels are fixed thresholds', () => {
  assert.equal(coverageScore(0.5), 0.5);
  assert.equal(coverageScore(2), 1);
  assert.equal(retentionScore(0.6), 0);
  assert.equal(retentionScore(0.9), 1);
  assert.equal(accuracyScore(0.5), 0);
  assert.ok(Math.abs(accuracyScore(0.7) - 0.5) < 1e-9);
  assert.equal(mockScore(15), 0);
  assert.equal(mockScore(40), 1);
  assert.equal(mockScore(30), 0.6);
  assert.deepEqual([0, 0.39, 0.4, 0.59, 0.6, 0.79, 0.8, 1].map(levelFor), ['low', 'low', 'building', 'building', 'solid', 'solid', 'strong', 'strong']);
  assert.equal(LEVELS.unknown.label, 'Chưa đủ dữ liệu');
  assert.equal(BANDS.insufficient.label, 'Chưa đủ dữ liệu');
});

test('the exam date: unset, past, exam day and days left', () => {
  assert.deepEqual(examTiming('', TODAY), { status: 'unset', examDate: '', daysLeft: null });
  assert.deepEqual(examTiming('2027-02-30', TODAY), { status: 'unset', examDate: '', daysLeft: null });
  assert.equal(examTiming('2026-12-06', TODAY).status, 'past');
  assert.equal(examTiming('2026-12-06', TODAY).daysLeft, -94);
  assert.deepEqual(examTiming(TODAY, TODAY), { status: 'exam-day', examDate: TODAY, daysLeft: 0 });
  assert.deepEqual(examTiming('2027-07-04', TODAY), { status: 'upcoming', examDate: '2027-07-04', daysLeft: 116 });
});

test('Tokyo day boundaries decide the exam day, whatever the machine time zone', () => {
  // 15:30Z on Saturday 3 July is already Sunday 4 July (00:30) in Tokyo.
  const late = new Date('2027-07-03T15:30:00Z');
  assert.equal(tokyoDay(late), '2027-07-04');
  assert.equal(examTiming('2027-07-04', tokyoDay(late)).status, 'exam-day');
  // 14:59Z is still Saturday in Tokyo: one day left.
  const before = new Date('2027-07-03T14:59:00Z');
  assert.deepEqual(examTiming('2027-07-04', tokyoDay(before)), { status: 'upcoming', examDate: '2027-07-04', daysLeft: 1 });
  const result = assessReadiness({ today: tokyoDay(late), examDate: '2027-07-04', now: late });
  assert.equal(result.timing.status, 'exam-day');
  assert.deepEqual(result.actions.map((a) => a.href), ['#/mistakes']);
  assert.match(result.summary, /Hôm nay là ngày thi/);
});

test('accuracy per skill counts the 30 days ending today, inclusive, and nothing else', () => {
  const log = days([
    [TODAY, 'grammar', 10, 2],
    ['2027-02-09', 'grammar', 10, 0], // 30th day back: inside
    ['2027-02-08', 'grammar', 50, 50], // 31st: outside
    ['2027-03-11', 'grammar', 50, 50], // tomorrow: outside
    [TODAY, 'other', 5, 0],
  ]);
  log[TODAY].w.kanji = 9; // a wrong count without answers is ignored
  log['not-a-day'] = { n: { grammar: 99 } };
  const result = accuracyBySkill(log, TODAY);
  assert.equal(ACCURACY_WINDOW_DAYS, 30);
  assert.deepEqual(result.grammar, { answered: 20, correct: 18, accuracy: 0.9 });
  assert.deepEqual(result.kanji, { answered: 0, correct: 0, accuracy: null });
  assert.equal(accuracyBySkill(log, 'bad').grammar.answered, 0);
  assert.equal(accuracyBySkill(null, TODAY).grammar.answered, 0);
  // More wrong than answered is clamped.
  assert.deepEqual(accuracyBySkill({ [TODAY]: { n: { kanji: 3 }, w: { kanji: 7 } } }, TODAY).kanji, { answered: 3, correct: 0, accuracy: 0 });
});

test('recall per skill uses graded book items once each, never AI or retired ones', () => {
  const reviews = [...items('kanji', 3), item('kanji', 0), item('vocabulary', 1, { source: 'ai' }), { key: 'x', source: 'lesson-book', categoryId: 'grammar' }, null];
  const result = recallBySkill(reviews, NOW);
  assert.equal(result.kanji.items, 3);
  assert.ok(Math.abs(result.kanji.recall - 0.9) < 0.001);
  assert.deepEqual(result.vocabulary, { items: 0, recall: null });
  assert.deepEqual(result.grammar, { items: 0, recall: null });
});

test('a skill with only lessons done is "chưa đủ dữ liệu", with the reason', () => {
  const some = assessSkill('grammar', { coverage: { covered: 3, total: 40 } });
  assert.equal(some.level, 'unknown');
  assert.equal(some.score, null);
  assert.equal(some.reason, 'Đã học 3/40 bài nhưng chưa có đủ câu trả lời để đo.');
  assert.equal(assessSkill('grammar', {}).reason, 'Chưa học bài nào và chưa có câu trả lời để đo.');
  // Too few items or answers are not a measurement either.
  const thin = assessSkill('kanji', { retention: { items: MIN_RECALL_ITEMS - 1, recall: 0.95 }, accuracy: { answered: MIN_ACCURACY_ANSWERS - 1, correct: 19 } });
  assert.equal(thin.level, 'unknown');
});

test('a mock section under the 19 floor keeps the skill at "Cần củng cố" and says why', () => {
  const row = assessSkill('listening', {
    coverage: { covered: 30, total: 30 }, accuracy: { answered: 100, correct: 95 }, retention: { items: 40, recall: 0.92 }, mock: { scaled: 17 },
  });
  assert.equal(row.level, 'low');
  assert.equal(row.limitedBy, 'mock');
  assert.equal(row.reason, 'Thi thử phần Nghe hiểu khoảng 17/60, dưới mức tối thiểu 19.');
});

test('doing well on the first lessons is not having covered the skill', () => {
  const row = assessSkill('grammar', { coverage: { covered: 8, total: 40 }, accuracy: { answered: 60, correct: 58 }, retention: { items: 30, recall: 0.95 } });
  assert.equal(row.level, 'building');
  assert.equal(row.limitedBy, 'coverage');
  assert.equal(row.reason, 'Làm tốt phần đã học, nhưng mới học 8/40 bài.');
  // A mock exam at 30+ says the skill is there after all.
  const tested = assessSkill('grammar', { coverage: { covered: 8, total: 40 }, accuracy: { answered: 60, correct: 58 }, retention: { items: 30, recall: 0.95 }, mock: { scaled: 38 } });
  assert.equal(tested.level, 'strong');
});

test('a weak skill names its weakest signal; a firm one its two strongest', () => {
  const weak = assessSkill('vocabulary', { coverage: { covered: 30, total: 40 }, accuracy: { answered: 80, correct: 44 }, retention: { items: 30, recall: 0.86 } });
  assert.equal(weak.level, 'building');
  assert.equal(weak.limitedBy, 'accuracy');
  assert.equal(weak.reason, '30 ngày qua đúng 55% (80 câu).');
  const firm = assessSkill('kanji', { coverage: { covered: 40, total: 40 }, accuracy: { answered: 120, correct: 108 }, retention: { items: 50, recall: 0.9 }, mock: { scaled: 41 } });
  assert.equal(firm.level, 'strong');
  assert.equal(firm.reason, 'Thi thử phần Kiến thức ngôn ngữ khoảng 41/60, 30 ngày qua đúng 90% (120 câu).');
  const forgetting = assessSkill('kanji', { coverage: { covered: 40, total: 40 }, accuracy: { answered: 50, correct: 40 }, retention: { items: 50, recall: 0.62 } });
  assert.equal(forgetting.limitedBy, 'retention');
  assert.match(forgetting.reason, /^Trí nhớ ước tính khoảng 62% của 50 mục đã học\.$/);
});

test('no data at all: every skill unknown, no band, first steps suggested', () => {
  const result = assessReadiness({ today: TODAY, now: NOW });
  assert.equal(result.band, 'insufficient');
  assert.equal(result.bandLabel, 'Chưa đủ dữ liệu');
  assert.equal(result.score, null);
  assert.equal(result.measured, 0);
  assert.ok(result.skills.every((row) => row.level === 'unknown'));
  assert.deepEqual(result.actions.map((a) => a.id), ['placement', 'session', 'set-date']);
  assert.match(result.summary, /Chưa có đủ câu trả lời/);
  assert.equal(result.weakest, '');
});

/** A learner who has done most of the book, with answers and items in every skill. */
function steadyLearner({ accuracy = 0.88, recallDays = 20, done = 36 } = {}) {
  const reviews = READINESS_SKILLS.flatMap((skill) => items(skill, 30, { stability: 20, elapsedDays: recallDays }));
  const answered = 100;
  const wrong = Math.round(answered * (1 - accuracy));
  const log = days(READINESS_SKILLS.map((skill) => ['2027-03-05', skill, answered, wrong]));
  return { reviews, days: log, categories: categories(done) };
}

test('a learner measured in every skill, with two good mock exams, is "Sẵn sàng"', () => {
  const learner = steadyLearner();
  const history = [attempt('a1', 5, { language: 42, reading: 38, listening: 36 }), attempt('a2', 30, { language: 40, reading: 37, listening: 35 })];
  const result = assessReadiness({ today: TODAY, examDate: '2027-07-04', now: NOW, ...learner, examHistory: history });
  assert.equal(result.measured, 5);
  assert.equal(result.band, 'ready');
  assert.equal(result.bandLabel, 'Sẵn sàng');
  assert.ok(result.score >= 0.8);
  assert.ok(result.actions.length <= 3);
  assert.equal(result.mock.attempts, 2);
});

test('without a mock exam the band stops at "Gần sẵn sàng", and says why', () => {
  const result = assessReadiness({ today: TODAY, examDate: '2027-07-04', now: NOW, ...steadyLearner({ accuracy: 0.95 }) });
  assert.equal(result.band, 'close');
  assert.match(result.notes.join(' '), /Chưa có đề thi thử đủ ba phần/);
  assert.ok(result.actions.some((a) => a.href === '#/exam'));
});

test('one mock exam counts, but a weak sitting holds the band down', () => {
  const learner = steadyLearner();
  const one = assessReadiness({ today: TODAY, now: NOW, ...learner, examHistory: [attempt('a1', 3, { language: 30, reading: 22, listening: 20 })] });
  assert.equal(one.mock.attempts, 1);
  assert.ok(['early', 'building'].includes(one.band), one.band);
  assert.equal(one.skills.find((row) => row.skill === 'listening').signals.mock.scaled, 20);
  // A sitting older than 180 days is no longer evidence.
  const old = assessReadiness({ today: TODAY, now: NOW, ...learner, examHistory: [attempt('a1', 200, { language: 50, reading: 50, listening: 50 })] });
  assert.equal(old.mock, null);
});

test('fewer than three measured skills: no band; unmeasured skills cap it at "Gần sẵn sàng"', () => {
  const two = steadyLearner();
  two.reviews = two.reviews.filter((r) => ['kanji', 'grammar'].includes(r.categoryId));
  two.days = days([['2027-03-05', 'kanji', 50, 2], ['2027-03-05', 'grammar', 50, 2]]);
  const result = assessReadiness({ today: TODAY, now: NOW, ...two });
  assert.equal(result.measured, 2);
  assert.equal(result.band, 'insufficient');
  assert.match(result.summary, /Mới đo được 2\/5 kỹ năng/);

  const four = steadyLearner({ accuracy: 0.97 });
  four.reviews = four.reviews.filter((r) => r.categoryId !== 'listening');
  four.days = days(['kanji', 'vocabulary', 'grammar', 'reading'].map((s) => ['2027-03-05', s, 80, 1]));
  const history = [attempt('a1', 5, { language: 50, reading: 48, listening: 45 }), attempt('a2', 20, { language: 50, reading: 48, listening: 45 })];
  const capped = assessReadiness({ today: TODAY, now: NOW, ...four, examHistory: history });
  // The mock exam measures listening too, so all five are measured here.
  assert.equal(capped.measured, 5);
  const noMock = assessReadiness({ today: TODAY, now: NOW, ...four });
  assert.equal(noMock.measured, 4);
  assert.equal(noMock.band, 'close');
  assert.match(noMock.notes[0], /Chưa đo được Nghe hiểu/);
});

test('a past exam date asks for the next one and keeps the levels', () => {
  const result = assessReadiness({ today: TODAY, examDate: '2026-12-06', now: NOW, ...steadyLearner() });
  assert.equal(result.timing.status, 'past');
  assert.ok(result.actions.some((a) => a.id === 'set-date' && a.label === 'Chọn kỳ thi tiếp theo'));
  assert.equal(result.measured, 5);
  assert.match(result.summary, /Ngày thi đã đặt đã qua/);
});

test('actions: at most three, one per page, weakest first; no new lessons in the last two weeks', () => {
  const learner = steadyLearner({ done: 10 });
  const early = assessReadiness({ today: TODAY, examDate: '2027-12-05', now: NOW, ...learner, dueCount: 40, notebookActive: 12 });
  assert.ok(early.actions.length <= 3 && early.actions.length >= 1);
  assert.equal(new Set(early.actions.map((a) => a.href)).size, early.actions.length);
  assert.ok(early.actions.some((a) => a.href.startsWith('#/curriculum/')), JSON.stringify(early.actions));

  const late = assessReadiness({ today: TODAY, examDate: '2027-03-20', now: NOW, ...learner, dueCount: 40, notebookActive: 12 });
  assert.ok(!late.actions.some((a) => a.id.startsWith('lessons-')), JSON.stringify(late.actions));
  assert.ok(late.actions.some((a) => a.href === '#/mistakes'));
  assert.ok(late.actions.some((a) => a.href === '#/exam'));
  assert.match(late.summary, /Những ngày cuối/);
});

test('suggestActions keeps the order stable and skips strong skills', () => {
  const skills = [
    { skill: 'kanji', level: 'strong', score: 0.9, limitedBy: '' },
    { skill: 'reading', level: 'low', score: 0.2, limitedBy: 'accuracy' },
    { skill: 'listening', level: 'building', score: 0.5, limitedBy: 'retention' },
  ];
  const coverage = { kanji: { covered: 40, total: 40 }, reading: { covered: 30, total: 30 }, listening: { covered: 25, total: 30 } };
  const actions = suggestActions({ skills, timing: { status: 'upcoming', daysLeft: 100 }, coverage, mock: { staleDays: 3 } });
  assert.deepEqual(actions.map((a) => a.id), ['drill-reading', 'drill-listening']);
  assert.equal(actions[1].detail, 'Ôn lại để giữ trí nhớ.');
  assert.deepEqual(actions, suggestActions({ skills, timing: { status: 'upcoming', daysLeft: 100 }, coverage, mock: { staleDays: 3 } }));
  const stale = suggestActions({ skills, timing: { status: 'upcoming', daysLeft: 100 }, coverage, mock: { staleDays: 70 } });
  assert.ok(stale.some((a) => a.id === 'mock' && /70 ngày/.test(a.detail)));
});

test('summaryText lists firm and weak skills in plain Vietnamese', () => {
  const skills = [
    { skill: 'kanji', level: 'strong' }, { skill: 'vocabulary', level: 'solid' },
    { skill: 'grammar', level: 'building' }, { skill: 'reading', level: 'solid' }, { skill: 'listening', level: 'low' },
  ];
  assert.equal(
    summaryText({ band: 'building', skills, measured: skills, timing: { status: 'upcoming', daysLeft: 200 } }),
    'Hán tự, Từ vựng và Đọc hiểu đều đang khá vững. Ngữ pháp và Nghe hiểu cần thêm thời gian.',
  );
  assert.equal(
    summaryText({ band: 'close', skills: [{ skill: 'kanji', level: 'solid' }], measured: [1], timing: { status: 'upcoming', daysLeft: 40 } }),
    'Hán tự đang khá vững. Từ giờ đến kỳ thi, đề thi thử và Sổ lỗi sai mang lại nhiều nhất.',
  );
});

test('mockSections is null without a complete N2 attempt', () => {
  assert.equal(mockSections([], NOW), null);
  assert.equal(mockSections([{ id: 'x', created_at: NOW.toISOString(), jlpt_level: 'N3', estimate: attempt('x', 1, { language: 40, reading: 40, listening: 40 }).estimate }], NOW), null);
  const one = mockSections([attempt('a', 2, { language: 33, reading: 31, listening: 29 })], NOW);
  assert.deepEqual(one.sections, { language: 33, reading: 31, listening: 29 });
  assert.equal(one.total, 93);
});

test('a skill with answers but no lesson done says so plainly', () => {
  const capped = assessSkill('reading', { coverage: { covered: 0, total: 42 }, accuracy: { answered: 60, correct: 58 }, retention: { items: 30, recall: 0.95 } });
  assert.equal(capped.reason, 'Trả lời tốt, nhưng chưa học bài nào trong 42 bài của phần này.');
  const weak = assessSkill('listening', { coverage: { covered: 0, total: 23 }, accuracy: { answered: 40, correct: 26 } });
  assert.equal(weak.limitedBy, 'coverage');
  assert.equal(weak.reason, 'Chưa học bài nào trong 23 bài.');
});

test('a weak mock exam holds the band down and the note says which section', () => {
  const learner = steadyLearner({ accuracy: 0.95 });
  const history = [attempt('a1', 5, { language: 36, reading: 31, listening: 21 }), attempt('a2', 30, { language: 33, reading: 28, listening: 20 })];
  const result = assessReadiness({ today: TODAY, now: NOW, ...learner, examHistory: history });
  assert.equal(result.band, 'building');
  assert.match(result.notes.join(' '), /phần Nghe hiểu khoảng 21\/60\), nên mức chung là "Đang xây nền"/);
});

// v60 review: thin evidence must never read as "Sẵn sàng".
test('a mock exam alone cannot make a skill "Vững"', () => {
  const only = assessSkill('grammar', { coverage: { covered: 12, total: 40 }, mock: { scaled: 45 } });
  assert.equal(only.level, 'solid');
  assert.equal(only.limitedBy, 'mock-only');
  assert.match(only.reason, /cần thêm câu luyện tập/);
});

test('one practice mock and a third of the book is not "Sẵn sàng"', () => {
  const result = assessReadiness({
    today: TODAY, now: NOW, categories: categories(12),
    examHistory: [attempt('p1', 2, { language: 45, reading: 45, listening: 45 }, 'practice')],
  });
  assert.notEqual(result.band, 'ready');
  assert.ok(result.skills.every((row) => row.level !== 'strong'));
});

test('one real sitting on a strong learner stops at "Gần sẵn sàng" and says why', () => {
  const result = assessReadiness({ today: TODAY, now: NOW, ...steadyLearner(), examHistory: [attempt('a1', 3, { language: 45, reading: 42, listening: 40 })] });
  assert.equal(result.band, 'close');
  assert.match(result.notes.join(' '), /Cần thêm đề thi thử/);
});

test('the "chưa đo được" note only appears when it lowered the band', () => {
  const two = { ...steadyLearner({ accuracy: 0.4 }) };
  const result = assessReadiness({ today: TODAY, now: NOW, ...two });
  assert.ok(!result.notes.some((note) => note.startsWith('Chưa đo được')) || result.band === 'close');
});
