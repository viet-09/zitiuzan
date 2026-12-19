// Logic found by the v50 review: flows that span a route change.
import { test, expect } from './support/test.mjs';
import { setUp } from './support/fixture-account.mjs';

const GRADED = {
  session_id: 'graded-1',
  score: { total: 1, max: 36, percentage: '3%', bySection: { vocab_grammar: { correct: 1, total: 12 } } },
  detailed_review: [],
};

async function startSitting(page) {
  await page.goto('/#/exam');
  await page.locator('[data-action="pick-exam"]').first().click();
  await expect(page.locator('.exam-tracker')).toBeVisible();
  await page.locator('[data-action="quiz-option"]').first().click();
  // Language part → listening part → submit. With questions left open, the first press asks again (v51).
  await page.locator('footer [data-action="exam-advance"]').click();
  await expect(page.locator('footer [data-action="exam-advance"]')).toContainText('bấm lần nữa');
  await page.locator('footer [data-action="exam-advance"]').click();
  await expect(page.locator('footer [data-action="exam-advance"]')).toContainText('Nộp bài');
}

/** Hand in the listening part: confirm the unanswered questions, then submit. */
async function submitListening(page) {
  await page.locator('footer [data-action="exam-advance"]').click();
  await expect(page.locator('footer [data-action="exam-advance"]')).toContainText('bấm lần nữa để nộp bài');
  await page.locator('footer [data-action="exam-advance"]').click();
}

test('a mock exam graded while the learner was on another page shows its score on return', async ({ page }) => {
  await setUp(page, 'account');
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  await page.route('**/functions/v1/exam-review', async (route) => {
    await held;
    await route.fulfill({ json: GRADED });
  });
  await startSitting(page);
  await submitListening(page);
  await expect(page.locator('footer [data-action="exam-advance"]')).toContainText('Đang chấm bài');

  // Leave and come back while it is still being graded; the answer arrives after.
  await page.evaluate(() => { location.hash = '#/'; });
  await expect(page.locator('.exam-page')).toHaveCount(0);
  await page.evaluate(() => { location.hash = '#/exam'; });
  await expect(page.locator('.exam-page')).toHaveCount(1);
  release();
  await expect(page.getByRole('heading', { name: /Kết quả: 1\/36/ })).toBeVisible();
  await expect(page.locator('footer [data-action="exam-advance"]')).toHaveCount(0);
  // Graded and recorded: nothing is left to resume or submit.
  expect(await page.evaluate(() => localStorage.getItem('n2_exam_session_v1'))).toBeNull();
});

test('a submission that failed while the learner was away can be retried on return', async ({ page }) => {
  await setUp(page, 'account');
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  let attempts = 0;
  await page.route('**/functions/v1/exam-review', async (route) => {
    attempts += 1;
    if (attempts === 1) {
      await held;
      return route.fulfill({ status: 503, json: { error: 'Máy chủ bận.' } });
    }
    return route.fulfill({ json: GRADED });
  });
  await startSitting(page);
  await submitListening(page);
  await expect(page.locator('footer [data-action="exam-advance"]')).toContainText('Đang chấm bài');

  // Leave and come back while it is still being graded; the answer arrives after.
  await page.evaluate(() => { location.hash = '#/'; });
  await expect(page.locator('.exam-page')).toHaveCount(0);
  await page.evaluate(() => { location.hash = '#/exam'; });
  await expect(page.locator('.exam-page')).toHaveCount(1);
  release();
  // Not stuck on "Đang chấm bài…": the learner can send it again.
  const retry = page.locator('footer [data-action="exam-advance"], [data-action="exam-submit-saved"]').first();
  await expect(retry).toBeEnabled();
  await retry.click();
  await expect(page.getByRole('heading', { name: /Kết quả: 1\/36/ })).toBeVisible();
  expect(attempts).toBe(2);
});
