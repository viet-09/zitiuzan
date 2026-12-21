import { test, expect } from './support/test.mjs';
import { setUp } from './support/fixture-account.mjs';

for (const viewport of [{ width: 360, height: 640 }, { width: 390, height: 844 }, { width: 768, height: 1024 }, { width: 1440, height: 900 }]) {
  test(`v63: today explains the next step at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await setUp(page, 'account');
    await page.goto('/#/');
    await expect(page.getByText('Vì sao bước này?')).toBeVisible();
    await expect(page.locator('[data-today-forecast]')).toContainText('7 ngày tới');
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
    expect(overflow).toBe(false);
  });
}

test('v63: lesson outline marks the current section and remaining questions', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await setUp(page, 'preview');
  await page.goto('/#/lesson/k1d1');
  await expect(page.locator('.lesson-local-nav [aria-current="true"]')).toHaveCount(1);
  await expect(page.locator('[data-lesson-progress-text]')).toContainText('còn');
});
