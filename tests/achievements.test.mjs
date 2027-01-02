import test from 'node:test';
import assert from 'node:assert/strict';
import { createFakeStorage } from './helpers/fake-storage.mjs';

process.env.TZ = 'Asia/Tokyo';
globalThis.localStorage = createFakeStorage();

const {
  ACHIEVEMENTS, PROGRESS_MARKS_KEY, achievementFacts, createProgressMarks, emptyMarks, evaluateAchievements, longestRun,
  newlyEarned, normalizeMarks, toastText,
} = await import('../js/achievements.js');
const { USER_SCOPED_STORAGE_KEYS } = await import('../js/account-storage.js');
const views = await import('../js/progress-views.js');
const { assessReadiness } = await import('../js/readiness.js');
const { buildWeeklyReport } = await import('../js/weekly-report.js');

const NOW = new Date('2027-03-10T03:00:00Z');
const lessons = {
  categories: [
    { id: 'kanji', weeks: [{ week: 1, lessons: [{ id: 'k1d1' }, { id: 'k1d2' }] }] },
    { id: 'grammar', weeks: [{ week: 1, lessons: [{ id: 'g1d1' }, { id: 'g1d2' }, {}] }] },
  ],
};
const review = (key, categoryId, attempts, extra = {}) => ({
  key, source: 'lesson-book', categoryId, attempts, correctAttempts: attempts, lastResult: 'correct', lastReviewedAt: NOW.toISOString(), ...extra,
});
const attempt = (id, sections, jlpt = 'N2') => ({
  id, jlpt_level: jlpt, created_at: NOW.toISOString(), score: { percentage: '50%' },
  estimate: { v: 1, sections: Object.fromEntries(Object.entries(sections).map(([s, scaled]) => [s, { scaled }])) },
});

test('the marks record is account scoped, so preview keeps it in memory and sign-out clears it', () => {
  assert.equal(PROGRESS_MARKS_KEY, 'n2_progress_marks_v1');
  assert.ok(USER_SCOPED_STORAGE_KEYS.includes(PROGRESS_MARKS_KEY));
});

test('between 15 and 25 achievements, unique ids, each tied to a fact', () => {
  assert.ok(ACHIEVEMENTS.length >= 15 && ACHIEVEMENTS.length <= 25, String(ACHIEVEMENTS.length));
  assert.equal(new Set(ACHIEVEMENTS.map((a) => a.id)).size, ACHIEVEMENTS.length);
  for (const entry of ACHIEVEMENTS) {
    assert.ok(entry.title && entry.detail && entry.fact && entry.mark, entry.id);
    assert.doesNotMatch(`${entry.title} ${entry.detail}`, /mất chuỗi|đừng bỏ lỡ|nhanh lên|!/i, entry.id);
  }
});

test('facts come from the app\'s own data', () => {
  const facts = achievementFacts({
    lessons,
    progress: { k1d1: true, k1d2: true, g1d1: true, nope: true },
    reviews: [review('k1d1:q0', 'kanji', 60), review('k1d1:q0', 'kanji', 60), review('g1d1:q0', 'grammar', 45), review('x', 'grammar', 99, { source: 'ai' })],
    notebookEntries: [{ learned: true }, { learned: false }, { learned: true }],
    examHistory: [attempt('a', { language: 30, reading: 18, listening: 25 }), attempt('b', { language: 20, reading: 22, listening: 12 }), attempt('c', { language: 60, reading: 60, listening: 60 }, 'N3'), attempt('d', { language: null, reading: 50, listening: 50 })],
    days: { '2027-03-01': { s: 600 }, '2027-03-02': { a: 30 }, '2027-03-03': { l: ['g1d1'] }, '2027-03-05': { s: 900 }, '2027-03-06': { s: 0 } },
    streak: 2,
    now: NOW,
  });
  assert.equal(facts.lessons, 3);
  assert.deepEqual(facts['part:kanji'], { value: 2, target: 2 });
  assert.deepEqual(facts['part:grammar'], { value: 1, target: 2 });
  assert.equal(facts.answers, 105);
  assert.equal(facts.fixed, 2);
  assert.equal(facts.mocks, 2);
  assert.equal(facts['section:language'], 30);
  assert.equal(facts['section:reading'], 22);
  assert.equal(facts['section:listening'], 25);
  assert.equal(facts.mockPass, 0);
  assert.equal(facts.streak, 3); // the log's longest run (1–3 March) beats the current 2
});

test('longestRun counts consecutive active days only', () => {
  assert.equal(longestRun({}), 0);
  assert.equal(longestRun(null), 0);
  assert.equal(longestRun({ '2027-01-30': { a: 2 }, '2027-01-31': { a: 2 }, '2027-02-01': { a: 2 }, '2027-02-03': { a: 2 }, bad: { a: 9 } }), 3);
});

test('evaluate: earned at the target, progress capped, a finished book part is earned', () => {
  const list = evaluateAchievements({ lessons: 30, answers: 99, 'part:kanji': { value: 2, target: 2 }, 'part:grammar': { value: 1, target: 2 }, streak: 8, mockPass: 1 });
  const by = Object.fromEntries(list.map((entry) => [entry.id, entry]));
  assert.equal(by['lesson-25'].earned, true);
  assert.equal(by['lesson-25'].value, 25);
  assert.equal(by['lesson-100'].progress, 0.3);
  assert.equal(by['answers-100'].earned, false);
  assert.equal(by['answers-100'].value, 99);
  assert.equal(by['part-kanji'].earned, true);
  assert.equal(by['part-grammar'].earned, false);
  assert.equal(by['part-reading'].earned, false); // a part the data does not have is never earned
  assert.equal(by['part-reading'].target, 0);
  assert.equal(by['streak-7'].earned, true);
  assert.equal(by['mock-pass'].earned, true);
});

test('the first look records what is earned without announcing it; later looks announce only the new', () => {
  const first = evaluateAchievements({ lessons: 30 });
  const baseline = newlyEarned(first, emptyMarks());
  assert.deepEqual(baseline.fresh, []);
  assert.equal(baseline.marks.baselined, true);
  assert.deepEqual(Object.keys(baseline.marks.seen).sort(), ['lesson-1', 'lesson-25']);
  const later = newlyEarned(evaluateAchievements({ lessons: 30, answers: 120 }), baseline.marks);
  assert.deepEqual(later.fresh.map((e) => e.id), ['answers-100']);
  assert.deepEqual(newlyEarned(evaluateAchievements({ lessons: 30, answers: 120 }), later.marks).fresh, []);
  assert.deepEqual(toastText(later.fresh), { title: '100 câu trả lời', detail: 'Trả lời 100 câu luyện tập và ôn tập.' });
  assert.deepEqual(toastText([...later.fresh, ...later.fresh]), { title: '100 câu trả lời', detail: 'và 1 thành tích khác' });
  assert.equal(toastText([]), null);
});

test('marks are cleaned on read and stored by the store', () => {
  assert.deepEqual(normalizeMarks({ baselined: true, seen: { 'lesson-1': 1, forged: 1 }, recap: '2027-02-30' }), { v: 1, baselined: true, seen: { 'lesson-1': 1 }, recap: '' });
  assert.deepEqual(normalizeMarks('x'), emptyMarks());
  const storage = createFakeStorage({ [PROGRESS_MARKS_KEY]: '{not json' });
  const store = createProgressMarks(storage);
  assert.deepEqual(store.read(), emptyMarks());
  store.write({ baselined: true, seen: { 'mock-1': 1 }, recap: '2027-03-01' });
  assert.deepEqual(store.read(), { v: 1, baselined: true, seen: { 'mock-1': 1 }, recap: '2027-03-01' });
});

// --- views ---------------------------------------------------------------------------

test('the readiness views write every level out and escape nothing unsafe', () => {
  const result = assessReadiness({ today: '2027-03-10', now: NOW, categories: [{ id: 'kanji', total: 40, done: 3, skipped: 0 }] });
  const html = views.renderReadinessSection(result);
  assert.match(html, /Chưa đủ dữ liệu/);
  assert.equal((html.match(/class="readiness-skill"/g) || []).length, 5);
  assert.match(html, /aria-hidden="true"/);
  assert.match(html, /Chưa đặt ngày thi/);
  assert.match(html, /trang Hôm nay tính theo lần trả lời gần nhất của từng câu/, 'v113: why the two pages show different percentages');
  assert.match(views.renderReadinessCard(result), /readiness-mini/);
  // Nothing learned at all: the dashboard card stays away.
  assert.equal(views.renderReadinessCard(assessReadiness({ today: '2027-03-10', now: NOW })), '');
});

test('v113: the one language score of a mock exam is written once, not as if each skill had been measured', () => {
  const skills = ['kanji', 'vocabulary', 'grammar'];
  const days = { '2027-03-05': { s: 0, l: [], a: 300, c: 270, n: Object.fromEntries(skills.map((skill) => [skill, 100])), w: Object.fromEntries(skills.map((skill) => [skill, 10])) } };
  const view = (language) => views.renderReadinessSection(assessReadiness({
    today: '2027-03-10', now: NOW, days, examHistory: [attempt('a1', { language, reading: 31, listening: 22 })],
  }));
  const html = view(34);
  assert.equal(html.match(/34\/60/g).length, 1);
  assert.equal(html.match(/34\/60 \(một điểm chung cho Hán tự, Từ vựng và Ngữ pháp\)/g)?.length, 1);
  assert.equal(html.match(/chung điểm Kiến thức ngôn ngữ ở trên/g)?.length, 2);
  // Under the floor of 19 every row still says so.
  assert.equal(view(17).match(/dưới mức tối thiểu 19\./g).length, 3);
});

test('the weekly views: the recap and the stats section, with a disabled "next" on this week', () => {
  const days = { '2027-03-02': { s: 1800, l: ['g1d1'], a: 20, c: 15, n: { grammar: 20 }, w: { grammar: 5 } } };
  const last = buildWeeklyReport({ days, today: '2027-03-10', offset: -1 });
  const recap = views.renderWeekRecap(last);
  assert.match(recap, /Tuần 1\/3 – 7\/3: học 1\/7 ngày, 30 phút/);
  assert.match(recap, /Ẩn báo cáo này/);
  const current = buildWeeklyReport({ days, today: '2027-03-10' });
  const section = views.renderWeeklySection(current, { streak: { value: 4 } });
  assert.match(section, /data-week-step="1" disabled/);
  assert.match(section, /Chuỗi hiện tại<\/dt><dd><span data-streak-value>4<\/span>/, 'the server answer replaces it, as in the top tile');
  assert.match(section, /Tuần này chưa có buổi học nào/);
  assert.doesNotMatch(views.renderWeeklySection(last), /Chuỗi hiện tại/);
});

test('recapToShow: last week once, until dismissed, and never an empty week', () => {
  const days = { '2027-03-02': { s: 1800, l: [], a: 0, c: 0, n: {}, w: {} } };
  const input = { days, notebookEntries: [], today: '2027-03-10', notebookActive: 0 };
  assert.equal(views.recapToShow(input, emptyMarks()).start, '2027-03-01');
  assert.equal(views.recapToShow(input, { ...emptyMarks(), recap: '2027-03-01' }), null);
  assert.equal(views.recapToShow({ ...input, days: {} }, emptyMarks()), null);
});

test('the achievements grid counts earned ones and labels the locked progress', () => {
  const list = evaluateAchievements({ lessons: 30, answers: 40 });
  const html = views.renderAchievementsSection(list);
  assert.match(html, new RegExp(`<strong>2</strong>/${list.length} đã đạt`));
  assert.match(html, /aria-label="100 câu trả lời: 40 trên 100"/);
  assert.match(views.renderAchievementsSection(list, { preview: true }), /chỉ được tính trong tab này/);
});

function fakeSection() {
  const status = { textContent: '' };
  const area = { hidden: true, focused: false, selected: false, focus() { this.focused = true; }, select() { this.selected = true; } };
  return { status, area, querySelector: (selector) => (selector === '[data-week-status]' ? status : selector === '[data-week-text]' ? area : null) };
}

test('shareReport: Web Share first, then the clipboard, then the text selected by hand', async () => {
  const report = buildWeeklyReport({ days: {}, today: '2027-03-10' });
  const shared = [];
  let section = fakeSection();
  assert.equal(await views.shareReport(report, section, { share: async (data) => shared.push(data) }), 'shared');
  assert.match(shared[0].text, /^Báo cáo tuần/);
  assert.equal(section.status.textContent, 'Đã mở bảng chia sẻ.');
  section = fakeSection();
  assert.equal(await views.shareReport(report, section, { share: async () => { throw Object.assign(new Error('x'), { name: 'AbortError' }); } }), 'cancelled');
  assert.equal(section.status.textContent, '');
  const copied = [];
  section = fakeSection();
  assert.equal(await views.shareReport(report, section, { share: async () => { throw new Error('no'); }, clipboard: { writeText: async (t) => copied.push(t) } }), 'copied');
  assert.equal(copied.length, 1);
  section = fakeSection();
  assert.equal(await views.shareReport(report, section, {}), 'manual');
  assert.equal(section.area.hidden, false);
  assert.ok(section.area.focused && section.area.selected);
  assert.match(section.status.textContent, /chép bằng tay/);
});

test('checkAchievements does nothing before the lessons are loaded', () => {
  assert.deepEqual(views.checkAchievements({ announce: ['answers'] }), []);
});

test('v60: an empty past week is not called "this week"', () => {
  const earlier = buildWeeklyReport({ days: {}, today: '2027-03-10', offset: -2 });
  assert.equal(earlier.empty, true);
  const html = views.renderWeeklySection(earlier);
  assert.doesNotMatch(html, /Tuần này chưa có/);
  assert.match(html, /2 tuần trước không có buổi học nào được ghi lại/);
  assert.match(views.emptyWeekText(buildWeeklyReport({ days: {}, today: '2027-03-10', offset: -1 })), /^Tuần trước không có/);
  assert.match(views.emptyWeekText(buildWeeklyReport({ days: {}, today: '2027-03-10' })), /^Tuần này chưa có/);
});
