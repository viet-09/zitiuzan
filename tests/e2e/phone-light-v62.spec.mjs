import { test, expect } from './support/test.mjs';
import { setUp } from './support/fixture-account.mjs';

test('v62: focusing curriculum search downloads no book corpus until a real query', async ({ page }) => {
  await setUp(page, 'account');
  const bookRequests = [];
  page.on('request', (request) => {
    if (/\/data\/book\//.test(request.url())) bookRequests.push(request.url());
  });
  await page.goto('/#/curriculum');
  await expect(page.locator('.curriculum-browser')).toBeVisible();
  await page.waitForLoadState('networkidle');
  bookRequests.length = 0;
  const search = page.getByRole('searchbox', { name: 'Tìm trong toàn bộ nội dung N2' });
  await search.focus();
  await page.waitForTimeout(750);
  expect(bookRequests).toEqual([]);
  await search.fill('ngữ pháp');
  await expect(page.locator('.search-result-grid .plan-item').first()).toBeVisible({ timeout: 30_000 });
  expect(bookRequests.length).toBeGreaterThan(0);
});
