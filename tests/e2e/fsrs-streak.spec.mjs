// v51: the server streak with rest days on every screen, the Lịch ôn settings, the daily
// load (backlog spread over days) and the fallback against a database without the v51
// migration. Real app and Supabase SDK against an isolated REST fixture.
import { test, expect } from './support/test.mjs';
import axeCore from 'axe-core';

test.use({ serviceWorkers: 'block' });

const SUPABASE = 'https://fixture.supabase.co';
const user = { id: 'learner-v51', aud: 'authenticated', role: 'authenticated', email: 'v51@example.com', user_metadata: {}, app_metadata: {} };
const tokyoDay = (offset = 0) => {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(new Date(Date.now() + offset * 86_400_000)).map((part) => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
};
const DAY = 86_400_000;

async function expectNoSeriousAxe(page, include) {
  await page.evaluate(axeCore.source);
  const result = await page.evaluate(async (selector) => axe.run({ include: [selector] }, {
    runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] },
  }), include);
  const serious = result.violations.filter((item) => ['serious', 'critical'].includes(item.impact));
  expect(serious, serious.map((item) => `${item.id}: ${item.help} ${item.nodes.map((n) => n.target).join(' ')}`).join('\n')).toEqual([]);
}

/** Overdue single-choice book questions, as a learner back from a long break has them. */
function overdue(count) {
  const now = Date.now();
  return Array.from({ length: count }, (_, i) => ({
    key: `k1d${(i % 5) + 1}:q${100 + i}`, lessonId: `k1d${(i % 5) + 1}`, categoryId: 'kanji', source: 'lesson-book',
    prompt: `問題${i}`, options: ['一', '二', '三'], correctIndex: 0, correctAnswer: '一', selectedAnswer: '一',
    attempts: 3, correctAttempts: 3, lapses: 0, intervalDays: 7, lastResult: 'correct',
    lastReviewedAt: new Date(now - 30 * DAY).toISOString(), dueAt: new Date(now - 23 * DAY).toISOString(),
  }));
}

/**
 * A signed-in learner. `v51: false` answers like a database without 20261219120000_fsrs_streak.
 * Returns what the app wrote.
 */
async function learner(page, { v51 = true, status = null, profile = { display_name: 'Learner', avatar_type: 'preset', avatar_data: 'fox', streak: 0 },
  local = {}, statusError = false } = {}) {
  const writes = { reviews: [], rejected: [], patches: [], zones: [] };
  await page.route('**/config.json', (route) => route.fulfill({ json: { url: SUPABASE, anonKey: 'local-fixture' } }));
  await page.route(`${SUPABASE}/**`, (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    if (url.pathname === '/auth/v1/user') return route.fulfill({ json: user });
    if (url.pathname.startsWith('/functions/v1/')) return route.fulfill({ json: { exams: [] } });
    if (url.pathname === '/rest/v1/rpc/get_streak_status_in_zone') {
      writes.zones.push(request.postDataJSON().p_time_zone);
      if (statusError) return route.fulfill({ status: 500, json: { message: 'temporarily unavailable' } });
      if (!v51) return route.fulfill({ status: 404, json: { code: 'PGRST202', message: 'Could not find the function public.get_streak_status without parameters in the schema cache' } });
      return route.fulfill({ json: [status] });
    }
    if (url.pathname.startsWith('/rest/v1/rpc/')) return route.fulfill({ json: [] });
    const table = url.pathname.split('/').pop();
    if (table === 'learning_reviews') {
      if (method === 'GET') {
        if (!v51 && (url.searchParams.get('select') || '').includes('fsrs')) {
          return route.fulfill({ status: 400, json: { code: '42703', message: 'column learning_reviews.fsrs does not exist' } });
        }
        return route.fulfill({ json: [] });
      }
      const rows = [request.postDataJSON()].flat();
      if (!v51 && rows.some((row) => 'fsrs' in row)) {
        writes.rejected.push(...rows);
        return route.fulfill({ status: 400, json: { code: 'PGRST204', message: "Could not find the 'fsrs' column of 'learning_reviews' in the schema cache" } });
      }
      writes.reviews.push(...rows);
      return route.fulfill({ json: [] });
    }
    if (table === 'user_profiles') {
      if (method === 'PATCH') {
        const body = request.postDataJSON();
        if (!v51 && 'daily_goal_unit' in body) return route.fulfill({ status: 400, json: { code: 'PGRST204', message: "Could not find the 'daily_goal_unit' column" } });
        writes.patches.push(body);
        return route.fulfill({ json: [] });
      }
      return route.fulfill({ json: [profile] });
    }
    if (table === 'learning_progress') return route.fulfill({ json: [{ lesson_id: 'k1d1' }] });
    return route.fulfill({ json: method === 'GET' ? [] : [] });
  });
  await page.addInitScript(({ u, seed }) => {
    if (localStorage.getItem('n2_v51_seeded')) return;
    localStorage.setItem('n2_v51_seeded', '1');
    localStorage.setItem('n2_migrated_v1', '1');
    localStorage.setItem('n2_storage_owner_v1', u.id);
    localStorage.setItem('n2_sb_session', JSON.stringify({
      access_token: 'isolated-test', refresh_token: 'isolated-test', token_type: 'bearer',
      expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: u,
    }));
    for (const [key, value] of Object.entries(seed)) localStorage.setItem(key, JSON.stringify(value));
  }, { u: user, seed: local });
  return writes;
}

const serverStatus = (patch = {}) => ({
  streak: 4, last_study_date: tokyoDay(), covered_through: tokyoDay(), freezes: 1, freeze_progress: 3, freeze_used_on: null,
  today: tokyoDay(), studied_today: true, goal_met_today: false, daily_goal_unit: 'minutes', daily_goal_value: 20, ...patch,
});

test('dashboard, stats and profile show the same server streak, with a calm rest-day tooltip', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  // One day studied on this device: the weekly report has a grid, and the device alone would say "1 ngày".
  const today = new Date();
  const day = [today.getFullYear(), today.getMonth() + 1, today.getDate()].map((part) => String(part).padStart(2, '0')).join('-');
  const log = { v: 1, since: day, days: { [day]: { s: 600, l: [], a: 5, c: 4, n: { kanji: 5 }, w: { kanji: 1 } } }, meta: {} };
  await learner(page, { status: serverStatus(), local: { n2_activity_log_v1: log }, profile: { display_name: 'Learner', avatar_type: 'preset', avatar_data: 'fox', streak: 99, last_study_date: tokyoDay(-30) } });
  await page.goto('/');
  const stat = page.locator('[data-streak-stat]');
  await expect(stat.locator('.stat-value')).toHaveText('4 ngày', { timeout: 15_000 });
  await expect(stat).toHaveAttribute('data-streak-source', 'server');
  const badge = stat.locator('[data-streak-rest]');
  await expect(badge).toHaveText(/1 ngày nghỉ/);
  const tip = stat.locator('.streak-rest__tip');
  await expect(tip).toBeHidden();
  // Keyboard: focus shows it, Escape hides it without moving focus.
  await badge.focus();
  // What the account sends can redraw the page at any time: the keyboard stays where it is.
  await page.evaluate(() => import('/js/study-state-sync.js').then(({ redrawIfIdle }) => redrawIfIdle()));
  await expect(badge).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await expect(badge).toBeFocused();
  await expect(tip).toBeVisible();
  await expect(tip).toContainText('được dùng tự động');
  await expect(tip).toContainText('3/7 ngày liền');
  await expectNoSeriousAxe(page, '#dash-stats');
  await page.keyboard.press('Escape');
  await expect(tip).toBeHidden();
  await expect(badge).toBeFocused();
  // A tap toggles it (touch screens have no hover).
  await page.mouse.click(5, 5);
  await badge.click();
  await expect(badge).toHaveAttribute('aria-expanded', 'true');
  await expect(tip).toBeVisible();
  await page.mouse.click(5, 5);
  await expect(badge).toHaveAttribute('aria-expanded', 'false');

  await page.goto('/#/stats');
  await expect(page.locator('.stats-summary [data-streak-value]')).toHaveText('4');
  // v113: one streak on the page, also after looking at another week.
  await expect(page.locator('#weekly-report [data-streak-value]')).toHaveText('4');
  await page.locator('[data-week-step="-1"]').click();
  await page.locator('[data-week-step="1"]').click();
  await expect(page.locator('#weekly-report [data-streak-value]')).toHaveText('4');
  await expect(page.locator('.stats-summary [data-streak-rest]')).toHaveText(/1 ngày nghỉ/);
  await page.goto('/#/profile');
  await expect(page.locator('.profile-streak [data-streak-value]')).toHaveText('4');
  await expect(page.locator('.profile-streak [data-streak-rest-label]')).toHaveText('1 ngày nghỉ');
  await expect(page.locator('.profile-streak [data-streak-rest-text]')).toContainText('giữ tối đa 2');
  await expectNoSeriousAxe(page, '.profile-streak');
  // No guilt, no urgency.
  const copy = await page.locator('.profile-streak').innerText();
  expect(copy).not.toMatch(/mất chuỗi|sắp mất|nhanh lên|đừng để/i);
  expect(errors).toEqual([]);
});

test('while the server cannot answer, the last known streak is shown as an estimate, labelled', async ({ page }) => {
  const yesterdayStatus = {
    userId: user.id, streak: 6, lastStudyDate: tokyoDay(-1), coveredThrough: tokyoDay(-1), freezes: 0, freezeProgress: 1, freezeUsedOn: '',
    today: tokyoDay(-1), studiedToday: true, goalMetToday: true, goalUnit: '', goalValue: 0, restDays: true, fetchedAt: new Date(Date.now() - DAY).toISOString(), goalSent: null,
  };
  await learner(page, { statusError: true, local: { n2_streak_status_v1: yesterdayStatus } });
  await page.goto('/');
  const stat = page.locator('[data-streak-stat]');
  await expect(stat.locator('.stat-value')).toHaveText('6 ngày', { timeout: 15_000 });
  await expect(stat).toHaveAttribute('data-streak-source', 'estimate');
  await expect(stat.locator('.streak-note')).toHaveText(/ước tính, chưa đồng bộ/);
  await expect(stat.locator('[data-streak-rest]')).toHaveText(/Ngày nghỉ 1\/7/);
});

test.describe('a device in Việt Nam (v114)', () => {
  test.use({ timezoneId: 'Asia/Ho_Chi_Minh' });

  for (const [timeZone, boundary] of [['Asia/Saigon', ''], ['Asia/Tokyo', 'Ngày chuỗi học theo giờ Tokyo — ngày mới bắt đầu lúc 22:00 giờ trên máy này.']]) {
    test(`an account counting in ${timeZone} ${boundary ? 'says when its day begins here' : 'needs no line about it'}`, async ({ page }) => {
      const today = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
      const writes = await learner(page, { status: serverStatus({ today, last_study_date: today, covered_through: today, time_zone: timeZone }) });
      // The card is on screen before the account has answered: the line comes with the answer.
      await page.goto('/#/profile');
      const card = page.locator('.profile-streak');
      await expect(card.locator('[data-streak-value]')).toHaveText('4', { timeout: 15_000 });
      await expect(card.locator('[data-streak-boundary]')).toHaveText(boundary);
      await expect(card.locator('[data-streak-boundary]')).toBeVisible({ visible: Boolean(boundary) });
      expect(writes.zones).toContain('Asia/Saigon'); // Chrome's name for the zone
      await page.goto('/#/');
      await expect(page.locator('[data-streak-stat] .stat-value')).toHaveText('4 ngày', { timeout: 15_000 });
      await expect(page.locator('[data-streak-stat] .streak-boundary')).toHaveText(boundary ? [boundary] : []);
    });
  }
});

test('Cài đặt → Lịch ôn: keyboard-operable, saved, and readable in both themes from 360px', async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem('n2_preview_v1', '1'));
  await page.route('**/config.json', (route) => route.fulfill({ json: { url: SUPABASE, anonKey: 'local-fixture' } }));
  await page.route(`${SUPABASE}/**`, (route) => route.fulfill({ status: 401, json: {} }));
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/');
  await page.locator('#btn-settings').click();
  const dialog = page.getByRole('dialog', { name: 'Cài đặt' });
  // Collapsed by default, so the dialog stays a small sheet on a phone.
  const section = dialog.locator('[data-scheduler]');
  await expect(section).not.toHaveAttribute('open', '');
  await section.locator('summary').focus();
  await page.keyboard.press('Enter');
  await expect(section).toHaveAttribute('open', '');
  const fsrs = dialog.getByRole('checkbox', { name: 'Lịch ôn thông minh (FSRS)' });
  await expect(fsrs).toBeChecked();
  const retention = dialog.getByRole('combobox', { name: 'Mức nhớ mong muốn' });
  await expect(retention).toHaveValue('0.9');
  await fsrs.focus();
  await page.keyboard.press('Space');
  await expect(fsrs).not.toBeChecked();
  await expect(retention).toBeDisabled();
  await expect(dialog.locator('[data-settings-live]')).toHaveText('Đã chuyển về lịch ôn cũ.');
  await page.keyboard.press('Space');
  await expect(retention).toBeEnabled();
  await retention.selectOption('0.85');
  await dialog.getByRole('combobox', { name: 'Ôn tối đa mỗi ngày' }).selectOption('50');
  await dialog.getByRole('combobox', { name: 'Bài mới tối đa mỗi ngày' }).selectOption('2');
  await dialog.getByRole('checkbox', { name: /Chia đều phần ôn còn tồn/ }).uncheck();
  await expect(dialog.getByRole('combobox', { name: 'Chia trong' })).toBeDisabled();
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('n2_settings_v2')).scheduler);
  expect(saved).toEqual({ fsrs: true, retention: 0.85, reviewsPerDay: 50, newLessonsPerDay: 2, spreadBacklog: false, backlogDays: 7 });
  for (const theme of ['Sáng', 'Tối']) {
    await dialog.getByRole('radio', { name: theme }).check({ force: true });
    const overflow = await dialog.evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    const colors = await dialog.locator('#settings-retention').evaluate((el) => [getComputedStyle(el).color, getComputedStyle(el).backgroundColor]);
    expect(colors[0]).not.toBe(colors[1]);
    await expectNoSeriousAxe(page, '[data-scheduler]');
  }
  // Reopened, the dialog shows what was saved.
  await page.keyboard.press('Escape');
  await page.locator('#btn-settings').click();
  await expect(page.locator('[data-scheduler] summary')).toContainText('FSRS 85% · 50 mục/ngày');
  await page.locator('[data-scheduler] summary').click();
  await expect(page.getByRole('combobox', { name: 'Ôn tối đa mỗi ngày' })).toHaveValue('50');
});

test('a 300-item backlog is spread over the week in today\'s session, and the cap is explained', async ({ page }) => {
  await learner(page, { status: serverStatus(), local: { n2_reviews_v1: overdue(300) } });
  await page.goto('/#/session');
  const note = page.locator('[data-session-load]');
  await expect(note).toContainText('chia đều', { timeout: 15_000 });
  await expect(note).toContainText('khoảng 43 mục tồn');
  await expect(note).toContainText('257 mục');
  // The stats page plans the same load.
  await page.goto('/#/stats');
  await expect(page.locator('[data-stats-forecast-summary]')).toContainText('Có 300 mục tồn từ trước, được chia khoảng 43 mục mỗi ngày trong 7 ngày.');
  await expect(page.locator('.forecast__day.is-today .forecast__count')).toHaveText('43');
  await expect(page.locator('[data-stats-recall]')).toContainText('mục tiêu 90%');
  await expectNoSeriousAxe(page, '.stats-page');
});

test('with spreading off, the daily cap holds the rest for later days', async ({ page }) => {
  await learner(page, { status: serverStatus(), local: { n2_reviews_v1: overdue(300), n2_settings_v2: { scheduler: { spreadBacklog: false, reviewsPerDay: 100 } } } });
  await page.goto('/#/session');
  await expect(page.locator('[data-session-load]')).toContainText('200 mục đến hạn vượt giới hạn ôn mỗi ngày', { timeout: 15_000 });
});

test('against a database without the v51 migration the app keeps working on the old columns', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const review = {
    key: 'k1d1:q0', lessonId: 'k1d1', categoryId: 'kanji', source: 'lesson-book', prompt: '問', options: ['一', '二'], correctIndex: 0,
    correctAnswer: '一', selectedAnswer: '一', attempts: 5, correctAttempts: 5, lapses: 0, intervalDays: 120, lastResult: 'correct',
    lastReviewedAt: new Date(Date.now() - DAY).toISOString(), dueAt: new Date(Date.now() + 119 * DAY).toISOString(),
  };
  review.fsrs = { s: 120, d: 4, reps: 5, lapses: 0, run: 5, state: 'review', at: review.lastReviewedAt };
  const writes = await learner(page, {
    v51: false,
    profile: { display_name: 'Learner', avatar_type: 'preset', avatar_data: 'fox', streak: 2, last_study_date: tokyoDay() },
    local: { n2_reviews_v1: [review], n2_settings_v2: { dailyGoal: { unit: 'minutes', value: 20 } } },
  });
  await page.goto('/');
  const stat = page.locator('[data-streak-stat]');
  await expect(stat.locator('.stat-value')).toHaveText('2 ngày', { timeout: 15_000 });
  await expect(stat.locator('[data-streak-rest]')).toHaveCount(0);
  await expect.poll(() => writes.reviews.length).toBeGreaterThan(0);
  const sent = writes.reviews.find((row) => row.review_key === 'k1d1:q0');
  expect('fsrs' in sent).toBe(false);
  expect(sent.interval_days).toBe(60);
  expect(sent.due_at).toBe(review.dueAt);
  // The card stays on this device.
  const kept = await page.evaluate(() => JSON.parse(localStorage.getItem('n2_reviews_v1')).find((row) => row.key === 'k1d1:q0'));
  expect(kept.fsrs.s).toBe(120);
  expect(writes.patches.some((patch) => 'daily_goal_unit' in patch)).toBe(false);
  expect(errors).toEqual([]);
});

test('a self-graded recall card offers Dễ, which schedules the card further out', async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem('n2_preview_v1', '1'));
  await page.route('**/config.json', (route) => route.fulfill({ json: { url: SUPABASE, anonKey: 'local-fixture' } }));
  await page.route(`${SUPABASE}/**`, (route) => route.fulfill({ status: 401, json: {} }));
  await page.goto('/#/lesson/g1d1');
  const reveal = page.locator('[data-action="recall-flip"]');
  await reveal.scrollIntoViewIfNeeded({ timeout: 15_000 });
  await reveal.click();
  const easy = page.getByRole('button', { name: /^Dễ/ });
  await expect(easy).toBeVisible();
  await easy.click();
  const card = await page.evaluate(() => JSON.parse(localStorage.getItem('n2_reviews_v1') || '[]').find((row) => row.source === 'flashcard'));
  expect(card.selectedAnswer).toBe('Dễ');
  expect(card.lastResult).toBe('correct');
  expect(card.intervalDays).toBeGreaterThanOrEqual(14);
});
