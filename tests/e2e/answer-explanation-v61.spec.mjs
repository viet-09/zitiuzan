import { test, expect } from './support/test.mjs';

for (const viewport of [
  { width: 360, height: 640 },
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
  { width: 1440, height: 900 },
]) {
  test(`v96 simple kanji wrong answer gets an explanation block at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto('/');
    await page.getByRole('button', { name: /Xem thử/ }).click();
    await page.evaluate(() => { location.hash = '#/lesson/k1d1'; });
    const first = page.locator('.lesson-page .quiz-question').first();
    await expect(first).toBeVisible();
    const wrongIndex = await first.evaluate((el) => (Number(el.dataset.correctIdx) === 0 ? 1 : 0));
    await first.locator('.quiz-option').nth(wrongIndex).click();
    // v96 feedback #5: wrong + only the printed answer still explains.
    await expect(first.locator('[data-answer-explanation]')).toHaveCount(1);
    await expect(first.locator('.quiz-explain')).not.toContainText('Chưa có giải thích sẵn');
    await expect(first.getByRole('button', { name: 'Hỏi gia sư về lỗi này' })).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });
}

test('v95 simple kanji correct answer has no explanation block', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.getByRole('button', { name: /Xem thử/ }).click();
  await page.evaluate(() => { location.hash = '#/lesson/k1d1'; });
  const first = page.locator('.lesson-page .quiz-question').first();
  await expect(first).toBeVisible();
  const correctIndex = await first.evaluate((el) => Number(el.dataset.correctIdx));
  await first.locator('.quiz-option').nth(correctIndex).click();
  await expect(first.locator('[data-answer-explanation]')).toHaveCount(0);
});
