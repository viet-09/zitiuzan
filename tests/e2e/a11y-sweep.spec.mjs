// Accessibility sweep: axe-core over every route and dialog, in the light and
// the dark theme, on a phone (390px) and a desktop (1440px) viewport.
// Serious and critical violations fail; everything axe finds is written to
// $A11Y_REPORT (JSON lines) when that variable is set, for the audit report.
// Signed-in screens use an isolated Supabase fixture on a *.supabase.co host
// the CSP allows, so nothing leaves the test.
import { test, expect } from '@playwright/test';
import axeCore from 'axe-core';
import fs from 'node:fs';

test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });

const SUPABASE = 'https://fixture.supabase.co';
const user = { id: 'learner-a11y', aud: 'authenticated', role: 'authenticated', email: 'a11y@example.com', user_metadata: {}, app_metadata: {} };
const LEADERS = [
  { user_id: 'learner-a11y', rank: 1, display_name: 'Learner', completion_percent: 12, total_study_ms: 7_200_000, today_study_ms: 900_000, streak: 3, avatar_type: 'fox' },
  { user_id: 'other', rank: 2, display_name: 'Bạn học', completion_percent: 8, total_study_ms: 3_600_000, today_study_ms: 0, streak: 1, avatar_type: 'cat' },
];

/**
 * mode: 'gate' (no session), 'preview' (Xem thử), 'account' (a learner with
 * some progress) or 'fresh' (a learner with nothing recorded yet).
 */
async function setUp(page, mode) {
  await page.route('**/config.json', (route) => route.fulfill({ json: { url: SUPABASE, anonKey: 'local-fixture' } }));
  await page.route(`${SUPABASE}/**`, (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname === '/auth/v1/user') {
      return mode === 'account' || mode === 'fresh' ? route.fulfill({ json: user }) : route.fulfill({ status: 401, json: {} });
    }
    if (url.pathname.startsWith('/functions/v1/exam-fetch')) {
      return route.fulfill({ json: { exams: [{ level: 'N2', sitting: '2010-07' }, { level: 'N2', sitting: '2012-12' }] } });
    }
    if (url.pathname.startsWith('/functions/v1/')) return route.fulfill({ json: {} });
    if (url.pathname === '/rest/v1/rpc/get_leaderboard') return route.fulfill({ json: LEADERS });
    if (request.method() !== 'GET') return route.fulfill({ json: [] });
    const table = url.pathname.split('/').pop();
    const rows = mode === 'fresh'
      ? { user_profiles: [{ display_name: '', avatar_type: 'fox', streak: 0 }] }
      : { learning_progress: [{ lesson_id: 'k1d1' }, { lesson_id: 'g1d1' }], user_profiles: [{ display_name: 'Learner', avatar_type: 'fox', streak: 3 }] };
    return route.fulfill({ json: rows[table] || [] });
  });
  if (mode === 'account' || mode === 'fresh') {
    await page.addInitScript((u) => {
      localStorage.setItem('n2_migrated_v1', '1');
      localStorage.setItem('n2_sb_session', JSON.stringify({
        access_token: 'isolated-test', refresh_token: 'isolated-test', token_type: 'bearer',
        expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: u,
      }));
    }, user);
  }
  if (mode === 'preview') {
    await page.addInitScript(() => sessionStorage.setItem('n2_preview_v1', '1'));
  }
}

const heading = (name) => async (page) => {
  await expect(page.getByRole('heading', { name }).first()).toBeVisible();
};
const dialog = (name) => async (page) => {
  await expect(page.getByRole('dialog', { name }).first()).toBeVisible();
};
const lessonReady = async (page) => {
  await expect(page.locator('#lesson-content .content-section, .lesson-page .content-section').first()).toBeVisible();
};

export const SCENARIOS = [
  { name: 'sign-in gate', mode: 'gate', path: '/', ready: dialog('Bắt đầu học N2') },
  { name: 'preview dashboard', mode: 'preview', path: '/', ready: async (page) => {
    await expect(page.getByRole('complementary', { name: 'Chế độ xem thử' })).toBeVisible();
    await heading('Hôm nay học gì?')(page);
  } },
  { name: 'preview account page', mode: 'preview', path: '/#/review', ready: heading('Ôn tập theo lịch') },
  { name: 'dashboard', mode: 'account', path: '/', ready: heading('Hôm nay học gì?') },
  { name: 'onboarding', mode: 'fresh', path: '/', ready: async (page) => { await expect(page.locator('#onboarding')).toBeVisible(); } },
  { name: 'settings dialog', mode: 'account', path: '/', ready: heading('Hôm nay học gì?'),
    open: async (page) => { await page.locator('#btn-settings').click(); await dialog('Cài đặt')(page); } },
  { name: 'curriculum', mode: 'account', path: '/#/curriculum', ready: async (page) => {
    await expect(page.locator('.curriculum-browser, .curriculum-page').first()).toBeVisible();
  } },
  ...['k1d1', 'v1d1', 'g1d1', 'r1d4', 'l3d3'].map((id) => ({ name: `lesson ${id}`, mode: 'account', path: `/#/lesson/${id}`, ready: lessonReady })),
  { name: 'book viewer', mode: 'account', path: '/#/lesson/k1d2', ready: lessonReady,
    open: async (page) => {
      await page.getByRole('button', { name: 'Xem trang sách' }).first().click();
      await expect(page.locator('.book-viewer-strip')).toBeVisible();
    } },
  { name: 'kanji sheet', mode: 'account', path: '/#/lesson/k1d1', ready: lessonReady,
    open: async (page) => {
      await page.locator('[data-action="practice-sheet"]').first().click();
      await expect(page.locator('.kanji-sheet-card')).toBeVisible();
    } },
  { name: 'kanji writing pad', mode: 'account', path: '/#/lesson/k1d1', ready: lessonReady,
    open: async (page) => {
      await page.locator('[data-action="practice-kanji"]').first().click();
      await expect(page.locator('.kanji-writing-card')).toBeVisible();
    } },
  { name: 'review', mode: 'account', path: '/#/review', ready: async (page) => {
    await expect(page.locator('.review-session').first()).toBeVisible();
  } },
  { name: 'stats', mode: 'account', path: '/#/stats', ready: heading('Nhịp học của bạn') },
  { name: 'exam picker', mode: 'account', path: '/#/exam', ready: async (page) => {
    await expect(page.locator('[data-action="pick-exam"]').first()).toBeVisible();
  } },
  { name: 'tutor', mode: 'account', path: '/#/tutor', ready: async (page) => {
    await expect(page.getByRole('textbox', { name: 'Câu trả lời hoặc câu hỏi cho gia sư' })).toBeVisible();
  } },
  { name: 'profile', mode: 'account', path: '/#/profile', ready: async (page) => {
    await expect(page.locator('[data-action="edit-profile"]')).toBeVisible();
  } },
  { name: 'profile dialog', mode: 'account', path: '/#/profile', ready: async (page) => {
    await expect(page.locator('[data-action="edit-profile"]')).toBeVisible();
  }, open: async (page) => {
    await page.locator('[data-action="edit-profile"]').click();
    await expect(page.locator('.profile-modal__card')).toBeVisible();
  } },
  { name: 'leaderboard', mode: 'account', path: '/#/leaderboard', ready: async (page) => {
    await expect(page.locator('.lb-table tbody tr').first()).toBeVisible();
  } },
];

const VIEWPORTS = [{ width: 390, height: 844 }, { width: 1440, height: 900 }];

async function scan(page) {
  await page.evaluate(axeCore.source);
  return page.evaluate(async () => {
    const result = await window.axe.run(document, { resultTypes: ['violations'] });
    return result.violations.map((v) => ({
      id: v.id, impact: v.impact, help: v.help,
      nodes: v.nodes.slice(0, 6).map((n) => ({ target: n.target.join(' '), summary: (n.failureSummary || '').split('\n').slice(0, 3).join(' ') })),
      count: v.nodes.length,
    }));
  });
}

for (const scenario of SCENARIOS) {
  for (const theme of ['light', 'dark']) {
    test(`axe: ${scenario.name} (${theme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: theme });
      await setUp(page, scenario.mode);
      const problems = [];
      for (const viewport of VIEWPORTS) {
        await page.setViewportSize(viewport);
        // A fresh document per viewport: a hash-only goto would keep the last one's dialog open.
        await page.goto('about:blank');
        await page.goto(scenario.path);
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
        await scenario.ready(page);
        if (scenario.open) await scenario.open(page);
        // Let late paints (lazy avatars, furigana, the fox) settle.
        await page.waitForTimeout(300);
        const violations = await scan(page);
        if (process.env.A11Y_REPORT) {
          fs.appendFileSync(process.env.A11Y_REPORT, `${JSON.stringify({ scenario: scenario.name, theme, width: viewport.width, violations })}\n`);
        }
        for (const v of violations) {
          if (v.impact === 'serious' || v.impact === 'critical') {
            problems.push(`${viewport.width}px ${v.id} (${v.impact}): ${v.help}\n    ${v.nodes.map((n) => `${n.target} — ${n.summary}`).join('\n    ')}`);
          }
        }
      }
      expect(problems, problems.join('\n')).toEqual([]);
    });
  }
}
