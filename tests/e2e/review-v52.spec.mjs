// v52 review fixes: the fox never covers the page on phones; study-day rough edges.
import { test, expect } from '@playwright/test';

test.use({ serviceWorkers: 'block' });

test.describe('fox advice on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('the docked fox keeps its words in its panel instead of a bubble over the lesson', async ({ page }) => {
    await page.goto('/#/lesson/g1d1');
    await page.getByRole('button', { name: 'Xem thử không đăng nhập' }).click();
    const companion = page.locator('#pet-widget-mount [data-pet-companion]');
    await expect(companion).toHaveAttribute('data-companion-ready', 'true');
    const bubble = page.locator('#pet-widget-mount .pet-widget__bubble');
    const toggle = page.locator('#pet-widget-mount [data-pet-quest-toggle]');
    // A lesson finished (or the fox's own advice): nothing pops up over the text.
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('n2:lesson-complete', { detail: { id: 'g1d1', streak: 2 } })));
    await expect(toggle).toHaveAttribute('data-unread', 'true');
    await page.waitForTimeout(300);
    await expect(bubble).not.toHaveClass(/is-visible/);
    expect(await bubble.evaluate((node) => getComputedStyle(node).opacity)).toBe('0');
    // The words wait in the panel; opening it clears the mark.
    await toggle.click();
    const note = page.locator('#pet-widget-mount [data-pet-note]');
    await expect(note).toBeVisible();
    await expect(note).not.toHaveText('');
    await expect(toggle).not.toHaveAttribute('data-unread', 'true');
  });
});

test('on a wide screen the fox still speaks in a bubble', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Xem thử không đăng nhập' }).click();
  await expect(page.locator('#pet-widget-mount [data-pet-companion]')).toHaveAttribute('data-companion-ready', 'true');
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('n2:lesson-complete', { detail: { id: 'g1d1', streak: 2 } })));
  await expect(page.locator('#pet-widget-mount .pet-widget__bubble')).toHaveClass(/is-visible/);
});
