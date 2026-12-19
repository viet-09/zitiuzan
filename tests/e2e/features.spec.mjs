import { test, expect } from './support/test.mjs';
import axeCore from 'axe-core';
import fs from 'node:fs';
import { upcomingJlptDates } from '../../js/study-plan.js';

async function dismissAuthGateForComponentChecks(page) {
  const gate = page.locator('.auth-modal');
  await gate.waitFor({ state: 'attached', timeout: 2_000 }).catch(() => {});
  if (await gate.count()) {
    await page.evaluate(() => {
      document.querySelector('.auth-modal')?.remove();
      document.querySelectorAll('[inert]').forEach((element) => {
        element.inert = false;
        element.removeAttribute('aria-hidden');
      });
    });
  }
}

/** Seed account storage once per test (init scripts re-run on every navigation). */
async function seed(page, { settings = {}, today = null, history = false, reviews = false } = {}) {
  await page.addInitScript(({ settings, today, history, reviews }) => {
    if (sessionStorage.getItem('features-seeded')) return;
    sessionStorage.setItem('features-seeded', '1');
    const pad = (n) => String(n).padStart(2, '0');
    const key = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    const now = new Date();
    const days = {};
    if (history) {
      for (let i = 1; i <= 40; i += 1) {
        if (i % 3 === 0) continue;
        const d = new Date(now); d.setDate(d.getDate() - i);
        days[key(d)] = { s: 600 + i * 30, l: i < 14 && i % 2 ? [`k1d${i}`] : [], a: 10, c: 7, n: { kanji: 5, grammar: 5 }, w: { kanji: 2, grammar: 1 } };
      }
    }
    if (today) days[key(now)] = today;
    const since = new Date(now); since.setDate(since.getDate() - 45);
    localStorage.setItem('n2_activity_log_v1', JSON.stringify({ v: 1, since: key(since), days, meta: {} }));
    localStorage.setItem('n2_settings_v2', JSON.stringify({ studyMinutes: 30, ...settings }));
    if (reviews) {
      const rows = [];
      for (let i = 0; i < 12; i += 1) {
        rows.push({
          key: `g1d1:card${i}`, lessonId: 'g1d1', categoryId: 'grammar', source: 'flashcard', prompt: 'p', correctAnswer: 'a',
          options: ['a', 'b'], correctIndex: 0, attempts: 1, correctAttempts: 1, lapses: 0, intervalDays: 1, lastResult: 'correct',
          lastReviewedAt: new Date(now.getTime() - 86400000).toISOString(), dueAt: new Date(now.getTime() + (i % 4) * 86400000).toISOString(),
        });
      }
      localStorage.setItem('n2_reviews_v1', JSON.stringify(rows));
    }
  }, { settings, today, history, reviews });
}

function dayKeyIn(offsetDays) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

async function expectNoSeriousAxe(page, include) {
  await page.evaluate(axeCore.source);
  const result = await page.evaluate(async (selector) => axe.run({ include: [selector] }, {
    runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] },
  }), include);
  const serious = result.violations.filter((item) => ['serious', 'critical'].includes(item.impact));
  expect(serious, serious.map((item) => `${item.id}: ${item.help} ${item.nodes.map((n) => n.target).join(' ')}`).join('\n')).toEqual([]);
}

async function expectNoHorizontalOverflow(page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
}

for (const viewport of [{ name: 'desktop', width: 1440, height: 900 }, { name: 'mobile', width: 390, height: 844 }]) {
  test.describe(`features on ${viewport.name}`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test('exam plan: no date offers the next two JLPT Sundays, then shows countdown, pace and weekly split', async ({ page }) => {
      await seed(page, { history: true });
      await page.goto('/');
      await dismissAuthGateForComponentChecks(page);
      const band = page.locator('#plan-band');
      await expect(band.getByRole('heading', { name: 'Đường tới ngày thi' })).toBeVisible();
      await expect(band.getByRole('heading', { name: 'Bạn thi kỳ nào?' })).toBeVisible();
      const [first, second] = upcomingJlptDates(new Date(), 2);
      const picks = band.getByRole('group', { name: 'Chọn nhanh kỳ thi JLPT sắp tới' }).getByRole('button');
      await expect(picks).toHaveCount(2);
      const label = (key) => `${Number(key.slice(8))}/${Number(key.slice(5, 7))}/${key.slice(0, 4)}`;
      await expect(picks.nth(0)).toContainText(label(first));
      await expect(picks.nth(1)).toContainText(label(second));

      await picks.nth(0).click();
      await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('n2_settings_v2')).examTargetDate)).toBe(first);
      const plan = band.locator('.exam-plan');
      const days = Math.round((new Date(`${first}T00:00:00`) - new Date(new Date().toDateString())) / 86400000);
      await expect(plan.locator('.plan-countdown__days')).toHaveText(String(days));
      await expect(plan.locator('.plan-status')).toBeVisible();
      await expect(plan.locator('.plan-metrics')).toContainText('Còn lại');
      await expect(plan.locator('.plan-metrics')).toContainText('233');
      await expect(plan.locator('.plan-week__split li').first()).toBeVisible();
      // The quick pick keeps focus and reports itself as chosen.
      await plan.getByText('Đổi ngày thi').click();
      await expect(plan.locator(`[data-plan-date="${first}"]`)).toHaveAttribute('aria-pressed', 'true');

      // A past date is called out and the quick picks come back.
      await plan.locator('[data-plan-date-input]').fill(dayKeyIn(-3));
      await plan.locator('[data-plan-date-input]').dispatchEvent('change');
      await expect(band.locator('.plan-status')).toHaveText('Ngày thi đã qua');
      await expect(band.getByRole('group', { name: 'Chọn nhanh kỳ thi JLPT sắp tới' })).toBeVisible();
      await expectNoHorizontalOverflow(page);
    });

    test('exam plan: very little time left suggests a longer session that drives the daily plan', async ({ page }) => {
      await seed(page, { settings: { examTargetDate: dayKeyIn(40) }, history: true });
      await page.goto('/');
      await dismissAuthGateForComponentChecks(page);
      const plan = page.locator('.exam-plan');
      await expect(plan).toHaveAttribute('data-plan-status', 'crunch');
      await expect(plan.locator('.plan-status')).toHaveText('Giai đoạn nước rút');
      await expect(plan.getByRole('link', { name: 'Mở thi thử' })).toBeVisible();
      await plan.getByRole('button', { name: 'Đổi sang phiên 90 phút' }).click();
      await expect(page.locator('[data-study-minutes]')).toHaveValue('90');
      await expect(page.locator('.session-cta')).toContainText('Phiên học 90 phút');
      await expect(page.locator('.exam-plan .plan-session')).toContainText('90 phút');
    });

    test('daily goal: pick a goal, see the ring, and celebrate once when it is met', async ({ page }) => {
      await seed(page, { today: { s: 25 * 60, l: [], a: 6, c: 5, n: { kanji: 6 }, w: { kanji: 1 } } });
      await page.goto('/');
      await dismissAuthGateForComponentChecks(page);
      const card = page.locator('.goal-card');
      await expect(card.getByRole('heading', { name: 'Chọn nhịp học mỗi ngày' })).toBeVisible();
      await expect(card.getByRole('radio', { name: 'Theo phút' })).toBeChecked();
      // Keyboard: the value chips are a native radio group.
      await card.getByRole('radio', { name: '30 phút' }).focus();
      await page.keyboard.press('Space');
      const ring = card.getByRole('progressbar', { name: 'Mục tiêu hôm nay' });
      await expect(ring).toHaveAttribute('aria-valuetext', '25 trên 30 phút');
      await expect(page.locator('.goal-toast')).toHaveCount(0);
      await expect(card.getByRole('radio', { name: '30 phút' })).toBeFocused();

      await card.getByRole('radio', { name: '20 phút' }).check();
      await expect(ring).toHaveAttribute('aria-valuetext', '25 trên 20 phút, đã đạt');
      const toast = page.locator('.goal-toast');
      await expect(toast).toBeVisible();
      await expect(toast).toHaveAttribute('role', 'status');
      await expect(toast).toContainText('Đã đạt mục tiêu hôm nay');
      await expect(card.locator('.goal-ring__stamp')).toBeVisible();
      await toast.getByRole('button', { name: 'Đóng thông báo' }).click();
      await expect(toast).toHaveCount(0);

      // Once a day: switching to items and back does not celebrate again.
      await card.getByRole('radio', { name: 'Theo câu & bài' }).check();
      await expect(card.getByRole('radio', { name: '30 câu' })).toBeChecked();
      await card.getByRole('radio', { name: 'Theo phút' }).check();
      await expect(page.locator('.goal-toast')).toHaveCount(0);
      const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('n2_settings_v2')).dailyGoal);
      expect(stored.unit).toBe('minutes');
      await expectNoHorizontalOverflow(page);
    });

    test('daily goal: reduced motion keeps the celebration still', async ({ page }) => {
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await seed(page, { settings: { dailyGoal: { unit: 'items', value: 50 } }, today: { s: 0, l: ['g1d1'], a: 20, c: 15, n: {}, w: {} } });
      await page.goto('/');
      await dismissAuthGateForComponentChecks(page);
      await page.locator('.goal-card').getByText('Đổi mục tiêu').click();
      await page.locator('.goal-card').getByRole('radio', { name: '15 câu' }).check();
      await expect(page.locator('.goal-toast')).toBeVisible();
      const animations = await page.evaluate(() => [
        getComputedStyle(document.querySelector('.goal-toast')).animationName,
        getComputedStyle(document.querySelector('.goal-ring__stamp')).animationName,
      ]);
      expect(animations).toEqual(['none', 'none']);
    });

    test('reminder: .ics download and opt-in in-app notification', async ({ page }) => {
      await page.addInitScript(() => {
        window.__notifications = [];
        window.__permissionRequests = 0;
        class FakeNotification {
          constructor(title, options) { window.__notifications.push({ title, body: options?.body }); }
          close() {}
        }
        FakeNotification.permission = 'default';
        FakeNotification.requestPermission = async () => { window.__permissionRequests += 1; FakeNotification.permission = 'granted'; return 'granted'; };
        window.Notification = FakeNotification;
        // Keep the page-level path deterministic: no service-worker notification.
        if (navigator.serviceWorker) navigator.serviceWorker.getRegistration = async () => undefined;
      });
      await seed(page, { settings: { dailyGoal: { unit: 'minutes', value: 30 }, examTargetDate: dayKeyIn(120) }, today: { s: 120, l: [], a: 0, c: 0, n: {}, w: {} } });
      await page.goto('/');
      await dismissAuthGateForComponentChecks(page);
      const card = page.locator('.goal-card');
      await card.getByText('Nhắc học mỗi ngày').click();
      await card.locator('[data-reminder-time]').fill('00:00');
      await card.locator('[data-reminder-time]').dispatchEvent('change');

      const downloadPromise = page.waitForEvent('download');
      await card.getByRole('button', { name: 'Thêm nhắc học vào lịch' }).click();
      const download = await downloadPromise;
      expect(download.suggestedFilename()).toBe('nhac-hoc-n2.ics');
      const ics = fs.readFileSync(await download.path(), 'utf8');
      expect(ics.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\n')).toBe(true);
      expect(ics.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/);
      const lines = ics.replace(/\r\n /g, '').split('\r\n');
      expect(lines).toContain('DURATION:PT30M');
      expect(lines.find((line) => line.startsWith('DTSTART:'))).toMatch(/^DTSTART:\d{8}T000000$/);
      expect(lines.find((line) => line.startsWith('RRULE:'))).toBe(`RRULE:FREQ=DAILY;UNTIL=${dayKeyIn(120).replace(/-/g, '')}T235959`);
      expect(lines).toContain('BEGIN:VALARM');

      // Nothing asked for permission until the learner clicked.
      expect(await page.evaluate(() => window.__permissionRequests)).toBe(0);
      await card.getByRole('button', { name: 'Bật nhắc trong ứng dụng' }).click();
      await expect(card.getByRole('button', { name: 'Tắt nhắc trong ứng dụng' })).toBeVisible();
      expect(await page.evaluate(() => window.__permissionRequests)).toBe(1);
      // 00:00 has passed and 2/30 minutes is short of the goal: one gentle reminder, once.
      await expect.poll(() => page.evaluate(() => window.__notifications.length)).toBe(1);
      const note = await page.evaluate(() => window.__notifications[0]);
      expect(note.title).toBe('Đến giờ học N2 rồi');
      expect(note.body).toContain('2/30 phút');
      await card.getByRole('button', { name: 'Tắt nhắc trong ứng dụng' }).click();
      await expect(card.getByRole('button', { name: 'Bật nhắc trong ứng dụng' })).toBeVisible();
    });

    test('stats page: heatmap, mistakes, accuracy and forecast with keyboard and table alternatives', async ({ page }) => {
      await seed(page, { history: true, reviews: true, today: { s: 900, l: [], a: 4, c: 3, n: { grammar: 4 }, w: { grammar: 1 } } });
      await page.goto('/');
      await dismissAuthGateForComponentChecks(page);
      await page.getByRole('link', { name: /Thống kê học tập/ }).click();
      await expect(page).toHaveURL(/#\/stats$/);
      await expect(page.getByRole('heading', { level: 1, name: 'Nhịp học của bạn' })).toBeVisible();
      await expect(page).toHaveTitle(/Thống kê học tập/);
      await expect(page.locator('.nav-btn[data-route="dashboard"]')).toHaveAttribute('aria-current', 'page');

      const grid = page.getByRole('group', { name: /Lịch 16 tuần/ });
      await expect(grid.locator('.heatmap__cell')).toHaveCount(16 * 7);
      expect(await grid.locator('.heatmap__cell[data-level="0"]:not([data-future])').count()).toBeLessThan(16 * 7);
      const readout = page.locator('[data-heatmap-readout]');
      await expect(readout).toContainText('15 phút');
      await grid.focus();
      await page.keyboard.press('ArrowUp');
      await expect(readout).not.toContainText('15 phút');
      await expect(grid.locator('.is-selected')).toHaveCount(1);
      await page.keyboard.press('Home');
      await expect(readout).toContainText(/^Thứ Hai, /);

      await expect(page.locator('.mistake-chart > li')).toHaveCount(8);
      await expect(page.getByRole('img', { name: /Độ chính xác theo tuần/ })).toBeVisible();
      const forecast = page.getByRole('list', { name: 'Số mục ôn theo kế hoạch mỗi ngày' });
      await expect(forecast.locator('li')).toHaveCount(7);
      await expect(forecast.locator('li').first()).toContainText('Hôm nay');
      await expect(forecast.locator('li').first().locator('.sr-only')).toHaveText(/Hôm nay .*: 3 mục/);

      await page.getByText('Xem bảng số liệu 8 tuần').click();
      const table = page.getByRole('region', { name: 'Bảng lỗi sai và độ chính xác theo tuần' }).locator('table');
      await expect(table.locator('tbody tr')).toHaveCount(8);
      await expect(table.locator('tbody tr').first()).toContainText(/\d+%/);
      await expectNoHorizontalOverflow(page);
      await expectNoSeriousAxe(page, '.stats-page');

      await page.getByRole('link', { name: 'Hôm nay' }).first().click();
      await expect(page.getByRole('heading', { name: 'Hôm nay học gì?' })).toBeVisible();
    });

    test('new dashboard band passes serious axe checks and keeps Japanese labelled', async ({ page }) => {
      await seed(page, { settings: { examTargetDate: dayKeyIn(200), dailyGoal: { unit: 'minutes', value: 20 } }, history: true });
      await page.goto('/');
      await dismissAuthGateForComponentChecks(page);
      await page.locator('.goal-card').getByText('Nhắc học mỗi ngày').click();
      await page.locator('.exam-plan').getByText('Đổi ngày thi').click();
      await expectNoSeriousAxe(page, '#plan-band');
      const unlabelled = await page.locator('#plan-band').evaluate((root) => [...root.querySelectorAll('*')]
        .filter((el) => el.children.length === 0 && /[\u3040-\u30ff\u4e00-\u9faf]/.test(el.textContent) && !el.closest('[lang="ja"]'))
        .map((el) => el.outerHTML));
      expect(unlabelled).toEqual([]);
      await expectNoHorizontalOverflow(page);
    });
  });
}

test('answering a lesson question and visible study time are written to the activity log', async ({ page }) => {
  await page.goto('/#/lesson/g1d1');
  await dismissAuthGateForComponentChecks(page);
  const quiz = page.locator('.quiz-question[data-correct-idx]:not([data-correct-idx="-1"])').first();
  await expect(quiz).toBeVisible();
  const correct = Number(await quiz.getAttribute('data-correct-idx'));
  await quiz.locator('[data-action="quiz-option"]').nth(correct === 0 ? 1 : 0).click();
  const today = await page.evaluate(() => {
    const d = new Date();
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    return JSON.parse(localStorage.getItem('n2_activity_log_v1')).days[key];
  });
  expect(today.a).toBe(1);
  expect(today.c).toBe(0);
  expect(today.w.grammar).toBe(1);
  // Leaving the lesson credits the time spent on it.
  await page.mouse.move(10, 10);
  await page.waitForTimeout(1200);
  await page.evaluate(() => { location.hash = '#/stats'; });
  await expect(page.getByRole('heading', { name: 'Nhịp học của bạn' })).toBeVisible();
  const seconds = await page.evaluate(() => Object.values(JSON.parse(localStorage.getItem('n2_activity_log_v1')).days).reduce((sum, day) => sum + day.s, 0));
  expect(seconds).toBeGreaterThan(0);
});
