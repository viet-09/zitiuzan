// v54 kanji study: the kanji detail sheet (from a lesson, the quick search and the
// notebook), the kanji drills (#/kanji: typed and picked readings, meaning → word, the right
// kanji among look-alikes) and their records, the daily session's "Hán tự" step, the
// writing pad's modes — at phone and desktop widths, in preview (nothing kept) and offline.
import { test, expect } from './support/test.mjs';
import { routeTo } from './support/route.mjs';
import axeCore from 'axe-core';
import { readFileSync } from 'node:fs';
import { buildKanjiIndex } from '../../js/kanji-study.js';

const read = (path) => JSON.parse(readFileSync(path, 'utf8'));
const lessons = read('data/lessons.json');
const kanjiBook = read('data/book/kanji.json');
const index = buildKanjiIndex({
  lessons,
  getContent: (id) => kanjiBook[id] || null,
  getVietnamese: (id, i) => read('data/book/kanji.vietnamese.json')[id]?.[i] || '',
});
/** Every reading the book gives a written word. */
const readings = new Map();
for (const word of index.words) readings.set(word.jp, [...new Set([...(readings.get(word.jp) || []), word.reading])]);

test.use({ serviceWorkers: 'block' });

async function dismissGate(page) {
  await page.locator('.auth-modal').waitFor({ state: 'attached' });
  await page.evaluate(() => {
    document.querySelector('.auth-modal').remove();
    document.body.classList.remove('modal-open');
    document.querySelectorAll('[inert]').forEach((el) => { el.inert = false; el.removeAttribute('aria-hidden'); });
  });
}

async function open(page, hash) {
  // The sign-in gate takes focus while it is up; the drill under test is opened after it, as
  // a learner reaches it, so its own first focus is not lost to the gate.
  await page.goto('/');
  await dismissGate(page);
  await routeTo(page, hash);
  await page.locator('#app [data-route-heading]').first().waitFor();
}

async function expectAccessible(page, include = 'body') {
  await page.evaluate(axeCore.source);
  const violations = await page.evaluate(async (selector) => (await axe.run(selector, {
    runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] },
  })).violations.filter((v) => ['serious', 'critical'].includes(v.impact)).map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' ')}`), include);
  expect(violations).toEqual([]);
}

const noOverflow = async (page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
const stored = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('n2_reviews_v1') || '[]'));

const wordOf = (jp, lessonId = 'k1d1') => index.words.find((word) => word.jp === jp && word.lessonId === lessonId);
const dueRecord = (word, extra = {}) => ({
  key: word.key, lessonId: word.lessonId, categoryId: 'kanji', source: 'flashcard', prompt: word.prompt, correctAnswer: word.correctAnswer,
  attempts: 2, correctAttempts: 1, lapses: 1, lastResult: 'correct', intervalDays: 2,
  lastReviewedAt: '2026-12-10T00:00:00Z', dueAt: '2026-12-12T00:00:00Z', ...extra,
});

for (const viewport of [{ name: 'phone', width: 390, height: 844 }, { name: 'desktop', width: 1440, height: 900 }]) {
  test.describe(`kanji study on ${viewport.name}`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test('a lesson kanji opens its detail sheet: readings, words with lesson links, look-alikes, stroke order', async ({ page }) => {
      await open(page, '#/lesson/k1d1');
      const trigger = page.locator('.kanji-item [data-action="kanji-detail"][data-word="禁"]');
      await trigger.click();
      await expect(page.getByRole('dialog', { name: /Chữ 禁 · Cấm/ })).toBeVisible();
      const sheet = page.locator('.kanji-detail');
      await expect(sheet.locator('.kd-fact--hv')).toContainText('Cấm');
      await expect(sheet.locator('.kd-fact--on')).toContainText('キン');
      await expect(sheet.locator('.kd-meaning')).toContainText('cấm');
      await expect(sheet.locator('.kd-word__jp').first()).toHaveText('禁止');
      await expect(sheet.locator('.kd-word__reading').first()).toHaveText('きんし');
      await expect(sheet.locator('.kd-words')).toContainText('開放厳禁');
      await expect(sheet.locator('.kd-confusable').first()).toBeVisible();
      await expect(sheet.locator('.kd-lessons li').first()).toContainText('bài của chữ');
      await expect(sheet.locator('.kd-state')).toContainText('chưa ôn chữ này');
      // The vocabulary book's words arrive too.
      await expect(sheet.locator('[data-kd-vocab-status]')).toHaveCount(0);
      await expect(sheet.locator('.kd-strokes path')).toHaveCount(13);
      await expect(sheet.locator('.kd-credit')).toContainText('KanjiVG');
      await expect(sheet.getByRole('button', { name: 'Hỏi AI về chữ này' })).toBeVisible();
      await expectAccessible(page, '.kanji-detail');
      await noOverflow(page);
      // A look-alike opens in place, with a way back.
      const other = await sheet.locator('.kd-confusable__char').first().textContent();
      await sheet.locator('.kd-confusable').first().click();
      await expect(sheet).toHaveAccessibleName(new RegExp(`Chữ ${other}`));
      await sheet.locator('[data-kd-back]').click();
      await expect(sheet).toHaveAccessibleName(/Chữ 禁/);
      // Escape closes and gives focus back to the kanji.
      await page.keyboard.press('Escape');
      await expect(sheet).toHaveCount(0);
      await expect(trigger).toBeFocused();
      // Back leaves the page the sheet was opened on: the sheet goes with it.
      await trigger.click();
      await page.goBack();
      await expect(page).not.toHaveURL(/k1d1/);
      await expect(sheet).toHaveCount(0);
      await expect(page.locator('body')).not.toHaveClass(/modal-open/);
      await page.goForward();
      // A word's lesson link opens that lesson on the word.
      await trigger.click();
      await sheet.locator('.kd-word', { hasText: '開放厳禁' }).locator('.kd-word__lesson').click();
      await expect(page).toHaveURL(/#\/lesson\/k1d3$/);
      await expect(page.locator('.kanji-word-list > li:focus')).toContainText('開放厳禁');
    });

    test('the reading drill types readings (kana or romaji), keeps IME kanji out, and records each answer', async ({ page }) => {
      await open(page, '#/kanji/reading/k1d1');
      const word = page.locator('.kq-word');
      await expect(word).toBeVisible();
      const input = page.getByRole('textbox', { name: /Cách đọc/ });
      await expect(input).toBeFocused();
      const first = await word.textContent();
      expect(index.words.some((entry) => entry.jp === first && entry.lessonId === 'k1d1'), 'the lesson’s own words come first').toBe(true);
      // The IME turned the reading into kanji: nothing is graded.
      await input.fill(first);
      await page.keyboard.press('Enter');
      await expect(page.locator('[data-kq-status]')).toContainText('Bộ gõ vừa đổi sang chữ Hán');
      expect(await stored(page)).toEqual([]);
      // Right.
      const answer = readings.get(first)[0];
      await input.fill(answer);
      await page.keyboard.press('Enter');
      await expect(page.locator('.kq-feedback')).toContainText('Đúng.');
      // Spoken from a region that outlives the repaint.
      await expect(page.locator('[data-kq-live]')).toContainText(`Đúng. ${first} đọc là ${answer}`);
      await expect(page.locator('.kq-feedback .kq-kanji__btn').first()).toBeVisible();
      await expectAccessible(page, '.kanji-drills');
      await noOverflow(page);
      let records = await stored(page);
      expect(records).toHaveLength(1);
      expect(records[0]).toMatchObject({ source: 'flashcard', categoryId: 'kanji', lessonId: 'k1d1', lastResult: 'correct', selectedAnswer: answer });
      expect(records[0].key).toMatch(/^k1d1:f:word:/);
      expect(records[0].fsrs.s).toBeGreaterThan(0);
      // Enter moves on; a wrong reading shows what was missed.
      await page.keyboard.press('Enter');
      await expect(page.locator('.kq-item:not(.is-answered)')).toBeVisible();
      await page.getByRole('textbox', { name: /Cách đọc/ }).fill('zzz');
      await expect(page.locator('[data-kq-preview]')).toContainText('Sẽ chấm');
      await page.keyboard.press('Enter');
      await expect(page.locator('.kq-feedback')).toContainText('Chưa đúng');
      await expect(page.locator('.kq-diff__ch.is-wrong, .kq-diff__ch.is-missed').first()).toBeVisible();
      records = await stored(page);
      expect(records.find((record) => record.lastResult === 'wrong')).toBeTruthy();
      // The rest by "Không nhớ", to the end of the round.
      for (let item = 3; item <= 10; item += 1) {
        await page.locator('[data-kq-next]').click();
        await page.locator('[data-kq-giveup]').click();
        await expect(page.locator('.kq-feedback')).toContainText('Đáp án');
      }
      await page.locator('[data-kq-next]').click();
      await expect(page.getByRole('heading', { name: '1/10 câu đúng' })).toBeVisible();
      await expect(page.locator('.kq-missed li')).toHaveCount(9);
      await expectAccessible(page, '.kanji-drills');
      // The misses are in the notebook, with their kanji one tap away.
      await page.evaluate(() => { location.hash = '#/mistakes'; });
      await expect(page.locator('.nb-item__kanji').first()).toBeVisible();
      await page.locator('.nb-item__kanji [data-kanji-detail]').first().click();
      await expect(page.locator('.kanji-detail .kd-state')).toContainText('Lỗi gần đây');
    });

    test('pick drills: readings, the right kanji among look-alikes, meaning → word; number keys answer', async ({ page }) => {
      await open(page, '#/kanji');
      for (const mode of ['reading-pick', 'confusable', 'meaning']) {
        await page.evaluate((hash) => { location.hash = hash; }, `#/kanji/${mode}`);
        await expect(page.locator(`.kq-item[data-kq-mode="${mode}"] .kq-option`).first()).toBeVisible();
        expect(await page.locator('.kq-option').count()).toBeGreaterThanOrEqual(3);
        await expectAccessible(page, '.kanji-drills');
        await noOverflow(page);
        await page.keyboard.press('2');
        await expect(page.locator('.kq-feedback')).toBeVisible();
        // Exactly one right option, and the verdict agrees with the pick.
        await expect(page.locator('.kq-option.is-correct')).toHaveCount(1);
        const right = await page.locator('.kq-option').nth(1).evaluate((el) => el.classList.contains('is-correct'));
        await expect(page.locator('.kq-feedback')).toContainText(right ? 'Đúng.' : 'Chưa đúng');
        if (mode === 'confusable' && !right) await expect(page.locator('.kq-swaps li').first()).toContainText('≠');
        if (mode === 'meaning') await expect(page.locator('.kq-option__reading').first()).toBeVisible();
        const before = (await stored(page)).length;
        expect(before).toBeGreaterThan(0);
        await page.keyboard.press('Enter');
        await expect(page.locator('.kq-item:not(.is-answered)')).toBeVisible();
      }
      // A kanji from the feedback opens its sheet; the sheet starts a drill on that kanji.
      await page.keyboard.press('1');
      // Only a kanji with its own card in the book offers a drill: the round is random, so try
      // the feedback's kanji in turn until one does (v56: the first one sometimes had none).
      const sheet = page.locator('.kanji-detail');
      const buttons = page.locator('.kq-feedback .kq-kanji__btn');
      let char = '';
      for (let i = 0; i < await buttons.count(); i += 1) {
        await buttons.nth(i).click();
        await expect(sheet).toBeVisible();
        if (await sheet.locator('[data-kd-drill="reading"]').count()) {
          char = (await sheet.locator('[data-kd-title] span[lang="ja"]').textContent()).trim();
          break;
        }
        await sheet.locator('[data-kd-close]').click();
        await expect(sheet).toBeHidden();
      }
      test.skip(!char, 'no kanji of this round has its own card');
      await sheet.getByRole('button', { name: 'Luyện đọc từ' }).click();
      await expect(page).toHaveURL(new RegExp(`#/kanji/reading/${encodeURIComponent(char)}$`));
      await expect(page.locator('.kq-word')).toContainText(char);
    });
  });
}

test('the hub: four drills, today’s due words, the pairs the learner mixed up', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const kinshi = wordOf('禁止');
  const records = [dueRecord(kinshi, { lastResult: 'wrong', selectedAnswer: '勤止' }), dueRecord(wordOf('禁煙')), dueRecord(wordOf('安静'))];
  await page.addInitScript((rows) => { if (!localStorage.getItem('n2_reviews_v1')) localStorage.setItem('n2_reviews_v1', JSON.stringify(rows)); }, records);
  await open(page, '#/review');
  await expect(page.locator('.kanji-card')).toContainText('3 từ Hán tự đến hạn');
  await page.locator('.kanji-card').getByRole('link', { name: 'Mở' }).click();
  await expect(page).toHaveURL(/#\/kanji$/);
  await expect(page.locator('.kq-mode')).toHaveCount(4);
  await expect(page.locator('[data-kq-due]')).toContainText('3');
  await expect(page.locator('.kq-pair--mine')).toContainText('禁');
  await expect(page.locator('.kq-pair--mine')).toContainText('勤');
  await expectAccessible(page, '#app');
  await noOverflow(page);
  // The confusion just made is the first thing the look-alike drill asks.
  await page.locator('[data-kq-mode-start="confusable"]').click();
  await expect(page).toHaveURL(/#\/kanji\/confusable$/);
  await expect(page.locator('.kq-word')).toHaveText('きんし');
  await expect(page.locator('.kq-option', { hasText: '勤止' })).toHaveCount(1);
});

test('the daily session asks due kanji words in a 3-minute "Hán tự" step', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const words = ['禁止', '禁煙', '安静', '危険'].map((jp) => wordOf(jp));
  await page.addInitScript((rows) => { if (!localStorage.getItem('n2_reviews_v1')) localStorage.setItem('n2_reviews_v1', JSON.stringify(rows)); }, words.map((word) => dueRecord(word)));
  await open(page, '#/session');
  await expect(page.locator('.session-steps')).toContainText('Hán tự');
  await expect(page.locator('.session-steps')).toContainText('4 từ · đọc và chọn đúng chữ');
  await page.locator('[data-session-start]').click();
  await expect(page.getByRole('heading', { name: 'Từ Hán tự đến hạn' })).toBeVisible();
  for (let item = 0; item < 4; item += 1) {
    await expect(page.locator('.kq-item:not(.is-answered)')).toBeVisible();
    const typed = page.locator('[data-kq-giveup]');
    if (await typed.count()) await typed.click();
    else await page.locator('.kq-option').first().click();
    await expect(page.locator('.kq-feedback')).toBeVisible();
    if (item < 3) await page.locator('[data-kq-next]').click();
  }
  await page.locator('[data-kq-next]').click();
  await expect(page.locator('.kq-step-done')).toContainText('/4');
  await expect(page.locator('[data-session-skip]')).toBeFocused();
  await expectAccessible(page, '#app');
  const results = await page.evaluate(() => JSON.parse(localStorage.getItem('n2_study_session_v1')).results);
  expect(results.answered).toBe(4);
  await page.locator('[data-session-skip]').click();
  await expect(page.getByRole('heading', { name: 'Từ Hán tự đến hạn' })).toHaveCount(0);
});

test('the writing pad: trace, stroke by stroke, or from memory with a hint; stroke order on demand', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page, '#/lesson/k1d1');
  await page.locator('[data-action="practice-kanji"][data-kanji="禁"]').click();
  const pad = page.getByRole('dialog', { name: /Luyện viết 禁/ });
  await expect(pad.locator('[data-writing-meta]')).toHaveText('13 nét · Cấm');
  await expect(pad.getByRole('radio', { name: 'Tô theo mẫu' })).toBeChecked();
  await expect(pad.getByRole('button', { name: 'Gợi ý nét' })).toBeHidden();
  await pad.getByRole('radio', { name: 'Tự viết' }).check();
  await expect(pad.locator('.kanji-writing-sheet')).toHaveAttribute('data-mode', 'recall');
  await expect(pad.locator('[data-writing-hint]')).toContainText('Viết từ trí nhớ');
  await pad.getByRole('button', { name: 'Gợi ý nét' }).click();
  await expect(pad.locator('[data-writing-status]')).toContainText('Gợi ý nét 1/13');
  await pad.getByRole('button', { name: 'Xem thứ tự nét' }).click();
  await expect(pad.locator('[data-writing-status]')).toContainText('được đánh số');
  await pad.getByRole('radio', { name: 'Từng nét' }).check();
  await expect(pad.locator('[data-writing-hint]')).toContainText('Chỉ hiện nét tiếp theo');
  await expectAccessible(page, '.kanji-writing-card');
  await noOverflow(page);
});

test('preview: the drills and the sheet work for the visit and keep nothing', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => sessionStorage.setItem('n2_preview_v1', '1'));
  await page.goto('/#/kanji/reading-pick');
  await expect(page.locator('.preview-bar')).toBeVisible();
  await page.locator('.kq-option').first().click();
  await expect(page.locator('.kq-feedback')).toBeVisible();
  // Graded for the visit (the preview's in-memory records)…
  expect((await stored(page)).length).toBe(1);
  await page.locator('.kq-feedback .kq-kanji__btn').first().click();
  await expect(page.locator('.kanji-detail .kd-state')).toBeVisible();
  // …and nothing reaches the real storage.
  const real = await page.evaluate(() => {
    const keys = [];
    for (let i = 0; i < localStorage.length; i += 1) keys.push(localStorage.key(i));
    return keys;
  });
  expect(real.filter((key) => /reviews|notebook|session/.test(key))).toEqual([]);
});

test.describe('offline', () => {
  test.use({ serviceWorkers: 'allow', viewport: { width: 390, height: 844 } });

  test('after one visit the sheet and the drills open without a connection', async ({ page }) => {
    test.setTimeout(90_000);
    // Preview: no account and no sign-in gate, online or off.
    await page.addInitScript(() => sessionStorage.setItem('n2_preview_v1', '1'));
    await page.goto('/');
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller), { timeout: 15_000 });
    await page.reload();
    // Online once: the drills and the sheet fetch their data.
    await page.evaluate(() => { location.hash = '#/kanji/confusable'; });
    await expect(page.locator('.kq-option').first()).toBeVisible();
    await page.keyboard.press('1');
    await page.locator('.kq-feedback .kq-kanji__btn').first().click();
    await expect(page.locator('.kanji-detail .kd-strokes')).toBeVisible();
    await expect(page.locator('.kanji-detail [data-kd-vocab-status]')).toHaveCount(0);
    await page.keyboard.press('Escape');

    await page.context().setOffline(true);
    try {
      await page.goto('/#/kanji/meaning');
      await expect(page.locator('.kq-option').first()).toBeVisible();
      await page.keyboard.press('1');
      await expect(page.locator('.kq-feedback')).toBeVisible();
      await page.locator('.kq-feedback .kq-kanji__btn').first().click();
      await expect(page.locator('.kanji-detail .kd-words')).toBeVisible();
      await expect(page.locator('.kanji-detail .kd-strokes')).toBeVisible();
    } finally {
      await page.context().setOffline(false);
    }
  });
});

test('a kanji tapped just before Back does not open its sheet over the page before', async ({ page }) => {
  // Its code is still on the way (slow network, busy phone) when the learner leaves.
  let arrive;
  const held = new Promise((resolve) => { arrive = resolve; });
  await page.route('**/js/kanji-detail.js*', async (route) => { await held; await route.continue(); });
  await open(page, '#/lesson/k1d1');
  await page.locator('.kanji-item [data-action="kanji-detail"][data-word="禁"]').click();
  await page.goBack();
  await expect(page).not.toHaveURL(/k1d1/);
  arrive();
  await page.evaluate(() => import('/js/kanji-detail.js').then(() => {}));
  await expect(page.locator('.kanji-detail')).toHaveCount(0);
});
