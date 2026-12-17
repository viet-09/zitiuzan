import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import axe from 'axe-core';

test.use({ serviceWorkers: 'block' });
const practice = JSON.parse(readFileSync('data/book/kanji.json', 'utf8')).k1d1.practice;

/** Opens `route` as a learner whose first two k1d1 questions were answered wrong and are due. */
async function open(page, route, extra = {}) {
  await page.addInitScript(({ practice, extra }) => {
    if (localStorage.getItem('n2_reviews_v1')) return;
    localStorage.setItem('n2_reviews_v1', JSON.stringify(practice.slice(0, 2).map((q, i) => ({
      key: `k1d1:q${i}`, lessonId: 'k1d1', categoryId: 'kanji', source: 'lesson-book', prompt: q.prompt, options: q.options,
      correctIndex: q.answerIndex, correctAnswer: q.options[q.answerIndex], selectedAnswer: q.options[(q.answerIndex + 1) % q.options.length],
      attempts: 1, correctAttempts: 0, lapses: 1, intervalDays: 0, lastResult: 'wrong',
      lastReviewedAt: '2026-08-01T00:00:00Z', dueAt: '2026-08-01T00:00:00Z', ...extra,
    }))));
  }, { practice, extra });
  await page.goto(`/${route}`);
  await dismissGate(page);
}

async function dismissGate(page) {
  await page.locator('.auth-modal').waitFor({ state: 'attached' });
  await page.evaluate(() => {
    document.querySelector('.auth-modal').remove();
    document.querySelectorAll('[inert]').forEach((el) => { el.inert = false; el.removeAttribute('aria-hidden'); });
  });
}

test('a mini-test runs from the keyboard and ends in the mistake notebook', async ({ page }, testInfo) => {
  await open(page, '#/review');
  await expect(page.locator('.mistake-book')).toHaveCount(0);
  for (let i = 0; i < 2; i += 1) {
    await page.keyboard.press('1');
    await expect(page.locator('[data-review-next]')).toBeFocused();
    await page.keyboard.press('Enter');
  }
  await expect(page.getByRole('heading', { name: /\/2 câu đúng/ })).toBeFocused();
  await page.locator('.mistake-book summary').click();
  await expect(page.locator('.mistake-book li')).toHaveCount(2);
  await page.setViewportSize({ width: 375, height: 812 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({ path: testInfo.outputPath('mistakes-375.png'), fullPage: true });
  await page.evaluate(axe.source);
  expect(await page.evaluate(async () => (await axe.run(document)).violations
    .filter((v) => ['critical', 'serious'].includes(v.impact)).map((v) => v.id))).toEqual([]);
});

test('corrected mistakes can be practised again before they are due', async ({ page }) => {
  await open(page, '#/review', { lastResult: 'correct', attempts: 2, correctAttempts: 1, intervalDays: 60, dueAt: '2099-01-01T00:00:00Z' });
  await expect(page.getByRole('heading', { name: 'Chưa có câu đến hạn ôn' })).toBeVisible();
  await page.getByRole('button', { name: 'Luyện lại 2 câu' }).click();
  await expect(page.locator('.eyebrow').filter({ hasText: 'Hán tự · luyện lại lỗi sai' })).toBeVisible();
  await expect(page.locator('[data-review-option]').first()).toBeFocused();
});

test('reloading after an answer does not let the session count it twice', async ({ page }) => {
  await open(page, '#/session');
  await page.locator('[data-session-start]').click();
  await page.keyboard.press('1');
  await expect(page.locator('[data-session-next]')).toBeFocused();
  await page.reload();
  await dismissGate(page);
  await expect(page.locator('[data-session-next]')).toBeVisible();
  await page.keyboard.press('2');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('n2_study_session_v1')).results.answered)).toBe(1);
  await page.locator('[data-session-next]').click();
  await expect(page.locator('[data-session-option]').first()).toBeEnabled();
});
