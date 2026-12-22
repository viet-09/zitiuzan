import { test, expect } from './support/test.mjs';
import { readFileSync } from 'node:fs';
import { setUp } from './support/fixture-account.mjs';
import { noOverflow } from './support/listening.mjs';

test.use({ serviceWorkers: 'block' });

for (const viewport of [{ width: 360, height: 640 }, { width: 390, height: 844 }, { width: 768, height: 1024 }, { width: 1440, height: 900 }]) {
  test(`v75: export, reject a broken file, preview, apply and undo at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await setUp(page, 'account');
    await page.goto('/#/');
    await page.evaluate(() => localStorage.setItem('n2_mined_sentences_v1', JSON.stringify({
      v: 1, items: [{ id: 'mined:aaaaaaaa', kind: 'sentence', text: '有効期限に注意。', lessonId: 'r1d1', reviews: 1 }],
    })));
    await page.locator('#btn-settings').click();
    const box = page.locator('[data-settings-data]');
    await expect(box).toContainText('không chứa giáo trình');

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      box.locator('[data-data-export="json"]').click(),
    ]);
    const exported = JSON.parse(readFileSync(await download.path(), 'utf8'));
    expect(exported.app).toBe('zitiuzan');
    expect(exported.schema).toBe(1);
    expect(exported.data.n2_mined_sentences_v1.items).toHaveLength(1);
    expect(JSON.stringify(exported)).not.toContain('access_token');

    const before = await page.evaluate(() => localStorage.getItem('n2_progress_v2'));
    await box.locator('[data-data-file]').setInputFiles({
      name: 'broken.json', mimeType: 'application/json', buffer: Buffer.from('{not json'),
    });
    await expect(box.locator('[data-data-status]')).toContainText('Dữ liệu hiện tại không đổi');
    expect(await page.evaluate(() => localStorage.getItem('n2_progress_v2'))).toBe(before);

    await box.locator('[data-data-file]').setInputFiles({
      name: 'restore.json', mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({
        app: 'zitiuzan', schema: 1, exportedAt: '2026-12-20T00:00:00Z',
        data: { n2_bookmarks_v1: ['r1d1', 'l2d2'] },
      })),
    });
    await expect(box.locator('[data-data-preview]')).toContainText('trong file 2');
    expect(await page.evaluate(() => localStorage.getItem('n2_bookmarks_v1') || '')).not.toContain('l2d2');
    await box.locator('[data-data-apply]').click();
    await expect(box.locator('[data-data-status]')).toContainText('Đã nhập xong');
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('n2_bookmarks_v1')))).toEqual(['r1d1', 'l2d2']);
    await box.locator('[data-data-undo]').click();
    await expect(box.locator('[data-data-status]')).toContainText('Đã hoàn tác');
    await expect(box.locator('[data-data-undo]')).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem('n2_bookmarks_v1') || '')).not.toContain('l2d2');
    // An installed app has no reload button of its own.
    await expect(box.locator('[data-data-reload]')).toBeVisible();
    expect((await box.locator('[data-data-export="json"]').boundingBox()).height).toBeGreaterThanOrEqual(44);
    await noOverflow(page);
  });
}
