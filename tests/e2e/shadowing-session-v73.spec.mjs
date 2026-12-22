import { test, expect } from './support/test.mjs';
import { dismissGate, noOverflow, openLesson } from './support/listening.mjs';

test.use({ serviceWorkers: 'block' });

for (const viewport of [{ width: 360, height: 640 }, { width: 390, height: 844 }, { width: 768, height: 1024 }, { width: 1440, height: 900 }]) {
  test(`v73: structured shadowing session, hidden transcript, self-rating, resume at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const panel = await openLesson(page);
    await panel.locator('[data-lp-mode="shadow"]').click();
    const session = panel.locator('[data-lp-sh-session]');
    await expect(session).toContainText('Phiên nhại theo ngắn');
    await expect(session).toContainText('Không chấm tự động');
    await page.waitForFunction(() => Number.isFinite(document.querySelector('.lp:has([data-lp-mode="dictation"])').previousElementSibling.querySelector('audio')?.duration));
    await session.locator('[data-shs-start]').click();
    await expect(session.locator('[data-shs-count]')).toContainText('Câu 1/');
    await expect(session.locator('[data-shs-hidden]')).toBeVisible();
    await expect(session.locator('[data-shs-text]')).toHaveCount(0);
    await session.locator('[data-shs-toggle]').click();
    await expect(session.locator('[data-shs-text]')).toBeVisible();
    await session.locator('[data-shs-rate]').selectOption('0.75');
    const rate = await page.evaluate(() => document.querySelector('.lp:has([data-lp-mode="dictation"])').previousElementSibling.querySelector('audio').playbackRate);
    expect(rate).toBe(0.75);
    await session.locator('[data-shs-rate-btn="hard"]').click();
    await expect(session.locator('[data-shs-rate-btn="hard"]')).toHaveAttribute('aria-pressed', 'true');
    // The recorder below already points at the session line's segment.
    await expect(panel.locator('[data-lp-seg]')).toContainText('Đoạn');
    const before = await page.evaluate(() => ['n2_reviews_v1', 'n2_mistake_notebook_v1'].map((k) => localStorage.getItem(k)));
    await session.locator('[data-shs-next]').click();
    await expect(session.locator('[data-shs-count]')).toContainText('Câu 2/');
    expect(await page.evaluate(() => ['n2_reviews_v1', 'n2_mistake_notebook_v1'].map((k) => localStorage.getItem(k)))).toEqual(before);
    expect((await session.locator('[data-shs-next], [data-shs-finish]').first().boundingBox()).height).toBeGreaterThanOrEqual(44);
    await noOverflow(page);

    // Reload: the unfinished session resumes at the same line.
    await page.reload();
    await dismissGate(page);
    const again = page.locator('.lp:has([data-lp-mode="dictation"])').first();
    await again.scrollIntoViewIfNeeded();
    await again.locator('[data-lp-mode="shadow"]').click();
    await expect(again.locator('[data-shs-start]')).toContainText('Tiếp tục phiên dở (câu 2/');
    await again.locator('[data-shs-start]').click();
    await expect(again.locator('[data-shs-count]')).toContainText('Câu 2/');
    await noOverflow(page);
  });
}
