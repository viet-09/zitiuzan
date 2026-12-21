import { test, expect } from './support/test.mjs';
import { setUp } from './support/fixture-account.mjs';

for (const viewport of [{ width: 360, height: 640 }, { width: 390, height: 844 }, { width: 768, height: 1024 }, { width: 1440, height: 900 }]) {
  test(`v64: flagging a question updates the navigator at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await setUp(page, 'account');
    await page.goto('/#/exam');
    await page.locator('[data-action="pick-exam"]').first().click();
    const flag = page.locator('[data-action="exam-flag"]').first();
    await expect(flag).toBeVisible();
    await flag.click();
    await expect(page.locator('[data-action="exam-flag"][aria-pressed="true"]').first()).toBeVisible();
    await expect(page.locator('.exam-tracker-cell.is-flagged').first()).toBeVisible();
    await expect(page.locator('.exam-tracker-summary')).toContainText('1 câu đã đánh dấu');
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
    expect(overflow).toBe(false);
  });
}
