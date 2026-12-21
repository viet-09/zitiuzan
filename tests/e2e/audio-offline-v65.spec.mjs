import { test, expect } from './support/test.mjs';
import { setUp } from './support/fixture-account.mjs';

test('v65: listening lesson offers learner-initiated offline audio', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await setUp(page, 'account');
  await page.goto('/#/lesson/l1d1');
  await expect(page.getByText('Audio CD của sách').first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Tải audio bài này để nghe ngoại tuyến' }).first()).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
  expect(overflow).toBe(false);
});
