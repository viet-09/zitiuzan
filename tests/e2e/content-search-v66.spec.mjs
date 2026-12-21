import { test, expect } from './support/test.mjs';
import { setUp } from './support/fixture-account.mjs';

test('v66: curriculum search labels results honestly', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await setUp(page, 'account');
  await page.goto('/#/curriculum');
  const search = page.getByRole('searchbox', { name: 'Tìm trong toàn bộ nội dung N2' });
  await search.fill('ngữ pháp');
  await expect(page.locator('.search-result-count')).toContainText('kết quả phù hợp nhất');
});
