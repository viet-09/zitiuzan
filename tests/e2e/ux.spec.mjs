// UX layer: preview without an account, dark theme, phone layout, lazily
// loaded routes, the first-run card and "Học tiếp".
// Signed-in cases use the same isolated Supabase fixtures as returning.spec.mjs.
import { test, expect } from './support/test.mjs';
import axeCore from 'axe-core';
import { USER_SCOPED_STORAGE_KEYS } from '../../js/account-storage.js';

test.use({ serviceWorkers: 'block' });

const user = { id: 'learner-ux', email: 'ux@example.com', user_metadata: {}, app_metadata: {} };

/** A signed-in learner. `fresh` = nothing recorded yet (no progress, reviews or exams). */
async function account(page, baseURL, { fresh = false } = {}) {
  await page.route('**/config.json', (route) => route.fulfill({ json: { url: baseURL, anonKey: 'local-fixture' } }));
  await page.addInitScript((u) => {
    localStorage.setItem('n2_migrated_v1', '1');
    localStorage.setItem('n2_sb_session', JSON.stringify({
      access_token: 'isolated-test', refresh_token: 'isolated-test', expires_at: Math.floor(Date.now() / 1000) + 3600, user: u,
    }));
  }, user);
  await page.route('**/functions/v1/**', (route) => route.fulfill({ json: { exams: [] } }));
  await page.route('**/auth/v1/user', (route) => route.fulfill({ json: user }));
  await page.route('**/rest/v1/**', (route) => {
    const request = route.request();
    const table = new URL(request.url()).pathname.split('/').pop();
    if (request.method() !== 'GET') return route.fulfill({ json: [] });
    const rows = fresh ? { user_profiles: [{ display_name: '', avatar_type: 'fox', streak: 0 }] } : {
      learning_progress: [{ lesson_id: 'k1d1' }],
      user_profiles: [{ display_name: 'Learner', avatar_type: 'fox', streak: 2 }],
    };
    return route.fulfill({ json: rows[table] || [] });
  });
}

async function realLocalStorage(page) {
  // storageState reads the browser's storage directly, past the preview shadow.
  const state = await page.context().storageState();
  const origin = state.origins.find((entry) => entry.origin === new URL(page.url()).origin);
  return Object.fromEntries((origin?.localStorage || []).map(({ name, value }) => [name, value]));
}

async function expectNoSeriousAxe(page, label) {
  await page.evaluate(axeCore.source);
  const result = await page.evaluate(async () => axe.run(document, {
    runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] },
  }));
  const serious = result.violations.filter((item) => ['serious', 'critical'].includes(item.impact));
  expect(serious, `${label}\n${serious.map((item) => `${item.id}: ${item.help} ${item.nodes.slice(0, 5).map((n) => n.target).join(' ')}`).join('\n')}`).toEqual([]);
}

test.describe('preview without an account', () => {
  test('browse, read a lesson and try a question; account actions ask for sign-in; nothing is kept', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Xem thử không đăng nhập' }).click();
    const bar = page.getByRole('complementary', { name: 'Chế độ xem thử' });
    await expect(bar).toContainText('Đang xem thử');
    await expect(bar).toContainText('Đăng nhập để lưu tiến độ');
    await expect(bar.getByRole('button', { name: 'Đăng nhập' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Hôm nay học gì?' })).toBeVisible();
    await expect(page.locator('#onboarding')).toBeHidden();

    // A daily goal belongs to an account.
    const goal = page.locator('.goal-card');
    await goal.getByRole('radio', { name: '20 phút' }).click();
    const nudge = page.getByRole('dialog', { name: /Đăng nhập để đặt mục tiêu mỗi ngày/ });
    await expect(nudge).toBeVisible();
    await expect(nudge.getByRole('button', { name: 'Đăng nhập bằng Google' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(nudge).toHaveCount(0);
    await expect(goal.getByRole('radio', { name: '20 phút' })).not.toBeChecked();

    // The curriculum and a lesson are open to read; a reload stays in preview.
    await page.goto('/#/curriculum');
    await expect(bar).toBeVisible();
    await expect(page.locator('.curriculum-browser, .curriculum-page').first()).toBeVisible();
    await page.goto('/#/lesson/k1d1');
    await expect(page.locator('#lesson-content .content-section').first()).toBeVisible();
    const question = page.locator('#lesson-practice .quiz-question, .quiz-question').first();
    await question.locator('.quiz-option').first().click();
    await expect(question).toHaveClass(/answered|is-answered|correct|wrong/);

    await page.getByRole('button', { name: /Đánh dấu đã học/ }).first().click();
    const save = page.getByRole('dialog', { name: /Đăng nhập để lưu tiến độ/ });
    await expect(save).toBeVisible();
    await save.getByRole('button', { name: 'Để sau' }).click();
    await expect(save).toHaveCount(0);

    // Account-only pages explain themselves instead of failing.
    for (const [route, title] of [['#/review', 'Ôn tập theo lịch'], ['#/tutor', 'Gia sư AI'], ['#/exam', 'Thi thử JLPT N2'], ['#/stats', 'Thống kê học tập'], ['#/profile', 'Hồ sơ cá nhân'], ['#/leaderboard', 'Bảng xếp hạng']]) {
      await page.goto(`/${route}`);
      await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
      await expect(page.locator('.account-required').getByRole('button', { name: 'Đăng nhập bằng Google' })).toBeVisible();
    }
    await page.locator('.account-required').getByRole('link', { name: 'Tiếp tục xem giáo trình' }).click();
    await expect(page).toHaveURL(/#\/curriculum$/);

    // Nothing a later sign-in would claim was written.
    const stored = await realLocalStorage(page);
    for (const key of USER_SCOPED_STORAGE_KEYS) expect(stored[key], key).toBeUndefined();
    expect(stored.n2_guest_mode_v1).toBeUndefined();
    expect(Object.keys(stored).filter((key) => /progress|review|activity|streak/.test(key))).toEqual([]);
  });

  test('a new tab starts at the gate again, and leftovers of an expired account stay hidden', async ({ page, context }) => {
    await page.addInitScript(() => {
      if (!sessionStorage.getItem('seeded')) {
        sessionStorage.setItem('seeded', '1');
        localStorage.setItem('n2_progress_v2', JSON.stringify({ g1d1: true, g1d2: true }));
      }
    });
    await page.goto('/');
    await page.getByRole('button', { name: 'Xem thử không đăng nhập' }).click();
    await page.goto('/#/curriculum');
    await expect(page.locator('.complete-btn.is-done, [data-lesson-done="true"]')).toHaveCount(0);
    const fresh = await context.newPage();
    await fresh.goto('/');
    await expect(fresh.getByRole('heading', { name: 'Bắt đầu học N2' })).toBeVisible();
    await expect(fresh.locator('#app')).toHaveAttribute('inert', '');
  });
});

test('closing a dialog that was opened over another keeps the page behind them locked', async ({ page }) => {
  await page.goto('/');
  const gate = page.getByRole('dialog', { name: 'Bắt đầu học N2' });
  await expect(gate).toBeVisible();
  await page.evaluate(async () => { (await import('/js/quick-search.js')).openShortcutHelp(); });
  await expect(page.locator('.learn-keys')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.learn-keys')).toHaveCount(0);
  await expect(gate).toBeVisible();
  await expect(page.locator('body')).toHaveClass(/modal-open/);
});

test('a sign-in that arrives while the gate is open starts the app as that learner', async ({ page, baseURL }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Bắt đầu học N2' })).toBeVisible();
  await account(page, baseURL); // from now on the backend knows the learner
  await page.evaluate((u) => {
    localStorage.setItem('n2_sb_session', JSON.stringify({
      access_token: 'isolated-test', refresh_token: 'isolated-test', expires_at: Math.floor(Date.now() / 1000) + 3600, user: u,
    }));
    window.dispatchEvent(new Event('visibilitychange')); // the learner comes back to this tab
  }, user);
  await expect(page.getByRole('heading', { name: 'Hôm nay học gì?' })).toBeVisible();
  await expect(page.locator('.auth-modal')).toHaveCount(0);
});

test.describe('dark theme', () => {
  test('Cài đặt switches the theme, it persists, and both themes pass axe AA', async ({ page, baseURL }) => {
    await account(page, baseURL);
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Hôm nay học gì?' })).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await expectNoSeriousAxe(page, 'dashboard light');

    await page.locator('#btn-settings').click();
    const dialog = page.getByRole('dialog', { name: 'Cài đặt' });
    await expect(dialog.getByRole('radio', { name: 'Theo hệ thống' })).toBeChecked();
    await dialog.getByRole('radio', { name: 'Tối' }).check();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(page.locator('meta[name="theme-color"]').first()).toHaveAttribute('content', '#151412');
    await dialog.getByRole('button', { name: 'Xong' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.locator('#btn-settings')).toBeFocused();

    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    const background = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    expect(background).toBe('rgb(21, 20, 18)');
    await expect(page.getByRole('heading', { name: 'Hôm nay học gì?' })).toBeVisible();
    await expectNoSeriousAxe(page, 'dashboard dark');

    for (const [route, ready] of [['#/lesson/g1d1', '#lesson-content .content-section'], ['#/stats', '#app [data-route-heading]']]) {
      for (const theme of ['dark', 'light']) {
        await page.evaluate((value) => localStorage.setItem('n2_theme_v1', value), theme);
        await page.goto(`/${route}`);
        await page.reload();
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
        await expect(page.locator(ready).first()).toBeVisible();
        await expectNoSeriousAxe(page, `${route} ${theme}`);
      }
    }

    // "Theo hệ thống" follows the OS.
    await page.locator('#btn-settings').click();
    await page.getByRole('dialog', { name: 'Cài đặt' }).getByRole('radio', { name: 'Theo hệ thống' }).check();
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await page.emulateMedia({ colorScheme: 'light' });
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    expect(await page.evaluate(() => localStorage.getItem('n2_theme_v1'))).toBeNull();
  });

  test('the system dark preference applies before first paint', async ({ page, baseURL }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await account(page, baseURL);
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe('dark');
  });
});

test.describe('phone layout at 390px', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('tab bar labels are legible, targets are 44px, and small dialogs are sheets', async ({ page, baseURL }) => {
    await account(page, baseURL);
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Hôm nay học gì?' })).toBeVisible();
    const nav = page.locator('.bottom-nav');
    await expect(nav).toBeVisible();
    const labels = await nav.locator('.nav-btn-vi').evaluateAll((items) => items.map((item) => parseFloat(getComputedStyle(item).fontSize)));
    expect(labels.length).toBe(5);
    for (const size of labels) expect(size).toBeGreaterThanOrEqual(10.5);
    const targets = await nav.locator('.nav-btn').evaluateAll((items) => items.map((item) => item.getBoundingClientRect()).map(({ width, height }) => ({ width, height })));
    for (const box of targets) {
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.width).toBeGreaterThanOrEqual(44);
    }
    const masthead = await page.locator('.masthead-bar').evaluate((bar) => parseFloat(getComputedStyle(bar).fontSize));
    expect(masthead).toBeGreaterThanOrEqual(11);

    // One account entry: the avatar in the masthead, a 44px target.
    const avatar = page.locator('#btn-account');
    await expect(avatar).toBeVisible();
    const avatarBox = await avatar.boundingBox();
    expect(avatarBox.width).toBeGreaterThanOrEqual(44);
    expect(avatarBox.height).toBeGreaterThanOrEqual(44);
    await expect(page.locator('.profile-button')).toHaveCount(0);

    // The settings dialog is a bottom sheet, not a full-screen takeover.
    await page.locator('#btn-settings').click();
    const card = page.getByRole('dialog', { name: 'Cài đặt' });
    await expect(card).toBeVisible();
    const sheet = await card.boundingBox();
    // v56 added a closed "Phát âm" row (the device's Japanese voice), so the sheet starts a
    // little higher; it still leaves the masthead in view and sits on the bottom edge.
    expect(sheet.y).toBeGreaterThan(60);
    expect(Math.round(sheet.y + sheet.height)).toBeGreaterThanOrEqual(843);
    await page.keyboard.press('Escape');
    await expect(card).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  });

  test('the sign-in gate is a compact sheet on a phone', async ({ page }) => {
    await page.goto('/');
    const card = page.getByRole('dialog', { name: 'Bắt đầu học N2' });
    await expect(card).toBeVisible();
    const box = await card.boundingBox();
    expect(box.y).toBeGreaterThan(100);
    await expect(card.getByRole('button', { name: 'Xem thử không đăng nhập' })).toBeInViewport();
  });
});

test.describe('lazily loaded routes', () => {
  test('exam and tutor load their modules on first visit', async ({ page, baseURL }) => {
    await account(page, baseURL);
    const loaded = [];
    page.on('request', (request) => {
      const match = new URL(request.url()).pathname.match(/\/js\/(exam|tutor|voice|live|lesson)\.js$/);
      if (match) loaded.push(match[1]);
    });
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Hôm nay học gì?' })).toBeVisible();
    // The idle-time lesson preload may already have pulled in tutor.js (the
    // lesson page imports it); nothing else heavy loads before it is visited.
    const eager = loaded.filter((name) => ['exam', 'voice', 'live'].includes(name)
      || (name === 'tutor' && !loaded.includes('lesson')));
    expect(eager).toEqual([]);

    await page.goto('/#/exam');
    await expect(page.locator('#app [data-route-heading]').first()).toBeVisible();
    await expect(page.locator('.route-skeleton')).toHaveCount(0);
    expect(loaded).toContain('exam');

    await page.goto('/#/tutor');
    await expect(page.locator('.chat-wrap')).toBeVisible();
    await expect(page.getByRole('textbox', { name: /câu trả lời/i })).toBeVisible();
    expect(loaded).toContain('tutor');
  });

  test('a route whose module fails to load offers a retry', async ({ page, baseURL }) => {
    await account(page, baseURL);
    await page.route('**/js/leaderboard.js*', (route) => route.abort());
    await page.goto('/#/leaderboard');
    const error = page.locator('.route-error');
    await expect(error).toBeVisible();
    await expect(error.getByRole('button', { name: 'Thử lại' })).toBeVisible();
    await expect(error.getByRole('link', { name: /Về trang Hôm nay/ })).toBeVisible();
  });
});

test.describe('first run and Học tiếp', () => {
  test('onboarding sets an exam date and a daily goal, then hands off to placement', async ({ page, baseURL }) => {
    await account(page, baseURL, { fresh: true });
    await page.goto('/');
    const card = page.locator('#onboarding');
    await expect(card.getByRole('heading', { name: 'Bạn định thi JLPT N2 kỳ nào?' })).toBeVisible();
    await expect(card.locator('[aria-current="step"]')).toContainText('Mục tiêu');
    await card.locator('[data-onboarding-date]').first().click();

    await expect(card.getByRole('heading', { name: 'Mỗi ngày bạn dành bao lâu?' })).toBeFocused();
    await card.getByRole('button', { name: /20 phút/ }).click();

    await expect(card.getByRole('heading', { name: 'Bắt đầu từ đâu?' })).toBeVisible();
    await expect(card).toContainText('20 phút mỗi ngày');
    await card.getByRole('button', { name: /Quay lại/ }).click();
    await expect(card.getByRole('button', { name: /20 phút/ })).toHaveAttribute('aria-pressed', 'true');
    await card.getByRole('button', { name: /20 phút/ }).click();
    await card.getByRole('button', { name: /Kiểm tra đầu vào/ }).click();
    await expect(page).toHaveURL(/#\/placement$/);

    const settings = await page.evaluate(() => JSON.parse(localStorage.getItem('n2_settings_v2') || '{}'));
    expect(settings.onboarding).toBe('done');
    expect(settings.dailyGoal).toEqual({ unit: 'minutes', value: 20 });
    expect(settings.studyMinutes).toBe(30);
    expect(settings.examTargetDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Hôm nay học gì?' })).toBeVisible();
    await expect(card).toBeHidden();
  });

  test('skipping hides the card for good; Cài đặt brings it back', async ({ page, baseURL }) => {
    await account(page, baseURL, { fresh: true });
    await page.goto('/');
    const card = page.locator('#onboarding');
    await card.getByRole('button', { name: 'Bỏ qua, tự khám phá' }).click();
    await expect(card).toBeHidden();
    await expect(page.locator('#learning-hub-title')).toBeFocused();
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Hôm nay học gì?' })).toBeVisible();
    await expect(card).toBeHidden();
    await page.locator('#btn-settings').click();
    await page.getByRole('button', { name: 'Xem lại hướng dẫn bắt đầu' }).click();
    await expect(card.getByRole('heading', { name: 'Bạn định thi JLPT N2 kỳ nào?' })).toBeVisible();
  });

  test('Học tiếp reopens the lesson part the learner was in', async ({ page, baseURL }) => {
    await account(page, baseURL);
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Hôm nay học gì?' })).toBeVisible();
    await expect(page.locator('.resume-card')).toHaveCount(0);

    await page.goto('/#/lesson/g1d1');
    await expect(page.locator('#lesson-practice')).toBeAttached();
    await page.locator('#lesson-practice').scrollIntoViewIfNeeded();
    await page.mouse.wheel(0, 200);
    await page.waitForTimeout(1800);
    await page.goto('/#/');
    const resume = page.locator('.resume-card');
    await expect(resume).toBeVisible();
    await expect(resume).toContainText('Học tiếp');
    await expect(resume).toContainText('Luyện tập');
    await expect(resume).toContainText(/vừa xong|phút trước/);
    await resume.getByRole('button', { name: /Học tiếp/ }).click();
    await expect(page).toHaveURL(/#\/lesson\/g1d1$/);
    await expect.poll(async () => page.evaluate(() => {
      const practice = document.getElementById('lesson-practice');
      if (!practice) return false;
      const box = practice.getBoundingClientRect();
      return box.top < innerHeight && box.bottom > 0;
    })).toBe(true);
  });
});
