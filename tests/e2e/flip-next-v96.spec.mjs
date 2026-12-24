// Feedback #6 (v96): the memory card flips with motion instead of just
// appearing, and the next button runs wide so it is easy to tap.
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

for (const viewport of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
  test(`v96 card flips with motion and next runs wide at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.addInitScript((row) => {
      if (!localStorage.getItem('n2_reviews_v1')) localStorage.setItem('n2_reviews_v1', JSON.stringify([row]));
    }, { key: 'g1d1:f:grammar:x1', lessonId: 'g1d1', categoryId: 'grammar', source: 'flashcard', prompt: grammar.g1d1.patterns[0].form, correctAnswer: 'nếu có thể', ...wrong });
    await page.goto('/#/mistakes/drill');
    await dismissGate(page);
    const card = page.locator('[data-nb-flip]');
    await expect(card).toBeVisible();
    await card.click();
    const revealed = page.locator('[data-nb-flip][aria-pressed="true"]');
    await expect(revealed).toBeVisible();
    await expect(page.locator('.recall-answer')).toContainText('nếu có thể');
    const animation = await revealed.evaluate((el) => getComputedStyle(el).animationName);
    expect(animation).toContain('flip');
    await page.keyboard.press('2');
    const next = page.locator('[data-nb-next]');
    await expect(next).toBeVisible();
    const box = await next.boundingBox();
    const parentWidth = await next.evaluate((el) => el.parentElement.clientWidth);
    expect(box.height).toBeGreaterThanOrEqual(52);
    expect(Math.abs(box.width - parentWidth)).toBeLessThanOrEqual(2);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });
}

test('v96 flip motion is off under reduced motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript((row) => {
    if (!localStorage.getItem('n2_reviews_v1')) localStorage.setItem('n2_reviews_v1', JSON.stringify([row]));
  }, { key: 'g1d1:f:grammar:x1', lessonId: 'g1d1', categoryId: 'grammar', source: 'flashcard', prompt: grammar.g1d1.patterns[0].form, correctAnswer: 'nếu có thể', ...wrong });
  await page.goto('/#/mistakes/drill');
  await dismissGate(page);
  await page.locator('[data-nb-flip]').click();
  const revealed = page.locator('[data-nb-flip][aria-pressed="true"]');
  await expect(revealed).toBeVisible();
  const animation = await revealed.evaluate((el) => getComputedStyle(el).animationName);
  expect(animation).toBe('none');
});
