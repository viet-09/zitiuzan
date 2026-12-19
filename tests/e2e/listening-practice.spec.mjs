// v53 listening practice under a lesson track: Nghe chép (dictation) with its kana/kanji-aware
// marks, the transcript's reading aids and "Câu này nghe khó", the browser without a
// microphone, offline, and the session's 3-minute dictation step — at phone and desktop
// widths. Recording with a fake microphone: listening-shadowing.spec.mjs.
import { test, expect } from './support/test.mjs';
import { readFileSync } from 'node:fs';
import { LESSON, dismissGate, expectAccessible, fakeAudio, noOverflow, openLesson } from './support/listening.mjs';

const listening = JSON.parse(readFileSync('data/book/listening.json', 'utf8'));

test.use({ serviceWorkers: 'block' });

for (const viewport of [{ name: 'phone', width: 360, height: 780 }, { name: 'desktop', width: 1440, height: 900 }]) {
  test.describe(`listening practice on ${viewport.name}`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test('dictation: type what you hear, get a kana/kanji-aware score and the misheard parts', async ({ page }) => {
      const panel = await openLesson(page);
      const modes = panel.locator('[data-lp-mode]');
      await expect(modes).toHaveCount(3);
      await expect(panel.locator('[data-lp-panel]')).toBeHidden();
      await panel.locator('[data-lp-mode="dictation"]').click();
      await expect(panel.locator('[data-lp-mode="dictation"]')).toHaveAttribute('aria-expanded', 'true');
      await panel.locator('[data-lp-line]').selectOption({ index: 1 });
      await expect(panel.locator('.lp-dict__label')).toContainText('男');

      // Kana, kanji, romaji and no punctuation: all heard right.
      const input = panel.locator('[data-lp-input]');
      await input.fill('大人3人、子どもふたりお願いします。えっと、ひとりは65sai以上です');
      await input.press('Enter');
      await expect(panel.locator('.lp-score')).toHaveText('100%');
      await expect(panel.locator('.lp-result__label')).toHaveText('Chính xác tuyệt đối');
      await expect(panel.locator('.lp-c')).toHaveCount(0);

      // A small っ left out and a word misheard are marked and listed.
      await panel.locator('[data-lp-retry]').click();
      await expect(input).toBeFocused();
      await input.fill('おとな3にん、こどもふたりおねがいします。えと、ひとりわ、65さいいかです');
      await panel.locator('[data-lp-check]').click();
      const score = Number((await panel.locator('.lp-score').innerText()).replace('%', ''));
      expect(score).toBeGreaterThan(60);
      expect(score).toBeLessThan(100);
      await expect(panel.locator('.lp-issues')).toContainText('bỏ sót');
      await expect(panel.locator('.lp-issues')).toContainText('gần đúng');
      await expect(panel.locator('.lp-c.is-missed').first()).toHaveText('っ');
      await expect(panel.locator('.lp-result__meta')).toContainText('Tốt nhất 100%');
      await noOverflow(page);
      await expectAccessible(page, '.lp');

      // Records: attempts and best per line, on this device.
      const records = await page.evaluate(() => JSON.parse(localStorage.getItem('n2_dictation_v1')));
      const item = Object.entries(records.items).find(([key]) => key.startsWith(`${'l2d2'}|`));
      expect(item[1].n).toBe(2);
      expect(Object.values(item[1].lines)[0][0]).toBe(100);

      // Revealing a line first: the next attempt is checked but not counted.
      await panel.locator('[data-lp-next-line]').click();
      await panel.locator('[data-lp-reveal]').click();
      await expect(panel.locator('.lp-reveal__text')).toBeVisible();
      await expect(panel.locator('[data-lp-reveal]')).toBeDisabled();
      await panel.locator('[data-lp-input]').fill('あ');
      await panel.locator('[data-lp-check]').click();
      await expect(panel.locator('.lp-result__meta')).toHaveText('Không tính (đã xem câu)');
      const after = await page.evaluate(() => JSON.parse(localStorage.getItem('n2_dictation_v1')));
      expect(Object.values(after.items)[0].n).toBe(2);
      // The picker shows the best score of each line tried.
      await expect(panel.locator('[data-lp-line] option').nth(1)).toContainText('100%');
    });

    test('transcript: line by line, words with their reading and a look-up, "Nghe khó" to the notebook', async ({ page }) => {
      const panel = await openLesson(page);
      await panel.locator('[data-lp-mode="transcript"]').click();
      const lines = panel.locator('.lp-line');
      await expect(lines.first()).toBeVisible();
      const count = await lines.count();
      expect(count).toBeGreaterThan(5);

      await panel.locator('label:has([data-lp-tr-mode][value="step"])').click();
      await expect(panel.locator('.lp-line.is-hidden')).toHaveCount(count - 1);
      await panel.locator('[data-lp-tr-more]').click();
      await expect(panel.locator('.lp-line.is-hidden')).toHaveCount(count - 2);
      await panel.locator('[data-lp-show]').first().click();
      await expect(panel.locator('.lp-line.is-hidden')).toHaveCount(count - 3);
      await panel.locator('label:has([data-lp-tr-mode][value="all"])').click();
      await expect(panel.locator('.lp-line.is-hidden')).toHaveCount(0);

      // A word: its reading, Escape back to it.
      const word = panel.locator('.lp-word[data-lp-word="窓口"]').first();
      await word.click();
      const pop = panel.locator('[data-lp-pop]');
      await expect(pop.locator('.lp-pop__word')).toHaveText('窓口');
      await expect(pop.locator('.lp-pop__reading')).toHaveText('まどぐち');
      await expect(pop.locator('[data-action="explain-word"]')).toBeVisible();
      await expect(pop.locator('[data-lp-lookup]')).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(pop).toHaveCount(0);
      await expect(word).toBeFocused();
      // Furigana follow the app's toggle.
      await page.evaluate(() => document.body.classList.add('furigana-off'));
      await expect(word.locator('rt')).toBeHidden();
      await page.evaluate(() => document.body.classList.remove('furigana-off'));
      // The look-up opens the quick search with the word.
      await word.click();
      await pop.locator('[data-lp-lookup]').click();
      await expect(page.locator('[data-learn-search-input]')).toHaveValue('窓口');
      await page.keyboard.press('Escape');

      // "Nghe khó": the line goes to Sổ lỗi sai as a listening item.
      const flag = panel.locator('[data-lp-flag]').nth(2);
      await flag.click();
      await expect(panel.locator('[data-lp-flag]').nth(2)).toHaveAttribute('aria-pressed', 'true');
      await expect(panel.locator('.lp-line').nth(2)).toHaveClass(/is-marked/);
      await noOverflow(page);
      await expectAccessible(page, '.lp');
      const text = await panel.locator('.lp-line').nth(2).locator('.lp-line__text').innerText();

      // Dictating the marked line from the transcript, right, counts toward clearing it.
      await panel.locator('[data-lp-dictate]').nth(2).click();
      await expect(panel.locator('[data-lp-mode="dictation"]')).toHaveAttribute('aria-expanded', 'true');
      await expect(panel.locator('[data-lp-line]')).toHaveValue('2');
      await panel.locator('[data-lp-input]').fill('あ');
      await panel.locator('[data-lp-check]').click();
      await expect(panel.locator('[data-lp-mark]')).toHaveAttribute('aria-pressed', 'true');
      await expect(panel.locator('.lp-result .lp-note')).toContainText('Sổ lỗi sai');

      await page.goto('/#/mistakes');
      await page.locator('#app [data-route-heading]').first().waitFor();
      const item = page.locator('.nb-item--listening');
      await expect(item).toHaveCount(1);
      await expect(item.locator('.nb-item__prompt')).toContainText(text.replace(/\s+/g, '').slice(0, 4));
      await expect(page.locator('.notebook__stats')).toContainText('Đang sửa1');
      await page.locator('label:has([data-nb-skill][value="listening"])').click();
      await expect(item).toHaveCount(1);
      await expectAccessible(page, '#app');
    });

    test('offline: the panel still opens and says why the audio is missing', async ({ page, context }) => {
      const panel = await openLesson(page);
      await context.setOffline(true);
      await page.unroute('https://github.com/**');
      await page.route('https://github.com/**', (route) => route.abort('internetdisconnected'));
      // Reload the track while offline: it cannot load.
      await page.evaluate(() => { const audio = document.querySelector('.listening-block audio'); audio.src = `${audio.src.split('#')[0]}#retry`; audio.load(); });
      const first = page.locator('.lp').first();
      await expect(first.locator('[data-lp-offline]')).toContainText('ngoại tuyến');
      await panel.locator('[data-lp-mode="dictation"]').click();
      await panel.locator('[data-lp-input]').fill('どうぶつえんのまどぐちで');
      await panel.locator('[data-lp-check]').click();
      await expect(panel.locator('.lp-score')).toBeVisible();
      await context.setOffline(false);
    });
  });
}

test.describe('shadowing without a microphone', () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test('no MediaRecorder: the record button is disabled with the reason, the original still plays', async ({ page }) => {
    await page.addInitScript(() => { delete window.MediaRecorder; });
    const panel = await openLesson(page);
    await panel.locator('[data-lp-mode="shadow"]').click();
    await expect(panel.locator('[data-lp-rec]')).toBeDisabled();
    await expect(panel.locator('[data-lp-rec-reason]')).toContainText('MediaRecorder');
    await page.waitForFunction(() => Number.isFinite(document.querySelector('.lp:has([data-lp-mode="dictation"])').previousElementSibling.querySelector('audio')?.duration));
    await panel.locator('[data-lp-sh-line]').selectOption({ index: 1 });
    await expect(panel.locator('[data-lp-sh-orig]')).toBeEnabled();
    await expectAccessible(page, '.lp');
  });

  test('no microphone on the device, or permission refused: said plainly', async ({ page }) => {
    await page.addInitScript(() => {
      window.__micMode = 'none';
      const devices = navigator.mediaDevices;
      devices.enumerateDevices = async () => (window.__micMode === 'none' ? [] : [{ kind: 'audioinput', deviceId: 'x' }]);
      devices.getUserMedia = async () => { throw new DOMException('denied', 'NotAllowedError'); };
    });
    const panel = await openLesson(page);
    await panel.locator('[data-lp-mode="shadow"]').click();
    await expect(panel.locator('[data-lp-rec]')).toBeDisabled();
    await expect(panel.locator('[data-lp-rec-reason]')).toHaveText('Không tìm thấy micro trên máy này.');
    // With a microphone listed but refused, the button stays usable to try again.
    await page.evaluate(() => { window.__micMode = 'one'; });
    await panel.locator('[data-lp-mode="shadow"]').click();
    await panel.locator('[data-lp-mode="shadow"]').click();
    await expect(panel.locator('[data-lp-rec]')).toBeEnabled();
    await panel.locator('[data-lp-rec]').click();
    await expect(panel.locator('[data-lp-rec-reason]')).toContainText('Chưa có quyền dùng micro');
    await expect(panel.locator('[data-lp-rec]')).toBeEnabled();
  });
});

test.describe('the daily session', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('a finished listening lesson adds a 3-minute dictation step', async ({ page }) => {
    await fakeAudio(page);
    await page.addInitScript(() => {
      if (!localStorage.getItem('n2_progress_v2')) localStorage.setItem('n2_progress_v2', JSON.stringify({ l2d2: true }));
    });
    await page.goto('/#/session');
    await dismissGate(page);
    await expect(page.locator('.session-steps')).toContainText('Nghe chép');
    await expect(page.locator('.session-steps')).toContainText('chép lại 3 câu');
    await page.locator('[data-session-start]').click();
    for (let guard = 0; guard < 8; guard += 1) {
      if (await page.locator('[data-lp-session]').count()) break;
      await page.locator('[data-session-skip], [data-session-next]').first().click();
    }
    await expect(page.getByRole('heading', { name: 'Nghe chép' })).toBeVisible();
    const step = page.locator('[data-lp-session]');
    await expect(step.locator('.lp-dict__count')).toHaveText(/^Câu 1\/3/);
    await expect(step.locator('audio[data-listen-enhanced]')).toHaveCount(1);
    await expect(step.locator('[data-listen-tools]')).toBeVisible();
    await expect(step.locator('.lp')).toHaveCount(0);
    await expect(step.locator('[data-lp-input]')).toBeFocused();
    await step.locator('[data-lp-input]').fill('はい');
    await step.locator('[data-lp-input]').press('Enter');
    await expect(step.locator('.lp-score')).toBeVisible();
    await noOverflow(page);
    await expectAccessible(page, '[data-lp-session]');
    await page.locator('[data-session-skip]').click();
    await expect(page.locator('[data-lp-session]')).toHaveCount(0);
    const records = await page.evaluate(() => JSON.parse(localStorage.getItem('n2_dictation_v1')));
    expect(Object.keys(records.items)[0]).toMatch(/^l2d2\|cd1\//);
  });
});

test('every lesson track gets one practice panel; tracks without a transcript offer shadowing only', async ({ page }) => {
  await openLesson(page);
  const tracks = await page.locator('.listening-block audio[data-lesson-audio-key]').count();
  expect(tracks).toBe(listening[LESSON].audioTracks.length);
  await expect(page.locator('.lp')).toHaveCount(tracks);
  const shadowOnly = await page.locator('.lp:not(:has([data-lp-mode="dictation"]))').count();
  for (const panel of await page.locator('.lp:not(:has([data-lp-mode="dictation"]))').all()) {
    await expect(panel.locator('[data-lp-mode]')).toHaveCount(1);
  }
  expect(shadowOnly).toBeLessThan(tracks);
  // The intro tracks of a chapter are not practice tracks.
  await expect(page.locator('.lesson-audio-intros .lp')).toHaveCount(0);
});
