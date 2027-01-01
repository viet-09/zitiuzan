import { test, expect } from './support/test.mjs';
import { setUp } from './support/fixture-account.mjs';

test.use({ serviceWorkers: 'block' });

for (const viewport of [{ width: 360, height: 640 }, { width: 390, height: 844 }, { width: 768, height: 1024 }, { width: 1440, height: 900 }]) {
  test(`v67: stats diagnostics with denominators and anonymous export at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.addInitScript(() => {
      localStorage.setItem('n2_learning_diagnostics_v1', JSON.stringify({
        v: 1, sinceDay: '2026-12-01',
        retention: { '4-7': { n: 10, c: 9 } }, bySkill: { grammar: { n: 10, c: 9 } },
        repeatErrors: { wrong: 4, repeat: 1 }, sessions: { study: { started: 5, completed: 4 } },
      }));
    });
    await setUp(page, 'account');
    await page.goto('/#/stats');
    const section = page.locator('.stats-diagnostics');
    // v110 folds technical diagnostics; open it like a learner would.
    await section.locator('summary').click();
    await expect(section).toContainText('Chẩn đoán học tập');
    await expect(section).toContainText('9/10 đúng (90%)');
    await expect(section).toContainText('chỉ trên máy này');
    await expect(section).toContainText('hoàn thành 4/5 (80%)');
    const downloadPromise = page.waitForEvent('download');
    await section.locator('[data-diagnostics-export]').click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe('zitiuzan-learning-diagnostics.json');
    await expect(section.locator('[data-diagnostics-status]')).toContainText('ẩn danh');
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
    expect(overflow).toBe(false);
    const box = await section.locator('[data-diagnostics-export]').boundingBox();
    expect(box.height).toBeGreaterThanOrEqual(44);
  });
}
