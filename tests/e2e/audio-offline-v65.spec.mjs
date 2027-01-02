import { test, expect } from './support/test.mjs';
import { setUp } from './support/fixture-account.mjs';
import { noOverflow, silentWav } from './support/listening.mjs';

test.use({ viewport: { width: 390, height: 844 } });

test('v65: listening lesson offers learner-initiated offline audio', async ({ page }) => {
  await setUp(page, 'account');
  await page.goto('/#/lesson/l1d1');
  const all = page.locator('[data-lesson-audio-all]');
  await expect(all.getByRole('button', { name: /^Tải cả bài nghe để nghe ngoại tuyến/ })).toBeVisible();
  // v113: one download button on the page; each track has its own behind one closed line.
  const each = page.getByRole('button', { name: /^Tải audio bài này để nghe ngoại tuyến/ });
  await expect(each.first()).toBeHidden();
  const summary = all.locator('summary');
  expect((await summary.boundingBox()).height).toBeGreaterThanOrEqual(43.5);
  await summary.click();
  await expect(each.first()).toBeVisible();
  expect(await each.count()).toBe(await page.locator('.lp').count());
  await expect(page.locator('.lp [data-lp-audio-cache]')).toHaveCount(0);
  // In the order the tracks come in the lesson, whichever panel was ready first.
  const names = (selector, read) => page.locator(selector).evaluateAll(read);
  const inList = await names('[data-lp-audio-cache] > span:first-child', (spans) => spans.map((span) => span.textContent.split(' · ').pop()));
  expect(inList).toEqual(await names('.lp', (panels) => panels.map((panel) => panel.getAttribute('aria-label').split(' · ').pop())));
  await noOverflow(page);
});

test('v113: after "Tải cả bài" every track says it is on the device and plays from there', async ({ page }) => {
  const wav = silentWav(2);
  await page.route('https://github.com/**', (route) => route.fulfill({ status: 200, contentType: 'audio/wav', headers: { 'access-control-allow-origin': '*' }, body: wav }));
  await setUp(page, 'account');
  await page.goto('/#/lesson/l1d1');
  const all = page.locator('[data-lesson-audio-all]');
  await all.locator('[data-lesson-audio-all-btn]').click();
  await expect(all.locator('[data-lesson-audio-all-status]')).toContainText('Đã tải cả bài nghe ngoại tuyến');
  await all.locator('summary').click();
  const states = page.locator('[data-lp-audio-status]');
  const count = await states.count();
  expect(count).toBeGreaterThan(1);
  for (let i = 0; i < count; i += 1) await expect(states.nth(i)).toContainText('Đã tải ngoại tuyến');
  await expect.poll(() => page.evaluate(() => [...document.querySelectorAll('.listening-block audio[data-lesson-audio-key]')].every((audio) => audio.src.startsWith('blob:')))).toBe(true);
});
