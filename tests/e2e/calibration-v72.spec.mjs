import { test, expect } from './support/test.mjs';
import { setUp } from './support/fixture-account.mjs';

test.use({ serviceWorkers: 'block' });

for (const viewport of [{ width: 360, height: 640 }, { width: 390, height: 844 }, { width: 768, height: 1024 }, { width: 1440, height: 900 }]) {
  test(`v72: calibration gate says not enough data, honestly, at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.addInitScript(() => {
      localStorage.setItem('n2_learning_diagnostics_v1', JSON.stringify({
        v: 1, sinceDay: '2026-12-01',
        retention: { '4-7': { n: 30, c: 27 }, '31+': { n: 5, c: 4 } },
        bySkill: { grammar: { n: 35, c: 31 } },
        repeatErrors: { wrong: 4, repeat: 1 }, sessions: { study: { started: 5, completed: 4 } },
      }));
    });
    await setUp(page, 'account');
    await page.goto('/#/stats');
    const section = page.locator('.stats-diagnostics');
    await expect(section).toContainText('Hiệu chỉnh lịch ôn');
    await expect(section).toContainText('Chưa đủ dữ liệu để hiệu chỉnh');
    await expect(section).toContainText('35/300 — còn thiếu 265');
    await expect(section).toContainText('5/60 — còn thiếu 55');
    await expect(section).toContainText('0/3 — còn thiếu 3');
    await expect(section).toContainText('khoảng tin cậy 95%');
    await expect(section).toContainText('không hứa điểm thi');
    await expect(section).toContainText('Lịch ôn FSRS và mức sẵn sàng giữ nguyên');
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
    expect(overflow).toBe(false);
  });
}
