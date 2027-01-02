// v59: exam readiness (#/stats and the dashboard card), the weekly report (#/stats with week
// navigation and sharing; the dashboard's recap of last week) and achievements (#/profile, the
// quiet toast, preview). Runs in Asia/Tokyo, so the device's days are the app's Tokyo days.
import { test, expect } from './support/test.mjs';
import { setUp } from './support/fixture-account.mjs';
import { seedProgress } from './support/progress-seed.mjs';
import axeCore from 'axe-core';

test.use({ serviceWorkers: 'block', timezoneId: 'Asia/Tokyo' });

const SUPABASE = 'https://fixture.supabase.co';
const DAY = 86_400_000;

function attempt(id, daysAgo, sections) {
  return {
    id, user_id: 'learner-a11y', jlpt_level: 'N2', mode: 'real', source_file: '2010-07',
    created_at: new Date(Date.now() - daysAgo * DAY).toISOString(),
    score: { percentage: '58%', total: 58, max: 100 },
    estimate: { v: 1, method: 'proportional', sections: Object.fromEntries(Object.entries(sections).map(([s, scaled]) => [s, { raw: scaled, max: 60, scaled }])), total: null, pass: null, complete: true },
  };
}

/** The account fixture, with mock exams on the server and the profile's exam date. */
async function account(page, { exams = [], examDate = null } = {}) {
  await setUp(page, 'account');
  await page.route(`${SUPABASE}/rest/v1/exam_attempts*`, (route) => route.fulfill({ json: exams }));
  await page.route(`${SUPABASE}/rest/v1/user_profiles*`, (route) => (route.request().method() === 'GET'
    ? route.fulfill({ json: [{ display_name: 'Learner', avatar_type: 'fox', streak: 3, exam_target_date: examDate }] })
    : route.fulfill({ json: [] })));
}

const EXAMS = [attempt('exam-2', 6, { language: 36, reading: 31, listening: 22 }), attempt('exam-1', 30, { language: 33, reading: 28, listening: 20 })];

async function noSeriousAxe(page, include) {
  await page.evaluate(axeCore.source);
  const violations = await page.evaluate(async (selectors) => {
    const result = await window.axe.run({ include: selectors.map((s) => [s]) }, { resultTypes: ['violations'] });
    return result.violations.filter((v) => ['serious', 'critical'].includes(v.impact))
      .map((v) => `${v.id}: ${v.help} — ${v.nodes.slice(0, 4).map((n) => n.target.join(' ')).join(', ')}`);
  }, include);
  expect(violations, violations.join('\n')).toEqual([]);
}

async function noOverflow(page) {
  const sizes = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, view: innerWidth }));
  expect(sizes.doc).toBeLessThanOrEqual(sizes.view + 1);
}

test('readiness on #/stats: a band, each skill with a level and a reason, and what would help most', async ({ page }, testInfo) => {
  await account(page, { exams: EXAMS });
  await seedProgress(page, { exams: false });
  await page.goto('/#/stats');
  const section = page.locator('#readiness');
  await expect(section.getByRole('heading', { name: /Mức sẵn sàng thi/ })).toBeVisible();
  await expect(section.locator('[data-readiness-timing]')).toContainText(/Kỳ thi .* · còn 120 ngày/);
  // Two sittings with 聴解 at 22 and 20: never "Sẵn sàng", and listening is the weak skill.
  await expect(section.locator('[data-readiness-band-label]')).toHaveText(/Đang xây nền|Gần sẵn sàng|Mới bắt đầu/);
  const skills = section.locator('.readiness-skill');
  await expect(skills).toHaveCount(5);
  for (const name of ['Hán tự', 'Từ vựng', 'Ngữ pháp', 'Đọc hiểu', 'Nghe hiểu']) {
    const row = skills.filter({ has: page.locator('.readiness-skill__name', { hasText: name }) });
    await expect(row.locator('.readiness-skill__level')).not.toBeEmpty();
    await expect(row.locator('.readiness-skill__reason')).toHaveText(/\.$/);
  }
  const actions = section.locator('.readiness-action');
  expect(await actions.count()).toBeGreaterThanOrEqual(1);
  expect(await actions.count()).toBeLessThanOrEqual(3);
  for (const href of await actions.evaluateAll((links) => links.map((a) => a.getAttribute('href')))) expect(href).toMatch(/^#\//);
  // Never a fake-precise percentage for the whole.
  await expect(section.locator('.readiness-band')).not.toContainText('%');
  await section.locator('.readiness-basis summary').click();
  await expect(section.locator('.readiness-basis')).toContainText('không phải điểm JLPT');
  await page.screenshot({ path: testInfo.outputPath('stats-readiness-1440.png'), fullPage: true, animations: 'disabled' });
  await actions.first().click();
  await expect(page).not.toHaveURL(/#\/stats$/);
});

test('with nothing recorded, readiness says "chưa đủ dữ liệu" and the dashboard shows no card', async ({ page }) => {
  await setUp(page, 'fresh');
  await page.goto('/#/stats');
  const section = page.locator('#readiness');
  await expect(section.locator('[data-readiness-band-label]')).toHaveText('Chưa đủ dữ liệu');
  // v60: one sentence for the five skills, not five identical empty rows.
  await expect(section.locator('.readiness-skill')).toHaveCount(0);
  await expect(section.locator('[data-readiness-empty]')).toContainText('Cả 5 kỹ năng');
  await expect(section.locator('[data-readiness-timing]')).toContainText('Chưa đặt ngày thi');
  await expect(section.locator('.readiness-action').first()).toContainText('Làm bài kiểm tra đầu vào');
  await page.goto('/#/');
  await expect(page.getByRole('heading', { name: 'Hôm nay học gì?' })).toBeVisible();
  await page.waitForTimeout(800);
  await expect(page.locator('#progress-band')).toBeHidden();
});

test('the dashboard: last week\'s recap until dismissed, and the compact readiness card', async ({ page }) => {
  await account(page);
  await seedProgress(page);
  await page.goto('/');
  const recap = page.locator('.week-recap');
  await expect(recap).toBeVisible();
  await expect(recap.getByRole('heading', { level: 3 })).toContainText(/Tuần .*: học \d\/7 ngày/);
  const card = page.locator('.readiness-mini');
  await expect(card).toBeVisible();
  await expect(card.locator('.readiness-mini__skills li')).toHaveCount(5);
  await expect(card.getByRole('link', { name: 'Xem chi tiết và cách ước tính' })).toHaveAttribute('href', '#/stats');
  await recap.getByRole('button', { name: 'Ẩn báo cáo này' }).click();
  await expect(recap).toHaveCount(0);
  await expect(page.locator('#learning-hub-title')).toBeFocused();
  await page.reload();
  await expect(page.locator('.readiness-mini')).toBeVisible();
  await expect(page.locator('.week-recap')).toHaveCount(0);
  // The report itself is still there, any time, on #/stats.
  await page.locator('.readiness-mini').getByRole('link', { name: 'Xem chi tiết và cách ước tính' }).click();
  await expect(page.locator('#weekly-report')).toBeVisible();
});

test('the weekly report: Monday–Sunday weeks, navigation that keeps focus, and sharing numbers only', async ({ page }) => {
  await page.addInitScript(() => {
    window.__copied = [];
    Object.defineProperty(navigator, 'share', { value: undefined, configurable: true });
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (text) => { window.__copied.push(text); } }, configurable: true });
  });
  await account(page);
  await seedProgress(page);
  await page.goto('/#/stats');
  const report = page.locator('#weekly-report');
  const range = report.locator('[data-week-range]');
  await expect(range).toContainText('Tuần này');
  const thisMonday = await report.getAttribute('data-week-start');
  expect(new Date(`${thisMonday}T00:00:00Z`).getUTCDay()).toBe(1);
  await expect(report.getByRole('button', { name: 'Xem tuần sau đó' })).toBeDisabled();
  await report.getByRole('button', { name: 'Xem tuần trước đó' }).click();
  await expect(range).toContainText('Tuần trước');
  await expect(report.getByRole('button', { name: 'Xem tuần trước đó' })).toBeFocused();
  await expect(report).toContainText('So với tuần trước');
  await expect(report.locator('.weekly-report__grid dt')).toContainText(['Thời gian học', 'Bài học xong', 'Câu trả lời', 'Lỗi đã sửa', 'Ngày có học']);
  await expect(report.getByRole('table')).toBeVisible();
  await report.getByRole('button', { name: 'Xem tuần sau đó' }).click();
  await expect(range).toContainText('Tuần này');
  await expect(report.getByRole('button', { name: 'Xem tuần trước đó' })).toBeFocused();

  await report.getByRole('button', { name: 'Chia sẻ báo cáo' }).click();
  await expect(report.locator('[data-week-status]')).toHaveText(/Đã chép báo cáo/);
  const [text] = await page.evaluate(() => window.__copied);
  expect(text).toMatch(/^Báo cáo tuần \d+\/\d+ – \d+\/\d+\/\d{4} \(đến hôm nay\) · JLPT N2\n/);
  expect(text).toContain('Ngày có học:');
  expect(text).not.toMatch(/Learner|@|learner-a11y/);
});

test('sharing falls back to the text, selected, when the clipboard refuses', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'share', { value: undefined, configurable: true });
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async () => { throw new Error('denied'); } }, configurable: true });
  });
  await account(page);
  await seedProgress(page);
  await page.goto('/#/stats');
  const report = page.locator('#weekly-report');
  await report.getByRole('button', { name: 'Chia sẻ báo cáo' }).click();
  const area = report.getByRole('textbox', { name: 'Báo cáo tuần dạng chữ' });
  await expect(area).toBeVisible();
  await expect(area).toBeFocused();
  await expect(report.locator('[data-week-status]')).toHaveText(/chép bằng tay/);
});

test('achievements on the profile: earned and locked, with progress', async ({ page }, testInfo) => {
  await account(page, { exams: EXAMS });
  await seedProgress(page, { exams: false });
  await page.goto('/#/profile');
  const section = page.locator('#achievements');
  await expect(section.getByRole('heading', { name: 'Thành tích' })).toBeVisible();
  const all = section.locator('.achievement');
  const total = await all.count();
  expect(total).toBeGreaterThanOrEqual(15);
  expect(total).toBeLessThanOrEqual(25);
  await expect(section.locator('[data-achievement="lesson-1"]')).toHaveAttribute('data-earned', 'true');
  await expect(section.locator('[data-achievement="mock-1"]')).toHaveAttribute('data-earned', 'true');
  await expect(section.locator('[data-achievement="mock-listening"]')).toHaveAttribute('data-earned', 'true');
  await expect(section.locator('[data-achievement="mock-pass"]')).toHaveAttribute('data-earned', 'false');
  // v60: the farther marks are folded away; the next one of each kind stays in view.
  await expect(section.locator('[data-achievement="answers-1000"]')).toBeHidden();
  await section.getByText(/Các mốc xa hơn \(\d+\)/).click();
  const locked = section.locator('[data-achievement="answers-1000"]');
  await expect(locked).toHaveAttribute('data-earned', 'false');
  await expect(locked.getByRole('progressbar')).toHaveAttribute('aria-label', /1\.000 câu trả lời: \d+ trên 1000/);
  const earned = await section.locator('.achievement[data-earned="true"]').count();
  await expect(section.locator('[data-achievements-count]')).toHaveText(`${earned}/${total} đã đạt`);
  await page.setViewportSize({ width: 360, height: 780 });
  await noOverflow(page);
  await section.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath('profile-achievements-360.png'), fullPage: true, animations: 'disabled' });
});

test('a new achievement gets one quiet toast, never during a mock exam, and only once', async ({ page }) => {
  await account(page);
  await page.goto('/');
  // The first look records what is already earned, without a toast.
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('n2_progress_marks_v1') || 'null')?.baselined), { timeout: 10_000 }).toBe(true);
  await expect(page.locator('.achievement-toast')).toHaveCount(0);

  await page.goto('/#/exam');
  await expect(page.locator('html')).toHaveAttribute('data-route', 'exam');
  // 100 answers reached while on the exam page.
  await page.evaluate(() => {
    const at = new Date().toISOString();
    localStorage.setItem('n2_reviews_v1', JSON.stringify([{ key: 'g1d1:q0', source: 'lesson-book', lessonId: 'g1d1', categoryId: 'grammar', attempts: 100, correctAttempts: 90, lastResult: 'correct', lastReviewedAt: at, dueAt: at }]));
    window.dispatchEvent(new CustomEvent('n2:activity-changed', { detail: { kind: 'answer' } }));
  });
  await page.waitForTimeout(2500);
  await expect(page.locator('.achievement-toast')).toHaveCount(0);

  await page.locator('.bottom-nav [data-route="dashboard"], .nav-btn[data-route="dashboard"]').first().click();
  const toast = page.locator('.achievement-toast');
  await expect(toast).toBeVisible();
  await expect(toast).toHaveAttribute('role', 'status');
  await expect(toast).toContainText('100 câu trả lời');
  await toast.getByRole('button', { name: 'Đóng thông báo thành tích' }).click();
  await expect(toast).toHaveCount(0);
  // Announced once: the next answer brings no toast for it again.
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('n2:activity-changed', { detail: { kind: 'answer' } })));
  await page.waitForTimeout(2000);
  await expect(page.locator('.achievement-toast')).toHaveCount(0);
});

test('the toast stays still when motion is reduced, and lets clicks through', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await account(page);
  await page.goto('/');
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('n2_progress_marks_v1') || 'null')?.baselined), { timeout: 10_000 }).toBe(true);
  await page.evaluate(() => {
    const at = new Date().toISOString();
    localStorage.setItem('n2_reviews_v1', JSON.stringify([{ key: 'g1d1:q0', source: 'lesson-book', lessonId: 'g1d1', categoryId: 'grammar', attempts: 120, correctAttempts: 90, lastResult: 'correct', lastReviewedAt: at, dueAt: at }]));
    window.dispatchEvent(new CustomEvent('n2:activity-changed', { detail: { kind: 'answer' } }));
  });
  const toast = page.locator('.achievement-toast');
  await expect(toast).toHaveClass(/is-still/);
  expect(await toast.evaluate((el) => getComputedStyle(el).animationName)).toBe('none');
  expect(await toast.evaluate((el) => getComputedStyle(el).pointerEvents)).toBe('none');
});

test('in preview, achievements count for the tab and nothing is saved', async ({ page }) => {
  await setUp(page, 'preview');
  await page.goto('/');
  await expect(page.getByRole('complementary', { name: 'Chế độ xem thử' })).toBeVisible();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('n2_progress_marks_v1') || 'null')?.baselined), { timeout: 10_000 }).toBe(true);
  // 99 answers so far in this preview (its in-memory storage), then one more in a lesson.
  await page.evaluate(() => {
    const at = new Date(Date.now() - 60_000).toISOString();
    localStorage.setItem('n2_reviews_v1', JSON.stringify([{ key: 'g9d9:q0', source: 'lesson-book', lessonId: 'g9d9', categoryId: 'grammar', attempts: 99, correctAttempts: 90, lastResult: 'correct', lastReviewedAt: at, dueAt: at }]));
  });
  await page.goto('/#/lesson/k1d1');
  const question = page.locator('#lesson-practice .quiz-question, .quiz-question').first();
  await question.locator('.quiz-option').first().click();
  const toast = page.locator('.achievement-toast');
  await expect(toast).toContainText('100 câu trả lời');
  await toast.getByRole('link', { name: 'Xem' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Hồ sơ cá nhân' })).toBeVisible();
  const section = page.locator('#achievements');
  await expect(section).toContainText('chỉ được tính trong tab này');
  await expect(section.locator('[data-achievement="answers-100"]')).toHaveAttribute('data-earned', 'true');
  const state = await page.context().storageState();
  const stored = Object.fromEntries((state.origins.find((o) => o.origin === new URL(page.url()).origin)?.localStorage || []).map(({ name, value }) => [name, value]));
  expect(stored.n2_progress_marks_v1).toBeUndefined();
  expect(stored.n2_reviews_v1).toBeUndefined();
});

for (const theme of ['light', 'dark']) {
  test(`axe and phone layout: readiness, weekly report, dashboard band and achievements (${theme})`, async ({ page }, testInfo) => {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await account(page, { exams: EXAMS });
    await seedProgress(page, { exams: false });
    for (const width of [360, 430, 1440]) {
      await page.setViewportSize({ width, height: 860 });
      await page.goto('about:blank');
      await page.goto('/#/stats');
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      await expect(page.locator('#readiness')).toBeVisible();
      await noOverflow(page);
      await noSeriousAxe(page, ['#readiness', '#weekly-report']);
      if (width !== 430) await page.screenshot({ path: testInfo.outputPath(`stats-${theme}-${width}.png`), fullPage: true, animations: 'disabled' });
      await page.goto('/#/');
      await expect(page.locator('.readiness-mini')).toBeVisible();
      await noOverflow(page);
      await noSeriousAxe(page, ['#progress-band']);
      if (width !== 430) await page.locator('#progress-band').screenshot({ path: testInfo.outputPath(`dashboard-band-${theme}-${width}.png`), animations: 'disabled' });
      await page.goto('/#/profile');
      await expect(page.locator('#achievements')).toBeVisible();
      await noOverflow(page);
      await noSeriousAxe(page, ['#achievements']);
    }
  });
}
