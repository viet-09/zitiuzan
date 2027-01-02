import { test, expect } from './support/test.mjs';
import { readFileSync } from 'node:fs';
import { setUp } from './support/fixture-account.mjs';

test.use({ serviceWorkers: 'block' });
const grammar = JSON.parse(readFileSync('data/book/grammar.json', 'utf8'));
// One time for both: a millisecond apart, the store's newest-first order would swap them.
const now = Date.now();
const rows = [0, 1].map((index) => {
  const q = grammar.g1d1.practice[index];
  return {
    key: `g1d1:q${index}`, lessonId: 'g1d1', categoryId: 'grammar', source: 'lesson-book',
    prompt: q.prompt, options: q.options, correctIndex: q.answerIndex,
    correctAnswer: q.options[q.answerIndex],
    selectedAnswer: q.options[(q.answerIndex + 1) % q.options.length],
    attempts: 6, correctAttempts: 2, lapses: 4 - index, intervalDays: 3, lastResult: 'wrong',
    lastReviewedAt: new Date(now - 86_400_000).toISOString(),
    dueAt: new Date(now + 3 * 86_400_000).toISOString(),
  };
});
const learningSnapshot = (page) => page.evaluate(() => Object.fromEntries(
  ['n2_reviews_v1', 'n2_mistake_notebook_v1', 'n2_activity_log_v1'].map((k) => [k, localStorage.getItem(k)]),
));

for (const viewport of [{ width: 360, height: 640 }, { width: 390, height: 844 }, { width: 768, height: 1024 }, { width: 1440, height: 900 }]) {
  test(`v69: cram never writes SRS data at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.addInitScript((seed) => {
      if (!sessionStorage.getItem('seeded-v69')) {
        sessionStorage.setItem('seeded-v69', '1');
        localStorage.setItem('n2_reviews_v1', JSON.stringify(seed));
      }
    }, rows);
    await setUp(page, 'account');
    await page.goto('/#/mistakes/cram');
    const card = page.locator('.notebook-cram');
    await expect(card).toContainText('không đổi lịch ôn');
    // Week 1, day 1 exists in every skill: the source says whose it is.
    await expect(card.locator('option[value="lesson:g1d1"]')).toHaveText(/^Ngữ pháp · Tuần 1 · Ngày 1 · /);
    await card.locator('[data-nb-cram-source]').selectOption('notebook');
    await card.locator('[data-nb-cram-size]').selectOption('5');
    const before = await learningSnapshot(page);
    await card.locator('[data-nb-cram]').click();
    await expect(page.locator('.notebook-drill')).toContainText('Luyện thêm, không đổi lịch');
    // Answer the first item wrong (keyboard on desktop widths, tap elsewhere).
    const first = rows[0];
    const wrongIndex = (first.correctIndex + 1) % first.options.length;
    if (viewport.width >= 768) await page.keyboard.press(String(wrongIndex + 1));
    else await page.locator(`[data-nb-option="${wrongIndex}"]`).click();
    await expect(page.locator('.nb-verdict')).toContainText('Chưa đúng');
    await expect(page.locator('.nb-verdict')).toContainText('quay lại cuối phiên');
    expect(await learningSnapshot(page)).toEqual(before);
    // Exit mid-session: learning data still untouched, diagnostics counted the answer.
    await page.locator('[data-nb-exit]').click();
    await expect(page.locator('.notebook-cram')).toBeVisible();
    expect(await learningSnapshot(page)).toEqual(before);
    const diagnostics = await page.evaluate(() => JSON.parse(localStorage.getItem('n2_learning_diagnostics_v1') || '{}'));
    expect(diagnostics.cram.answered).toBeGreaterThanOrEqual(1);
    expect(diagnostics.sessions.cram.started).toBeGreaterThanOrEqual(1);
    const start = page.locator('[data-nb-cram]');
    expect((await start.boundingBox()).height).toBeGreaterThanOrEqual(44);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
    expect(overflow).toBe(false);
  });
}

test('v113: extra practice is there for a learner who has never made a mistake, and not for a newcomer', async ({ page }) => {
  const clean = rows.map((row) => ({ ...row, attempts: 2, correctAttempts: 2, lapses: 0, lastResult: 'correct', selectedAnswer: row.correctAnswer }));
  await page.addInitScript((seed) => {
    if (!localStorage.getItem('n2_reviews_v1')) localStorage.setItem('n2_reviews_v1', JSON.stringify(seed));
  }, clean);
  await setUp(page, 'account');
  await page.goto('/#/review');
  await page.getByRole('link', { name: 'Luyện thêm' }).click();
  await expect(page.getByRole('heading', { name: 'Sổ lỗi sai còn trống' })).toBeVisible();
  const before = await learningSnapshot(page);
  await page.locator('[data-nb-cram]').click();
  await expect(page.locator('.notebook-drill')).toContainText('Luyện thêm, không đổi lịch');
  await page.locator('[data-nb-option]').first().click();
  expect(await learningSnapshot(page)).toEqual(before);

  await page.evaluate(() => localStorage.setItem('n2_reviews_v1', '[]'));
  await page.goto('/#/review');
  await page.reload();
  await expect(page.locator('.review-session--empty')).toContainText('Hãy làm phần luyện tập trong một bài học');
  await expect(page.getByRole('link', { name: 'Luyện thêm' })).toHaveCount(0);
});
