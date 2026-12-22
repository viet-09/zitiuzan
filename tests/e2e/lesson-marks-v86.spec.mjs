// v86: the lesson page can be behind the learner's record — the account's marks arrive after it
// was drawn (a link opened on a new device), or another tab marked the lesson. Its buttons then
// take on the real state, and a press does what the button said instead of undoing it.
import { test, expect } from './support/test.mjs';
import { setUp } from './support/fixture-account.mjs';

test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });

test('marks of the account that arrive after the lesson was drawn show on its buttons', async ({ page }) => {
  await setUp(page, 'account');
  let arrive;
  const held = new Promise((resolve) => { arrive = resolve; });
  await page.route('**/rest/v1/learning_progress*', async (route) => { await held; await route.fallback(); });
  await page.route('**/rest/v1/rpc/merge_study_state', (route) => route.fulfill({
    json: { doc: { bookmarks: { t: 1_700_000_000_000, s: { k1d1: { t: 1_700_000_000_000, v: 1 } } } }, now: new Date().toISOString() },
  }));
  await page.goto('/#/lesson/k1d1');
  const top = page.locator('[data-action="toggle-complete"]');
  await expect(top).toHaveText('Đánh dấu đã học');
  arrive();
  await expect(top).toHaveText('✓ Đã học');
  await expect(top).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-lesson-finish]')).toHaveClass(/is-done/);
  await expect(page.getByRole('button', { name: 'Bỏ lưu bài học' })).toHaveText('★');
});

test('a lesson marked in another tab stays marked when this tab presses "Đánh dấu đã học"', async ({ page }) => {
  await setUp(page, 'account');
  await page.goto('/#/lesson/k1d2');
  const top = page.locator('[data-action="toggle-complete"]');
  await expect(top).toHaveText('Đánh dấu đã học');
  await expect.poll(() => page.evaluate(() => localStorage.getItem('n2_progress_v2') || '')).toContain('k1d1');
  await page.evaluate(() => localStorage.setItem('n2_progress_v2', JSON.stringify({ ...JSON.parse(localStorage.getItem('n2_progress_v2')), k1d2: true })));
  await top.click();
  await expect(top).toHaveText('✓ Đã học');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('n2_progress_v2')).k1d2)).toBe(true);
});
