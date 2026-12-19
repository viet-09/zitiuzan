// v56 review of the grammar drills on a phone: the cloze verdict carries the whole sentence
// (the question has scrolled away by then), a 並べ替え chunk is never broken mid-word, and a
// blank keeps the book's lesson-mates as its options.
import { test, expect } from './support/test.mjs';

test.use({ serviceWorkers: 'block', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

async function open(page, hash) {
  if (page.url().includes('#/')) {
    await page.evaluate((target) => { location.hash = target; }, hash);
    await page.locator('#app [data-route-heading]').first().waitFor();
    return;
  }
  await page.goto(`/${hash}`);
  await page.locator('.auth-modal').waitFor({ state: 'attached' });
  await page.evaluate(() => {
    document.querySelector('.auth-modal').remove();
    document.body.classList.remove('modal-open');
    document.querySelectorAll('[inert]').forEach((el) => { el.inert = false; el.removeAttribute('aria-hidden'); });
  });
  await page.locator('#app [data-route-heading]').first().waitFor();
}

const noOverflow = async (page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);

test('a blank answered on a phone: the verdict shows the whole sentence with the pattern marked, in view', async ({ page }) => {
  await open(page, '#/grammar/cloze/g1d1:0');
  const options = page.locator('[data-gq-option]');
  await expect(options.first()).toBeVisible();
  const texts = (await options.allTextContents()).map((text) => text.replace(/^\d/, ''));
  // げ keeps two of its lesson-mates (っぽい, 気味) instead of only がち and strangers.
  expect(texts).toEqual(expect.arrayContaining(['げ', 'っぽい', '気味']));
  await options.nth(texts.findIndex((text) => text !== 'げ')).tap();
  const sentence = page.locator('.gq-verdict .gq-verdict__sentence');
  await expect(page.locator('.gq-verdict')).toContainText('Câu đúng:');
  await expect(sentence.locator('mark')).toHaveText('げ');
  await expect(sentence).toBeInViewport();
  await noOverflow(page);
  // A right answer shows it too.
  await page.locator('[data-gq-next]').tap();
  await expect(page.locator('.gq-verdict')).toHaveCount(0);
});

test('並べ替え chunks wrap as whole buttons, never mid-word, at phone width', async ({ page }) => {
  for (const key of ['g1d1:1', 'g3d2:0', 'g5d5:2']) {
    await open(page, `#/grammar/order/${key}`);
    const chunks = page.locator('[data-gq-chunk] > [lang="ja"]');
    await expect(chunks.first()).toBeVisible();
    const lines = await chunks.evaluateAll((nodes) => nodes.map((node) => {
      const range = document.createRange();
      range.selectNodeContents(node);
      const tops = new Set([...range.getClientRects()].filter((rect) => rect.width > 0 && rect.height > 12).map((rect) => Math.round(rect.bottom / 8)));
      return { text: node.textContent, lines: tops.size };
    }));
    for (const entry of lines) expect(entry.lines, `${key}: ${entry.text}`).toBeLessThanOrEqual(1);
    await noOverflow(page);
  }
});
