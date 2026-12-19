// v55 review: carried-over fixes (kanji typed in a dictation, the kanji session step's
// tally across a reload, the writing pad's self-grade) and the kanji journey's rough edges.
import { test, expect } from './support/test.mjs';
import { readFileSync } from 'node:fs';
import { buildKanjiIndex } from '../../js/kanji-study.js';
import { openLesson } from './support/listening.mjs';

test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });

const read = (path) => JSON.parse(readFileSync(path, 'utf8'));
const index = buildKanjiIndex({ lessons: read('data/lessons.json'), getContent: (id) => read('data/book/kanji.json')[id] || null });
const wordOf = (jp, lessonId = 'k1d1') => index.words.find((word) => word.jp === jp && word.lessonId === lessonId);
const dueRecord = (word) => ({
  key: word.key, lessonId: word.lessonId, categoryId: 'kanji', source: 'flashcard', prompt: word.prompt, correctAnswer: word.correctAnswer,
  attempts: 2, correctAttempts: 1, lapses: 1, lastResult: 'correct', intervalDays: 2,
  lastReviewedAt: '2026-12-10T00:00:00Z', dueAt: '2026-12-12T00:00:00Z',
});

async function dismissGate(page) {
  await page.locator('.auth-modal').waitFor({ state: 'attached' });
  await page.evaluate(() => {
    document.querySelector('.auth-modal').remove();
    document.body.classList.remove('modal-open');
    document.querySelectorAll('[inert]').forEach((el) => { el.inert = false; el.removeAttribute('aria-hidden'); });
  });
}

test('a dictation typed with the IME’s kanji is scored by its reading (the book’s furigana, loaded on the first check)', async ({ page }) => {
  const fetched = [];
  page.on('request', (request) => { if (request.url().includes('jp-readings.json')) fetched.push(request.url()); });
  const panel = await openLesson(page);
  await panel.locator('[data-lp-mode="dictation"]').click();
  await panel.locator('[data-lp-line]').selectOption({ index: 1 });
  expect(fetched).toEqual([]);
  const input = panel.locator('[data-lp-input]');
  // 子ども typed as the IME offers it: 子供.
  await input.fill('大人3人、子供ふたりお願いします。えっと、一人は65歳以上です');
  await input.press('Enter');
  await expect(panel.locator('.lp-score')).toHaveText('100%');
  expect(fetched).toHaveLength(1);
});

test('the kanji step never counts a word twice after a reload, even when its record did not land', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const words = ['禁止', '禁煙', '安静', '危険'].map((jp) => wordOf(jp));
  const seeded = words.map(dueRecord);
  await page.addInitScript((rows) => { if (!localStorage.getItem('n2_reviews_v1')) localStorage.setItem('n2_reviews_v1', JSON.stringify(rows)); }, seeded);
  await page.goto('/#/session');
  await dismissGate(page);
  await page.locator('[data-session-start]').click();
  await expect(page.getByRole('heading', { name: 'Từ Hán tự đến hạn' })).toBeVisible();
  const answer = async () => {
    await expect(page.locator('.kq-item:not(.is-answered)')).toBeVisible();
    const giveUp = page.locator('[data-kq-giveup]');
    if (await giveUp.count()) await giveUp.click();
    else await page.locator('.kq-option').first().click();
    await expect(page.locator('.kq-feedback')).toBeVisible();
  };
  await answer();
  await page.locator('[data-kq-next]').click();
  await answer();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('n2_study_session_v1')).results.answered)).toBe(2);
  // The two answers' records are lost (a full storage, a record rewritten elsewhere).
  await page.evaluate((rows) => localStorage.setItem('n2_reviews_v1', JSON.stringify(rows)), seeded);
  await page.reload();
  await dismissGate(page);
  await expect(page.getByRole('heading', { name: 'Từ Hán tự đến hạn' })).toBeVisible();
  for (let item = 0; item < 2; item += 1) {
    await answer();
    await page.locator('[data-kq-next]').click();
  }
  await expect(page.locator('.kq-step-done')).toContainText('/2 câu');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('n2_study_session_v1')).results.answered)).toBe(4);
});

test('a kanji written from memory can be self-graded onto its own recall card; tracing never is', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/lesson/k2d6');
  await dismissGate(page);
  await page.locator('[data-action="practice-kanji"][data-kanji="了"]').click();
  const pad = page.getByRole('dialog', { name: /Luyện viết 了/ });
  await expect(pad.locator('[data-writing-meta]')).toContainText('2 nét');
  /** Draws the model's strokes on the canvas, in order, with real pointer events. */
  const writeModel = () => page.evaluate(async () => {
    const data = await (await fetch('data/kanji-strokes.json')).json();
    const canvas = document.querySelector('.kanji-writing-canvas');
    const rect = canvas.getBoundingClientRect();
    const box = Number(data.viewBox) || 109;
    for (const d of data.strokes['了']) {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', d);
      svg.appendChild(path);
      document.body.appendChild(svg);
      const total = path.getTotalLength();
      const points = Array.from({ length: 20 }, (_, i) => path.getPointAtLength((total * i) / 19));
      svg.remove();
      const at = (point) => ({ clientX: rect.left + (point.x / box) * rect.width, clientY: rect.top + (point.y / box) * rect.height });
      const fire = (type, point) => canvas.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, pointerType: 'pen', button: 0, pressure: 0.5, ...at(point) }));
      fire('pointerdown', points[0]);
      points.slice(1).forEach((point) => fire('pointermove', point));
      fire('pointerup', points.at(-1));
    }
  });
  // Traced: done, but no grade (tracing is practice, not recall).
  await writeModel();
  await expect(pad.locator('[data-writing-status]')).toContainText('Xong cả 2 nét');
  await expect(pad.locator('[data-writing-grade]')).toBeHidden();
  // From memory: the grade shows once the model does, and records on the kanji's card.
  await pad.getByRole('radio', { name: 'Tự viết' }).check();
  await pad.getByRole('button', { name: 'Làm sạch bảng viết' }).click();
  await writeModel();
  await expect(pad.locator('[data-writing-status]')).toContainText('viết đúng từ trí nhớ');
  await expect(pad.locator('[data-writing-grade]')).toBeVisible();
  await pad.getByRole('button', { name: 'Viết được', exact: true }).click();
  await expect(pad.locator('[data-writing-status]')).toContainText('Đã ghi vào lịch ôn của chữ 了');
  await expect(pad.locator('[data-writing-grade]')).toBeHidden();
  const records = await page.evaluate(() => JSON.parse(localStorage.getItem('n2_reviews_v1') || '[]'));
  const card = records.find((review) => review.selectedAnswer === 'Viết được');
  expect(card).toBeTruthy();
  expect(card.key).toMatch(/^k2d6:/);
  expect(card.key).toContain(':kanji:');
  expect(card.lastResult).toBe('correct');
});

test('data that arrived while the learner typed is drawn once they leave the field', async ({ page }) => {
  const { setUp } = await import('./support/fixture-account.mjs');
  await setUp(page, 'account');
  await page.goto('/#/curriculum');
  await expect(page.locator('.curriculum-browser')).toBeVisible();
  // Let the sign-in pull and its one redraw land first (see curriculum-search-redraw.spec).
  await page.waitForLoadState('networkidle');
  const search = page.getByRole('searchbox', { name: 'Tìm trong toàn bộ nội dung N2' });
  await search.fill('ngữ pháp');
  await expect(page.locator('.search-result-grid .plan-item').first()).toBeVisible({ timeout: 30_000 });
  await page.evaluate(() => { document.querySelector('.curriculum-browser').dataset.beforeSync = '1'; });
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.waitForTimeout(1500);
  // Still typing: nothing moves.
  await expect(page.locator('.curriculum-browser[data-before-sync]')).toHaveCount(1);
  // The field is left: the page is drawn with what arrived, the search still there.
  await search.blur();
  await expect(page.locator('.curriculum-browser[data-before-sync]')).toHaveCount(0);
  await expect(page.locator('.curriculum-browser')).toBeVisible();
  await expect(page.getByRole('searchbox', { name: 'Tìm trong toàn bộ nội dung N2' })).toHaveValue('ngữ pháp');
});

test('typing the reading of the other word written alike (表 おもて for 表 ひょう) is pointed out, not recorded as wrong', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/kanji/reading/表');
  await dismissGate(page);
  const word = page.locator('.kq-word');
  await expect(word).toBeVisible();
  // The kanji's own words come first; move on to 表 itself.
  for (let i = 0; i < 10 && (await word.innerText()) !== '表'; i += 1) {
    await page.locator('[data-kq-giveup]').click();
    await page.locator('[data-kq-next]').click();
  }
  await expect(word).toHaveText('表');
  const hint = await page.locator('.kq-hint').innerText();
  const other = /Bảng|table/i.test(hint) ? 'omote' : 'hyou';
  const before = await page.evaluate(() => (localStorage.getItem('n2_reviews_v1') || '').length);
  await page.locator('[data-kq-input]').fill(other);
  await page.locator('[data-kq-input]').press('Enter');
  await expect(page.locator('[data-kq-status]')).toContainText('là cách đọc của 表 khi nghĩa là');
  await expect(page.locator('[data-kq-feedback]')).toHaveCount(0);
  expect(await page.evaluate(() => (localStorage.getItem('n2_reviews_v1') || '').length)).toBe(before);
});

test('kanji journey on a phone: honest pair heading, a sound beside every look-alike, no keyboard hints on touch', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => sessionStorage.setItem('n2_preview_v1', '1'));
  await page.goto('/#/kanji');
  await expect(page.locator('[data-kq-mode-start]').first()).toBeVisible();
  // Nothing studied yet: the pairs are the first lessons', not "lessons studied".
  await expect(page.locator('#kq-pairs-title')).toHaveText('Cặp chữ dễ nhầm ở những bài đầu');
  const buttons = page.locator('.kq-pair .kq-kanji__btn');
  expect(await buttons.count()).toBeGreaterThan(4);
  expect(await page.locator('.kq-pair .kq-kanji__btn small').count()).toBe(await buttons.count());
  await expect(page.locator('.kq-pairs .kanji-credit')).toContainText('KanjiVG');
  // A look-alike without âm Hán Việt (延) is shown with its on-reading.
  await page.goto('/#/kanji/confusable/煙');
  const item = page.locator('.kq-item');
  await expect(item).toBeVisible();
  await expect(page.locator('.kq-keys')).toHaveClass(/key-hint/);
  await page.locator('.kq-option:not(.is-correct)').first().click();
  for (const text of await page.locator('.kq-swaps li').allInnerTexts()) expect(text).toMatch(/^\S+ \S+ ≠ \S+ \S+ ·/);
  for (const button of await page.locator('.kq-feedback .kq-kanji__btn').all()) {
    const char = (await button.locator('span').innerText()).trim();
    if (['禁', '煙', '延', '園', '塩'].includes(char)) await expect(button.locator('small')).not.toHaveText('');
  }
});
