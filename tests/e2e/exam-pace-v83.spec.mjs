// v83: a real sitting measures the time of each written 問題 and the results compare it with the pace to hold.
import { test, expect } from './support/test.mjs';
import axeCore from 'axe-core';
import { setUp } from './support/fixture-account.mjs';
import { routeExam, startSitting, handIn } from './support/exam-fixture.mjs';

test.use({ serviceWorkers: 'block' });

/** Start a sitting on a clock the test turns. */
async function openSitting(page, mode) {
  const log = {};
  await setUp(page, 'account');
  await routeExam(page, { log });
  await page.clock.install();
  await page.goto('/#/exam');
  await startSitting(page, mode);
  return log;
}

const answer = (page, key, index = 0) => page.locator(`.quiz-question[data-key="${key}"] [data-action="quiz-option"]`).nth(index).click();
const tab = (page, id) => page.locator(`[data-action="exam-section-tab"][data-id="${id}"]`).click();
const seconds = (ms) => Math.round(ms / 1000);
/** The page counts at most 5 seconds a tick, so jump in steps of 5. */
async function pass(page, total) {
  for (let left = total; left > 0; left -= 5) await page.clock.fastForward(Math.min(5, left) * 1000);
}

test('a real sitting: the time before an answer goes to its 問題, and the results show the pace', async ({ page }) => {
  const log = await openSitting(page, 'real');
  await pass(page, 20);
  await answer(page, 'vocab_grammar:問題1:1');
  await pass(page, 16);
  await answer(page, 'vocab_grammar:問題1:2');
  await pass(page, 100);
  await answer(page, 'vocab_grammar:問題7:30');
  // Looking the part over again before 読解 is nobody's time.
  await pass(page, 20);
  await tab(page, 'reading');
  await pass(page, 30);
  await answer(page, 'reading:問題10:55', 1);

  await handIn(page);
  const times = log.reviews[0].section_ms;
  expect(seconds(times.m1)).toBeGreaterThanOrEqual(35);
  expect(seconds(times.m1)).toBeLessThanOrEqual(42);
  expect(seconds(times.m7)).toBeGreaterThanOrEqual(99);
  expect(seconds(times.m7)).toBeLessThanOrEqual(105);
  expect(seconds(times.m10)).toBeGreaterThanOrEqual(29);
  expect(seconds(times.m10)).toBeLessThanOrEqual(35);
  expect(times.vocab_grammar).toBeGreaterThan(times.m1 + times.m7 + 17_000);

  const table = page.locator('.exam-mondai');
  await expect(table.locator('> p')).toHaveText(/^Bạn mất thêm nhiều thời gian nhất ở 問題7: khoảng 1 phút so với nhịp nên giữ\.$/);
  const slow = table.locator('tbody tr').filter({ hasText: '文法形式' });
  await expect(slow).toContainText(/1 phút 4\d giây\/câu · nên 30 giây · chậm/);
  await expect(slow.locator('a')).toHaveAttribute('href', '#/exam/drill/grammar-form');
  await expect(table.locator('tbody tr').filter({ hasText: '漢字読み' })).toContainText(/(18|19|20|21) giây\/câu · nên 15 giây/);
  // 問題8 was left blank and 聴解 runs with the recording: no pace.
  await expect(table.locator('tbody tr').filter({ hasText: '/câu' })).toHaveCount(3);

  await page.evaluate(axeCore.source);
  const broken = await page.evaluate(async () => (await window.axe.run(document.querySelector('.exam-mondai'))).violations.map((v) => v.id));
  expect(broken).toEqual([]);
});

test('a reload keeps the time already spent on the question', async ({ page }) => {
  await openSitting(page, 'real');
  await pass(page, 10);
  await answer(page, 'vocab_grammar:問題1:1');
  await pass(page, 40);
  await page.reload();
  await expect(page.locator('.quiz-question[data-key="vocab_grammar:問題1:1"] .is-selected')).toHaveCount(1);
  await pass(page, 10);
  await answer(page, 'vocab_grammar:問題7:30');
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('n2_exam_session_v1')).sectionMs);
  expect(seconds(saved.m1)).toBeLessThanOrEqual(13);
  expect(seconds(saved.m7)).toBeGreaterThanOrEqual(45);
  expect(saved.vocab_grammar - saved.m1 - saved.m7).toBeLessThan(500);
});

test('practice keeps the section times only', async ({ page }) => {
  await openSitting(page, 'practice');
  await pass(page, 10);
  await answer(page, 'vocab_grammar:問題1:1');
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('n2_exam_session_v1')).sectionMs);
  expect(Object.keys(saved)).toEqual(['vocab_grammar']);
});
