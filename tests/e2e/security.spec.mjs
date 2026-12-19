// Untrusted text never becomes markup: every place that shows another
// learner's profile, an AI answer or a server row is fed <img onerror>
// payloads, and the page must show them as text without running them.
// Also runs the app under the production Content-Security-Policy and
// Permissions-Policy from vercel.json and checks nothing is blocked.
import { test, expect } from './support/test.mjs';
import { readFileSync } from 'node:fs';

test.use({ serviceWorkers: 'block' });

const MARK = 'window.__xss=(window.__xss||0)+1';
const P = `<img src=x onerror="${MARK}">`;
const ATTR = `x" onmouseover="${MARK}" data-x="`;
const RUBY = `{漢<img src=x onerror=${MARK}>|か<img src=x onerror=${MARK}>}`;
const user = { id: '00000000-0000-4000-8000-0000000000aa', email: 'learner@example.invalid', user_metadata: {}, app_metadata: {} };

async function account(page, { profile = {}, rows = {}, functions = {}, rpc = {} } = {}) {
  const origin = new URL(test.info().project.use.baseURL).origin;
  await page.route('**/config.json', (route) => route.fulfill({ json: { url: origin, anonKey: 'local-fixture' } }));
  await page.addInitScript(({ user, P, RUBY }) => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.setItem('n2_migrated_v1', '1');
    localStorage.setItem('n2_onboarding_v1', JSON.stringify({ done: true }));
    localStorage.setItem('n2_sb_session', JSON.stringify({
      access_token: 'isolated-test', refresh_token: 'isolated-test', expires_at: Math.floor(Date.now() / 1000) + 3600, user,
    }));
    localStorage.setItem('n2_tutor_v2', JSON.stringify([
      { role: 'user', text: P },
      { role: 'model', text: `${P} ${RUBY}` },
    ]));
  }, { user, P, RUBY });
  await page.route('**/auth/v1/user', (route) => route.fulfill({ json: user }));
  await page.route('**/functions/v1/**', (route) => {
    const name = new URL(route.request().url()).pathname.split('/').pop();
    const handler = functions[name];
    if (handler) return route.fulfill({ json: handler(route.request()) });
    return route.fulfill({ json: name === 'exam-fetch' ? { exams: [] } : {} });
  });
  await page.route('**/rest/v1/**', (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const parts = url.pathname.split('/');
    if (parts.at(-2) === 'rpc') {
      const handler = rpc[parts.at(-1)];
      return route.fulfill({ json: handler ? handler(request) : [] });
    }
    if (request.method() !== 'GET') return route.fulfill({ json: [] });
    const table = parts.at(-1);
    const all = {
      user_profiles: [{ display_name: 'Learner', avatar_type: 'preset', avatar_data: 'fox', streak: 1, ...profile }],
      ...rows,
    };
    return route.fulfill({ json: all[table] || [] });
  });
}

/** No payload ran and none of them turned into an element. */
async function expectInert(page) {
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => window.__xss || 0)).toBe(0);
  expect(await page.locator('img[onerror], [onmouseover], img[src="x"]').count()).toBe(0);
  // Hovering everything would fire an injected handler.
  await page.mouse.move(10, 10);
  await page.mouse.move(400, 400);
  expect(await page.evaluate(() => window.__xss || 0)).toBe(0);
}

test('leaderboard names, avatars and ids from other learners stay text', async ({ page }) => {
  const evilAvatar = `data:image/png;base64,AA" onerror="${MARK}`;
  await account(page, {
    rpc: {
      get_leaderboard: () => [
        { rank: 1, user_id: ATTR, display_name: P, avatar_type: 'upload', avatar_data: null, has_avatar_photo: true,
          streak: P, completion_percent: P, total_study_ms: 3_600_000, today_study_ms: 60_000, completed_count: 3 },
        { rank: `${P}`, user_id: 'b', display_name: `javascript:${MARK}`, avatar_type: 'preset', avatar_data: `fox" onerror="${MARK}`,
          has_avatar_photo: false, streak: 1, completion_percent: 1, total_study_ms: 0, today_study_ms: 0, completed_count: 1 },
      ],
      get_leaderboard_avatar: () => [{ user_id: ATTR, avatar_type: 'upload', avatar_data: evilAvatar }],
    },
  });
  await page.goto('/#/leaderboard');
  await expect(page.locator('.lb-table')).toContainText('<img src=x onerror=');
  await expectInert(page);
});

test('a profile name and an AI tutor reply are shown, never executed', async ({ page }) => {
  await account(page, { profile: { display_name: P } });
  await page.goto('/#/tutor');
  await expect(page.locator('#tutor-messages')).toContainText('<img src=x onerror=');
  await expectInert(page);
  await page.goto('/#/profile');
  await expect(page.locator('main')).toBeVisible();
  await expectInert(page);
});

test('exam history and AI exam explanations stay text', async ({ page }) => {
  const sitting = '2099-07';
  await account(page, {
    rows: {
      exam_attempts: [{ id: '00000000-0000-4000-8000-000000000e01', jlpt_level: P, source_file: P, created_at: '2026-09-12T00:00:00Z',
        score: { total: P, max: 2, percentage: '50%' }, detailed_review: [] }],
    },
    functions: {
      'exam-fetch': (request) => {
        const body = request.postDataJSON() || {};
        if (!body.sitting) return { exams: [{ level: 'N2', sitting }] };
        return { level: 'N2', sitting, sections: [{ id: 'vocab_grammar', parts: [{ part: P, questions: [
          { number: 1, prompt: `${P}${RUBY}`, options: [P, '二'] },
        ] }] }] };
      },
      'exam-review': () => ({
        session_id: '00000000-0000-4000-8000-000000000e02', timestamp: '2026-12-18T00:00:00Z', jlpt_level: 'N2', source_file: sitting,
        score: { total: 0, max: 1, percentage: '0%', bySection: { [P]: { correct: P, total: 1 } } },
        detailed_review: [{ question_id: P, user_answer: P, correct_answer: P, is_correct: false, answered: true, explanation: '', remediation_rule: '' }],
        weakness_tags: [], retest_generated: false, retest_questions: null,
      }),
      'exam-review-explain': () => ({
        session_id: '00000000-0000-4000-8000-000000000e02', jlpt_level: 'N2', source_file: sitting,
        score: { total: 0, max: 1, percentage: '0%', bySection: {} },
        detailed_review: [{ question_id: P, user_answer: P, correct_answer: P, is_correct: false, answered: true, explanation: P, remediation_rule: P }],
        weakness_tags: [P], retest_generated: true,
        retest_questions: [{ prompt: `${P}${RUBY}`, options: [P, 'b'], answerIndex: 0, explanation: P }],
      }),
    },
  });
  await page.goto('/#/exam');
  await expect(page.locator('.exam-history')).toContainText('<img src=x onerror=');
  await expectInert(page);
  await page.locator(`[data-sitting="${sitting}"]`).click();
  await expect(page.locator('.quiz-question').first()).toContainText('<img src=x onerror=');
  await expectInert(page);
  await page.locator('.quiz-option').first().click();
  // Language section, then listening, then the score (each part with open questions asks twice).
  const detail = page.locator('[data-action="exam-view-detail"]');
  for (let press = 0; press < 8 && !(await detail.count()); press += 1) {
    const advance = page.locator('[data-action="exam-advance"]:not([disabled])').first();
    if (await advance.count()) await advance.click();
    else await page.waitForTimeout(200);
  }
  await page.locator('[data-action="exam-view-detail"]').click();
  await expect(page.locator('.exam-review-list')).toContainText('<img src=x onerror=');
  await expect(page.locator('.exam-weakness-tags')).toContainText('<img src=x onerror=');
  await expectInert(page);
  await page.locator('[data-action="exam-start-retest"]').click();
  await expect(page.locator('[data-retest]')).toContainText('<img src=x onerror=');
  await page.locator('[data-retest] .quiz-option').first().click();
  await expectInert(page);
});

test('AI review questions and word explanations for a lesson stay text', async ({ page }) => {
  await account(page, {
    functions: {
      'lesson-review-quiz': () => ({ cached: true, questions: [
        { prompt: `${P}${RUBY}`, options: [P, `${ATTR}`, 'c'], answerIndex: 0, note: P },
      ] }),
      'gemini-proxy': () => ({ text: `${P}${RUBY}` }),
    },
  });
  await page.goto('/#/lesson/k1d1');
  const refresh = page.locator('[data-action="refresh-revision"]');
  await refresh.scrollIntoViewIfNeeded();
  await refresh.click();
  const question = page.locator('[data-revision]').first();
  await expect(question).toContainText('<img src=x onerror=');
  await question.locator('.quiz-option').first().click();
  await expect(question.locator('.quiz-explain')).toContainText('<img src=x onerror=');
  await expectInert(page);
  const word = page.locator('[data-action="explain-word"], [data-action="explain-sentence"]').first();
  await word.scrollIntoViewIfNeeded();
  await word.click();
  await expect(page.locator('.word-popup-body')).toContainText('<img src=x onerror=');
  await expectInert(page);
});

// The production headers, applied to every same-origin response. Over plain
// http `upgrade-insecure-requests` would rewrite the loopback URLs, so it is the
// one directive left out here (tests/vercel-headers.test.mjs checks it is set).
function productionHeaders() {
  const config = JSON.parse(readFileSync('vercel.json', 'utf8'));
  const all = Object.fromEntries(config.headers.find((rule) => rule.source === '/(.*)').headers.map(({ key, value }) => [key, value]));
  all['Content-Security-Policy'] = all['Content-Security-Policy'].replace(/;\s*upgrade-insecure-requests/, '');
  delete all['Strict-Transport-Security'];
  return all;
}

test('the app runs under the production CSP and permissions policy without a violation', async ({ page }) => {
  const headers = productionHeaders();
  const origin = new URL(test.info().project.use.baseURL).origin;
  await page.addInitScript(() => {
    window.__violations = [];
    document.addEventListener('securitypolicyviolation', (event) => {
      window.__violations.push(`${event.violatedDirective} ${event.blockedURI}`);
    });
  });
  await page.route(`${origin}/**`, async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, headers: { ...response.headers(), ...headers } });
  });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await page.getByRole('button', { name: /Xem thử/ }).click();
  await page.goto('/#/lesson/g1d1');
  await expect(page.locator('.lesson-page')).toBeVisible();
  await page.goto('/#/stats');
  await page.waitForTimeout(500);
  const violations = await page.evaluate(() => window.__violations);
  // fonts.googleapis.com is unreachable in the sandbox; a font that does not load is not a violation.
  expect(violations).toEqual([]);
  expect(errors).toEqual([]);
  const policy = await page.evaluate(() => ({
    microphone: document.featurePolicy?.allowsFeature?.('microphone') ?? null,
    camera: document.featurePolicy?.allowsFeature?.('camera') ?? null,
    geolocation: document.featurePolicy?.allowsFeature?.('geolocation') ?? null,
  }));
  if (policy.microphone !== null) {
    expect(policy).toEqual({ microphone: true, camera: false, geolocation: false });
  }
});
