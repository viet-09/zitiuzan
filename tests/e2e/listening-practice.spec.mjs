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

    test('dictation: whole dialogue, one line per turn, weighted total and per-turn scores', async ({ page }) => {
      const panel = await openLesson(page);
      const modes = panel.locator('[data-lp-mode]');
      await expect(modes).toHaveCount(3);
      await expect(panel.locator('[data-lp-panel]')).toBeHidden();
      await panel.locator('[data-lp-mode="dictation"]').click();
      await expect(panel.locator('[data-lp-mode="dictation"]')).toHaveAttribute('aria-expanded', 'true');
      await expect(panel.locator('.lp-turn-guide')).toContainText('男');
      await expect(panel.locator('[data-lp-line-count]')).toContainText('/10 dòng');

      const dialogue = [
        '動物園の窓口で、男の人が入園料について聞いています。男の人は、全部でいくら払いますか。',
        '大人3人、子どもふたりお願いします。えっと、ひとりは65sai以上です',
        'シニアの方は、大人料金1000円の2割引となりますので、800円になります。お子様は何歳でいらっしゃいますか。',
        '13歳と8歳です。',
        '8歳のお子様は、子ども料金ですので、半額の500円ですが、13歳のお子様は、大人料金になりますので…。',
        'え？そうなの？',
        '申し訳ございません。子ども料金は、小学生までということで…。',
        'あ、そう。ふーん…とにかく、5人分お願いします。',
        'かしこまりました。',
        '男の人は、全部でいくら払いますか。',
      ].join('\n');
      const input = panel.locator('[data-lp-input]');
      await input.fill(dialogue);
      await expect(panel.locator('[data-lp-line-count]')).toContainText('Đã nhập 10/10 dòng');
      await input.press('Control+Enter');
      await expect(panel.locator('.lp-score')).toHaveText('100%');
      await expect(panel.locator('.lp-result__label')).toHaveText('Chính xác tuyệt đối');
      await expect(panel.locator('[data-lp-turn-result]')).toHaveCount(10);
      await expect(panel.locator('.lp-result__meta')).toContainText('10/10 lượt đạt từ 90%');
      await expect(panel.locator('.lp-turn-results .lp-c')).toHaveCount(0);

      // One misheard turn: total drops, that turn shows its own score and marks.
      await panel.locator('[data-lp-retry]').click();
      await expect(input).toBeFocused();
      await input.fill(dialogue.replace('えっと', 'えと').replace('65sai以上', '65さい以下'));
      await panel.locator('[data-lp-check]').click();
      const score = Number((await panel.locator('.lp-score').innerText()).replace('%', ''));
      expect(score).toBeGreaterThan(80);
      expect(score).toBeLessThan(100);
      await expect(panel.locator('[data-lp-turn-result]').nth(1)).toContainText('Lượt 2');
      await expect(panel.locator('.lp-issues').first()).toContainText('bỏ sót');
      await expect(panel.locator('.lp-result__meta')).toContainText('Tốt nhất cả đoạn 100%');
      await noOverflow(page);
      await expectAccessible(page, '.lp');

      // One dialogue check is one attempt; per-turn bests are kept.
      const records = await page.evaluate(() => JSON.parse(localStorage.getItem('n2_dictation_v1')));
      const item = Object.entries(records.items).find(([key]) => key.startsWith('l2d2|'));
      expect(item[1].n).toBe(2);
      expect(item[1].best).toBe(100);
      expect(Object.keys(item[1].lines).length).toBe(10);

      // Revealing the dialogue first: checked but not counted.
      await panel.locator('[data-lp-retry]').click();
      await panel.locator('[data-lp-reveal]').click();
      await expect(panel.locator('.lp-reveal__turns li')).toHaveCount(10);
      await expect(panel.locator('[data-lp-reveal]')).toBeDisabled();
      await panel.locator('[data-lp-input]').fill('あ');
      await panel.locator('[data-lp-check]').click();
      await expect(panel.locator('.lp-result__meta')).toContainText('Không tính (đã xem đoạn)');
      const after = await page.evaluate(() => JSON.parse(localStorage.getItem('n2_dictation_v1')));
      expect(Object.values(after.items)[0].n).toBe(2);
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

      // Dictating from the transcript opens the whole dialogue, turn highlighted.
      await panel.locator('[data-lp-dictate]').nth(2).click();
      await expect(panel.locator('[data-lp-mode="dictation"]')).toHaveAttribute('aria-expanded', 'true');
      await expect(panel.locator('.lp-turn-guide__item.is-highlight')).toContainText('3');
      await panel.locator('[data-lp-input]').fill('あ\nあ\nあ');
      await panel.locator('[data-lp-check]').click();
      await expect(panel.locator('[data-lp-mark-turn]').nth(2)).toHaveAttribute('aria-pressed', 'true');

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

    test('a line plays where the recording says it, and the text follows the sound (v113)', async ({ page }) => {
      const { d, t } = JSON.parse(readFileSync('data/book/listening.timings.json', 'utf8')).tracks['cd1/25.mp3'];
      const places = page.waitForResponse('**/listening.timings.json*');
      const panel = await openLesson(page, { seconds: d / 10 });
      await places;
      const audio = panel.locator('xpath=preceding-sibling::*[1]//audio');
      await expect.poll(() => audio.evaluate((el) => Math.round(el.duration * 10))).toBe(d);
      await panel.locator('[data-lp-mode="transcript"]').click();
      await panel.locator('[data-lp-seek]').nth(2).click();
      const from = await audio.evaluate((el) => el.currentTime);
      expect(Math.abs(from - (t[4] / 10 - 0.3))).toBeLessThan(0.5);
      await expect(panel.locator('[data-lp-current]')).toHaveText('Đang nghe câu 3.');
      await expect(panel.locator('.lp-line').nth(2)).toHaveAttribute('aria-current', 'true');
      await audio.evaluate((el, at) => { el.pause(); el.currentTime = at; }, t[12] / 10 + 0.2);
      // The seventh sentence is the sixth turn, because the third turn has two sentences.
      await expect(panel.locator('[data-lp-current]')).toHaveText('Đang nghe câu 6.');
      await expect(panel.locator('.lp-line.is-current')).toHaveAttribute('data-lp-line-id', '5.0');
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
    await expect(page.locator('.session-steps')).toContainText('chép cả đoạn hội thoại');
    await page.locator('[data-session-start]').click();
    for (let guard = 0; guard < 8; guard += 1) {
      if (await page.locator('[data-lp-session]').count()) break;
      await page.locator('[data-session-skip], [data-session-next]').first().click();
    }
    await expect(page.getByRole('heading', { name: 'Nghe chép' })).toBeVisible();
    const step = page.locator('[data-lp-session]');
    await expect(step.locator('.lp-dict__count')).toContainText('Chép cả đoạn hội thoại');
    await expect(step.locator('audio[data-listen-enhanced]')).toHaveCount(1);
    await expect(step.locator('[data-listen-tools]')).toBeVisible();
    await expect(step.locator('.lp')).toHaveCount(0);
    await expect(step.locator('[data-lp-input]')).toBeFocused();
    await step.locator('[data-lp-input]').fill('はい');
    await step.locator('[data-lp-input]').press('Enter');
    await expect(step.locator('.lp-score')).toHaveCount(0);
    await step.locator('[data-lp-input]').press('Control+Enter');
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
