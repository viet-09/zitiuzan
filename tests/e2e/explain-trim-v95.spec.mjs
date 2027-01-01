import { test, expect } from './support/test.mjs';
import { setUp } from './support/fixture-account.mjs';

test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });

async function stubProxy(page) {
  const calls = [];
  await page.route('**/functions/v1/gemini-proxy', async (route) => {
    const body = route.request().postDataJSON() || {};
    calls.push(body);
    if (body.mode === 'status') return route.fulfill({ json: { protocol: 2, budget: { used: 0, limit: 240, remaining: 240 } } });
    return route.fulfill({ json: { protocol: 2, text: [
      '1. Vì sao đáp án đúng: căn cứ cũ.',
      '2. Lựa chọn của tôi: nhận xét cũ.',
      '3. Các đáp án còn lại: ように dùng khi mục đích không kiểm soát trực tiếp.',
      '4. Cách nhận ra lần sau: chủ thể chủ động đạt mục đích thì chọn ために.',
      'Ví dụ: 日本へ行くために勉強する。',
      'Dịch: Tôi học để đi Nhật.',
    ].join('\n'), budget: { used: 1, limit: 240, remaining: 239 } } });
  });
  return calls;
}

for (const viewport of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
  test(`v95 trimmed explanations at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await setUp(page, 'account');
    const calls = await stubProxy(page);
    await page.goto('/#/lesson/k1d1');
    const first = page.locator('.lesson-page .quiz-question').first();
    await expect(first).toBeVisible();
    const wrongIndex = await first.evaluate((el) => (Number(el.dataset.correctIdx) === 0 ? 1 : 0));
    await first.locator('.quiz-option').nth(wrongIndex).click();
    // v96 feedback #5: a wrong simple question is no longer left with only
    // the printed answer — a ready explanation or the tutor brief shows.
    await expect(first.locator('[data-answer-explanation]')).toHaveCount(1);
    await expect(first).not.toContainText('Chưa có giải thích sẵn');

    await page.evaluate(async () => {
      const { renderAnswerExplanation, hydrateAnswerExplanations } = await import('/js/answer-explanation.js');
      const host = document.createElement('section');
      host.id = 'v95-missing-explanation';
      host.innerHTML = renderAnswerExplanation({
        isCorrect: false, categoryId: 'grammar', lessonId: 'g1d1', questionId: 'g1d1:q999',
        prompt: '日本へ行く（　）勉強する。', options: ['ために', 'ように', 'ことに', 'ものに'],
        correctAnswer: 'ために', chosenAnswer: 'ように',
        evidence: { kind: 'locator', text: '日本へ行くために勉強する。' },
      });
      document.body.append(host);
      host.scrollIntoView();
      hydrateAnswerExplanations(host);
    });
    const missing = page.locator('#v95-missing-explanation');
    await missing.getByRole('button', { name: /Hỏi gia sư/ }).click();
    await expect(missing).toContainText('1. Các đáp án còn lại');
    await expect(missing).toContainText('2. Cách nhận ra lần sau');
    await expect(missing).toContainText('Ví dụ:');
    await expect(missing).not.toContainText('Chưa có giải thích sẵn');
    await expect(missing).not.toContainText('Nguồn trong bài để đối chiếu');
    await expect(missing).not.toContainText('Vì sao đáp án đúng');
    await expect(missing).not.toContainText('3. Các đáp án còn lại');
    await expect(missing).not.toContainText('Lựa chọn của tôi');
    const autos = calls.filter((call) => call.mode === 'tutor.explain');
    expect(autos.length).toBeGreaterThan(0);
    for (const auto of autos) expect(auto.context.focus.explainFormat).toBe('distractors');
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });
}
