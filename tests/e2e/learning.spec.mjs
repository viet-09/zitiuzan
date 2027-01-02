// Study tools: Sổ lỗi sai and its drill, the quick search, the shortcut sheet, answer keys on
// lesson pages and the listening practice bar — at phone and desktop widths, in preview
// (nothing may outlive the tab) and offline.
import { test, expect } from './support/test.mjs';
import axeCore from 'axe-core';
import { readFileSync } from 'node:fs';

const book = (category) => JSON.parse(readFileSync(`data/book/${category}.json`, 'utf8'));
const kanji = book('kanji');
const grammar = book('grammar');
const reading = book('reading');

const wrong = { attempts: 2, correctAttempts: 1, lapses: 1, intervalDays: 0, lastResult: 'wrong', lastReviewedAt: '2026-12-10T00:00:00Z', dueAt: '2026-12-10T00:00:00Z' };
const choice = (lessonId, categoryId, question, index, extra = {}) => ({
  key: `${lessonId}:q${index}`, lessonId, categoryId, source: 'lesson-book', prompt: question.prompt, options: question.options,
  correctIndex: question.answerIndex, correctAnswer: question.options[question.answerIndex],
  selectedAnswer: question.options[(question.answerIndex + 1) % question.options.length], ...wrong, ...extra,
});

/** Two kanji mistakes, a leech, a learned vocabulary item, a recall card and a reading question. */
function notebookReviews() {
  const vocab = book('vocabulary').v1d1.practice;
  const vIndex = vocab.findIndex((q) => Number.isInteger(q.answerIndex) && q.answerIndex >= 0 && (!q.type || q.type === 'choice'));
  const readingQuestions = reading.r1d1.practice || reading.r1d1.questions;
  const rIndex = readingQuestions.findIndex((q) => Number.isInteger(q.answerIndex) && q.answerIndex >= 0);
  return [
    choice('k1d1', 'kanji', kanji.k1d1.practice[0], 0, { lastReviewedAt: '2026-12-12T00:00:00Z' }),
    choice('k1d1', 'kanji', kanji.k1d1.practice[1], 1, { lastReviewedAt: '2026-12-11T00:00:00Z' }),
    choice('k1d2', 'kanji', kanji.k1d2.practice[0], 0, { lapses: 9, attempts: 12, lastReviewedAt: '2026-12-15T00:00:00Z' }),
    choice('v1d1', 'vocabulary', vocab[vIndex], vIndex, { lastResult: 'correct', intervalDays: 16, lapses: 2, lastReviewedAt: '2026-12-09T00:00:00Z', dueAt: '2099-01-01T00:00:00Z' }),
    { key: 'g1d1:f:grammar:x1', lessonId: 'g1d1', categoryId: 'grammar', source: 'flashcard', prompt: grammar.g1d1.patterns[0].form, correctAnswer: 'nếu có thể', ...wrong },
    choice('r1d1', 'reading', readingQuestions[rIndex], rIndex, { lastReviewedAt: '2026-12-08T00:00:00Z' }),
  ];
}

async function seed(page, reviews = notebookReviews()) {
  await page.addInitScript((rows) => {
    if (!localStorage.getItem('n2_reviews_v1')) localStorage.setItem('n2_reviews_v1', JSON.stringify(rows));
  }, reviews);
}

/** The sign-in gate is the account flow's; these checks look at the app behind it. */
async function dismissGate(page) {
  await page.locator('.auth-modal').waitFor({ state: 'attached' });
  await page.evaluate(() => {
    document.querySelector('.auth-modal').remove();
    document.body.classList.remove('modal-open');
    document.querySelectorAll('[inert]').forEach((el) => { el.inert = false; el.removeAttribute('aria-hidden'); });
  });
}

async function open(page, hash) {
  await page.goto(`/${hash}`);
  await dismissGate(page);
  await page.locator('#app [data-route-heading]').first().waitFor();
}

async function expectAccessible(page, include = 'body') {
  await page.evaluate(axeCore.source);
  const violations = await page.evaluate(async (selector) => (await axe.run(selector, {
    runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] },
  })).violations.filter((v) => ['serious', 'critical'].includes(v.impact)).map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' ')}`), include);
  expect(violations).toEqual([]);
}

async function expectNoOverflow(page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
}

/** A 12-second silent WAV, so the listening tests do not depend on the audio host. */
function silentWav(seconds = 12, rate = 8000) {
  const samples = seconds * rate;
  const buffer = Buffer.alloc(44 + samples);
  buffer.write('RIFF', 0); buffer.writeUInt32LE(36 + samples, 4); buffer.write('WAVE', 8);
  buffer.write('fmt ', 12); buffer.writeUInt32LE(16, 16); buffer.writeUInt16LE(1, 20); buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(rate, 24); buffer.writeUInt32LE(rate, 28); buffer.writeUInt16LE(1, 32); buffer.writeUInt16LE(8, 34);
  buffer.write('data', 36); buffer.writeUInt32LE(samples, 40); buffer.fill(128, 44);
  return buffer;
}
const audio = silentWav();
async function fakeAudio(page) {
  // With byte ranges, as a real host serves them: without them the browser cannot seek.
  await page.route('https://github.com/**', (route) => {
    const match = /bytes=(\d+)-(\d*)/.exec(route.request().headers().range || '');
    if (!match) return route.fulfill({ status: 200, contentType: 'audio/wav', headers: { 'accept-ranges': 'bytes' }, body: audio });
    const start = Number(match[1]);
    const end = match[2] ? Math.min(Number(match[2]), audio.length - 1) : audio.length - 1;
    return route.fulfill({
      status: 206, contentType: 'audio/wav', body: audio.subarray(start, end + 1),
      headers: { 'accept-ranges': 'bytes', 'content-range': `bytes ${start}-${end}/${audio.length}` },
    });
  });
}

test.use({ serviceWorkers: 'block' });

for (const viewport of [{ name: 'phone', width: 390, height: 844 }, { name: 'desktop', width: 1440, height: 900 }]) {
  test.describe(`study tools on ${viewport.name}`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test('the notebook lists mistakes by skill and lesson, and a drill moves an item to learned', async ({ page }) => {
      await seed(page);
      await open(page, '#/mistakes');
      const stats = page.locator('.notebook__stats');
      await expect(stats).toContainText('Đang sửa5');
      await expect(stats).toContainText('Đã thuộc1');
      await expect(stats).toContainText('Câu khó · sai từ 8 lần1');
      await expect(page.locator('.nb-item')).toHaveCount(5);
      await expect(page.locator('.nb-item.is-leech .nb-item__tip')).toContainText('đã sai 9 lần');
      await expect(page.locator('.nb-badge--lesson')).toHaveCount(1);
      await expectNoOverflow(page);
      await expectAccessible(page, '#app');

      // Filters: one skill, then the learned items, which can be put back.
      await page.locator('label:has([data-nb-skill][value="kanji"])').click();
      await expect(page.locator('.nb-item')).toHaveCount(3);
      await page.locator('label:has([data-nb-status][value="learned"])').click();
      await expect(page.locator('.notebook__none')).toBeVisible();
      await page.locator('label:has([data-nb-skill][value=""])').click();
      await expect(page.locator('.nb-item.is-learned')).toHaveCount(1);
      await page.locator('[data-nb-restore]').click();
      await expect(page.locator('.notebook__stats')).toContainText('Đang sửa6');
      await page.locator('label:has([data-nb-status][value="active"])').click();

      // The drill, from the keyboard: a wrong answer comes back later in the round.
      await page.locator('[data-nb-drill]').click();
      await expect(page.getByRole('heading', { name: 'Luyện đến khi thuộc' })).toBeVisible();
      // The leech comes first; answer it wrong.
      await expect(page.locator('.review-session__head')).toContainText('Câu 1/5');
      await page.keyboard.press(kanji.k1d2.practice[0].answerIndex === 0 ? '2' : '1');
      await expect(page.locator('.nb-verdict')).toContainText('hỏi lại sau vài câu');
      await expect(page.locator('[data-nb-next]')).toBeFocused();
      // The repeat is announced; the round keeps the five questions the button promised.
      await expect(page.locator('.review-session__head')).toContainText('Câu 1/5 · còn 1 câu hỏi lại');
      await expectNoOverflow(page);
      await expectAccessible(page, '#app');
      await page.locator('[data-nb-exit]').click();
      await expect(page.getByRole('heading', { name: 'Sổ lỗi sai' })).toBeVisible();
    });

    test('three right answers in a row move a mistake to learned', async ({ page }) => {
      const question = kanji.k1d1.practice[0];
      await seed(page, [choice('k1d1', 'kanji', question, 0)]);
      await open(page, '#/mistakes');
      for (let round = 1; round <= 3; round += 1) {
        await page.locator(round === 1 ? '[data-nb-drill]' : '[data-nb-again]').click();
        await page.keyboard.press(String(question.answerIndex + 1));
        await expect(page.locator('.nb-streak[aria-label]').first()).toHaveAttribute('aria-label', `Đúng ${round}/3 lần liên tiếp`);
        await page.keyboard.press('Enter');
      }
      await expect(page.locator('.notebook-result')).toContainText('Vừa thuộc');
      await expect(page.locator('[data-nb-again]')).toHaveCount(0);
      const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('n2_mistake_notebook_v1')).items['k1d1:q0']);
      expect(stored.s).toBe(3);
      expect(stored.c).toBeTruthy();
      // The scheduler still decides when it comes back for review.
      const review = await page.evaluate(() => JSON.parse(localStorage.getItem('n2_reviews_v1'))[0]);
      expect(review).toMatchObject({ lastResult: 'correct', source: 'lesson-book' });
      // FSRS (v51): the first right answer after the old mistake sets the interval; the two
      // re-drills the same day do not move it.
      expect(review.intervalDays).toBeGreaterThanOrEqual(1);
      expect(Date.parse(review.dueAt)).toBeGreaterThan(Date.now());
      expect(review.fsrs.run).toBe(3);
      await page.locator('[data-nb-exit]').click();
      await expect(page.locator('.notebook__stats')).toContainText('Đã thuộc1');
    });

    test('quick search finds an item by romaji and opens its lesson on that item', async ({ page }) => {
      await open(page, '#/');
      const trigger = page.locator('.masthead [data-learn-search]');
      await trigger.click();
      const input = page.getByRole('combobox', { name: 'Tìm kanji, từ vựng hoặc ngữ pháp' });
      await expect(input).toBeFocused();
      await expect(page.locator('[data-learn-example]').first()).toBeVisible();
      await input.fill('kissaten');
      await expect(page.locator('.learn-result').first()).toContainText('喫茶店');
      await expect(page.locator('.learn-result').first()).toContainText('quán cà phê');
      await expect(input).toHaveAttribute('aria-activedescendant', 'learn-result-0');
      await expectNoOverflow(page);
      await expectAccessible(page, '.learn-search');
      // Escape closes and gives focus back.
      await page.keyboard.press('Escape');
      await expect(page.locator('[data-learn-search-dialog]')).toHaveCount(0);
      await expect(trigger).toBeFocused();

      await page.keyboard.press('Control+k');
      await input.fill('cấm');
      await expect(page.locator('.learn-result').first()).toContainText('禁');
      await page.locator('label:has([data-learn-search-type][value="word"])').click();
      await expect(page.locator('.learn-result').first()).toHaveAttribute('data-type', 'word');
      await page.locator('label:has([data-learn-search-type][value=""])').click();
      await input.focus();
      // Enter that only confirms a Japanese IME conversion opens nothing.
      await input.dispatchEvent('keydown', { key: 'Enter', isComposing: true });
      await expect(page.locator('[data-learn-search-dialog]')).toHaveCount(1);
      // v54: a kanji opens its detail sheet, which leads on to the lesson.
      await page.keyboard.press('Enter');
      const sheet = page.getByRole('dialog', { name: /Chữ 禁/ });
      await expect(sheet).toBeVisible();
      await sheet.getByRole('button', { name: 'Mở bài Tuần 1 · Ngày 1' }).click();
      await expect(page).toHaveURL(/#\/lesson\/k1d1$/);
      const hit = page.locator('.kanji-grid > .kanji-item').first();
      await expect(hit).toBeFocused();
      await expect(hit).toBeInViewport();
      // Opened items are offered again next time.
      await page.keyboard.press('/');
      await expect(page.locator('.learn-search__recent-title')).toBeVisible();
      await expect(page.locator('.learn-result').first()).toContainText('禁');
    });

    test('the shortcut sheet opens with ?, and number keys answer the lesson question in view', async ({ page }) => {
      await open(page, '#/lesson/k1d1');
      await page.keyboard.press('?');
      const sheet = page.getByRole('dialog', { name: /Phím tắt/ });
      await expect(sheet).toBeVisible();
      await expectAccessible(page, '.learn-keys');
      await page.keyboard.press('Escape');
      await expect(sheet).toHaveCount(0);

      const questions = page.locator('.lesson-page .quiz-question');
      await questions.first().scrollIntoViewIfNeeded();
      await page.keyboard.press('1');
      await expect(questions.first()).toHaveClass(/is-answered/);
      await expect(questions.first()).toBeFocused();
      const recorded = await page.evaluate(() => JSON.parse(localStorage.getItem('n2_reviews_v1') || '[]').map((row) => row.key));
      expect(recorded).toContain('k1d1:q0');
      await page.keyboard.press('Enter');
      await expect(questions.nth(1).locator('.quiz-option').first()).toBeFocused();
      await page.keyboard.press('2');
      await expect(questions.nth(1)).toHaveClass(/is-answered/);
    });

    test('listening tracks get speed, skip and an A–B loop with a pause to repeat', async ({ page }) => {
      await fakeAudio(page);
      await open(page, '#/lesson/l1d2');
      const track = page.locator('.listening-block .lesson-audio-track').first();
      const tools = track.locator('[data-listen-tools]');
      await expect(tools).toBeVisible();
      await expect(track.locator('[data-listen-rate][value="1"]')).toBeChecked();
      await track.locator('label:has([data-listen-rate][value="0.75"])').click();
      expect(await track.locator('audio').evaluate((el) => el.playbackRate)).toBe(0.75);
      expect(await page.evaluate(() => JSON.parse(localStorage.getItem('n2_learning_prefs_v1')).listeningRate)).toBe(0.75);
      // Every track follows the chosen speed.
      expect(await page.locator('audio[data-listen-enhanced]').evaluateAll((all) => all.map((el) => el.playbackRate))).not.toContain(1);

      const media = track.locator('audio');
      await media.evaluate((el) => new Promise((resolve) => (el.readyState >= 1 ? resolve() : el.addEventListener('loadedmetadata', resolve, { once: true }))));
      await media.evaluate((el) => { el.currentTime = 5; });
      await track.locator('[data-listen="back"]').click();
      expect(await media.evaluate((el) => el.currentTime)).toBeCloseTo(2, 0);
      await track.locator('[data-listen="forward"]').click();
      expect(await media.evaluate((el) => el.currentTime)).toBeCloseTo(5, 0);

      // A at 1 s, B at 2.5 s: the loop plays and jumps back to A.
      await media.evaluate((el) => { el.currentTime = 1; });
      await track.locator('[data-listen="loop"]').click();
      await expect(track.locator('[data-listen-status]')).toContainText('Điểm A: 0:01');
      await media.evaluate((el) => { el.currentTime = 2.5; });
      await track.locator('[data-listen="loop"]').click();
      await expect(track.locator('[data-listen-status]')).toContainText('Đang lặp 0:01 – 0:02');
      await expect(track.locator('[data-listen="loop"]')).toHaveAttribute('aria-pressed', 'true');
      await expectNoOverflow(page);
      await expectAccessible(page, '.listening-block');
      // Setting B starts the loop; past B it jumps back to A.
      await expect.poll(() => media.evaluate((el) => !el.paused)).toBe(true);
      await page.waitForTimeout(2500);
      const time = await media.evaluate((el) => el.currentTime);
      expect(time).toBeGreaterThanOrEqual(0.9);
      expect(time).toBeLessThanOrEqual(2.7);
      // "Dừng để nhắc lại": after the next pass the audio waits for the learner, then goes on.
      await track.locator('label:has([data-listen-shadow])').click();
      await expect(track.locator('[data-listen-loop-row]')).toHaveClass(/is-waiting/, { timeout: 5000 });
      await expect(track.locator('[data-listen-status]')).toContainText('Đến lượt bạn nhắc lại');
      expect(await media.evaluate((el) => el.paused)).toBe(true);
      await expect.poll(() => media.evaluate((el) => !el.paused), { timeout: 5000 }).toBe(true);
      // Keyboard: L clears the loop; , and . change the speed.
      await page.locator('.lesson-header-title').click();
      await page.keyboard.press('l');
      await expect(track.locator('[data-listen="loop"]')).toHaveAttribute('aria-pressed', 'false');
      await page.keyboard.press('.');
      expect(await media.evaluate((el) => el.playbackRate)).toBe(1);
      await page.keyboard.press('.');
      expect(await media.evaluate((el) => el.playbackRate)).toBe(1.25);
    });
  });
}

test('the review page and the dashboard lead to the notebook', async ({ page }) => {
  await seed(page, notebookReviews().map((row) => ({ ...row, dueAt: '2099-01-01T00:00:00Z' })));
  await open(page, '#/review');
  const card = page.locator('.notebook-card.mistake-book');
  await expect(card).toContainText('5 câu đang sửa');
  await card.locator('[data-review-practice]').click();
  await expect(page).toHaveURL(/#\/mistakes\/drill$/);
  await expect(page.getByRole('heading', { name: 'Luyện đến khi thuộc' })).toBeVisible();
  await page.locator('[data-nb-exit]').click();
  await expect(page).toHaveURL(/#\/mistakes$/);
  await page.evaluate(() => { location.hash = '#/'; });
  await page.locator('.plan-band__links a[href="#/mistakes"]').click();
  await expect(page.getByRole('heading', { name: 'Sổ lỗi sai' })).toBeVisible();
  await expect(page.locator('.nav-btn[data-route="review"]')).toHaveAttribute('aria-current', 'page');
});

test('a practice-form mistake and a recall card are drilled in their own forms', async ({ page }) => {
  const [lessonId, lesson] = Object.entries(grammar).find(([, entry]) => entry.practice.some((q) => q.type === 'order' && q.answerSource === 'book-key'));
  const index = lesson.practice.findIndex((q) => q.type === 'order' && q.answerSource === 'book-key');
  const question = lesson.practice[index];
  await seed(page, [
    { key: `${lessonId}:q${index}`, lessonId, categoryId: 'grammar', source: 'lesson-book', prompt: question.prompt, options: question.options, correctIndex: -1,
      correctAnswer: question.answerOrder.map((k) => question.options[k]).join(' → '), selectedAnswer: '', ...wrong, lastReviewedAt: '2026-12-12T00:00:00Z' },
    { key: 'g1d1:f:grammar:x1', lessonId: 'g1d1', categoryId: 'grammar', source: 'flashcard', prompt: grammar.g1d1.patterns[0].form, correctAnswer: 'nếu có thể', ...wrong },
  ]);
  await open(page, '#/mistakes/drill');
  await expect(page.locator('.review-question .order-chips')).toBeVisible();
  for (const k of question.answerOrder) await page.keyboard.press(String(k + 1));
  await page.locator('.review-question [data-action="quiz-check"]').click();
  await expect(page.locator('.nb-verdict')).toContainText('đúng 1/3');
  await page.locator('[data-nb-next]').click();
  await page.locator('[data-nb-flip]').click();
  await expect(page.locator('.recall-answer')).toContainText('nếu có thể');
  await page.keyboard.press('2');
  await expect(page.locator('.nb-verdict')).toContainText('đúng 1/3');
});

test('preview: the study tools work for the visit and keep nothing', async ({ page }) => {
  await fakeAudio(page);
  await page.goto('/');
  await page.getByRole('button', { name: /Xem thử/ }).click();
  await page.evaluate(() => { location.hash = '#/lesson/l1d2'; });
  const track = page.locator('.listening-block .lesson-audio-track').first();
  await track.locator('label:has([data-listen-rate][value="1.25"])').click();
  expect(await track.locator('audio').evaluate((el) => el.playbackRate)).toBe(1.25);
  // A wrong answer in preview is graded and filed for the visit only.
  await page.evaluate(() => { location.hash = '#/lesson/k1d1'; });
  const first = page.locator('.lesson-page .quiz-question').first();
  const wrongIndex = await first.evaluate((el) => (Number(el.dataset.correctIdx) === 0 ? 1 : 0));
  await first.locator('.quiz-option').nth(wrongIndex).click();
  await page.keyboard.press('Control+k');
  await page.locator('[data-learn-search-input]').fill('kissaten');
  await expect(page.locator('.learn-result').first()).toContainText('喫茶店');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#\/lesson\/k1d2$/);
  // The notebook itself belongs to an account.
  await page.evaluate(() => { location.hash = '#/mistakes'; });
  await expect(page.getByRole('heading', { name: 'Sổ lỗi sai' })).toBeVisible();
  await expect(page.locator('.account-required')).toBeVisible();
  const kept = await page.evaluate(() => ({ keys: Object.keys(localStorage) }));
  expect(kept.keys).not.toContain('n2_learning_prefs_v1');
  expect(kept.keys).not.toContain('n2_mistake_notebook_v1');
  expect(kept.keys).not.toContain('n2_reviews_v1');
  await page.reload();
  await page.evaluate(() => { location.hash = '#/lesson/l1d2'; });
  await expect(page.locator('.listening-block [data-listen-rate][value="1"]').first()).toBeChecked();
});

test.describe('offline', () => {
  test.use({ serviceWorkers: 'allow', viewport: { width: 390, height: 844 } });

  test('a signed-in learner drills the notebook and searches offline; the answers sync when back online', async ({ page }) => {
    test.setTimeout(90_000);
    const SUPABASE = 'https://fixture.supabase.co';
    const user = { id: 'learner-notebook', aud: 'authenticated', role: 'authenticated', user_metadata: {}, app_metadata: {} };
    const state = { offline: false, upserts: [] };
    const session = { access_token: 't', refresh_token: 't', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user };
    await page.route('**/config.json', (route) => (state.offline ? route.abort('internetdisconnected') : route.fulfill({ json: { url: SUPABASE, anonKey: 'local-fixture' } })));
    await page.route(`${SUPABASE}/**`, (route) => {
      if (state.offline) return route.abort('internetdisconnected');
      const request = route.request();
      const url = new URL(request.url());
      if (url.pathname === '/auth/v1/user') return route.fulfill({ json: user });
      if (url.pathname === '/auth/v1/token') return route.fulfill({ json: session });
      if (url.pathname.startsWith('/functions/v1/')) return route.fulfill({ json: { exams: [] } });
      if (url.pathname.endsWith('/learning_reviews') && request.method() === 'POST') {
        const body = request.postDataJSON();
        state.upserts.push(...(Array.isArray(body) ? body : [body]));
        return route.fulfill({ json: [] });
      }
      if (url.pathname.endsWith('/user_profiles') && request.method() === 'GET') return route.fulfill({ json: [{ display_name: 'Learner', avatar_type: 'preset', avatar_data: 'fox', streak: 1 }] });
      return route.fulfill({ json: [] });
    });
    const question = kanji.k1d1.practice[0];
    await page.addInitScript(({ stored, row }) => {
      if (localStorage.getItem('n2_sb_session')) return;
      localStorage.setItem('n2_migrated_v1', '1');
      localStorage.setItem('n2_sb_session', JSON.stringify(stored));
      localStorage.setItem('n2_reviews_v1', JSON.stringify([row]));
    }, { stored: session, row: choice('k1d1', 'kanji', question, 0) });

    // Online once: the service worker installs, the notebook and the search data are visited.
    await page.goto('/');
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller), { timeout: 15_000 });
    await page.reload();
    await expect(page.locator('.auth-modal')).toHaveCount(0);
    await page.evaluate(() => { location.hash = '#/mistakes'; });
    await expect(page.locator('.nb-item')).toHaveCount(1);
    await page.keyboard.press('Control+k');
    await page.locator('[data-learn-search-input]').fill('kinshi');
    await expect(page.locator('.learn-result').first()).toContainText('禁止');
    await page.keyboard.press('Escape');

    state.upserts.length = 0;
    state.offline = true;
    await page.context().setOffline(true);
    try {
      await page.goto('/#/mistakes');
      await expect(page.locator('.nb-item')).toHaveCount(1);
      await page.locator('[data-nb-drill]').click();
      await page.keyboard.press(String(question.answerIndex + 1));
      await expect(page.locator('.nb-verdict')).toContainText('đúng 1/3');
      await page.keyboard.press('Enter');
      await page.locator('[data-nb-exit]').click();
      await page.keyboard.press('Control+k');
      await page.locator('[data-learn-search-input]').fill('喫茶');
      await expect(page.locator('.learn-result').first()).toContainText('喫茶店');
      await expect(page.locator('[data-learn-search-status]')).not.toContainText('Chưa tải được');
      await page.keyboard.press('Escape');
      expect(state.upserts).toEqual([]);
    } finally {
      state.offline = false;
      await page.context().setOffline(false);
    }
    // Back online: the drill answer reaches the server through the review queue.
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect.poll(() => state.upserts.map((row) => [row.review_key, row.last_result]), { timeout: 20_000 }).toContainEqual(['k1d1:q0', 'correct']);
  });
});
