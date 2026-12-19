// v54 review: "Học tiếp" never offers a lesson the learner already finished, and the
// listening practice journey's rough edges found on a phone.
// Signed-in screens use the isolated Supabase fixture of the a11y sweep (k1d1 and g1d1 done).
import { test, expect } from '@playwright/test';
import { setUp } from './support/fixture-account.mjs';

test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });

async function leaveLessonAt(page, lessonId) {
  await page.goto(`/#/lesson/${lessonId}`);
  await expect(page.locator('#lesson-practice')).toBeAttached();
  await page.locator('#lesson-practice').scrollIntoViewIfNeeded();
  await page.mouse.wheel(0, 200);
  await page.waitForTimeout(1800);
  await page.goto('/#/');
}

test('Học tiếp: a finished lesson gives way to the next one of the skill', async ({ page }) => {
  await setUp(page, 'account');
  // g1d1 is done on this account.
  await leaveLessonAt(page, 'g1d1');
  const card = page.locator('.resume-card');
  await expect(card).toBeVisible();
  await expect(card).toContainText('Bài tiếp theo');
  await expect(card).not.toContainText('dừng ở');
  await card.getByRole('button', { name: /Học bài này/ }).click();
  await expect(page).toHaveURL(/#\/lesson\/g1d2$/);

  // A lesson not done yet is still offered where the learner stopped.
  await leaveLessonAt(page, 'g1d2');
  await expect(card).toContainText('Học tiếp');
  await expect(card).toContainText('dừng ở');
});
