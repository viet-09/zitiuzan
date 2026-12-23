// v53 shadowing (js/shadowing.js) with Chromium's fake microphone: record takes of a
// sentence, compare with the original, keep the last 3 on this device, delete; and preview
// keeping nothing at all. The fake device flags are added to whatever launch options the
// configuration already has.
import { test as base, expect } from './support/test.mjs';
import { dismissGate, expectAccessible, openLesson } from './support/listening.mjs';

const FAKE_MEDIA = ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'];
const test = base.extend({
  launchOptions: [async ({ launchOptions }, use) => {
    await use({ ...launchOptions, args: [...(launchOptions?.args || []), ...FAKE_MEDIA] });
  }, { scope: 'worker' }],
});

test.use({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } });

test.describe('shadowing with a fake microphone', () => {

  test('record a take of a sentence, play it next to the original, keep the last 3 on this device, delete', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('n2_storage_owner_v1', 'e2e-learner'));
    const panel = await openLesson(page);
    await panel.locator('[data-lp-mode="shadow"]').click();
    await expect(panel.locator('.lp-privacy')).toContainText('chỉ lưu trên máy này');
    await expect(panel.locator('[data-lp-sh-orig]')).toBeDisabled();
    await page.waitForFunction(() => Number.isFinite(document.querySelector('.lp:has([data-lp-mode="dictation"])').previousElementSibling.querySelector('audio')?.duration));
    await panel.locator('[data-lp-sh-line]').selectOption({ index: 2 });
    await expect(panel.locator('[data-lp-seg]')).toContainText('Đoạn');
    await expect(panel.locator('[data-lp-sh-orig]')).toBeEnabled();

    const record = panel.locator('[data-lp-rec]');
    for (let take = 0; take < 4; take += 1) {
      await record.click();
      await expect(record).toHaveAttribute('aria-pressed', 'true');
      await page.waitForTimeout(400);
      await record.click();
      await expect(record).toHaveAttribute('aria-pressed', 'false');
      await expect(panel.locator('.lp-take:not(.lp-take--empty)')).toHaveCount(Math.min(take + 1, 3));
    }
    await expect(panel.locator('[data-lp-sh-both]')).toBeEnabled();
    // v54: the new take and the buttons that compare it are on screen, above the bottom bar.
    await expect.poll(() => panel.locator('.lp-sh__compare').evaluate((element) => {
      const box = element.getBoundingClientRect();
      return box.top >= 50 && box.bottom <= document.querySelector('.bottom-nav').getBoundingClientRect().top;
    })).toBe(true);
    await expectAccessible(page, '.lp');
    // The original plays once, then stops by itself at B.
    await panel.locator('[data-lp-sh-orig]').click();
    await page.waitForFunction(() => document.querySelector('.lp:has([data-lp-mode="dictation"])').previousElementSibling.querySelector('audio').paused === false);
    await page.waitForFunction(() => document.querySelector('.lp:has([data-lp-mode="dictation"])').previousElementSibling.querySelector('audio').paused, null, { timeout: 20000 });

    // On this device, for this account: still there after a reload.
    const stored = await page.evaluate(() => new Promise((resolve) => {
      const req = indexedDB.open('n2-shadowing-v1');
      req.onsuccess = () => req.result.transaction('takes').objectStore('takes').getAll().onsuccess = (event) => resolve(event.target.result.map((take) => take.owner));
    }));
    expect(stored).toEqual(['e2e-learner', 'e2e-learner', 'e2e-learner']);
    await page.reload();
    await dismissGate(page);
    const again = page.locator('.lp:has([data-lp-mode="dictation"])').first();
    await again.scrollIntoViewIfNeeded();
    await again.locator('[data-lp-mode="shadow"]').click();
    await page.waitForFunction(() => Number.isFinite(document.querySelector('.lp:has([data-lp-mode="dictation"])').previousElementSibling.querySelector('audio')?.duration));
    await again.locator('[data-lp-sh-line]').selectOption({ index: 2 });
    await expect(again.locator('.lp-take:not(.lp-take--empty)')).toHaveCount(3);
    await again.locator('[data-lp-take-delete]').first().click();
    await expect(again.locator('.lp-take:not(.lp-take--empty)')).toHaveCount(2);
    await again.locator('[data-lp-sh-clear]').click();
    await expect(again.locator('.lp-take--empty')).toHaveCount(1);
  });

  test('an explicit sign-out deletes the recordings, even with the database open and the page reloading at once', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('n2_storage_owner_v1', 'e2e-learner'));
    const panel = await openLesson(page);
    await panel.locator('[data-lp-mode="shadow"]').click();
    const record = panel.locator('[data-lp-rec]');
    await record.click();
    await expect(record).toHaveAttribute('aria-pressed', 'true');
    await page.waitForTimeout(400);
    await record.click();
    await expect(panel.locator('.lp-take:not(.lp-take--empty)')).toHaveCount(1);
    // What the profile page's sign-out does: clear the account's data, then reload straight away.
    await page.evaluate(async () => {
      const { clearUserScopedStorage } = await import('/js/account-storage.js');
      clearUserScopedStorage();
      location.reload();
    });
    await page.waitForLoadState('load');
    await page.waitForFunction(() => !localStorage.getItem('n2_recordings_purge_v1'));
    const databases = await page.evaluate(async () => (await indexedDB.databases()).map((db) => db.name));
    expect(databases).not.toContain('n2-shadowing-v1');
  });

  test('a browser that refuses IndexedDB (private browsing) keeps the take in the tab and says so', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('n2_storage_owner_v1', 'e2e-learner');
      IDBFactory.prototype.open = function open() { throw new DOMException('A mutation operation was attempted on a database that did not allow mutations.', 'InvalidStateError'); };
    });
    const panel = await openLesson(page);
    await panel.locator('[data-lp-mode="shadow"]').click();
    const record = panel.locator('[data-lp-rec]');
    await record.click();
    await expect(record).toHaveAttribute('aria-pressed', 'true');
    await page.waitForTimeout(400);
    await record.click();
    await expect(panel.locator('.lp-take:not(.lp-take--empty)')).toHaveCount(1);
    await expect(panel.locator('.lp-privacy')).toContainText('chỉ nằm trong tab này');
    await expect(panel.locator('[data-lp-live]')).toContainText('chỉ giữ trong tab này');
    await expect(panel.locator('[data-lp-sh-mine]')).toBeEnabled();
  });

  test('preview keeps nothing: no records, no notebook, no recordings outlive the tab', async ({ page }) => {
    const panel = await openLesson(page, { preview: true });
    await panel.locator('[data-lp-mode="dictation"]').click();
    await panel.locator('[data-lp-input]').fill('どうぶつえん');
    await panel.locator('[data-lp-check]').click();
    await panel.locator('[data-lp-mark-turn]').first().click();
    await expect(panel.locator('[data-lp-mark-turn]').first()).toHaveAttribute('aria-pressed', 'true');
    await panel.locator('[data-lp-mode="shadow"]').click();
    await expect(panel.locator('.lp-privacy')).toContainText('chỉ nằm trong tab này');
    await panel.locator('[data-lp-rec]').click();
    await page.waitForTimeout(400);
    await panel.locator('[data-lp-rec]').click();
    await expect(panel.locator('.lp-take:not(.lp-take--empty)')).toHaveCount(1);
    const left = await page.evaluate(async () => ({
      // The real localStorage's keys (the preview shadow serves reads, never lists them).
      keys: Object.keys(window.localStorage),
      databases: indexedDB.databases ? (await indexedDB.databases()).map((db) => db.name) : [],
    }));
    expect(left.keys).not.toContain('n2_dictation_v1');
    expect(left.keys).not.toContain('n2_mistake_notebook_v1');
    expect(left.databases).not.toContain('n2-shadowing-v1');
  });
});
