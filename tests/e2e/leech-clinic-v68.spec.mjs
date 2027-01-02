import { test, expect } from './support/test.mjs';
import { readFileSync } from 'node:fs';
import { setUp } from './support/fixture-account.mjs';

test.use({ serviceWorkers: 'block' });
const grammar = JSON.parse(readFileSync('data/book/grammar.json', 'utf8'));
const question = grammar.g1d1.practice[0];
const row = {
  key: 'g1d1:q0', lessonId: 'g1d1', categoryId: 'grammar', source: 'lesson-book',
  prompt: question.prompt, options: question.options, correctIndex: question.answerIndex,
  correctAnswer: question.options[question.answerIndex],
  selectedAnswer: question.options[(question.answerIndex + 1) % question.options.length],
  attempts: 8, correctAttempts: 3, lapses: 5, intervalDays: 1, lastResult: 'wrong',
  lastReviewedAt: new Date(Date.now() - 86_400_000).toISOString(),
  dueAt: new Date(Date.now() + 86_400_000).toISOString(),
};

for (const viewport of [{ width: 360, height: 640 }, { width: 390, height: 844 }, { width: 768, height: 1024 }, { width: 1440, height: 900 }]) {
  test(`v68: clinic session with reason, explanation and shelve at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.addInitScript((seed) => {
      if (!sessionStorage.getItem('seeded-v68')) {
        sessionStorage.setItem('seeded-v68', '1');
        localStorage.setItem('n2_reviews_v1', JSON.stringify([seed]));
      }
    }, row);
    await setUp(page, 'account');
    await page.goto('/#/mistakes');
    const card = page.locator('section[aria-labelledby="nb-clinic-title"]');
    await expect(card).toContainText('Phiên sửa mục cứng đầu');
    await expect(card).toContainText('Sai 5 lần');
    await expect(card).toContainText('sai từ 4 lần');
    await card.locator('[data-nb-clinic]').click();
    await expect(page.locator('.notebook-drill')).toContainText('Sửa mục cứng đầu');
    const wrongIndex = (question.answerIndex + 1) % question.options.length;
    await page.locator(`[data-nb-option="${wrongIndex}"]`).click();
    await expect(page.locator('.nb-verdict')).toContainText('Chưa đúng');
    await expect(page.locator('.nb-clinic-actions')).toContainText('Lịch ôn chính không đổi');
    const shelve = page.locator('[data-nb-clinic-action="shelve"]');
    expect((await shelve.boundingBox()).height).toBeGreaterThanOrEqual(44);
    await shelve.click();
    await expect(shelve).toHaveAttribute('aria-pressed', 'true');
    // Wrong item comes back once; answer it right, then finish.
    await expect(page.locator('.review-session__head')).toContainText('Câu 1/1 · còn 1 câu hỏi lại');
    await page.locator('[data-nb-next]').click();
    await expect(page.locator('.review-session__head')).toContainText('Hỏi lại');
    await expect(page.locator('.notebook-drill')).toContainText('hỏi lại');
    await page.locator(`[data-nb-option="${question.answerIndex}"]`).click();
    await page.locator('[data-nb-next]').click();
    await expect(page.locator('.notebook-result')).toContainText('chưa có nghĩa là đã thuộc');
    await page.locator('[data-nb-exit]').click();
    await expect(page.locator('section[aria-labelledby="nb-clinic-title"]')).toContainText('Tạm gác');
    await page.locator('[data-nb-clinic-undo]').click();
    await expect(page.locator('[data-nb-clinic]')).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
    expect(overflow).toBe(false);
  });
}
