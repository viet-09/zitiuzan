// v89 "Cỡ chữ" in Cài đặt: chosen once, there from the first frame, and followed by all the text.
import { test, expect } from './support/test.mjs';
import { setUp } from './support/fixture-account.mjs';
import { routeExam, startSitting } from './support/exam-fixture.mjs';
import { expectAccessible } from './support/listening.mjs';

// Motion stays on: a size that grows into place over a transition is a fault this file must see.
test.use({ serviceWorkers: 'block', viewport: { width: 360, height: 780 } });

const html = (page) => page.locator('html');

test('Cỡ chữ is kept on this device and applied before the app itself loads', async ({ page }) => {
  await setUp(page, 'account');
  await page.goto('/');
  await expect(page.locator('#learning-hub-title')).toBeVisible();
  await page.locator('#btn-settings').click();
  const dialog = page.getByRole('dialog', { name: 'Cài đặt' });
  await dialog.getByRole('radio', { name: 'Rất lớn' }).check();
  await expect(html(page)).toHaveAttribute('data-text', 'larger');
  await expect(dialog.getByRole('status').last()).toHaveText('Cỡ chữ: Rất lớn');
  await expectAccessible(page, '.app-settings');

  await page.route('**/js/app.js*', (route) => route.abort());
  await page.reload();
  await expect(html(page)).toHaveAttribute('data-text', 'larger');
  await page.unroute('**/js/app.js*');
  await page.reload();
  await page.locator('#btn-settings').click();
  await dialog.getByRole('radio', { name: 'Vừa' }).check();
  await expect(html(page)).not.toHaveAttribute('data-text');
  expect(await page.evaluate(() => localStorage.getItem('n2_text_size_v1'))).toBeNull();
});

/** Every element of the page with words of its own, and the size they are drawn in; not a sign in a round button.
 * With `choice`, that size is chosen first and read in the same turn: nothing may still be on its way. */
const textSizes = (page, choice = '') => page.evaluate((size) => {
  if (size) document.documentElement.dataset.text = size;
  return [...document.querySelectorAll('#app *')]
    .filter((el) => el.checkVisibility() && !el.closest('svg, .tts-btn, .furigana-toggle-btn, .kanji-writing-trigger, .sr-only') && [...el.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim()))
    .map((el) => [`${el.localName}.${el.className} “${el.classList.contains('exam-timer-clock') ? 'clock' : el.textContent.trim().slice(0, 24)}”`, Number.parseFloat(getComputedStyle(el).fontSize)]);
}, choice);

for (const [name, path, ready] of [
  ['Hôm nay', '/', '#learning-hub-title'], ['Giáo trình', '/#/curriculum', '.lesson-item'], ['a kanji lesson', '/#/lesson/k1d1', '.kanji-item'],
  ['a listening lesson', '/#/lesson/l2d2', '.lp'], ['Thống kê', '/#/stats', '.stats-summary'], ['a sitting', '/#/exam', '[data-action="pick-exam"]'],
]) {
  test(`all the text of ${name} follows the choice`, async ({ page }) => {
    await setUp(page, 'account');
    if (name === 'a sitting') await routeExam(page, { history: [] });
    await page.goto(path);
    await expect(page.locator(ready).first()).toBeVisible();
    if (name === 'a sitting') await startSitting(page, 'practice');
    await page.waitForLoadState('networkidle');
    const before = await textSizes(page);
    const after = await textSizes(page, 'larger');
    expect(before.length).toBeGreaterThan(10);
    expect(after.map(([label]) => label)).toEqual(before.map(([label]) => label));
    expect(before.filter(([, size], i) => after[i][1] < size * 1.1)).toEqual([]);
  });
}

test('Thống kê keeps a screen reader on its heading when another device’s days arrive', async ({ page }) => {
  await setUp(page, 'account');
  await page.goto('/#/stats');
  const heading = page.locator('#app [data-route-heading]');
  await heading.focus();
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('n2:activity-changed', { detail: { kind: 'remote' } })));
  await expect(heading).toBeFocused();
});
