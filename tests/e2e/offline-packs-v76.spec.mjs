import { test, expect } from './support/test.mjs';
import { setUp } from './support/fixture-account.mjs';
import { fakeAudio, noOverflow } from './support/listening.mjs';

test.use({ serviceWorkers: 'block' });

for (const viewport of [{ width: 360, height: 640 }, { width: 390, height: 844 }, { width: 768, height: 1024 }, { width: 1440, height: 900 }]) {
  test(`v76: week pack size first, deliberate download, real cache after reload, delete at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    // Chrome rates a busy test machine "3g", and the app then asks once more; the unit test covers that question.
    await page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'connection', { get: () => undefined }));
    await setUp(page, 'account');
    await fakeAudio(page);
    await page.goto('/#/');
    await page.locator('#btn-settings').click();
    const box = page.locator('[data-settings-packs]');
    await expect(box).toContainText('không bao giờ tự tải');
    await box.locator('[data-pack-week]').selectOption('5');
    await box.locator('[data-pack-size]').click();
    await expect(box.locator('[data-pack-estimate]')).toContainText('Ước tính');
    await expect(box.locator('[data-pack-status]')).toContainText('audio tuần 5 0/');
    await box.locator('[data-pack-download]').click();
    await expect(box.locator('[data-pack-message]')).toContainText('Đã tải xong', { timeout: 30_000 });
    await expect(box.locator('[data-pack-status]')).toContainText('đủ để học ngoại tuyến');

    // Real Cache Storage, not a flag: still complete after a reload.
    await page.reload();
    await page.locator('#btn-settings').click();
    const again = page.locator('[data-settings-packs]');
    await again.locator('[data-pack-week]').selectOption('5');
    await expect(again.locator('[data-pack-status]')).toContainText('đủ để học ngoại tuyến');
    await again.locator('[data-pack-delete-audio]').click();
    await expect(again.locator('[data-pack-status]')).toContainText('audio tuần 5 0/');
    expect((await again.locator('[data-pack-download]').boundingBox()).height).toBeGreaterThanOrEqual(44);
    await noOverflow(page);
  });
}
