// v55 review: carried-over fixes (kanji typed in a dictation, the kanji session step's
// tally across a reload, the writing pad's self-grade) and the kanji journey's rough edges.
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { buildKanjiIndex } from '../../js/kanji-study.js';
import { openLesson } from './support/listening.mjs';

test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });

const read = (path) => JSON.parse(readFileSync(path, 'utf8'));
const index = buildKanjiIndex({ lessons: read('data/lessons.json'), getContent: (id) => read('data/book/kanji.json')[id] || null });
const wordOf = (jp, lessonId = 'k1d1') => index.words.find((word) => word.jp === jp && word.lessonId === lessonId);
const dueRecord = (word) => ({
  key: word.key, lessonId: word.lessonId, categoryId: 'kanji', source: 'flashcard', prompt: word.prompt, correctAnswer: word.correctAnswer,
  attempts: 2, correctAttempts: 1, lapses: 1, lastResult: 'correct', intervalDays: 2,
  lastReviewedAt: '2026-12-10T00:00:00Z', dueAt: '2026-12-12T00:00:00Z',
});

async function dismissGate(page) {
  await page.locator('.auth-modal').waitFor({ state: 'attached' });
  await page.evaluate(() => {
    document.querySelector('.auth-modal').remove();
    document.body.classList.remove('modal-open');
    document.querySelectorAll('[inert]').forEach((el) => { el.inert = false; el.removeAttribute('aria-hidden'); });
  });
}

test('a dictation typed with the IME’s kanji is scored by its reading (the book’s furigana, loaded on the first check)', async ({ page }) => {
  const fetched = [];
  page.on('request', (request) => { if (request.url().includes('jp-readings.json')) fetched.push(request.url()); });
  const panel = await openLesson(page);
  await panel.locator('[data-lp-mode="dictation"]').click();
  await panel.locator('[data-lp-line]').selectOption({ index: 1 });
  expect(fetched).toEqual([]);
  const input = panel.locator('[data-lp-input]');
  // 子ども typed as the IME offers it: 子供.
  await input.fill('大人3人、子供ふたりお願いします。えっと、一人は65歳以上です');
  await input.press('Enter');
  await expect(panel.locator('.lp-score')).toHaveText('100%');
  expect(fetched).toHaveLength(1);
});

test('the kanji step never counts a word twice after a reload, even when its record did not land', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const words = ['禁止', '禁煙', '安静', '危険'].map((jp) => wordOf(jp));
  const seeded = words.map(dueRecord);
  await page.addInitScript((rows) => { if (!localStorage.getItem('n2_reviews_v1')) localStorage.setItem('n2_reviews_v1', JSON.stringify(rows)); }, seeded);
  await page.goto('/#/session');
  await dismissGate(page);
  await page.locator('[data-session-start]').click();
  await expect(page.getByRole('heading', { name: 'Từ Hán tự đến hạn' })).toBeVisible();
  const answer = async () => {
    await expect(page.locator('.kq-item:not(.is-answered)')).toBeVisible();
    const giveUp = page.locator('[data-kq-giveup]');
    if (await giveUp.count()) await giveUp.click();
    else await page.locator('.kq-option').first().click();
    await expect(page.locator('.kq-feedback')).toBeVisible();
  };
  await answer();
  await page.locator('[data-kq-next]').click();
  await answer();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('n2_study_session_v1')).results.answered)).toBe(2);
  // The two answers' records are lost (a full storage, a record rewritten elsewhere).
  await page.evaluate((rows) => localStorage.setItem('n2_reviews_v1', JSON.stringify(rows)), seeded);
  await page.reload();
  await dismissGate(page);
  await expect(page.getByRole('heading', { name: 'Từ Hán tự đến hạn' })).toBeVisible();
  for (let item = 0; item < 2; item += 1) {
    await answer();
    await page.locator('[data-kq-next]').click();
  }
  await expect(page.locator('.kq-step-done')).toContainText('/2 câu');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('n2_study_session_v1')).results.answered)).toBe(4);
});
