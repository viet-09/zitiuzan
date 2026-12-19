// Data that arrives while the learner is typing in the curriculum search must not
// wipe what they typed, and coming back from a lesson opened from the results
// shows the same search again.
import { test, expect } from './support/test.mjs';
import { setUp } from './support/fixture-account.mjs';

test('a sync landing mid-search leaves the typed text and its results alone', async ({ page }) => {
  await setUp(page, 'account');
  await page.goto('/#/curriculum');
  await expect(page.locator('.curriculum-browser')).toBeVisible();
  // Let the sign-in pull and its one redraw finish first: typing into a field that
  // is being replaced at that very moment is not what this test is about.
  await page.waitForLoadState('networkidle');
  const search = page.getByRole('searchbox', { name: 'Tìm trong toàn bộ nội dung N2' });
  await search.fill('ngữ pháp');
  await expect(page.locator('.search-result-grid .plan-item').first()).toBeVisible({ timeout: 30_000 });

  // Coming back online syncs; the page is not drawn again while the field has focus.
  await page.evaluate(() => { document.querySelector('.curriculum-browser').dataset.beforeSync = '1'; });
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.waitForTimeout(1500);
  await expect(page.locator('.curriculum-browser[data-before-sync]')).toHaveCount(1);
  await expect(search).toHaveValue('ngữ pháp');
  await expect(search).toBeFocused();
});

test('back from a lesson opened from the search, the search and its results are still there', async ({ page }) => {
  await setUp(page, 'account');
  await page.goto('/#/curriculum');
  await expect(page.locator('.curriculum-browser')).toBeVisible();
  await page.waitForLoadState('networkidle');
  const search = page.getByRole('searchbox', { name: 'Tìm trong toàn bộ nội dung N2' });
  await search.fill('ngữ pháp');
  const first = page.locator('.search-result-grid [data-learning-open]').first();
  await expect(first).toBeVisible({ timeout: 30_000 });
  await first.click();
  await expect(page).toHaveURL(/#\/lesson\//);
  await page.goBack();
  await expect(page).toHaveURL(/#\/curriculum/);
  await expect(page.getByRole('searchbox', { name: 'Tìm trong toàn bộ nội dung N2' })).toHaveValue('ngữ pháp');
  await expect(page.locator('.search-result-grid .plan-item').first()).toBeVisible();
});
