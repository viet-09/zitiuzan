import { test, expect } from './support/test.mjs';

for (const viewport of [
  { width: 360, height: 640 },
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
  { width: 1440, height: 900 },
]) {
  test(`v61 wrong-answer explanation fits ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto('/');
    await page.getByRole('button', { name: /Xem thử/ }).click();
    await page.evaluate(() => { location.hash = '#/lesson/k1d1'; });
    const first = page.locator('.lesson-page .quiz-question').first();
    await expect(first).toBeVisible();
    const wrongIndex = await first.evaluate((el) => (Number(el.dataset.correctIdx) === 0 ? 1 : 0));
    await first.locator('.quiz-option').nth(wrongIndex).click();
    await expect(first.locator('[data-answer-explanation]')).toBeVisible();
    await expect(first.locator('.answer-explanation__label')).toHaveText('Vì sao?');
    await expect(first.getByRole('button', { name: 'Hỏi gia sư về lỗi này' })).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });
}
