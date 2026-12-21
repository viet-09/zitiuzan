import { test, expect } from './support/test.mjs';
import { setUp } from './support/fixture-account.mjs';

test.use({ serviceWorkers: 'block' });

for (const viewport of [
  { width: 360, height: 640 },
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
  { width: 1440, height: 900 },
]) {
  test(`v70: authored reading/listening explanation after a wrong answer at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await setUp(page, 'account');
    // Reading r1d2 Q1 (index 1 in the lesson) has an authored explanation.
    await page.goto('/#/lesson/r1d2');
    const reading = page.locator('.lesson-page .quiz-question').nth(1);
    await expect(reading).toBeVisible();
    const wrongReading = await reading.evaluate((el) => (Number(el.dataset.correctIdx) === 0 ? 1 : 0));
    await reading.locator('.quiz-option').nth(wrongReading).click();
    const readingExplanation = reading.locator('[data-answer-explanation]');
    await expect(readingExplanation).toBeVisible();
    await expect(readingExplanation).toHaveAttribute('data-explanation-source', 'authored');
    await expect(readingExplanation).toContainText('hàng mới');
    await expect(readingExplanation).not.toContainText('Chưa có giải thích sẵn');

    // Listening l1d2 Q0: who teaches — authored direction-of-giving explanation.
    await page.goto('/#/lesson/l1d2');
    const listening = page.locator('.lesson-page .quiz-question').first();
    await expect(listening).toBeVisible();
    const wrongListening = await listening.evaluate((el) => (Number(el.dataset.correctIdx) === 0 ? 1 : 0));
    await listening.locator('.quiz-option').nth(wrongListening).click();
    const listeningExplanation = listening.locator('[data-answer-explanation]');
    await expect(listeningExplanation).toBeVisible();
    await expect(listeningExplanation).toHaveAttribute('data-explanation-source', 'authored');
    await expect(listeningExplanation).toContainText('người dạy là người phụ nữ');

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
    expect(overflow).toBe(false);
  });
}
