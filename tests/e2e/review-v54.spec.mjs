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

test('a signed-in visit talks only to the backend config.json names, the page-close flush included', async ({ page, context }) => {
  const hosts = new Set();
  const keepalive = [];
  context.on('request', (request) => {
    const url = new URL(request.url());
    if (/supabase\.(co|in)$/.test(url.hostname)) hosts.add(url.hostname);
    if (url.pathname.startsWith('/rest/v1/rpc/merge_')) keepalive.push(url.hostname);
  });
  page.on('websocket', (socket) => hosts.add(new URL(socket.url()).hostname));
  await setUp(page, 'account');
  await page.goto('/#/');
  await expect(page.getByRole('heading', { name: 'Hôm nay học gì?' })).toBeVisible();
  await page.goto('/#/lesson/g1d2');
  await expect(page.locator('#lesson-content')).toBeAttached();
  await page.goto('/#/profile');
  await expect(page.locator('[data-action="sign-out"]')).toBeVisible();
  // A bookmark changed, then the tab hidden: the keepalive flush goes out at once.
  await page.evaluate(() => {
    localStorage.setItem('n2_bookmarks_v1', JSON.stringify(['g1d2']));
    window.dispatchEvent(new CustomEvent('n2:study-state-changed'));
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect.poll(() => keepalive.length).toBeGreaterThan(0);
  expect([...hosts]).toEqual(['fixture.supabase.co']);
});
