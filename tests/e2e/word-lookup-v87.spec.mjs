// v87: a word tapped in a line of a lesson shows what the book says about it, without asking the
// AI; the rest of the line still asks for its translation. Real app, real book data.
import { test, expect } from './support/test.mjs';
import { setUp } from './support/fixture-account.mjs';
import { expectAccessible, noOverflow, openLesson } from './support/listening.mjs';

test.use({ serviceWorkers: 'block' });

/** Opens a reading lesson about 医療ミス; `asked` collects the AI calls. */
async function openPassage(page) {
  const asked = [];
  await setUp(page, 'account');
  await page.route('**/functions/v1/gemini-proxy', (route) => {
    asked.push(route.request().postDataJSON());
    return route.fulfill({ json: { text: 'Bản dịch của AI.' } });
  });
  await page.goto('/#/lesson/r3d1');
  await page.locator('.passage-line').first().waitFor();
  const word = (base) => page.locator('.jp-text ruby').filter({ hasText: base }).first();
  return { asked, word, pop: page.locator('.lp-pop--over') };
}

test('a tapped word shows its entry in the book, is saved with its sentence, and asks no AI', async ({ page }) => {
  const { asked, word, pop } = await openPassage(page);
  await word('失').click();
  await expect(pop.locator('.lp-pop__word')).toHaveText('失う');
  await expect(pop.locator('.lp-pop__reading')).toHaveText('うしなう');
  await expect(pop).toContainText('đánh mất');
  await expect(pop).toContainText('Hán Việt: 失 Thất');
  await pop.getByRole('button', { name: 'Lưu từ này' }).click();
  await expect(pop.getByRole('button', { name: 'Đã lưu ✓' })).toBeVisible();
  const [card] = await page.evaluate(() => JSON.parse(localStorage.getItem('n2_mined_sentences_v1')).items);
  expect(card).toMatchObject({ kind: 'word', word: '失う', reading: 'うしなう', lessonId: 'r3d1', categoryId: 'reading' });
  expect(card.meaning).toContain('đánh mất');
  expect(card.text).toMatch(/^\{責任者\|せきにんしゃ\}.*\{帰\|かえ\}らない。$/);

  // Another word moves the panel; the same word closes it; a tap beside it only closes it.
  await word('避').click();
  await expect(pop).toHaveCount(1);
  await expect(pop.locator('.lp-pop__reading')).toHaveText('さける');
  await word('避').click();
  await expect(pop).toHaveCount(0);
  await word('避').click();
  await page.locator('.passage-line .jp-text').first().click({ position: { x: 30, y: 12 } });
  await expect(pop).toHaveCount(0);
  await expect(page.locator('.word-popup')).toHaveCount(0);
  expect(asked).toEqual([]);

  // A word the book does not teach says so; its sentence can still be translated.
  await word('点滴').click();
  await expect(pop).toContainText('Sách không có mục riêng cho từ này.');
  await pop.getByRole('button', { name: 'Dịch câu này (AI)' }).click();
  await expect(page.locator('.word-popup-body')).toHaveText('Bản dịch của AI.');
  expect(asked).toHaveLength(1);
  expect(asked[0].context.sentence).toBe('今回のミスは、似た名前の別人に間違った薬を点滴してしまったというものである＊。');
  // Closing the translation comes back to the panel, and Escape from there to the line.
  await page.keyboard.press('Escape');
  await expect(pop.getByRole('button', { name: 'Dịch câu này (AI)' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(pop).toHaveCount(0);
  await expect(page.locator('.jp-text:focus')).toHaveCount(1);
});

test('by keyboard: the line is read aloud as itself, and its translation lists the words the book has', async ({ page }) => {
  const { asked } = await openPassage(page);
  const line = page.getByRole('button', { name: /^今回/ });
  await expect(line).toHaveAccessibleDescription(/dịch cả câu/);
  await line.press('Enter');
  const popup = page.locator('.word-popup');
  await expect(popup.locator('.word-popup-body')).toHaveText('Bản dịch của AI.');
  await expect(popup.getByRole('heading', { name: 'Từ trong câu có trong sách' })).toBeVisible();
  await expect(popup.getByRole('listitem').filter({ hasText: '失う（うしなう）' })).toContainText('đánh mất');
  expect(asked).toHaveLength(1);
  await expectAccessible(page, '.word-popup');
});

test('two taps while the look-up is still loading open one panel', async ({ page }) => {
  let load;
  const loading = new Promise((resolve) => { load = resolve; });
  await page.route('**/js/word-lookup.js*', async (route) => { await loading; await route.continue(); });
  const { word, pop } = await openPassage(page);
  await word('失').click();
  await word('避').click();
  load();
  await expect(pop.locator('.lp-pop__word')).toHaveText('避ける');
  await expect(page.locator('.is-looked-up')).toHaveCount(1);
});

test('without the book’s word data the panel says so, and works once it loads', async ({ page }) => {
  let offline = true;
  await page.route('**/data/book/{kanji,vocabulary}.json*', (route) => (offline ? route.abort('internetdisconnected') : route.continue()));
  const { word, pop } = await openPassage(page);
  await word('失').click();
  await expect(pop).toContainText('Chưa tải được dữ liệu sách.');
  await expect(pop.locator('.lp-pop__word')).toHaveText('失');
  offline = false;
  await word('失').click();
  await word('失').click();
  await expect(pop.locator('.lp-pop__word')).toHaveText('失う');
});

test('a transcript word shows its meaning too', async ({ page }) => {
  await setUp(page, 'account');
  const panel = await openLesson(page, { preview: true });
  await panel.locator('[data-lp-mode="transcript"]').click();
  await panel.locator('.lp-word[data-lp-word="窓口"]').first().click();
  const pop = panel.locator('[data-lp-pop]');
  await expect(pop.locator('.lp-pop__meaning')).not.toHaveText(/Đang tra|Chưa tải/);
  await expect(pop.getByRole('button', { name: 'Dịch câu này (AI)' })).toBeVisible();
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true });
  test('the panel keeps clear of the bars, of its word and of the text still to read', async ({ page }) => {
    const { word, pop } = await openPassage(page);
    for (const [base, y, over] of [['簡単', 600, true], ['失', 400, true], ['病院', 200, false]]) {
      await word(base).evaluate((node, top) => scrollBy(0, node.getBoundingClientRect().top - top), y);
      await word(base).tap();
      await expect(pop.locator('.lp-pop__meaning')).not.toHaveText('Đang tra trong sách…');
      await expect.poll(() => word(base).evaluate((node) => {
        const [at, box] = [node, document.querySelector('.lp-pop--over')].map((item) => item.getBoundingClientRect());
        const [top, bottom] = ['.lesson-local-nav', '.bottom-nav'].map((bar) => document.querySelector(bar).getBoundingClientRect());
        return { inside: box.left >= 0 && box.right <= innerWidth && box.top >= top.bottom && box.bottom <= bottom.top, over: box.bottom <= at.top, clear: box.bottom <= at.top || box.top >= at.bottom };
      })).toEqual({ inside: true, over, clear: true });
      await noOverflow(page);
      await page.keyboard.press('Escape');
      await expect(pop).toHaveCount(0);
    }
    // Turning the phone moves the text: the panel goes with its word.
    await word('失').tap();
    await expect(pop.locator('.lp-pop__meaning')).toHaveText(/đánh mất/);
    await page.setViewportSize({ width: 740, height: 700 });
    await expect.poll(() => word('失').evaluate((node) => Math.round(node.getBoundingClientRect().top - document.querySelector('.lp-pop--over').getBoundingClientRect().bottom))).toBe(16);
    await expectAccessible(page, '.lp-pop--over');
  });
});
