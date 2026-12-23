// Feedback #3 (v94): clicking a memory card flips it to the answer, on the
// mistake notebook (where the feedback was sent from), the study session and
// the lesson — no separate "Hiện đáp án" button, keyboard included.
import { test, expect } from './support/test.mjs';
import { readFileSync } from 'node:fs';

const grammar = JSON.parse(readFileSync('data/book/grammar.json', 'utf8'));
const wrong = { attempts: 2, correctAttempts: 1, lapses: 1, intervalDays: 0, lastResult: 'wrong', lastReviewedAt: '2026-12-10T00:00:00Z', dueAt: '2026-12-10T00:00:00Z' };

async function dismissGate(page) {
  await page.locator('.auth-modal').waitFor({ state: 'attached' });
  await page.evaluate(() => {
    document.querySelector('.auth-modal').remove();
    document.body.classList.remove('modal-open');
    document.querySelectorAll('[inert]').forEach((el) => { el.inert = false; el.removeAttribute('aria-hidden'); });
  });
}

test('v94 notebook card flips on click, flips back, and grades as before', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript((row) => {
    if (!localStorage.getItem('n2_reviews_v1')) localStorage.setItem('n2_reviews_v1', JSON.stringify([row]));
  }, { key: 'g1d1:f:grammar:x1', lessonId: 'g1d1', categoryId: 'grammar', source: 'flashcard', prompt: grammar.g1d1.patterns[0].form, correctAnswer: 'nếu có thể', ...wrong });
  await page.goto('/#/mistakes/drill');
  await dismissGate(page);
  const card = page.locator('[data-nb-flip]');
  await expect(card).toBeVisible();
  await expect(card).toHaveAttribute('aria-pressed', 'false');
  await expect(card).toContainText('Bấm vào thẻ để lật đáp án');
  await expect(page.locator('[data-nb-reveal]')).toHaveCount(0);
  await expect(page.locator('.recall-answer')).toHaveCount(0);
  // Clicking the card (not a button under it) reveals the answer and the grading buttons.
  await card.click();
  await expect(page.locator('.recall-answer')).toContainText('nếu có thể');
  await expect(page.locator('[data-nb-flip]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: 'Đã nhớ' })).toBeVisible();
  // Flipping alone records nothing.
  const before = await page.evaluate(() => JSON.parse(localStorage.getItem('n2_reviews_v1') || '[]'));
  expect(before[0].attempts).toBe(2);
  // Click again flips it back down; grading buttons go away with the answer.
  await page.locator('[data-nb-flip]').click();
  await expect(page.locator('.recall-answer')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Đã nhớ' })).toHaveCount(0);
  // Keyboard: focus the card, Space flips it up, then 2 grades it right as before.
  await page.locator('[data-nb-flip]').focus();
  await page.keyboard.press(' ');
  await expect(page.locator('.recall-answer')).toContainText('nếu có thể');
  await page.keyboard.press('2');
  await expect(page.locator('[data-nb-next]')).toBeVisible();
  // Once graded the card no longer flips.
  await expect(page.locator('[data-nb-flip]')).toHaveCount(0);
});

test('v94 session card flips on click and Enter, then grades', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => {
    const now = new Date();
    const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    localStorage.setItem('n2_study_session_v1', JSON.stringify({
      day, minutes: 15, stepIndex: 0, itemIndex: 0, startedAt: now.toISOString(),
      results: { answered: 0, correct: 0, cards: 0, remembered: 0, mistakes: [], lessons: [] },
      steps: [
        { kind: 'cards', phase: 'recall', title: 'Gợi nhớ chủ động', minutes: 1, items: [
          { reviewKey: 'g1d1:f:grammar:x1', lessonId: 'g1d1', categoryId: 'grammar', prompt: '〜ば', correctAnswer: 'nếu' },
          { reviewKey: 'g1d1:f:grammar:x2', lessonId: 'g1d1', categoryId: 'grammar', prompt: '〜たら', correctAnswer: 'nếu/khi' },
        ] },
        { kind: 'summary', title: 'Tổng kết', minutes: 1 },
      ],
    }));
  });
  await page.goto('/#/session');
  await dismissGate(page);
  const card = page.locator('[data-session-flip]');
  await expect(card).toBeVisible();
  await expect(page.locator('[data-session-reveal]')).toHaveCount(0);
  await card.click();
  await expect(page.locator('.recall-answer')).toContainText('nếu');
  await page.getByRole('button', { name: 'Đã nhớ' }).click();
  // The next card starts face down and flips with Enter while focused.
  const next = page.locator('[data-session-flip]');
  await expect(next).toHaveAttribute('aria-pressed', 'false');
  await next.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.recall-answer')).toContainText('nếu/khi');
  await page.getByRole('button', { name: 'Chưa nhớ' }).click();
  await expect(page.getByRole('heading', { name: 'Phiên học hoàn thành' })).toBeVisible();
});

test('v94 lesson recall card flips on click and flips back', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => sessionStorage.setItem('n2_preview_v1', '1'));
  await page.goto('/#/lesson/g1d1');
  const section = page.locator('[data-lesson-recall]');
  await expect(section).toBeVisible();
  const card = section.locator('[data-action="recall-flip"]');
  await card.scrollIntoViewIfNeeded();
  await expect(card).toHaveAttribute('aria-pressed', 'false');
  await expect(section.getByRole('button', { name: 'Xem đáp án' })).toHaveCount(0);
  await expect(section.locator('.recall-answer')).toHaveCount(0);
  await card.click();
  await expect(section.locator('.recall-answer')).toBeVisible();
  await expect(section.getByRole('button', { name: 'Đã nhớ' })).toBeVisible();
  await section.locator('[data-action="recall-flip"]').click();
  await expect(section.locator('.recall-answer')).toHaveCount(0);
  await section.locator('[data-action="recall-flip"]').focus();
  await page.keyboard.press('Enter');
  await expect(section.locator('.recall-answer')).toBeVisible();
  await section.getByRole('button', { name: 'Đã nhớ' }).click();
  const reviews = await page.evaluate(() => JSON.parse(localStorage.getItem('n2_reviews_v1') || '[]'));
  expect(reviews.some((row) => row.source === 'flashcard' && row.lastResult === 'correct')).toBe(true);
});
