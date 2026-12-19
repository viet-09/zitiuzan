// Real application and Supabase SDK, isolated identity and REST fixtures.
// No production login, secret, learner content or account mutation.
import { test, expect } from './support/test.mjs';
import { readFileSync } from 'node:fs';
import axe from 'axe-core';

// The separate PWA suite owns service-worker coverage. Do not let a worker
// bypass Playwright interception of the loopback auth fixture.
test.use({ serviceWorkers: 'block' });

const q = JSON.parse(readFileSync('data/book/kanji.json', 'utf8')).k1d1.practice[0];
const user = { id: 'learner-a', user_metadata: {}, app_metadata: {} };
const saved = {
  review_key: 'k1d1:q0', lesson_id: 'k1d1', category_id: 'kanji', source: 'mini-test',
  prompt: q.prompt, options: q.options, correct_index: q.answerIndex,
  correct_answer: q.options[q.answerIndex], selected_answer: q.options[q.answerIndex],
  attempts: 2, correct_attempts: 1, lapses: 1, interval_days: 1, last_result: 'correct',
  last_reviewed_at: '2026-08-01T00:00:00Z', due_at: '2026-08-02T00:00:00Z',
};
const exam = {
  id: 'exam-one', source_file: '2025-07', jlpt_level: 'N2', created_at: '2026-09-12T00:00:00Z',
  score: { percentage: '50%', total: 1, max: 2 },
  detailed_review: [
    { question_id: 'reading:p:1', user_answer: '(không trả lời)', is_correct: true },
    { question_id: 'listening:p:1', user_answer: 'wrong', is_correct: false },
  ],
};

async function account(page) {
  const writes = [];
  await page.route('**/config.json', route => route.fulfill({ json: {
    url: 'http://127.0.0.1:4173', anonKey: 'local-fixture',
  } }));
  await page.addInitScript(user => {
    localStorage.setItem('n2_migrated_v1', '1');
    localStorage.setItem('n2_sb_session', JSON.stringify({
      access_token: 'isolated-test', refresh_token: 'isolated-test', expires_at: Math.floor(Date.now()/1000)+3600, user,
    }));
  }, user);
  await page.route('**/functions/v1/exam-fetch', route => route.fulfill({ json: { exams: [] } }));
  await page.route('**/auth/v1/user', route => route.fulfill({ json: user }));
  await page.route('**/rest/v1/**', route => {
    const request = route.request();
    const url = new URL(request.url());
    const table = url.pathname.split('/').pop();
    if (request.method() !== 'GET') {
      if (table === 'learning_reviews') writes.push(request.postDataJSON());
      return route.fulfill({ json: [] });
    }
    const rows = { learning_reviews: [saved], exam_attempts: [exam], learning_progress: [{ lesson_id:'k1d1' }],
      user_profiles: [{ display_name: 'Learner', avatar_type:'fox', streak: 1 }] };
    if (['learning_reviews','exam_attempts'].includes(table) && url.searchParams.get('user_id') !== 'eq.' + user.id) {
      return route.fulfill({ status: 403, json: { message:'Missing owner filter' } });
    }
    return route.fulfill({ json: rows[table] || [] });
  });
  return writes;
}

test('duplicate IDs leave a usable picker and a failed restore preserves answers and time', async ({ page }) => {
  await account(page);
  const exams = ['2099-07', '2099-12'].map(sitting => ({ level: 'N2', sitting }));
  let offline = false;
  await page.route('**/functions/v1/exam-fetch', route => {
    const { sitting } = route.request().postDataJSON();
    if (!sitting) return route.fulfill({ json: { exams } });
    if (offline) return route.fulfill({ status: 503, json: { error: 'Thử lại sau' } });
    const q = { number: 1, prompt: '選んでください', options: ['一', '二'] };
    return route.fulfill({ json: { level: 'N2', sitting, sections: [{ id: 'vocab_grammar',
      parts: [{ part: '問題1', questions: sitting === '2099-07' ? [q, q] : [q] }] }] } });
  });
  await page.goto('/');
  await expect(page.getByText(/1 câu khớp/)).toBeVisible();
  await page.locator('[data-route="exam"].nav-btn').click();
  await page.locator('[data-sitting="2099-07"]').click();
  await expect(page.getByText(/số câu trùng/)).toBeVisible();
  await page.locator('[data-sitting="2099-12"]').click();
  await page.locator('.quiz-option').first().click();
  // v57: the time spent per section (sectionMs) keeps counting while the page is open;
  // everything else — answers, phase, deadline — must come back exactly as it was.
  const snapshot = () => page.evaluate(() => {
    const { sectionMs, ...rest } = JSON.parse(localStorage.getItem('n2_exam_session_v1'));
    return rest;
  });
  const before = await snapshot();
  expect(before.answers).toHaveLength(1);
  offline = true;
  await page.reload();
  await expect(page.getByText('Thử lại sau')).toBeVisible();
  expect(await snapshot()).toEqual(before);
  offline = false;
  await page.reload();
  await expect(page.locator('.quiz-option.is-selected')).toHaveText('一');
  expect(await snapshot()).toEqual(before);
});

test('returning learner sync, recovery, real session, mobile review and exam history', async ({ page }, testInfo) => {
  test.setTimeout(60_000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const writes = await account(page);
  await page.goto('/');
  await expect(page.getByText(/1 câu khớp/)).toBeVisible({timeout:15000});
  await expect(page.locator('.session-preview')).toContainText('Nghe');
  await expect(page.locator('.session-preview')).toContainText('Đọc');
  await expect(page.getByText(/Đọc chưa có câu thi/)).toBeVisible();
  await expect(page.locator('.auth-modal')).toHaveCount(0);
  expect(writes).toEqual([]);
  const cached = await page.evaluate(() => localStorage.getItem('n2_exam_history_cache_v1'));
  expect(cached).not.toContain('user_answer');
  for (const width of [1440,768,375]) {
    await page.setViewportSize({ width, height: width === 375 ? 812 : 960 });
    await page.screenshot({ path: testInfo.outputPath('returning-' + width + '.png'), animations:'disabled' });
    if (width < 1100) {
      const pet = await page.locator('.streak-pet-mount').boundingBox();
      const panel = await page.locator('.session-cta').boundingBox();
      expect(pet.x + pet.width).toBeLessThanOrEqual(panel.x);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  }
  // The hub shows the plan; its start button goes straight into step 1 (v51).
  await expect(page.locator('#learning-hub .session-preview')).toContainText('Nghe');
  await expect(page.locator('#learning-hub .session-preview')).toContainText('Đọc');
  await page.locator('[data-learning-route="#/session"]').click();
  await page.locator('[data-session-option="' + q.answerIndex + '"]').click();
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0]).toMatchObject({ source:'lesson-book', user_id:user.id, attempts:3, correct_attempts:2 });
  await page.locator('[data-route="exam"].nav-btn').click();
  await expect(page.locator('.exam-history-warning')).toBeVisible();
  await page.locator('[data-route="review"].nav-btn').click();
  await expect(page.getByRole('heading',{name:'Chưa có câu đến hạn ôn'})).toBeVisible();
  await page.evaluate(axe.source);
  const serious = await page.evaluate(async()=> (await axe.run(document)).violations.filter(v=>['critical','serious'].includes(v.impact)).map(v=>v.id));
  expect(serious).toEqual([]);
  expect(errors).toEqual([]);
});

test('context exercises retain the actual answer and unverified items remain neutral', async ({ page }) => {
  const writes = await account(page);
  await page.goto('/');
  await expect(page.getByText(/1 câu khớp/)).toBeVisible({timeout:15000});
  for (const [lesson, kind] of [['g1d1','order'],['g2d2','multi'],['g1d7','choice']]) {
    await page.evaluate(id => { location.hash = '#/lesson/' + id; }, lesson);
    const question = page.locator('.quiz-question[data-kind="' + kind + '"][data-review-key^="' + lesson + ':q"]').first();
    await expect(question).toBeAttached();
    await question.evaluate(el => {
      for (const parent of el.closest('section')?.querySelectorAll('details') || []) parent.open = true;
      for (let p = el.parentElement; p; p = p.parentElement) if (p.tagName === 'DETAILS') p.open = true;
    });
    if (kind === 'choice') {
      await question.locator('.quiz-option').first().click();
      await expect(question.locator('.is-unverified')).toHaveCount(1);
      await expect(question.locator('.is-correct,.is-incorrect')).toHaveCount(0);
      break;
    }
    const answer = await question.getAttribute(kind === 'order' ? 'data-answer-order' : 'data-answer-set');
    for (const index of answer.split(',')) await question.locator('.quiz-option[data-idx="' + index + '"]').click();
    await question.locator('[data-action="quiz-check"]').click();
    await expect.poll(() => writes.length).toBe(kind === 'order' ? 1 : 2);
    const row = writes.at(-1);
    expect(row).toMatchObject({ lesson_id:lesson, source:'lesson-book', correct_index:-1, last_result:'correct' });
    expect(row.selected_answer).toEqual(row.correct_answer);
    expect(row.correct_answer.length).toBeGreaterThan(0);
  }
  expect(writes).toHaveLength(2);
});
