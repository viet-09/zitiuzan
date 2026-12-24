// v81: a wrong exam answer that is due comes back with its options on Ôn tập, in the study session and in
// Sổ lỗi sai, and the stored card keeps the text every version of the app reads.
import { test, expect } from './support/test.mjs';
import { setUp } from './support/fixture-account.mjs';

test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });

const KEY = 'exam:N2-2012-12:vocab_grammar:問題1:2';
const CARD = {
  key: KEY, lessonId: 'exam:N2-2012-12', categoryId: 'kanji',
  prompt: '新しい《規則》を覚える。\n(1) きそく　(2) きぞく　(3) ぎそく　(4) ぎぞく',
  correctAnswer: '(1) きそく\nĐọc là きそく: 規 là キ, 則 là ソク.\nĐề N2 2012-12 · 問題1 漢字読み',
  options: [], correctIndex: -1, selectedAnswer: 'ぎそく', source: 'flashcard', attempts: 1, correctAttempts: 0, lapses: 1, intervalDays: 0,
  lastResult: 'wrong', dueAt: '2026-01-01T00:00:00.000Z', lastReviewedAt: '2025-12-31T00:00:00.000Z',
};
const READING = { ...CARD, key: 'exam:N2-2012-12:reading:問題10:55', categoryId: 'reading', prompt: '筆者の考えはどれか。\n(1) 一　(2) 二　(3) 三　(4) 四', correctAnswer: '(2) 二\nĐề N2 2012-12 · 問題10 内容理解（短文） (đoạn văn ở trong đề)' };

async function open(page, path, cards = [CARD]) {
  await setUp(page, 'account');
  await page.addInitScript((rows) => { if (!localStorage.getItem('n2_reviews_v1')) localStorage.setItem('n2_reviews_v1', JSON.stringify(rows)); }, cards);
  await page.goto(path);
}
const stored = (page) => page.evaluate((key) => JSON.parse(localStorage.getItem('n2_reviews_v1')).find((review) => review.key === key), KEY);

test('Hôm nay leads to Ôn tập, which asks it with four options and says which paper it is from', async ({ page }) => {
  await open(page, '/');
  await page.getByText('Hoặc chọn từng bài trong kế hoạch').click();
  await page.locator('.plan-item', { hasText: 'Ôn đến hạn' }).getByRole('button').click();
  await expect(page).toHaveURL(/#\/review$/);
  await expect(page.locator('.review-session .eyebrow').first()).toContainText('Đề thi thử N2 2012-12');
  await expect(page.locator('.quiz-q-text')).toHaveText('新しい規則を覚える。');
  await expect(page.locator('[data-review-option]')).toHaveCount(4);
  await page.locator('[data-review-option]').nth(2).click();
  await expect(page.locator('.quiz-verdict')).toHaveText('Đáp án đúng: きそく');
  // v96 feedback #5: a wrong simple kanji-reading card gets an explanation.
  await expect(page.locator('.answer-explanation')).toHaveCount(1);
  const after = await stored(page);
  expect([after.prompt, after.correctAnswer, after.source, after.selectedAnswer]).toEqual([CARD.prompt, CARD.correctAnswer, 'flashcard', 'ぎそく']);
  expect([after.attempts, after.lapses]).toEqual([2, 2]);
});

test('Sổ lỗi sai lists it as a question and drills it with options', async ({ page }) => {
  await open(page, '/#/mistakes');
  const item = page.locator('.nb-item', { hasText: '規則' });
  await expect(item).toContainText('Đáp án: きそく');
  await expect(item).toContainText('Lần gần nhất bạn chọn: ぎそく');
  await expect(item).not.toContainText('規 là キ'); // v95 simple: no explanation in the list either
  await expect(item).not.toContainText('Thẻ nhớ');
  await page.evaluate(() => { location.hash = '#/mistakes/drill'; });
  await expect(page.locator('.notebook-drill .eyebrow')).toContainText('Đề thi thử N2 2012-12');
  await page.locator('[data-nb-option]').nth(0).click();
  await expect(page.locator('[data-nb-option]').nth(0)).toHaveClass(/is-correct/);
  expect((await stored(page)).lastResult).toBe('correct');
});

test('the study session asks it too; a reading question, which needs its passage, stays a card', async ({ page }) => {
  await open(page, '/#/session', [CARD, READING]);
  await page.locator('[data-session-start]').click();
  await expect(page.locator('.eyebrow').first()).toContainText('Đề thi thử N2 2012-12');
  await page.locator('[data-session-option]').nth(1).click();
  await expect(page.locator('.quiz-verdict')).toHaveText('Chưa đúng. Đáp án: きそく');
  await page.goto('/#/review');
  await expect(page.locator('[data-review-option]')).toHaveCount(4);
  await expect(page.locator('.context-review-list', { hasText: 'Câu sai trong đề thi' })).toContainText('1 câu đến hạn ôn');
});
