// v50 fresh-eyes UX pass: the dashboard keeps one primary action, the lesson
// ends with "Kết thúc bài" and the next lesson, lesson search lives in
// Giáo trình, the masthead says when the device is offline, and the mock
// exam's answer sheet is one row on a phone.
// Signed-in screens use the isolated Supabase fixture of the a11y sweep.
import { test, expect } from './support/test.mjs';
import { setUp } from './support/fixture-account.mjs';

test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });

test.describe('dashboard', () => {
  test('one filled action; length and focus fold into the session card and keep focus', async ({ page }) => {
    await setUp(page, 'account');
    await page.goto('/');
    const hub = page.locator('#learning-hub');
    await expect(hub.getByRole('heading', { name: 'Hôm nay học gì?' })).toBeVisible();

    // Only the session's start is a filled (primary) button on the hub.
    await expect(hub.locator('.complete-modal-btn:visible')).toHaveCount(1);
    await expect(hub.locator('.complete-modal-btn')).toHaveText('Bắt đầu phiên học');
    // Nothing measured yet: no "—" score in the header, and one sentence instead of five empty bars.
    await expect(hub.locator('.readiness-score')).toHaveCount(0);
    const skills = hub.locator('.readiness-card');
    await expect(skills).toHaveClass(/is-empty/);
    await expect(skills.locator('.readiness-row')).toHaveCount(0);
    await expect(skills.getByRole('button', { name: 'Kiểm tra kiến thức' })).toBeVisible();

    // Length and focus: one summary line that opens in place.
    const settings = hub.locator('.session-settings');
    await expect(settings.locator('summary')).toContainText('Phiên 30 phút');
    await expect(hub.locator('[data-study-minutes]')).toBeHidden();
    await settings.locator('summary').click();
    await hub.locator('[data-study-minutes]').selectOption('60');
    // The repaint keeps the card open and the learner on the same control.
    await expect(hub.locator('.session-settings')).toHaveAttribute('open', '');
    await expect(hub.locator('[data-study-minutes]')).toBeFocused();
    await expect(hub.locator('.session-settings summary')).toContainText('Phiên 60 phút');
    await expect(hub.locator('.session-cta')).toContainText('Phiên học 60 phút');
  });

  test('the dashboard has one search, the masthead Tra cứu; lesson search lives in Giáo trình', async ({ page }) => {
    await setUp(page, 'account');
    await page.goto('/');
    await expect(page.getByRole('searchbox')).toHaveCount(0);
    await page.locator('#learning-hub [data-learn-search]').click();
    const dialog = page.getByRole('dialog', { name: /Tra cứu/ });
    await expect(dialog).toBeVisible();
    // The account's data arrives meanwhile: the page under the dialog is drawn again, and once
    // more when the dialog is gone.
    await page.evaluate(async () => {
      const hub = document.getElementById('learning-hub');
      hub.innerHTML = hub.innerHTML;
      await (await import('/js/study-state-sync.js')).redrawIfIdle();
    });
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(page.locator('#learning-hub [data-learn-search]')).toBeFocused();

    await page.goto('/#/curriculum');
    const search = page.getByRole('searchbox', { name: 'Tìm trong toàn bộ nội dung N2' });
    await search.fill('qxqxqzv');
    // Nothing matched: point to Tra cứu for a single word or pattern.
    await expect(page.locator('[data-learning-results]')).toContainText('Không tìm thấy bài phù hợp');
    await search.fill('ngữ pháp');
    const first = page.locator('.search-result-grid .plan-item').first();
    await expect(first).toBeVisible();
    await first.getByRole('button', { name: 'Mở' }).click();
    await expect(page).toHaveURL(/#\/lesson\//);
  });

  test('Học tiếp is a quiet strip: its button is an outline, not a second filled action', async ({ page }) => {
    await setUp(page, 'account');
    await page.goto('/#/lesson/g1d1');
    await expect(page.locator('#lesson-practice')).toBeAttached();
    await page.locator('#lesson-practice').scrollIntoViewIfNeeded();
    await page.mouse.wheel(0, 200);
    await page.waitForTimeout(1800);
    await page.goto('/#/');
    const resume = page.locator('.resume-card');
    await expect(resume).toBeVisible();
    const style = await resume.locator('.resume-card__btn').evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(style).toBe('rgba(0, 0, 0, 0)');
    // It sits above the session card, which still holds the one filled button.
    const strip = await resume.boundingBox();
    const session = await page.locator('.session-cta').boundingBox();
    expect(strip.y).toBeLessThan(session.y);
    await expect(page.locator('#learning-hub .complete-modal-btn:visible')).toHaveCount(1);
  });
});

test.describe('lesson', () => {
  test('Kết thúc bài marks the lesson learned, keeps both controls in step and offers the next lesson', async ({ page }) => {
    await setUp(page, 'account');
    await page.goto('/#/lesson/k1d2');
    await expect(page.locator('#lesson-content .content-section').first()).toBeVisible();
    const top = page.locator('[data-action="toggle-complete"]');
    await expect(top).toHaveAttribute('aria-pressed', 'false');
    await expect(top).toHaveText('Đánh dấu đã học');

    const finish = page.locator('[data-lesson-finish]');
    await expect(page.getByRole('region', { name: 'Xong bài này?' })).toBeAttached();
    await finish.scrollIntoViewIfNeeded();
    await expect(finish).toBeVisible();
    const next = finish.getByRole('button', { name: /Bài tiếp theo/ });
    await expect(next).toBeVisible();
    await finish.getByRole('button', { name: 'Đánh dấu đã học' }).click();

    await expect(page.getByRole('heading', { name: 'Đã học bài này' })).toBeVisible();
    await expect(top).toHaveAttribute('aria-pressed', 'true');
    await expect(top).toHaveText('✓ Đã học');
    await expect(next).toBeFocused();
    await next.click();
    await expect(page).toHaveURL(/#\/lesson\/k1d3$/);
    await expect(page.locator('[data-lesson-finish]')).toContainText('Xong bài này?');
  });

  test('a lesson already learned reads ✓ Đã học, and the last lesson of a skill leads back to Giáo trình', async ({ page }) => {
    await setUp(page, 'account');
    await page.goto('/#/lesson/k1d1');
    await expect(page.locator('[data-action="toggle-complete"]')).toHaveText('✓ Đã học');
    await expect(page.locator('[data-lesson-finish]')).toHaveClass(/is-done/);

    const lastKanji = await page.evaluate(async () => {
      const data = await (await fetch('data/lessons.json')).json();
      const kanji = data.categories.find((category) => category.id === 'kanji');
      return kanji.weeks.at(-1).lessons.at(-1).id;
    });
    await page.goto(`/#/lesson/${lastKanji}`);
    await expect(page.locator('[data-lesson-finish] .lesson-finish__next')).toHaveText(/về giáo trình/);
  });
});

test('the masthead says when the device is offline, and when it is back', async ({ page, context }) => {
  await setUp(page, 'account');
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Hôm nay học gì?' })).toBeVisible();
  const mark = page.locator('[data-network-status]');
  await context.setOffline(true);
  await expect(mark).toBeVisible();
  await expect(mark).toContainText('Ngoại tuyến');
  await context.setOffline(false);
  await expect(mark).toContainText('Đã có mạng');
  await expect(mark).toBeHidden({ timeout: 6_000 });
});

test('on a phone the exam answer sheet is one scrollable row above the questions', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await setUp(page, 'account');
  await page.goto('/#/exam');
  await page.locator('[data-action="pick-exam"]').first().click();
  const sheet = page.locator('.exam-tracker');
  await expect(sheet).toBeVisible();
  const box = await sheet.boundingBox();
  expect(box.height).toBeLessThan(110);
  const firstQuestion = await page.locator('.quiz-option').first().boundingBox();
  expect(firstQuestion.y).toBeLessThan(844);
});
