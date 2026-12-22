import { test, expect } from './support/test.mjs';
import { setUp } from './support/fixture-account.mjs';

test.use({ serviceWorkers: 'block' });
const row = {
  key: 'g3d2:q0', lessonId: 'g3d2', categoryId: 'grammar', source: 'lesson-book',
  prompt: '雪が降っている。寒い（　）。', options: ['わけだ', 'はずだ', 'ものだ', 'ことだ'],
  correctIndex: 0, correctAnswer: 'わけだ', selectedAnswer: 'はずだ',
  attempts: 6, correctAttempts: 2, lapses: 4, intervalDays: 3, lastResult: 'wrong',
  lastReviewedAt: new Date(Date.now() - 86_400_000).toISOString(),
  dueAt: new Date(Date.now() + 3 * 86_400_000).toISOString(),
};

for (const viewport of [{ width: 360, height: 640 }, { width: 390, height: 844 }, { width: 768, height: 1024 }, { width: 1440, height: 900 }]) {
  test(`v71: contrast card and personal pairs at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.addInitScript((seed) => {
      if (!sessionStorage.getItem('seeded-v71')) {
        sessionStorage.setItem('seeded-v71', '1');
        localStorage.setItem('n2_reviews_v1', JSON.stringify([seed]));
        localStorage.setItem('n2_confusable_evidence_v1', JSON.stringify({
          v: 1, pairs: { 'vocab-kikai-kikai': { n: 2, lastDay: '2026-12-21' } },
        }));
      }
    }, row);
    await setUp(page, 'account');
    await page.goto('/#/mistakes');
    // Personal section: only because the seeded evidence reached the repeat threshold.
    const personal = page.locator('[data-confusable-pair="vocab-kikai-kikai"]');
    await expect(personal).toBeVisible();
    await expect(personal).toContainText('Bạn từng nhầm cặp này 2 lần trên máy này');
    await expect(page.locator('#nb-pairs-title')).toContainText('Cặp dễ nhầm của bạn');
    // Wrong answer in cram shows the curated contrast card under the verdict.
    const card = page.locator('.notebook-cram');
    await card.locator('[data-nb-cram-source]').selectOption('notebook');
    await card.locator('[data-nb-cram]').click();
    await page.locator('[data-nb-option="1"]').click();
    const contrast = page.locator('.nb-verdict [data-confusable-pair="grammar-wakeda-hazuda"]');
    await expect(contrast).toBeVisible();
    await expect(contrast).toContainText('Thảo nào');
    await expect(contrast).not.toContainText('Bạn từng nhầm');
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
    expect(overflow).toBe(false);
  });
}
