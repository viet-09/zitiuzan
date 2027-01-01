// v109: derived near-miss hint, kanji-drill example sentence in feedback only,
// and the manual ask button for an old AI-practice question without a stored
// explanation. Spec: docs/V109_SPEC.md.
import { test, expect } from './support/test.mjs';
import { setUp } from './support/fixture-account.mjs';

test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });

for (const viewport of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
  test(`v109 derived near-miss + manual ask at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await setUp(page, 'account');
    await page.goto('/#/lesson/k1d1');
    await page.evaluate(async () => {
      const { renderAnswerExplanation, hydrateAnswerExplanations } = await import('/js/answer-explanation.js');
      const host = document.createElement('section');
      host.id = 'v109-host';
      host.innerHTML = renderAnswerExplanation({
        isCorrect: false, categoryId: 'kanji', lessonId: 'k1d3', questionId: 'k1d3:q998',
        prompt: '店を（　）する。', options: ['閉店', '閉会'],
        correctAnswer: '閉店', chosenAnswer: '閉会',
        explanation: '閉店 là đóng cửa hàng.',
      }) + renderAnswerExplanation({
        isCorrect: false, questionId: 'ai:old', prompt: '彼は疲れ（　）だ。',
        options: ['ぎみ', 'がち', 'っぽい', 'げ'],
        correctAnswer: 'ぎみ', chosenAnswer: 'がち', explanation: '', source: 'ai', manualAi: true,
      });
      document.body.append(host);
      host.scrollIntoView();
      hydrateAnswerExplanations(host);
    });
    const host = page.locator('#v109-host');
    const hint = host.locator('[data-near-miss-hint][data-state="ready"]');
    await expect(hint).toHaveCount(1);
    await expect(hint).toContainText('閉会');
    await expect(hint).toContainText('閉店');
    // The old AI question asks only by button: nothing is loading on its own.
    await expect(host.locator('[data-answer-explanation-ask]')).toHaveCount(1);
    await expect(host.locator('[data-answer-explanation-ai][data-state="loading"]')).toHaveCount(0);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });
}

test('v109 kanji drill shows the example sentence only after answering', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await setUp(page, 'account');
  await page.goto('/#/kanji/meaning');
  const option = page.locator('[data-kq-option]').first();
  await expect(option).toBeVisible();
  await expect(page.locator('[data-kq-feedback]')).toHaveCount(0);
  // Answer rounds until a word with a reused example comes up (most do not
  // yet); the example must never appear before the answer of its round.
  let sawExample = false;
  for (let round = 0; round < 10 && !sawExample; round += 1) {
    await expect(page.locator('.vq-example')).toHaveCount(0);
    await page.locator('[data-kq-option]').first().click();
    const feedback = page.locator('[data-kq-feedback]');
    await expect(feedback).toBeVisible();
    sawExample = await feedback.locator('.vq-example').count() > 0;
    if (!sawExample) await page.locator('[data-kq-next]').click();
  }
  expect(sawExample).toBe(true);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
