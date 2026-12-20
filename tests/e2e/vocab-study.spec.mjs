// v56 vocabulary: the drills (#/vocab) — Nghe → chọn nghĩa, Nghĩa → gõ từ, Từ → chọn nghĩa,
// Chọn cách đọc, Điền từ vào câu — and their records on each word's recall card; the 🔊 of
// the device's Japanese voice beside words and sentences (a lesson, the drills, the kanji detail
// sheet, the quick search, Cài đặt), and what happens without one; the daily session's
// "Từ vựng" step; the entry points; preview (nothing kept) and offline — at phone and desktop
// widths. speechSynthesis is a stand-in (tests/e2e/support/speech.mjs) that records utterances.
import { test, expect } from './support/test.mjs';
import { cancels, installFakeSpeech, spoken } from './support/speech.mjs';
import axeCore from 'axe-core';
import { readFileSync } from 'node:fs';
import { buildVocabIndex } from '../../js/vocab-study.js';

const read = (path) => JSON.parse(readFileSync(path, 'utf8'));
const book = read('data/book/vocabulary.json');
const vi = read('data/book/vocabulary.vietnamese.json');
const index = buildVocabIndex({ lessons: read('data/lessons.json'), getContent: (id) => book[id] || null, getVietnamese: (id, i) => vi[id]?.[i] || '' });
const word = (jp) => index.words.find((entry) => entry.jp === jp);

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
  // Within a loaded app a new hash is a route change (the sign-in gate is already gone).
  const loaded = await page.evaluate(() => Boolean(document.querySelector('#app [data-route-heading]')) && !document.querySelector('.auth-modal')).catch(() => false);
  if (loaded) {
    await page.evaluate((target) => new Promise((resolve) => {
      window.addEventListener('n2:route-changed', () => resolve(), { once: true });
      location.hash = target;
    }), hash);
  } else {
    // The sign-in gate takes focus while it is up; the drill under test is opened after it, as
    // a learner reaches it, so its own first focus is not lost to the gate.
    await page.goto('/');
    await dismissGate(page);
    await page.evaluate((target) => new Promise((resolve) => {
      window.addEventListener('n2:route-changed', () => resolve(), { once: true });
      location.hash = target;
    }), hash);
  }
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
const recordOf = async (page, jp) => (await stored(page)).find((row) => row.key === word(jp).key);
/** Visible text without furigana or option numbers. */
const textOf = (locator) => locator.evaluate((element) => {
  const copy = element.cloneNode(true);
  copy.querySelectorAll('rt, .vq-option__num').forEach((node) => node.remove());
  return copy.textContent.replace(/\s+/g, ' ').trim();
});

const dueRecord = (jp, extra = {}) => {
  const entry = word(jp);
  return {
    key: entry.key, lessonId: entry.lessonId, categoryId: 'vocabulary', source: 'flashcard', prompt: entry.prompt, correctAnswer: entry.correctAnswer,
    attempts: 2, correctAttempts: 1, lapses: 0, lastResult: 'correct', intervalDays: 2,
    lastReviewedAt: '2026-12-10T00:00:00Z', dueAt: '2026-12-12T00:00:00Z', ...extra,
  };
};

for (const viewport of [{ name: 'phone', width: 390, height: 844 }, { name: 'desktop', width: 1440, height: 900 }]) {
  test.describe(`vocabulary drills on ${viewport.name}`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test('Nghe → chọn nghĩa: the word is read as it appears, R reads it again, the meaning is picked by key', async ({ page }) => {
      await installFakeSpeech(page);
      await open(page, `#/vocab/listen/${word('家賃').id}`);
      await expect(page.locator('[data-vq-play]')).toBeVisible();
      await expect.poll(() => spoken(page)).toEqual([{ text: 'やちん', lang: 'ja-JP', voice: 'Kyoko', rate: 1 }]);
      await expect(page.locator('.vq-listen__hidden')).toBeVisible();
      await expect(page.locator('.vq-voice-note')).toContainText('không phải CD của sách');
      const options = page.locator('[data-vq-option]');
      await expect(options).toHaveCount(4);
      const texts = await options.evaluateAll((list) => list.map((option) => option.textContent.replace(/^\d/, '').trim()));
      expect(texts).toContain('tiền thuê nhà');
      await expectAccessible(page, '#app');
      await noOverflow(page);
      await page.keyboard.press('r');
      await expect.poll(async () => (await spoken(page)).length).toBe(2);
      await page.keyboard.press(String(texts.indexOf('tiền thuê nhà') + 1));
      const feedback = page.locator('.vq-feedback');
      await expect(feedback).toContainText('Đúng.');
      await expect(feedback.locator('.vq-card__jp')).toContainText('家賃');
      await expect(page.locator('[data-vq-live]')).toContainText('Đúng');
      expect(await recordOf(page, '家賃')).toMatchObject({ categoryId: 'vocabulary', source: 'flashcard', lastResult: 'correct' });
      // The word's 🔊 in the feedback reads its reading.
      await feedback.locator('.vq-card .speak-btn').click();
      await expect.poll(async () => (await spoken(page)).at(-1)?.text).toBe('やちん');
      await expectAccessible(page, '#app');
      await noOverflow(page);
      // The next word is read when it appears.
      await page.locator('[data-vq-next]').focus();
      await page.keyboard.press('Enter');
      await expect(page.locator('.vq-head')).toContainText('Câu 2/');
      await expect.poll(async () => (await spoken(page)).length).toBe(4);
    });

    test('Nghĩa → gõ từ: a wrong reading is marked kana by kana, romaji and the kanji form count', async ({ page }) => {
      await installFakeSpeech(page);
      await open(page, `#/vocab/type/${word('管理費').id}`);
      const input = page.locator('[data-vq-input]');
      await expect(input).toBeFocused();
      await expect(page.locator('.vq-target')).toHaveText('phí quản lý');
      await expectAccessible(page, '#app');
      // Typing never reads anything aloud.
      expect(await spoken(page)).toEqual([]);
      await input.press('Enter');
      await expect(page.locator('[data-vq-status]')).toContainText('Gõ từ trước đã');
      await input.fill('kanri');
      await expect(page.locator('[data-vq-preview]')).toContainText('かんり');
      await input.press('Enter');
      const feedback = page.locator('.vq-feedback');
      await expect(feedback).toContainText('Chưa đúng.');
      await expect(feedback.locator('.kq-diff__ch.is-missed, .kq-diff__ch.is-wrong')).toHaveCount(1);
      expect(await recordOf(page, '管理費')).toMatchObject({ lastResult: 'wrong', selectedAnswer: 'kanri' });
      await expectAccessible(page, '#app');
      await noOverflow(page);
      // The next words of the lesson: the right answer typed in romaji or as written.
      for (let i = 0; i < 2; i += 1) {
        await page.locator('[data-vq-next]').click();
        const target = await page.locator('.vq-target').textContent();
        const entry = index.words.find((candidate) => candidate.meaning === target && candidate.lessonId === 'v1d1');
        await page.locator('[data-vq-input]').fill(i ? entry.forms[0].jp.replace(/\{[^|]+\|[^}]+\}/g, '') : entry.reading);
        await page.locator('[data-vq-input]').press('Enter');
        await expect(page.locator('.vq-feedback')).toContainText('Đúng.');
      }
    });

    test('Chọn cách đọc and Từ → chọn nghĩa: the 漢字読み traps, the reading heard after the answer', async ({ page }) => {
      await installFakeSpeech(page);
      await open(page, `#/vocab/reading/${word('無料').id}`);
      await expect(page.locator('.vq-word--plain')).toHaveText('無料');
      // The word is not read before the answer: that would give the reading away.
      await expect(page.locator('.vq-prompt .speak-btn')).toHaveCount(0);
      const options = await page.locator('[data-vq-option]').evaluateAll((list) => list.map((option) => option.textContent.replace(/^\d/, '').trim()));
      expect(options).toContain('むりょう');
      expect(options.every((option) => /^[\u3041-\u3096ー]+$/u.test(option))).toBe(true);
      await page.keyboard.press(String(options.indexOf('むりょう') + 1));
      await expect(page.locator('.vq-feedback')).toContainText('Đúng.');
      await page.locator('.vq-prompt .speak-btn').click();
      await expect.poll(async () => (await spoken(page)).at(-1)?.text).toBe('むりょう');
      await expectAccessible(page, '#app');
      await noOverflow(page);

      await open(page, `#/vocab/meaning/${word('無料').id}`);
      await expect(page.locator('.vq-prompt .vq-word')).toContainText('無料');
      const meanings = await page.locator('[data-vq-option]').evaluateAll((list) => list.map((option) => option.textContent.replace(/^\d/, '').trim()));
      const wrong = meanings.findIndex((text) => text !== word('無料').meaning);
      await page.locator('[data-vq-option]').nth(wrong).click();
      await expect(page.locator('.vq-feedback')).toContainText(`Nghĩa đúng: ${word('無料').meaning}`);
      await expect(page.locator('.vq-feedback')).toContainText('Bạn chọn');
      expect(await recordOf(page, '無料')).toMatchObject({ lastResult: 'wrong' });
      await expectAccessible(page, '#app');
    });

    test('Điền từ vào câu: the book’s 練習 sentence with its own options, the sentence read on request', async ({ page }) => {
      await installFakeSpeech(page);
      await open(page, `#/vocab/cloze/${word('地元').id}`);
      await expect(page.locator('.vq-sentence .vq-blank')).toBeVisible();
      expect(await textOf(page.locator('.vq-sentence'))).toContain('では、この魚は食べない。');
      const options = await page.locator('[data-vq-option]').evaluateAll((list) => list.map((option) => option.textContent.replace(/^\d/, '').trim()));
      expect(options).toEqual(expect.arrayContaining(['地元', '地下']));
      expect(options).toHaveLength(4);
      await expectAccessible(page, '#app');
      await page.keyboard.press(String(options.indexOf('地元') + 1));
      await expect(page.locator('.vq-blank.is-right')).toHaveText('地元');
      await expect(page.locator('.vq-feedback .vq-example mark')).toHaveText('地元');
      await page.locator('.vq-feedback .vq-example .speak-btn').click();
      await expect.poll(async () => (await spoken(page)).at(-1)?.text).toMatch(/^私の地元では、この魚は食べない。$/);
      expect(await recordOf(page, '地元')).toMatchObject({ lastResult: 'correct', categoryId: 'vocabulary' });
      await expectAccessible(page, '#app');
      await noOverflow(page);
    });
  });
}

test('the hub: five drills with a voice, due words, words to look at again; a round ends with its missed words', async ({ page }) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await installFakeSpeech(page);
  const records = [dueRecord('家賃', { lastResult: 'wrong', lapses: 1 }), dueRecord('敷金'), dueRecord('礼金')];
  await page.addInitScript((rows) => { if (!localStorage.getItem('n2_reviews_v1')) localStorage.setItem('n2_reviews_v1', JSON.stringify(rows)); }, records);
  await open(page, '#/review');
  await expect(page.locator('.vocab-card')).toContainText('3 từ vựng đến hạn');
  await page.locator('.vocab-card').getByRole('link', { name: 'Mở' }).click();
  await expect(page).toHaveURL(/#\/vocab$/);
  await expect(page.locator('.vq-mode')).toHaveCount(5);
  await expect(page.locator('[data-vq-due]')).toContainText('3');
  await expect(page.locator('[data-vq-voice="yes"]')).toContainText('giọng đọc máy của thiết bị');
  await expect(page.locator('.vq-weak__item').first()).toContainText('家賃');
  await expectAccessible(page, '#app');
  await noOverflow(page);
  // The word last answered wrong is the first thing a round asks.
  await page.locator('[data-vq-mode-start="meaning"]').click();
  await expect(page).toHaveURL(/#\/vocab\/meaning$/);
  await expect(page.locator('.vq-prompt .vq-word')).toContainText('家賃');
  for (let i = 0; i < 10; i += 1) {
    if (!(await page.locator('[data-vq-option]:not(:disabled)').count())) break;
    await page.keyboard.press('1');
    await page.locator('[data-vq-next]').click();
  }
  await expect(page.locator('[data-route-heading]')).toContainText('câu đúng');
  await expect(page.locator('[data-route-heading]')).toBeFocused();
  const missed = page.locator('.vq-missed li');
  if (await missed.count()) {
    await expect(missed.first().getByRole('link', { name: 'Luyện lại' })).toHaveAttribute('href', /#\/vocab\/meaning\/v\d+d\d+%3A\d+$/);
    await expect(missed.first().locator('.speak-btn')).toBeVisible();
  }
  await expectAccessible(page, '#app');
  await page.locator('[data-vq-hub]').click();
  await expect(page).toHaveURL(/#\/vocab$/);
});

test('without a Japanese voice: no 🔊 anywhere, no listening drill, and Cài đặt says why', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installFakeSpeech(page, { voices: 'none' });
  await open(page, '#/vocab');
  await expect(page.locator('[data-vq-voice="no"]')).toContainText('chưa có giọng đọc tiếng Nhật');
  await expect(page.locator('.vq-mode')).toHaveCount(4);
  await expect(page.locator('[data-vq-mode-start="listen"]')).toHaveCount(0);
  await expect(page.locator('html')).toHaveAttribute('data-ja-voice', 'no');
  await open(page, '#/vocab/listen');
  await expect(page.locator('[data-route-heading]')).toHaveText('Thiết bị chưa đọc được tiếng Nhật');
  await page.getByRole('link', { name: 'Luyện Nghĩa → gõ từ' }).click();
  await expect(page.locator('[data-vq-input]')).toBeVisible();
  await open(page, '#/lesson/v1d1');
  await expect(page.locator('.vocab-item').first()).toBeVisible();
  expect(await page.locator('.speak-btn').count()).toBeGreaterThan(10);
  expect(await page.locator('.speak-btn:visible').count()).toBe(0);
  await page.locator('#btn-settings').click();
  const speech = page.locator('[data-settings-speech-group]');
  await expect(speech.locator('summary')).toContainText('Thiết bị chưa có giọng tiếng Nhật');
  await speech.locator('summary').click();
  await expect(page.locator('[data-settings-speech]')).toBeVisible();
  await expect(page.locator('[data-settings-speech]')).toContainText('chưa có giọng đọc tiếng Nhật');
  await expect(page.getByRole('dialog', { name: 'Cài đặt' }).locator('.speak-btn')).toBeHidden();
  expect(await spoken(page)).toEqual([]);
});

test('no speech synthesis at all: the drills still work, nothing is offered to listen to', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await installFakeSpeech(page, { voices: 'unsupported' });
  await open(page, `#/vocab/type/${word('家賃').id}`);
  await page.locator('[data-vq-input]').fill('やちん');
  await page.locator('[data-vq-input]').press('Enter');
  await expect(page.locator('.vq-feedback')).toContainText('Đúng.');
  expect(await page.locator('.speak-btn:visible').count()).toBe(0);
  await open(page, '#/vocab');
  await expect(page.locator('.vq-mode')).toHaveCount(4);
});

test('a vocabulary lesson: 🔊 beside each word reads the book’s reading, beside sentences too; leaving stops the voice', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installFakeSpeech(page);
  await page.addInitScript(() => localStorage.setItem('n2_learning_prefs_v1', JSON.stringify({ listeningRate: 0.75 })));
  await open(page, '#/lesson/v4d1');
  const first = page.locator('.vocab-item').first();
  await expect(first.locator('.vocab-word .speak-btn')).toBeVisible();
  await expect(first.locator('.vocab-word .speak-btn')).toHaveAttribute('aria-label', /giọng đọc máy của thiết bị, không phải CD của sách/);
  // Nothing plays until a tap.
  expect(await spoken(page)).toEqual([]);
  await first.locator('.vocab-word .speak-btn').click();
  await expect.poll(() => spoken(page)).toEqual([{ text: 'かならずしも', lang: 'ja-JP', voice: 'Kyoko', rate: 0.75 }]);
  await first.locator('.vocab-examples .speak-btn').click();
  await expect.poll(async () => (await spoken(page)).at(-1)?.text).toBe('(お)金持ちが必ずしも幸福とは限らない。');
  // The vocabulary drills from the lesson's end card; the route change stops the voice that
  // is still reading (v57: nothing is cancelled when nothing plays).
  await page.evaluate(() => { window.__speechHold = true; });
  await first.locator('.vocab-word .speak-btn').click();
  await expect.poll(async () => (await spoken(page)).at(-1)?.text).toBe('かならずしも');
  const before = await cancels(page);
  const links = page.locator('.lesson-finish__drills');
  await expect(links).toContainText('Luyện từ của bài');
  await expect(links.getByRole('link', { name: 'Nghe → chọn nghĩa' })).toBeVisible();
  await links.getByRole('link', { name: 'Nghĩa → gõ từ' }).click();
  await expect(page).toHaveURL(/#\/vocab\/type\/v4d1$/);
  await expect(page.locator('[data-vq-input]')).toBeVisible();
  expect(await cancels(page)).toBeGreaterThan(before);
  await expect(page.locator('.eyebrow').first()).toContainText('Tuần 4 · Ngày 1');
  await expectAccessible(page, '#app');
  // Cài đặt names the voice and offers to hear it.
  await page.locator('#btn-settings').click();
  const speech = page.locator('[data-settings-speech-group]');
  await expect(speech.locator('summary')).toContainText('Kyoko');
  await speech.locator('summary').click();
  await expect(page.locator('[data-settings-speech]')).toContainText('không phải CD của sách');
  await speech.locator('.speak-btn').click();
  await expect.poll(async () => (await spoken(page)).at(-1)?.text).toBe('日本語の勉強、一緒にがんばりましょう。');
});

test('the kanji detail sheet and the quick search read words aloud; a vocabulary word is drilled from the search', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await installFakeSpeech(page);
  await open(page, '#/');
  await page.keyboard.press('Control+k');
  const search = page.getByRole('dialog', { name: /Tra cứu nhanh/ });
  await search.getByRole('combobox').fill('賃貸アパート');
  const speak = search.locator('[data-learn-speak] .speak-btn');
  await expect(speak).toBeVisible();
  await speak.click();
  await expect.poll(async () => (await spoken(page)).at(-1)?.text).toBe('ちんたいアパート');
  const drill = search.locator('[data-learn-drill]');
  await expect(drill).toContainText('Luyện từ');
  await drill.click();
  await expect(search).toHaveCount(0);
  await expect(page).toHaveURL(/#\/vocab\/type\/v1d1%3A1$/);
  await expect(page.locator('.vq-target')).toHaveText(word('賃貸アパート').meaning);

  await page.keyboard.press('Control+k');
  const again = page.getByRole('dialog', { name: /Tra cứu nhanh/ });
  await again.getByRole('combobox').fill('禁');
  await expect(again.locator('[data-result]').first()).toHaveAttribute('data-type', 'kanji');
  await page.keyboard.press('Enter');
  const sheet = page.locator('.kanji-detail');
  await expect(sheet.locator('.kd-words')).toBeVisible();
  await sheet.locator('.kd-word .speak-btn').first().click();
  await expect.poll(async () => (await spoken(page)).at(-1)?.text).toBe('きんし');
  await expectAccessible(page, '.kanji-detail');
});

test('the daily session asks due words in a 3-minute "Từ vựng" step, without reading anything unasked', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installFakeSpeech(page);
  const words = ['家賃', '敷金', '礼金', '無料'];
  await page.addInitScript((rows) => { if (!localStorage.getItem('n2_reviews_v1')) localStorage.setItem('n2_reviews_v1', JSON.stringify(rows)); }, words.map((jp) => dueRecord(jp)));
  await open(page, '#/session');
  await expect(page.locator('.session-steps')).toContainText('Từ vựng');
  await expect(page.locator('.session-steps')).toContainText('4 từ · nghe, gõ và điền vào câu');
  await page.locator('[data-session-start]').click();
  await expect(page.getByRole('heading', { name: 'Từ vựng đến hạn' })).toBeVisible();
  // v57: under way, the way out is a quiet "Bỏ qua bước này"; it names itself once.
  await expect(page.locator('[data-session-skip]')).toHaveText('Bỏ qua bước này');
  await expect(page.locator('[data-session-skip]')).toHaveClass(/study-btn/);
  await expect(page.locator('.study-session > .eyebrow').first()).toHaveText('Từ vựng · khoảng 3 phút');
  for (let item = 0; item < 4; item += 1) {
    await expect(page.locator('.vq-item:not(.is-answered)')).toBeVisible();
    if (await page.locator('[data-vq-input]').count()) await page.locator('[data-vq-giveup]').click();
    else await page.locator('[data-vq-option]').first().click();
    await expect(page.locator('.vq-feedback')).toBeVisible();
    await page.locator('[data-vq-next]').click();
  }
  await expect(page.locator('.vq-step-done')).toContainText('/4');
  await expect(page.locator('[data-session-skip]')).toBeFocused();
  await expect(page.locator('[data-session-skip]')).toHaveText('Xong, sang bước tiếp');
  await expect(page.locator('[data-session-skip]')).toHaveClass(/complete-modal-btn/);
  // A word is read only when its button is pressed: the session step never plays one by itself.
  expect(await spoken(page)).toEqual([]);
  await expectAccessible(page, '#app');
  const results = await page.evaluate(() => JSON.parse(localStorage.getItem('n2_study_session_v1')).results);
  expect(results.answered).toBe(4);
  const rows = await stored(page);
  expect(words.every((jp) => rows.find((row) => row.key === word(jp).key)?.lastReviewedAt > '2026-12-10')).toBe(true);
  await page.locator('[data-session-skip]').click();
  await expect(page.getByRole('heading', { name: 'Từ vựng đến hạn' })).toHaveCount(0);
});

test('a short session holds one optional step and says which ones wait for another day', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const rows = ['家賃', '敷金', '礼金', '無料'].map((jp) => dueRecord(jp));
  const grammar = [0, 1, 2].map((i) => ({ ...dueRecord('家賃'), key: `g1d1:f:grammar:x${i}`, lessonId: 'g1d1', categoryId: 'grammar', prompt: `〜がち${i}`, correctAnswer: 'hay' }));
  await page.addInitScript((list) => {
    if (!localStorage.getItem('n2_reviews_v1')) localStorage.setItem('n2_reviews_v1', JSON.stringify(list));
    localStorage.setItem('n2_settings_v2', JSON.stringify({ ...(JSON.parse(localStorage.getItem('n2_settings_v2') || '{}')), studyMinutes: 15 }));
  }, [...rows, ...grammar]);
  await open(page, '#/session');
  const steps = page.locator('.session-steps');
  const optional = await steps.locator('li strong').evaluateAll((list) => list.map((node) => node.textContent).filter((text) => ['Từ vựng', 'Ngữ pháp', 'Hán tự', 'Nghe chép'].includes(text)));
  expect(optional).toHaveLength(1);
  await expect(page.locator('[data-session-held]')).toContainText('cho ngày khác');
});

test('preview: the drills work for the visit and keep nothing', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installFakeSpeech(page);
  await page.addInitScript(() => sessionStorage.setItem('n2_preview_v1', '1'));
  await page.goto('/#/vocab/meaning');
  await expect(page.locator('.preview-bar')).toBeVisible();
  await page.locator('[data-vq-option]').first().click();
  await expect(page.locator('.vq-feedback')).toBeVisible();
  expect((await stored(page)).length).toBe(1);
  const real = await page.evaluate(() => {
    const keys = [];
    for (let i = 0; i < localStorage.length; i += 1) keys.push(localStorage.key(i));
    return keys;
  });
  expect(real.filter((key) => /reviews|notebook|session|prefs/.test(key))).toEqual([]);
  await page.goto('/#/vocab');
  await expect(page.locator('.vq-mode')).toHaveCount(5);
});

test.describe('offline', () => {
  test.use({ serviceWorkers: 'allow', viewport: { width: 390, height: 844 } });

  test('after one visit the drills open without a connection', async ({ page }) => {
    test.setTimeout(90_000);
    await installFakeSpeech(page);
    await page.addInitScript(() => sessionStorage.setItem('n2_preview_v1', '1'));
    await page.goto('/');
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller), { timeout: 15_000 });
    await page.reload();
    // Online once: the vocabulary book is fetched.
    await page.evaluate(() => { location.hash = '#/vocab/cloze'; });
    await expect(page.locator('[data-vq-option]').first()).toBeVisible();

    await page.context().setOffline(true);
    try {
      await page.goto('/#/vocab/type/v2d3');
      await expect(page.locator('[data-vq-input]')).toBeVisible();
      await page.locator('[data-vq-giveup]').click();
      await expect(page.locator('.vq-feedback')).toBeVisible();
      await page.goto('/#/vocab/listen');
      await expect(page.locator('[data-vq-play]')).toBeVisible();
      await page.goto('/#/vocab');
      await expect(page.locator('.vq-mode')).toHaveCount(5);
    } finally {
      await page.context().setOffline(false);
    }
  });
});
