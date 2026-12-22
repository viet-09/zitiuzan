import { test, expect } from './support/test.mjs';
import { setUp } from './support/fixture-account.mjs';
import { fakeAudio, noOverflow } from './support/listening.mjs';

test.use({ serviceWorkers: 'block' });

for (const viewport of [{ width: 360, height: 640 }, { width: 390, height: 844 }, { width: 768, height: 1024 }, { width: 1440, height: 900 }]) {
  test(`v74: mine a transcript sentence, recall it apart from FSRS, delete and undo at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await setUp(page, 'account');
    await fakeAudio(page);
    await page.goto('/#/lesson/l2d2');
    const panel = page.locator('.lp:has([data-lp-mode="dictation"])').first();
    await panel.waitFor();
    await panel.scrollIntoViewIfNeeded();
    await panel.locator('[data-lp-mode="transcript"]').click();
    const save = panel.locator('[data-lp-mine]').first();
    await save.click();
    await expect(save).toContainText('Đã lưu');
    await save.click();
    const mined = await page.evaluate(() => JSON.parse(localStorage.getItem('n2_mined_sentences_v1')));
    expect(mined.items).toHaveLength(1);
    expect(mined.items[0].lessonId).toBe('l2d2');
    expect(mined.items[0].track).toBeTruthy();

    // Reading lessons offer the same save beside passage lines.
    await page.goto('/#/lesson/r1d1');
    await expect(page.locator('[data-mine-save]').first()).toBeVisible();

    await page.goto('/#/mistakes');
    const box = page.locator('[data-mined-panel]');
    await expect(box).toContainText('Câu đã lưu');
    await expect(box).toContainText('theo tài khoản sang mọi máy');
    await expect(box).toContainText('l2d2');
    const before = await page.evaluate(() => ['n2_reviews_v1', 'n2_mistake_notebook_v1', 'n2_activity_log_v1'].map((k) => localStorage.getItem(k)));
    await box.locator('[data-mined-start]').click();
    await expect(box.locator('[data-mined-text]')).toBeVisible();
    await box.locator('[data-mined-reveal]').click();
    await expect(box.locator('[data-mined-context]')).toContainText('Nghe hiểu');
    await box.locator('[data-mined-rate="1"]').click();
    await expect(box.locator('[data-mined-done]')).toBeVisible();
    expect(await page.evaluate(() => ['n2_reviews_v1', 'n2_mistake_notebook_v1', 'n2_activity_log_v1'].map((k) => localStorage.getItem(k)))).toEqual(before);
    await box.locator('[data-mined-exit]').click();
    await expect(box.locator('.nb-clinic-list small')).toHaveText(/ · ôn \d{1,2}\/\d{1,2}$/); // a day, not 2026-01-08
    await box.locator('[data-mined-delete]').click();
    await expect(box).toContainText('Đã xóa một thẻ');
    await box.locator('[data-mined-undo]').click();
    await expect(box).toContainText('1 thẻ');
    await noOverflow(page);
  });
}
