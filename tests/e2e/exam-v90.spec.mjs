// v90: the exam room keeps its word when the learner leaves it, taps twice on a slow network,
// or hands in with a mark left in another part.
import { test, expect } from './support/test.mjs';
import { setUp } from './support/fixture-account.mjs';
import { EXAM_SITTING, SITTING, SUPABASE, handIn, routeExam, startSitting } from './support/exam-fixture.mjs';

test.use({ serviceWorkers: 'block' });

const go = (page, hash) => page.evaluate((to) => { location.hash = to; }, hash);
const snapshot = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('n2_exam_session_v1') || 'null'));
const answer = (page, key, idx = 0) => page.locator(`.quiz-question[data-key="${key}"] [data-action="quiz-option"][data-idx="${idx}"]`).click();
const pick = (page, sitting) => page.locator(`[data-action="pick-exam"][data-sitting="${sitting}"]`);

/** exam-fetch hands out the papers only when told to; the list comes at once. */
async function holdPapers(page) {
  const waiting = [];
  await page.route(`${SUPABASE}/functions/v1/exam-fetch`, async (route) => {
    const body = route.request().postDataJSON() || {};
    if (!body.sitting) return route.fallback();
    return waiting.push(() => route.fulfill({ json: { ...SITTING, sitting: body.sitting } }));
  });
  return waiting;
}

test('a practice clock stops when the learner opens another page of the app', async ({ page }) => {
  await page.clock.install();
  await setUp(page, 'account');
  await routeExam(page);
  await page.goto('/#/exam');
  await startSitting(page, 'practice');
  await answer(page, 'vocab_grammar:問題1:1'); // nothing is kept of a sheet with no answer
  await page.clock.runFor(5_000);
  await go(page, '#/stats');
  await expect(page.locator('.exam-timer-bar')).toHaveCount(0);
  expect((await snapshot(page)).phaseRemaining[0]).toBeGreaterThan(104 * 60_000);
  await page.clock.fastForward('30:00');
  await go(page, '#/exam');
  await expect(page.locator('#exam-paused-title')).toBeVisible();
  await page.locator('.exam-paused [data-action="exam-resume-sitting"]').click();
  await expect(page.locator('[data-timer]')).toHaveText(/^104:/);
});

test('a paper slow to come: a second tap changes nothing, and leaving starts nothing', async ({ page }) => {
  await setUp(page, 'account');
  await routeExam(page);
  const papers = await holdPapers(page);
  await page.goto('/#/exam');
  await pick(page, EXAM_SITTING).click();
  await expect(page.getByRole('status').filter({ hasText: `Đang mở đề N2 ${EXAM_SITTING}` })).toHaveCount(1);
  await expect(pick(page, EXAM_SITTING)).toContainText('Đang mở…');
  await expect(pick(page, EXAM_SITTING)).toBeFocused();
  await pick(page, EXAM_SITTING).click();
  await pick(page, '2012-12').click();
  expect(papers).toHaveLength(1);

  // Left before it came: no clock starts behind the learner's back, and coming back can pick again.
  await go(page, '#/stats');
  await expect(page.locator('.exam-page')).toHaveCount(0);
  papers[0]();
  await page.waitForTimeout(300);
  await go(page, '#/exam');
  await expect(pick(page, EXAM_SITTING)).toContainText(EXAM_SITTING);
  await pick(page, '2012-12').click();
  await expect.poll(() => papers.length).toBe(2);
  papers[1]();
  await expect(page.locator('[data-route-heading]')).toHaveText('Đang thi N2 2012-12');
});

test('handing in a practice sitting warns of a mark left in the other part', async ({ page }) => {
  await setUp(page, 'account');
  await routeExam(page);
  await page.goto('/#/exam');
  await startSitting(page, 'practice');
  await page.locator('[data-action="exam-flag"]').first().click();
  for (const section of SITTING.sections) {
    if (section.id === 'reading') await page.locator('[data-action="exam-section-tab"][data-id="reading"]').click();
    // Moving on closes nothing in practice, so it asks nothing.
    if (section.id === 'listening') await page.locator('footer [data-action="exam-advance"]').click();
    for (const part of section.parts) for (const q of part.questions) {
      await answer(page, `${section.id}:${part.part}:${q.number}`);
    }
  }
  const submit = page.locator('footer [data-action="exam-advance"]');
  await submit.click();
  await expect(submit).toContainText('Còn 0 câu chưa làm · 1 câu đã đánh dấu · bấm lần nữa để nộp bài');
  await submit.click();
  await expect(page.locator('.exam-results')).toBeVisible();
  // The marked question was right, and says so.
  await page.locator('[data-result-filter="flagged"]').click();
  await expect(page.locator('.exam-review-item')).toHaveCount(1);
  await expect(page.locator('.exam-review-item')).toContainText('Bạn trả lời đúng');
  await expect(page.locator('.exam-review-item .is-incorrect')).toHaveCount(0);
});

test('a real sitting remembers how far the recording had played when the page is left', async ({ page }) => {
  await setUp(page, 'account');
  await routeExam(page);
  await page.goto('/#/exam');
  await startSitting(page, 'real');
  await answer(page, 'vocab_grammar:問題1:1');
  const advance = page.locator('footer [data-action="exam-advance"]');
  await advance.click();
  await advance.click();
  await expect(page.locator('.exam-timer-phase')).toContainText('聴解');
  const before = await snapshot(page);
  await page.evaluate(() => {
    const el = document.querySelector('audio[data-exam-audio]');
    Object.defineProperty(el, 'currentTime', { configurable: true, get: () => 600, set: () => {} });
    el.dispatchEvent(new Event('timeupdate'));
  });
  await go(page, '#/stats');
  await page.getByRole('button', { name: 'Rời bài thi' }).click();
  await expect(page.locator('.exam-timer-bar')).toHaveCount(0);
  expect(before.audioTime || 0).toBeLessThan(600);
  expect((await snapshot(page)).audioTime).toBeGreaterThanOrEqual(600);
  await go(page, '#/exam');
  await handIn(page);
});
