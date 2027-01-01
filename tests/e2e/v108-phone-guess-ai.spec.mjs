// v108 (prep): E phone/Today + sticky next bar + skip link, F guess toggle,
// G no AI until the learner asks.
import { test, expect } from './support/test.mjs';
import { setUp } from './support/fixture-account.mjs';

test.use({ serviceWorkers: 'block' });

const seedFinishedSession = (page) => page.addInitScript(() => {
  const now = new Date();
  const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  localStorage.setItem('n2_study_session_v1', JSON.stringify({
    day, minutes: 30, stepIndex: 1, itemIndex: 0,
    startedAt: now.toISOString(), finishedAt: now.toISOString(),
    results: { answered: 8, correct: 6, cards: 0, remembered: 0, mistakes: [], lessons: ['g1d1'], answers: [] },
    steps: [{ kind: 'summary', title: 'Tổng kết', minutes: 2 }],
  }));
});

for (const colorScheme of ['light', 'dark']) {
  test(`v108 E: start button visible at 360x740 without scrolling (${colorScheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await page.setViewportSize({ width: 360, height: 740 });
    await setUp(page, 'account');
    await page.goto('/#/');
    const button = page.locator('[data-session-begin], .session-cta-actions .complete-modal-btn').first();
    await expect(button).toBeVisible();
    // The Today card can re-render once data lands; poll so a replaced node
    // does not read as a null box (assertion itself is unchanged).
    let box = null;
    await expect.poll(async () => { box = await button.boundingBox(); return box !== null; }).toBe(true);
    let nav = null;
    await expect.poll(async () => { nav = await page.locator('.bottom-nav').boundingBox(); return nav !== null; }).toBe(true);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(nav.y + 1);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });
}

for (const viewport of [{ width: 390, height: 844 }, { width: 768, height: 1024 }, { width: 1440, height: 900 }]) {
  test(`v108 E: Today has no horizontal overflow at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await setUp(page, 'account');
    await page.goto('/#/');
    await expect(page.locator('.session-cta-actions .complete-modal-btn').first()).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });
}

test('v108 E: finished today says so instead of repeating ready', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await setUp(page, 'account');
  await seedFinishedSession(page);
  await page.goto('/#/');
  await expect(page.getByRole('heading', { name: 'Đã xong phiên hôm nay' })).toBeVisible();
  await expect(page.locator('[data-finished-today]')).toContainText('đúng 6/8');
  await expect(page.locator('.session-cta')).not.toContainText('Sẵn sàng cho hôm nay');
});

test('v108 E: skip link is first for keyboard and focuses main without changing route', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await setUp(page, 'account');
  await page.goto('/#/review');
  await expect(page.locator('#app h1')).toBeVisible();
  const skip = page.locator('.skip-link');
  // First focusable element in the document, so the first Tab reaches it.
  expect(await page.evaluate(() => document.querySelector('a[href], button:not([disabled]), input, select, textarea, [tabindex]:not([tabindex="-1"])')?.className)).toContain('skip-link');
  await skip.focus();
  await expect(skip).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page.locator('#app')).toBeFocused();
  expect(page.url()).toContain('#/review');
});

test('v108 E+F+G: session question — guess toggle, sticky next, ask-tutor only on tap', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await setUp(page, 'account');
  const aiCalls = [];
  await page.route('**/functions/v1/gemini-proxy', async (route) => {
    const body = route.request().postDataJSON() || {};
    aiCalls.push(body);
    if (body.mode === 'status') return route.fulfill({ json: { protocol: 2, budget: { used: 0, limit: 240, remaining: 240 } } });
    return route.fulfill({ json: { protocol: 2, text: '1. Các đáp án còn lại: vì…\n2. Cách nhận ra lần sau: chú ý…', budget: { used: 1, limit: 240, remaining: 239 } } });
  });
  await page.addInitScript(() => {
    const now = new Date();
    const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    // The session item is a real due record (wrong yesterday), as in production.
    localStorage.setItem('n2_reviews_v1', JSON.stringify([{
      key: 'g9d9:q1', lessonId: 'g9d9', categoryId: 'grammar', source: 'lesson-book',
      prompt: '日本へ行く（　）勉強する。', options: ['ために', 'ように', 'ことに', 'ものに'],
      correctIndex: 0, correctAnswer: 'ために', selectedAnswer: 'ように',
      attempts: 1, correctAttempts: 0, lapses: 1, intervalDays: 0, lastResult: 'wrong',
      lastReviewedAt: new Date(now.getTime() - 86_400_000).toISOString(), dueAt: now.toISOString(),
      fsrs: { s: 0.4026, d: 7.1949, reps: 1, lapses: 0, run: 0, state: 'learning', at: new Date(now.getTime() - 86_400_000).toISOString() },
    }]));
    localStorage.setItem('n2_study_session_v1', JSON.stringify({
      day, minutes: 15, stepIndex: 0, itemIndex: 0, selected: -1, startedAt: now.toISOString(),
      results: { answered: 0, correct: 0, cards: 0, remembered: 0, mistakes: [], lessons: [], answers: [] },
      steps: [
        { kind: 'questions', phase: 'review', title: 'Ôn tập thông minh', minutes: 5, items: [
          { reviewKey: 'g9d9:q1', lessonId: 'g9d9', categoryId: 'grammar', prompt: '日本へ行く（　）勉強する。'.repeat(6),
            options: ['ために', 'ように', 'ことに', 'ものに'], correctIndex: 0, correctAnswer: 'ために' },
        ] },
        { kind: 'summary', title: 'Tổng kết', minutes: 2 },
      ],
    }));
  });
  await page.goto('/#/session');
  const guess = page.locator('[data-session-guess]');
  await expect(guess).toBeVisible();
  await expect(guess).toHaveAttribute('aria-pressed', 'false');
  expect((await guess.boundingBox()).height).toBeGreaterThanOrEqual(44);
  await guess.click();
  await expect(guess).toHaveAttribute('aria-pressed', 'true');
  await page.locator('[data-session-option="0"]').click();
  await expect(page.locator('.quiz-verdict')).toContainText('chưa chắc');
  // Recorded as guessed, filed in the notebook, due in 1 day (Hard), not 3.
  const record = await page.evaluate(() => JSON.parse(localStorage.getItem('n2_reviews_v1')).find((r) => r.key === 'g9d9:q1'));
  expect(record.guessed).toBe(true);
  expect(record.intervalDays).toBe(1);
  expect(record.lastResult).toBe('correct');
  const notebook = await page.evaluate(() => JSON.parse(localStorage.getItem('n2_mistake_notebook_v1') || '{"items":{}}'));
  expect(notebook.items['g9d9:q1']?.s).toBe(0);
  // No AI call yet; the ask button is there instead.
  expect(aiCalls.filter((call) => call.mode === 'tutor.explain')).toHaveLength(0);
  const ask = page.locator('[data-answer-explanation-ask]');
  await expect(ask).toBeVisible();
  // Sticky next bar sits above the tab bar.
  const next = page.locator('[data-session-next]');
  await expect(next).toBeVisible();
  const nextBox = await next.boundingBox();
  const navBox = await page.locator('.bottom-nav').boundingBox();
  expect(nextBox.y + nextBox.height).toBeLessThanOrEqual(navBox.y + 1);
  expect(await next.evaluate((el) => getComputedStyle(el).position)).toBe('sticky');
  // Scrolling to the end, the explanation's last line clears the sticky bar.
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  const explainBox = await page.locator('.quiz-explain').boundingBox();
  const nextBox2 = await next.boundingBox();
  expect(explainBox.y + explainBox.height).toBeLessThanOrEqual(nextBox2.y + 1);
  // Only now, on tap, does the AI run.
  await ask.click();
  await expect(page.locator('.answer-explanation__ai-body')).toContainText('Các đáp án còn lại');
  expect(aiCalls.filter((call) => call.mode === 'tutor.explain')).toHaveLength(1);
});

test('v108 G: opening the tutor tab sends nothing until the learner asks', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await setUp(page, 'account');
  const aiCalls = [];
  await page.route('**/functions/v1/gemini-proxy', async (route) => {
    const body = route.request().postDataJSON() || {};
    aiCalls.push(body);
    if (body.mode === 'status') return route.fulfill({ json: { protocol: 2, budget: { used: 0, limit: 240, remaining: 240 } } });
    return route.fulfill({ json: { protocol: 2, text: 'Hôm nay học ngữ pháp nhé.', budget: { used: 1, limit: 240, remaining: 239 } } });
  });
  await page.goto('/#/tutor');
  const askFirst = page.locator('[data-tutor-ask-first]');
  await expect(askFirst).toBeVisible();
  await page.waitForTimeout(500);
  expect(aiCalls.filter((call) => call.mode && call.mode !== 'status')).toHaveLength(0);
  await askFirst.click();
  await expect(page.locator('.chat-msg.model').first()).toContainText('Hôm nay học');
  expect(aiCalls.filter((call) => call.mode === 'tutor.chat')).toHaveLength(1);
});
