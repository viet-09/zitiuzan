import { test, expect } from './support/test.mjs';
import { setUp } from './support/fixture-account.mjs';

test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });

for (const viewport of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
  test(`v100 near-miss hint at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await setUp(page, 'account');
    await page.goto('/#/lesson/g1d1');
    await page.evaluate(async () => {
      const { renderAnswerExplanation, hydrateAnswerExplanations } = await import('/js/answer-explanation.js');
      const host = document.createElement('section');
      host.id = 'v100-near-miss';
      host.innerHTML = renderAnswerExplanation({
        isCorrect: false, categoryId: 'grammar', lessonId: 'g1d1', questionId: 'g1d1:q998',
        prompt: '彼は来ない（　）。', options: ['わけだ', 'はずだ'],
        correctAnswer: 'わけだ', chosenAnswer: 'はずだ',
        explanation: 'わけだ là kết luận rút ra từ tình huống.',
      }) + renderAnswerExplanation({
        isCorrect: false, categoryId: 'kanji', lessonId: 'k1d1', questionId: 'k1d1:q998',
        prompt: '捨てる', options: ['すてる', 'ひろう'],
        correctAnswer: 'すてる', chosenAnswer: 'ひろう',
        explanation: '捨てる là vứt bỏ.',
      });
      document.body.append(host);
      host.scrollIntoView();
      hydrateAnswerExplanations(host);
    });
    const host = page.locator('#v100-near-miss');
    await expect(host.locator('[data-near-miss-hint][data-state="ready"]')).toHaveCount(2);
    await expect(host).toContainText('Gần đúng: bạn chọn');
    await expect(host).toContainText('はずだ');
    await expect(host).toContainText('わけだ');
    await expect(host).toContainText('拾');
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });
}
