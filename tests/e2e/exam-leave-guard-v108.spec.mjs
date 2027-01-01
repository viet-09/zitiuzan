// v108: a real mock exam cannot be left by accident — the bottom tab, the
// browser back button and any in-app navigation ask first, saying the clock
// keeps running; cancelling stays exactly where the learner was, confirming
// leaves, and Hôm nay then carries the sitting with its remaining time (or,
// once time is up, only the way to submit). Practice still leaves freely.
import { test, expect } from './support/test.mjs';
import axeCore from 'axe-core';
import { setUp } from './support/fixture-account.mjs';
import { routeExam, startSitting } from './support/exam-fixture.mjs';

test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });

const dialog = (page) => page.getByRole('alertdialog');
const stay = (page) => page.getByRole('button', { name: 'Ở lại làm bài' });
const leave = (page) => page.getByRole('button', { name: 'Rời bài thi' });
const card = (page) => page.locator('[data-exam-today]');
const snapshot = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('n2_exam_session_v1') || 'null'));

/** Seed a saved sitting for the fixture account; `live` = this tab was taking it. */
async function seed(page, extra = {}, { live = false } = {}) {
  await page.addInitScript(({ saved, live: isLive }) => {
    if (sessionStorage.getItem('seeded-v108')) return;
    sessionStorage.setItem('seeded-v108', '1');
    const value = {
      userId: 'learner-a11y', level: 'N2', sitting: '2010-07', phaseIndex: 0,
      activeSectionId: 'vocab_grammar', answers: [['vocab_grammar:問題1:1', 0]],
      audioPartIndex: 0, ...saved,
    };
    localStorage.setItem('n2_exam_session_v1', JSON.stringify(value));
    if (isLive) sessionStorage.setItem('n2_exam_session_live_v1', 'learner-a11y|N2|2010-07');
  }, { saved: extra, live });
}

async function seriousViolations(page, selector) {
  await page.evaluate(axeCore.source);
  return page.evaluate(async (target) => (await window.axe.run(document.querySelector(target))).violations
    .filter((v) => ['critical', 'serious'].includes(v.impact))
    .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(' | ')}`), selector);
}

test('v108: the bottom tab asks first; cancelling stays put, confirming leaves to the Hôm nay card and back', async ({ page }) => {
  await setUp(page, 'account');
  await routeExam(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/exam');
  await startSitting(page, 'real');
  await page.locator('.quiz-question[data-key="vocab_grammar:問題1:1"] [data-idx="0"]').click();
  await page.locator('.quiz-question[data-key="vocab_grammar:問題1:2"] [data-idx="2"]').click();
  const deadline = (await snapshot(page)).phaseDeadline;
  expect(deadline).toBeGreaterThan(Date.now());

  // A tap on Hôm nay no longer walks out of the sitting.
  const homeTab = page.locator('.bottom-nav .nav-btn[data-route="dashboard"]');
  await homeTab.click();
  await expect(dialog(page)).toBeVisible();
  await expect(dialog(page)).toContainText('đồng hồ vẫn chạy');
  await expect(dialog(page)).toContainText(/còn \d+:\d{2}/);
  await expect(page).toHaveURL(/#\/exam$/);
  await expect(stay(page)).toBeFocused();
  expect(await seriousViolations(page, '[role="alertdialog"]')).toEqual([]);

  // Tab is trapped between the two choices.
  await page.keyboard.press('Tab');
  await expect(leave(page)).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(stay(page)).toBeFocused();

  // Cancelling: same sitting, same answers, same deadline, focus back on the tab.
  await stay(page).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(page).toHaveURL(/#\/exam$/);
  await expect(homeTab).toBeFocused();
  await expect(page.locator('.quiz-question[data-key="vocab_grammar:問題1:1"] .is-selected')).toHaveCount(1);
  await expect(page.locator('.quiz-question[data-key="vocab_grammar:問題1:2"] .is-selected')).toHaveCount(1);
  expect((await snapshot(page)).phaseDeadline).toBe(deadline);

  // Escape is cancelling too.
  await homeTab.click();
  await expect(dialog(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);
  await expect(page).toHaveURL(/#\/exam$/);

  // Confirming leaves; Hôm nay carries the sitting with its remaining time.
  await homeTab.click();
  await leave(page).click();
  await expect(page.locator('#learning-hub-title')).toBeVisible();
  await expect(card(page)).toBeVisible();
  await expect(card(page)).toContainText('Bài thi thật đang dở');
  await expect(card(page)).toContainText('N2 · 2010-07');
  await expect(card(page)).toContainText('đã trả lời 2 câu');
  await expect(card(page)).toContainText(/còn \d+:\d{2}/);
  await expect(card(page)).toContainText('đồng hồ vẫn chạy');
  expect((await snapshot(page)).phaseDeadline).toBe(deadline);

  // The card goes straight back into the sitting, answers intact.
  await card(page).getByRole('link', { name: /Tiếp tục bài thi/ }).click();
  await expect(page.locator('.exam-tracker')).toBeVisible();
  await expect(page.locator('.exam-mode-badge')).toHaveText('Thi thật');
  await expect(page.locator('.quiz-question[data-key="vocab_grammar:問題1:2"] .is-selected')).toHaveCount(1);
  expect((await snapshot(page)).phaseDeadline).toBe(deadline);
});

test('v108: the browser back button asks too, and the card resumes a sitting left in an earlier visit', async ({ page }) => {
  await setUp(page, 'account');
  await routeExam(page);
  await seed(page, { phaseDeadline: Date.now() + 40 * 60_000 });
  // Hôm nay first (the card is there before the exam route is ever opened),
  // then the card resumes straight into the sitting.
  await page.goto('/#/');
  await expect(card(page)).toBeVisible();
  await expect(card(page)).toContainText(/còn 39:\d{2}|còn 40:00/);
  await card(page).getByRole('link', { name: /Tiếp tục bài thi/ }).click();
  await expect(page.locator('.exam-tracker')).toBeVisible();
  await expect(page.locator('.quiz-question[data-key="vocab_grammar:問題1:1"] .is-selected')).toHaveCount(1);

  // Back towards Hôm nay is held by the same confirmation.
  await page.goBack();
  await expect(dialog(page)).toBeVisible();
  await expect(dialog(page)).toContainText('đồng hồ vẫn chạy');
  await stay(page).click();
  await expect(page).toHaveURL(/#\/exam$/);
  await expect(page.locator('.exam-tracker')).toBeVisible();

  // Back again, confirmed this time, really leaves.
  await page.goBack();
  await expect(dialog(page)).toBeVisible();
  await leave(page).click();
  await expect(card(page)).toBeVisible();
});

test('v108: once time is up the Hôm nay card only offers submitting, never continuing', async ({ page }) => {
  await setUp(page, 'account');
  await routeExam(page);
  await seed(page, { phaseDeadline: Date.now() - 60_000 });
  await page.goto('/#/');
  await expect(card(page)).toBeVisible();
  await expect(card(page)).toContainText('đã hết giờ');
  await expect(card(page)).toContainText('không làm tiếp được');
  await expect(card(page).getByRole('link', { name: /Tiếp tục/ })).toHaveCount(0);
  await card(page).getByRole('link', { name: /nộp bài/i }).click();
  // The exam page offers the saved sitting for submission only.
  await expect(page.locator('[data-action="exam-submit-saved"]')).toBeVisible();
  await expect(page.locator('[data-action="exam-resume"]')).toHaveCount(0);
  await expect(page.locator('.exam-tracker')).toHaveCount(0);
});

test('v108: the card turns submit-only by itself when the clock runs out on Hôm nay', async ({ page }) => {
  test.setTimeout(90_000);
  await setUp(page, 'account');
  await routeExam(page);
  // Long enough that a slow CI page load still lands on the resume card first.
  await seed(page, { phaseDeadline: Date.now() + 20_000 });
  await page.goto('/#/');
  await expect(card(page).getByRole('link', { name: /Tiếp tục bài thi/ })).toBeVisible();
  await expect(card(page)).toContainText('đã hết giờ', { timeout: 40_000 });
  await expect(card(page).getByRole('link', { name: /Tiếp tục/ })).toHaveCount(0);
  await expect(card(page).getByRole('link', { name: /nộp bài/i })).toBeVisible();
});

test('v108: practice still leaves without asking, and its clock stays stopped', async ({ page }) => {
  await setUp(page, 'account');
  await routeExam(page);
  await page.goto('/#/exam');
  await startSitting(page, 'practice');
  await page.locator('.quiz-question[data-key="vocab_grammar:問題1:1"] [data-idx="0"]').click();
  await page.locator('.bottom-nav .nav-btn[data-route="dashboard"]').click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.locator('#learning-hub-title')).toBeVisible();
  await expect(card(page)).toHaveCount(0);
  // Back in: paused, as before v108.
  await page.locator('.bottom-nav .nav-btn[data-route="exam"]').click();
  await expect(page.getByRole('heading', { name: 'Đã tạm dừng' })).toBeVisible();
  await page.locator('.exam-paused [data-action="exam-resume-sitting"]').click();
  await expect(page.locator('.quiz-question[data-key="vocab_grammar:問題1:1"] .is-selected')).toHaveCount(1);
});

test('v108: dialog and card fit 360/390/768/1440 without sideways overflow', async ({ page }) => {
  await setUp(page, 'account');
  await routeExam(page);
  await seed(page, { phaseDeadline: Date.now() + 40 * 60_000 }, { live: true });
  for (const width of [360, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 860 });
    await page.goto('/#/exam');
    await expect(page.locator('.exam-tracker')).toBeVisible();
    await page.locator('.bottom-nav .nav-btn[data-route="dashboard"]').click();
    await expect(dialog(page)).toBeVisible();
    const dialogOverflow = await page.evaluate(() => document.scrollingElement.scrollWidth - window.innerWidth);
    expect(dialogOverflow, `dialog at ${width}px`).toBeLessThanOrEqual(0);
    const targets = await dialog(page).locator('button').evaluateAll((buttons) => buttons.map((b) => b.getBoundingClientRect().height));
    expect(Math.min(...targets), `dialog targets at ${width}px`).toBeGreaterThanOrEqual(44);
    await leave(page).click();
    await expect(card(page)).toBeVisible();
    const cardOverflow = await page.evaluate(() => document.scrollingElement.scrollWidth - window.innerWidth);
    expect(cardOverflow, `card at ${width}px`).toBeLessThanOrEqual(0);
    expect(await seriousViolations(page, '[data-exam-today]')).toEqual([]);
    // Back into the sitting for the next width.
    await card(page).getByRole('link', { name: /Tiếp tục bài thi/ }).click();
    await expect(page.locator('.exam-tracker')).toBeVisible();
  }
});
