import { test, expect } from './support/test.mjs';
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
  // Route modules load on first visit; wait for the page before typing into it.
  await page.locator('#app [data-route-heading]').first().waitFor();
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
  // Both were wrong before; the notebook card counts what is still being fixed.
  await expect(page.locator('.mistake-book')).toContainText(/\d câu đang sửa/);
  await page.locator('.mistake-book').getByRole('link', { name: /Mở sổ lỗi sai/ }).click();
  await expect(page.locator('.nb-item')).toHaveCount(2);
  await page.setViewportSize({ width: 375, height: 812 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({ path: testInfo.outputPath('mistakes-375.png'), fullPage: true });
  await page.evaluate(axe.source);
  expect(await page.evaluate(async () => (await axe.run(document)).violations
    .filter((v) => ['critical', 'serious'].includes(v.impact)).map((v) => v.id))).toEqual([]);
});

test('corrected mistakes can be practised again before they are due', async ({ page }) => {
  // Right once since the mistake (interval 1 day): still in Sổ lỗi sai, which wants three in a row.
  await open(page, '#/review', { lastResult: 'correct', attempts: 2, correctAttempts: 1, intervalDays: 1, dueAt: '2099-01-01T00:00:00Z' });
  await expect(page.getByRole('heading', { name: 'Chưa có câu đến hạn ôn' })).toBeVisible();
  // v113: a learner with a schedule reads when it goes on, not how to begin.
  await expect(page.locator('[data-next-review]')).toContainText('1/1/2099');
  await expect(page.locator('[data-next-review]')).toContainText('2 mục');
  await expect(page.locator('.review-session--empty')).not.toContainText('Hãy làm phần luyện tập trong một bài học');
  await page.getByRole('link', { name: 'Luyện thêm' }).click();
  await expect(page.locator('.notebook-cram')).toBeVisible();
  await page.goBack();
  await page.getByRole('button', { name: 'Luyện đến khi thuộc · 2 câu' }).click();
  await expect(page.locator('.eyebrow').filter({ hasText: 'Hán tự · Sổ lỗi sai' })).toBeVisible();
  await expect(page.locator('[data-nb-option]').first()).toBeFocused();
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

/** Opens the daily session in `page` and starts it. */
async function startSession(page) {
  await open(page, '#/session');
  await page.locator('[data-session-start]').click();
  await expect(page.locator('[data-session-option]').first()).toBeEnabled();
}
const storedSession = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('n2_study_session_v1')));

test('a session tab left behind by another tab catches up instead of grading its old question', async ({ page, context }) => {
  await startSession(page);
  const other = await context.newPage();
  await other.goto('/#/session');
  await dismissGate(other);
  await other.locator('[data-session-option]').first().click();
  await other.locator('[data-session-next]').click();
  await expect(other.locator('[data-session-option]').first()).toBeEnabled();
  // The first tab still shows the question the other one answered.
  await page.locator('[data-session-option]').nth(1).click();
  await expect(page.locator('.study-session')).toHaveAttribute('data-pos', await other.locator('.study-session').getAttribute('data-pos'));
  expect((await storedSession(page)).results.answered).toBe(1);
});

test('a question answered on the review page since the session began is not asked again in it', async ({ page }) => {
  await startSession(page);
  const { steps } = await storedSession(page);
  const [first, second] = steps[0].items.map((item) => item.reviewKey);
  await page.evaluate((key) => {
    const reviews = JSON.parse(localStorage.getItem('n2_reviews_v1'));
    Object.assign(reviews.find((review) => review.key === key), { attempts: 2, lastReviewedAt: new Date().toISOString() });
    localStorage.setItem('n2_reviews_v1', JSON.stringify(reviews));
    location.hash = '#/review';
  }, first);
  await expect(page.locator('.study-session')).toHaveCount(0);
  await page.evaluate(() => { location.hash = '#/session'; });
  await expect(page.locator('.study-session')).toHaveAttribute('data-pos', '0:1');
  await page.locator('[data-session-option]').first().click();
  const graded = await page.evaluate(() => JSON.parse(localStorage.getItem('n2_reviews_v1')).map((review) => [review.key, review.attempts]));
  expect(Object.fromEntries(graded)).toEqual({ [first]: 2, [second]: 2 });
});

test("yesterday's session left open overnight grades nothing and offers today's", async ({ page }) => {
  await startSession(page);
  await page.evaluate(() => {
    const session = JSON.parse(localStorage.getItem('n2_study_session_v1'));
    localStorage.setItem('n2_study_session_v1', JSON.stringify({ ...session, day: '2026-01-01' }));
  });
  const before = await page.evaluate(() => localStorage.getItem('n2_reviews_v1'));
  await page.locator('[data-session-option]').first().click();
  await expect(page.locator('[data-session-start]')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('n2_reviews_v1'))).toBe(before);
});

const bookQuestions = (category) => Object.entries(JSON.parse(readFileSync(`data/book/${category}.json`, 'utf8')))
  .flatMap(([lessonId, lesson]) => (lesson.practice || lesson.questions).map((question, index) => ({ lessonId, index, question, categoryId: category })));

/** Opens #/session as a learner whose one practice-form answer was wrong and is due today. */
async function openWithForm(page, { lessonId, index, question, categoryId }, correctAnswer) {
  await page.addInitScript((record) => {
    if (!localStorage.getItem('n2_reviews_v1')) localStorage.setItem('n2_reviews_v1', JSON.stringify([record]));
  }, {
    key: `${lessonId}:q${index}`, lessonId, categoryId, source: 'lesson-book', prompt: question.prompt, options: question.options,
    correctIndex: -1, correctAnswer, selectedAnswer: '', attempts: 1, correctAttempts: 0, lapses: 1, intervalDays: 0,
    lastResult: 'wrong', lastReviewedAt: '2026-08-01T00:00:00Z', dueAt: '2026-08-01T00:00:00Z',
  });
  await page.goto('/#/session');
  await dismissGate(page);
  await page.locator('[data-session-start]').click();
}

const storedReview = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('n2_reviews_v1'))[0]);

test('the daily session asks an ordering question in its printed form and keeps the answer across a reload', async ({ page }) => {
  const item = bookQuestions('grammar').find(({ question }) => question.type === 'order' && question.answerSource === 'book-key');
  await openWithForm(page, item, item.question.answerOrder.map((k) => item.question.options[k]).join(' → '));
  await expect(page.locator('.review-question .order-chips')).toBeVisible();
  // Number keys place the chips in the order they are numbered on screen.
  for (const k of item.question.answerOrder) await page.keyboard.press(String(k + 1));
  await expect(page.locator('.review-question [data-action="quiz-check"]')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('.review-question .quiz-explain')).toContainText('Chính xác');
  await expect(page.locator('[data-session-next]')).toBeFocused();
  expect(await storedReview(page)).toMatchObject({ attempts: 2, lastResult: 'correct', source: 'lesson-book', correctIndex: -1 });
  await page.reload();
  await dismissGate(page);
  await expect(page.locator('.review-question.is-answered .quiz-explain')).toContainText('Chính xác');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('n2_study_session_v1')).results)).toMatchObject({ answered: 1, correct: 1 });
});

test('a choose-all reading question brings its conversation into the session', async ({ page }) => {
  const item = bookQuestions('reading').find(({ question }) => question.type === 'multi');
  await openWithForm(page, item, item.question.answerIndices.map((k) => item.question.options[k]).join(' / '));
  await expect(page.locator('.review-question .quiz-passage .speaker').first()).toBeVisible();
  for (const k of item.question.answerIndices) await page.keyboard.press(String(k + 1));
  await page.locator('.review-question [data-action="quiz-check"]').click();
  await expect(page.locator('.review-question .quiz-explain')).toContainText('Chính xác');
  expect(await storedReview(page)).toMatchObject({ attempts: 2, lastResult: 'correct' });
});
