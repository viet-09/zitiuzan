// v113 (B5): on a small phone the tutor's controls take one row, "Cài đặt" stays on one line, and the fox
// keeps off the sticky "Câu tiếp theo".
import { readFileSync } from 'node:fs';
import { test, expect } from './support/test.mjs';
import { setUp } from './support/fixture-account.mjs';

test.use({ serviceWorkers: 'block', viewport: { width: 360, height: 740 } });

const practice = JSON.parse(readFileSync('data/book/kanji.json', 'utf8')).k1d1.practice;
const fox = (page) => page.evaluate(() => {
  const mount = document.querySelector('.streak-pet-mount');
  return { visibility: getComputedStyle(mount).visibility, x: new DOMMatrix(getComputedStyle(mount).transform).e };
});
const noSideScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);

test('the tutor keeps its controls in one row of full-size targets', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('n2_tutor_v2', JSON.stringify([{ role: 'user', text: '「のに」とは？' }, { role: 'model', text: 'Trái với mong đợi.' }])));
  await setUp(page, 'account');
  await page.goto('/#/tutor');
  await expect(page.locator('#tutor-messages')).toBeVisible();
  const { controls, messagesAt } = await page.evaluate(() => {
    const wrap = document.querySelector('.chat-wrap').getBoundingClientRect();
    return {
      messagesAt: document.querySelector('#tutor-messages').getBoundingClientRect().top - wrap.top,
      controls: [...document.querySelectorAll('.chat-toolbar :is(a, button, select)')].map((el) => {
        const { width, height, top } = el.getBoundingClientRect();
        return { width, height, middle: Math.round(top + height / 2) };
      }),
    };
  });
  expect(messagesAt).toBeLessThanOrEqual(115);
  expect(controls).toHaveLength(4);
  for (const { width, height, middle } of controls) {
    expect(Math.min(width, height)).toBeGreaterThanOrEqual(43.5);
    expect(Math.abs(middle - controls[0].middle)).toBeLessThanOrEqual(1);
  }
  await expect(page.getByRole('button', { name: 'Cài đặt', exact: true })).toBeVisible();
  // Icon only, but the question it asks before wiping is written out.
  const clear = page.getByRole('button', { name: 'Xóa hội thoại' });
  await clear.click();
  await expect(page.locator('#tutor-clear-btn')).toHaveText('Bấm lần nữa để xóa 1 câu đã hỏi');
  expect((await page.locator('#tutor-clear-btn').boundingBox()).width).toBeGreaterThan(160);
  expect(await noSideScroll(page)).toBeLessThanOrEqual(1);
});

test('"Cài đặt" stays on one line on the speaking page', async ({ page }) => {
  await setUp(page, 'account');
  await page.goto('/#/voice');
  // Polled: the page draws its header again when a call opens or falls back to record-and-send.
  const settingsHeight = async () => (await page.locator('[data-voice-settings]').boundingBox())?.height ?? Infinity;
  await expect.poll(settingsHeight).toBeLessThanOrEqual(46);
  await page.locator('.voice-topic-btn').first().click();
  await expect(page.locator('#voice-back-btn')).toBeVisible();
  await expect.poll(settingsHeight).toBeLessThanOrEqual(46);
  expect(await noSideScroll(page)).toBeLessThanOrEqual(1);
});

test.describe('the fox', () => {
// Without motion nothing places it again later: the first dock has to be right.
test.use({ contextOptions: { reducedMotion: 'reduce' } });
test('the fox leaves the sticky next button alone, and is back at the edge afterwards', async ({ page }) => {
  await page.addInitScript((rows) => localStorage.setItem('n2_reviews_v1', JSON.stringify(rows)), practice.slice(0, 2).map((q, i) => ({
    key: `k1d1:q${i}`, lessonId: 'k1d1', categoryId: 'kanji', source: 'lesson-book', prompt: q.prompt, options: q.options,
    correctIndex: q.answerIndex, correctAnswer: q.options[q.answerIndex], selectedAnswer: q.options[(q.answerIndex + 1) % q.options.length],
    attempts: 1, correctAttempts: 0, lapses: 1, intervalDays: 0, lastResult: 'wrong', lastReviewedAt: '2026-08-01T00:00:00Z', dueAt: '2026-08-01T00:00:00Z',
  })));
  await setUp(page, 'account');
  // Loaded on a page without the fox: it must still dock by its real size (it was 7px off screen).
  await page.goto('/#/voice');
  await expect(page.locator('.voice-topic-btn').first()).toBeVisible();
  await page.evaluate(() => { location.hash = '#/review'; });
  await expect(page.locator('[data-review-option]').first()).toBeVisible();
  await expect.poll(() => fox(page)).toEqual({ visibility: 'visible', x: -42 });
  await page.locator('[data-review-option]').first().click();
  await expect(page.locator('.review-next')).toBeVisible();
  expect((await fox(page)).visibility).toBe('hidden');
  await page.evaluate(() => { location.hash = '#/'; });
  await expect(page.locator('#learning-hub-title')).toBeVisible();
  await expect.poll(() => fox(page)).toEqual({ visibility: 'visible', x: -42 });
});
});
