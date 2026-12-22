// v88: how each question type goes, from the drills and a mock exam together: on the drill list,
// at the end of a set and on Thống kê. One mock exam is on the server; the drills are on the device.
import { test, expect } from './support/test.mjs';
import { setUp } from './support/fixture-account.mjs';
import { SUPABASE, grade } from './support/exam-fixture.mjs';
import { option, routeDrill } from './support/exam-drill.mjs';
import { expectAccessible, noOverflow } from './support/listening.mjs';

test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });

const daysAgo = (days) => Date.now() - days * 86_400_000;
/** 問題1 all right, 問題7 all wrong, 問題10 half, 聴解 問題1 one right and one blank. */
const answers = [
  ...[1, 2, 3].map((number) => ({ section: 'vocab_grammar', part: '問題1', number, selectedIndex: 0 })),
  ...[30, 31].map((number) => ({ section: 'vocab_grammar', part: '問題7', number, selectedIndex: 2 })),
  { section: 'reading', part: '問題10', number: 55, selectedIndex: 0 }, { section: 'reading', part: '問題10', number: 56, selectedIndex: 1 },
  { section: 'listening', part: '問題1', number: 1, selectedIndex: 0 },
];
const DRILLS = {
  'kanji-reading|2012-07': { t: daysAgo(20), v: [2, 5] }, 'kanji-reading|2012-12': { t: daysAgo(18), v: [3, 5] },
  'kanji-reading|2014-07': { t: daysAgo(2), v: [4, 5] }, 'kanji-reading|2014-12': { t: daysAgo(1), v: [2, 5] },
};

/** Opens a page of a learner with these sets; `until` holds the account's answer back. */
async function open(page, hash, { drills = DRILLS, exams = true, until } = {}) {
  await setUp(page, 'account');
  const { session_id: id, ...graded } = grade({ answers });
  await page.route(`${SUPABASE}/rest/v1/exam_attempts*`, async (route) => {
    await until;
    return route.fulfill({ json: exams ? [{ ...graded, id, created_at: new Date(daysAgo(5)).toISOString() }] : [] });
  });
  await page.addInitScript((rows) => localStorage.setItem('n2_exam_drill_v1', JSON.stringify(rows)), drills);
  await page.goto(`/${hash}`);
}
const card = (page, key) => page.locator(`.exam-weak__link[href="#/exam/drill/${key}"]`);

test('each type shows its latest answers against the ones before, the mock exam among them', async ({ page }) => {
  let arrive;
  await open(page, '#/exam/drill', { until: new Promise((resolve) => { arrive = resolve; }) });
  // Newest first: 2/5 and 4/5, then 3/5 and 2/5.
  await expect(card(page, 'kanji-reading')).toContainText('Đúng 6/10 câu mới nhất · trước đó 5/10');
  await card(page, 'usage').focus();
  arrive();
  // The mock exam's 3/3 comes between them; what the learner was on stays held.
  await expect(card(page, 'kanji-reading')).toContainText('Đúng 6/10 câu mới nhất · trước đó 8/13');
  await expect(card(page, 'usage')).toBeFocused();
  await expect(card(page, 'kanji-reading').locator('circle')).toHaveCount(2);
  await expect(card(page, 'grammar-form')).toContainText('Đúng 0/2 câu mới nhất');
  await expect(card(page, 'reading-short')).toContainText('Đúng 1/2 câu mới nhất');
  await expect(card(page, 'orthography')).toContainText('Chưa làm');
  // 聴解 is known from the exam alone: the blank answer does not count, and it is practised in the book.
  const heard = page.locator('.exam-weak__link', { hasText: '課題理解' });
  await expect(heard).toContainText('Đúng 1/1 câu mới nhất');
  await expect(heard).toHaveAttribute('href', '#/curriculum/listening');
  // One way on, and why: the first type never done.
  const next = page.locator('.exam-drill > .complete-modal-btn');
  await expect(next).toHaveText('Luyện tiếp: Cách viết Hán tự');
  await expect(next).toHaveAttribute('href', '#/exam/drill/orthography');
  await expect(page.getByText('Bạn chưa làm dạng này.')).toBeVisible();
  await expectAccessible(page, '.exam-drill');
});

test('with every type done, the weakest lately is the one offered; Thống kê names it too', async ({ page }) => {
  const keys = ['kanji-reading', 'orthography', 'word-formation', 'context', 'paraphrase', 'usage', 'grammar-form', 'grammar-order', 'text-grammar', 'reading-short', 'reading-medium', 'reading-integrated', 'reading-thematic', 'reading-info'];
  const drills = Object.fromEntries(keys.map((key) => [`${key}|2012-12`, { t: daysAgo(1), v: [key === 'usage' ? 1 : key === 'context' ? 5 : 4, 5] }]));
  await open(page, '#/exam/drill', { drills, exams: false });
  await expect(page.locator('.exam-drill > .complete-modal-btn')).toHaveText('Luyện tiếp: Cách dùng từ');
  await expect(page.getByText('Dạng nên luyện nhất lúc này. Đúng 1/5 câu mới nhất.')).toBeVisible();
  await expect(page.locator('.exam-weak__link')).toHaveCount(14);
  await page.goto('/#/stats');
  await expect(page.locator('.stats-exam')).toContainText('chắc nhất ở Chọn từ theo ngữ cảnh (đúng 5/5), yếu nhất ở Cách dùng từ (đúng 1/5)');
  await page.getByRole('link', { name: 'Xem tiến bộ từng dạng câu' }).click();
  await expect(page.locator('[data-route-heading]')).toHaveText('Luyện theo dạng');
});

test('the end of a set says where the type stands now', async ({ page }) => {
  await open(page, '#/exam/drill', { exams: false });
  await routeDrill(page);
  await card(page, 'kanji-reading').click();
  await expect(page.locator('[data-drill-about]')).toContainText('Đề 2018-07');
  for (const number of [1, 2, 3]) await option(page, number, 0).click();
  // This set's 3/3 with 2/5 and 4/5, then 3/5 and 2/5.
  await expect(page.locator('[data-drill-end]')).toContainText('Hết bộ · đúng 3/3 câu');
  await expect(page.locator('[data-drill-end]')).toContainText('Dạng này: Đúng 9/13 câu mới nhất · trước đó 5/10.');
});

for (const width of [360, 1440]) {
  test(`nothing done yet: one button to start, no legend (${width} px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await open(page, '#/exam/drill', { drills: {}, exams: false });
    await expect(page.locator('.exam-drill > .complete-modal-btn')).toHaveText('Bắt đầu: Đọc Hán tự');
    await expect(page.locator('.type-legend, .type-track')).toHaveCount(0);
    await noOverflow(page);
  });
}
