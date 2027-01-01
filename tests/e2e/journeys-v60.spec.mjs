// v60 review: the first-open and returning-learner journeys on a phone. What a demanding
// designer flagged and the release fixed: one question asked once, one story about how ready
// the learner is, empty states that say one thing, a profile that is not 24 locked cards
// long, the same words for the same action, and a toast that waits for a keyboard user.
// Runs in Asia/Tokyo, so the device's days are the app's Tokyo days.
import { test, expect } from './support/test.mjs';
import { setUp } from './support/fixture-account.mjs';
import { seedProgress } from './support/progress-seed.mjs';
import { SITTING, SUPABASE, grade, routeExam, startSitting, answerSome, handIn } from './support/exam-fixture.mjs';

test.use({ serviceWorkers: 'block', timezoneId: 'Asia/Tokyo', viewport: { width: 390, height: 844 }, hasTouch: true });

async function noOverflow(page) {
  const sizes = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, view: innerWidth }));
  expect(sizes.doc).toBeLessThanOrEqual(sizes.view + 1);
}

test('first open: the exam date and the daily goal are asked once, by the first-run card', async ({ page }) => {
  await setUp(page, 'fresh');
  await page.goto('/');
  const card = page.locator('#onboarding');
  await expect(card.getByRole('heading', { name: 'Bạn định thi JLPT N2 kỳ nào?' })).toBeVisible();
  // The plan band (same two questions) waits for the card.
  await expect(page.locator('#plan-band')).toBeHidden();
  await expect(page.getByRole('heading', { name: 'Bạn thi kỳ nào?' })).toHaveCount(0);
  await noOverflow(page);
  await card.getByRole('button', { name: 'Bỏ qua, tự khám phá' }).click();
  await expect(card).toBeHidden();
  await expect(page.locator('#plan-band')).toBeVisible();
  await expect(page.locator('#plan-band').getByRole('heading', { name: 'Đường tới ngày thi' })).toBeVisible();
  await expect(page.locator('#learning-hub-title')).toBeFocused();
});

test('a new learner\'s stats: one sentence for readiness, and no week of zeros to share', async ({ page }) => {
  await setUp(page, 'fresh');
  await page.goto('/#/stats');
  const readiness = page.locator('#readiness');
  await expect(readiness.locator('[data-readiness-band-label]')).toHaveText('Chưa đủ dữ liệu');
  await expect(readiness.locator('[data-readiness-empty]')).toBeVisible();
  await expect(readiness.locator('.readiness-skill')).toHaveCount(0);
  const week = page.locator('#weekly-report');
  await expect(week.locator('.weekly-report__empty')).toContainText('Tuần này chưa có buổi học nào');
  await expect(week.locator('.weekly-report__grid')).toHaveCount(0);
  await expect(week.getByRole('button', { name: 'Chia sẻ báo cáo' })).toHaveCount(0);
  // The next step is still offered.
  await expect(week.locator('[data-week-focus]')).toBeVisible();
  await noOverflow(page);
});

test('a returning learner: one story on the dashboard, words that mean one thing, a short profile', async ({ page }) => {
  await setUp(page, 'account');
  await seedProgress(page);
  await page.goto('/');
  const hub = page.locator('#learning-hub');
  await expect(hub.getByRole('heading', { name: 'Hôm nay học gì?' })).toBeVisible();
  // No big "đúng 100%" beside the title: the readiness card tells how ready, the side panel
  // is named for what it measures.
  await expect(hub.locator('.readiness-score')).toHaveCount(0);
  await expect(hub.getByRole('complementary', { name: 'Chỉ số sẵn sàng ước tính' })).toBeVisible();
  await expect(page.locator('.readiness-mini')).toBeVisible();
  await expect(page.getByText('Năng lực hiện tại')).toHaveCount(0);

  // The week grid counts days without study as such, not as streak rest days.
  await page.goto('/#/stats');
  const grid = page.locator('#weekly-report .weekly-report__grid');
  await expect(grid).toBeVisible();
  await expect(grid).not.toContainText('ngày nghỉ');

  await page.goto('/#/profile');
  const section = page.locator('#achievements');
  await expect(section.getByRole('heading', { name: 'Đã đạt' })).toBeVisible();
  await expect(section.getByRole('heading', { name: 'Mốc tiếp theo' })).toBeVisible();
  const visible = await section.locator('.achievement:visible').count();
  const all = await section.locator('.achievement').count();
  expect(visible).toBeLessThan(all);
  // Each kind still shows its next mark.
  for (const group of ['answers', 'fixed', 'mastery']) {
    expect(await section.locator(`.achievement[data-group="${group}"]:visible`).count()).toBeGreaterThanOrEqual(1);
  }
  const more = section.locator('.achievements__more > summary');
  await expect(more).toHaveText(/Các mốc xa hơn \(\d+\)/);
  expect((await more.boundingBox()).height).toBeGreaterThanOrEqual(44);
  await more.click();
  expect(await section.locator('.achievement:visible').count()).toBe(all);
  await noOverflow(page);
});

test('the same action has the same words: an empty Sổ lỗi sai starts the session', async ({ page }) => {
  await setUp(page, 'fresh');
  await page.goto('/#/mistakes');
  const start = page.getByRole('link', { name: 'Bắt đầu phiên học' });
  await expect(start).toBeVisible();
  await expect(page.getByRole('link', { name: 'Học theo kế hoạch' })).toHaveCount(0);
  await start.click();
  await expect(page).toHaveURL(/#\/session$/);
});

test('an achievement toast stays while a keyboard user is in it', async ({ page }) => {
  await setUp(page, 'account');
  await page.goto('/');
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('n2_progress_marks_v1') || 'null')?.baselined), { timeout: 10_000 }).toBe(true);
  await page.evaluate(() => {
    const at = new Date().toISOString();
    localStorage.setItem('n2_reviews_v1', JSON.stringify([{ key: 'g1d1:q0', source: 'lesson-book', lessonId: 'g1d1', categoryId: 'grammar', attempts: 100, correctAttempts: 90, lastResult: 'correct', lastReviewedAt: at, dueAt: at }]));
    window.dispatchEvent(new CustomEvent('n2:activity-changed', { detail: { kind: 'answer' } }));
  });
  const toast = page.locator('.achievement-toast');
  await expect(toast).toContainText('100 câu trả lời');
  await toast.getByRole('link', { name: 'Xem' }).focus();
  await page.waitForTimeout(7500);
  await expect(toast).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(toast.getByRole('button', { name: 'Đóng thông báo thành tích' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(toast).toHaveCount(0);
});

test('data synced from another device is not announced by the next answer here', async ({ page }) => {
  await setUp(page, 'account');
  await page.goto('/');
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('n2_progress_marks_v1') || 'null')?.baselined), { timeout: 10_000 }).toBe(true);
  // Another device's 100 answers arrive with a sync, then the learner answers here at once.
  await page.evaluate(() => {
    const at = new Date().toISOString();
    localStorage.setItem('n2_reviews_v1', JSON.stringify([{ key: 'g1d1:q0', source: 'lesson-book', lessonId: 'g1d1', categoryId: 'grammar', attempts: 100, correctAttempts: 90, lastResult: 'correct', lastReviewedAt: at, dueAt: at }]));
    window.dispatchEvent(new CustomEvent('n2:activity-changed', { detail: { kind: 'remote' } }));
    window.dispatchEvent(new CustomEvent('n2:activity-changed', { detail: { kind: 'answer' } }));
  });
  await page.waitForTimeout(2500);
  await expect(page.locator('.achievement-toast')).toHaveCount(0);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('n2_progress_marks_v1')).seen['answers-100'])).toBe(1);
});

test('the first mock exam, opened straight after the app, is announced once the learner leaves it', async ({ page }) => {
  await setUp(page, 'account');
  await routeExam(page);
  await page.goto('/#/exam');
  await startSitting(page, 'practice');
  await answerSome(page);
  await handIn(page);
  await page.waitForTimeout(1500);
  await expect(page.locator('.achievement-toast')).toHaveCount(0);
  await page.locator('.bottom-nav [data-route="dashboard"], .nav-btn[data-route="dashboard"]').first().click();
  await expect(page.locator('.achievement-toast')).toContainText('Đề thi thử đầu tiên');
});

test('a real sitting carries the id the server started it with, through a reload, to the hand-in', async ({ page }) => {
  const SITTING_ID = '6f1c2d3e-4b5a-4c6d-8e7f-90a1b2c3d4e5';
  await setUp(page, 'account');
  const log = {};
  await routeExam(page, { log });
  const fetches = [];
  await page.route(`${SUPABASE}/functions/v1/exam-fetch`, (route) => {
    const body = route.request().postDataJSON() || {};
    fetches.push(body);
    if (!body.sitting) return route.fallback();
    return route.fulfill({ json: body.start === 'real' ? { ...SITTING, sitting_id: SITTING_ID } : SITTING });
  });
  // The server found an answer shown during the sitting: stored as practice, and says so.
  await page.route(`${SUPABASE}/functions/v1/exam-review`, (route) => {
    const body = route.request().postDataJSON() || {};
    log.reviews.push(body);
    return route.fulfill({ json: { ...grade(body), mode: 'practice', mode_note: 'Bài này được lưu là bài luyện vì đã xem đáp án trong lúc thi thật.' } });
  });
  await page.goto('/#/exam');
  await startSitting(page, 'real');
  expect(fetches.at(-1)).toMatchObject({ start: 'real' });
  await answerSome(page);
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('n2_exam_session_v1') || '{}').sittingId)).toBe(SITTING_ID);
  await page.reload();
  await expect(page.locator('.exam-tracker')).toBeVisible();
  // The resumed sitting asks for its questions again but starts no new sitting.
  expect(fetches.at(-1).start).toBeUndefined();
  await handIn(page);
  expect(log.reviews.at(-1)).toMatchObject({ mode: 'real', sitting_id: SITTING_ID });
  await expect(page.locator('.exam-results__notice')).toContainText('đã xem đáp án trong lúc thi thật');
  await expect(page.locator('.exam-results')).toContainText('Chế độ luyện');
});

test('practice starts no sitting; its sheet carries an id of its own', async ({ page }) => {
  await setUp(page, 'account');
  const log = {};
  await routeExam(page, { log });
  const fetches = [];
  page.on('request', (request) => { if (request.url().endsWith('/functions/v1/exam-fetch')) fetches.push(request.postDataJSON() || {}); });
  await page.goto('/#/exam');
  await startSitting(page, 'practice');
  await answerSome(page);
  await handIn(page);
  expect(fetches.filter((body) => body.sitting).every((body) => body.start === undefined)).toBe(true);
  // v86: a sheet handed in twice (the first answer lost) is one attempt.
  expect(log.reviews.at(-1).sitting_id).toMatch(/^[0-9a-f]{8}-[0-9a-f-]{27}$/);
  await expect(page.locator('.exam-results__notice')).toHaveCount(0);
});
