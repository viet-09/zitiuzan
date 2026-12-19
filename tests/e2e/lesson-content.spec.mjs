import { test, expect } from './support/test.mjs';

async function dismissAuthGate(page) {
  const gate = page.locator('.auth-modal');
  await gate.waitFor({ state: 'attached', timeout: 2_000 }).catch(() => {});
  await page.evaluate(() => {
    document.querySelector('.auth-modal')?.remove();
    document.querySelectorAll('[inert]').forEach((element) => {
      element.inert = false;
      element.removeAttribute('aria-hidden');
    });
  });
}

async function openLesson(page, lessonId, width = 390) {
  await page.setViewportSize({ width, height: 844 });
  await page.goto(`/#/lesson/${lessonId}`);
  await dismissAuthGate(page);
  await page.locator('#lesson-content .content-section').waitFor({ timeout: 10_000 });
}

test('r1d3 keeps its 練習 place, explains the lost page and 問1/問2 can be answered', async ({ page }) => {
  await openLesson(page, 'r1d3');
  const section = page.locator('.reading-section');
  await expect(section.locator('.quiz-section-title').first()).toHaveText('練習');
  const note = section.locator('.missing-page-note');
  await expect(note).toHaveCount(1);
  await expect(note).toContainText('Trang 16');
  await expect(note).toBeVisible();

  // The job table of the 問題 page is complete, transport column included.
  const headers = await section.locator('.passage-table thead th, .passage-table tr:first-child > *').allInnerTexts();
  expect(headers.join(' ')).toContain('交通費');

  for (const key of ['r1d3:q0', 'r1d3:q1']) {
    const question = page.locator(`[data-review-key="${key}"]`);
    await expect(question.locator('[role="radiogroup"]')).toHaveCount(1);
    await expect(question.locator('[role="radio"]')).toHaveCount(4);
    const choice = question.locator('[role="radio"]').nth(2);
    await choice.scrollIntoViewIfNeeded();
    await choice.click();
    await expect(choice).toHaveAttribute('aria-checked', 'true');
    await expect(question).toHaveClass(/is-answered/);
  }
});

for (const lessonId of ['r1d3', 'r1d4', 'r1d7', 'r5d5']) {
  test(`${lessonId}: wide tables scroll sideways at 390px with every column reachable`, async ({ page }) => {
    await openLesson(page, lessonId);
    const regions = page.locator('.passage-table-scroller.is-wide .passage-table-wrap');
    expect(await regions.count()).toBeGreaterThan(0);
    // The page itself never scrolls sideways.
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);

    for (let index = 0; index < await regions.count(); index += 1) {
      const region = regions.nth(index);
      await region.scrollIntoViewIfNeeded();
      await expect(region).toHaveAttribute('role', 'region');
      await expect(region).toHaveAttribute('tabindex', '0');
      await expect(region).toHaveAttribute('aria-label', /Bảng \d+ cột/);
      const scroller = page.locator('.passage-table-scroller.is-wide').nth(index);
      const hint = scroller.locator('[data-table-scroll-hint]');
      await expect(hint).toBeVisible();
      await expect(scroller).toHaveClass(/can-scroll-right/);

      // Keyboard: a focused region scrolls with the arrow keys.
      await region.focus();
      await page.keyboard.press('ArrowRight');
      await page.keyboard.press('ArrowRight');
      await expect.poll(() => region.evaluate((node) => node.scrollLeft)).toBeGreaterThan(0);

      // The last column comes fully into view at the far end.
      await region.evaluate((node) => { node.scrollLeft = node.scrollWidth; });
      await expect(hint).toBeHidden();
      await expect(scroller).not.toHaveClass(/can-scroll-right/);
      const boxes = await region.evaluate((node) => {
        const frame = node.getBoundingClientRect();
        // Full-width remark rows (colspan) span the whole table; the last column is what must show.
        const rows = [...node.querySelectorAll('tr')].filter((row) => !row.querySelector('[colspan]'));
        // The pinned first column covers what scrolls under it, so the last column must start after it.
        const pinned = Math.max(...rows.map((row) => row.firstElementChild.getBoundingClientRect().right));
        const cells = rows.map((row) => row.lastElementChild.getBoundingClientRect());
        return { left: pinned, right: frame.right, cells: cells.map((cell) => [cell.left, cell.right]) };
      });
      for (const [left, right] of boxes.cells) {
        expect(right).toBeLessThanOrEqual(boxes.right + 1);
        expect(left).toBeGreaterThanOrEqual(boxes.left - 1);
      }
    }
    await page.screenshot({ path: test.info().outputPath(`${lessonId}-table-390.png`) });
  });
}

test('one-answer questions are radio groups; choose-all questions stay toggle buttons', async ({ page }) => {
  await openLesson(page, 'r1d2');
  const multi = page.locator('[data-review-key="r1d2:q0"] .quiz-options');
  await expect(multi).toHaveClass(/is-multi/);
  await expect(multi).toHaveAttribute('role', 'group');
  await expect(multi.locator('.quiz-option').first()).toHaveAttribute('aria-pressed', 'false');
  await expect(multi.locator('[role="radio"]')).toHaveCount(0);

  const single = page.locator('[data-review-key="r1d2:q1"] [role="radiogroup"]');
  await expect(single).toHaveCount(1);
  const radios = single.locator('[role="radio"]');
  expect(await radios.count()).toBeGreaterThan(1);
  await expect(radios.first()).toHaveAttribute('aria-checked', 'false');
  // The marker is round for one answer and square for choose-all.
  const radius = (locator) => locator.evaluate((node) => parseFloat(getComputedStyle(node, '::before').borderTopLeftRadius));
  expect(await radius(radios.first())).toBeGreaterThan(5);
  expect(await radius(multi.locator('.quiz-option').first())).toBeLessThan(5);

  // Arrow keys move between the choices of one group.
  await radios.first().focus();
  await page.keyboard.press('ArrowDown');
  await expect(radios.nth(1)).toBeFocused();

  // Every lesson in reading week 2 uses radio groups only.
  await openLesson(page, 'r2d7');
  await expect(page.locator('.reading-section .quiz-options.is-multi')).toHaveCount(0);
  expect(await page.locator('.reading-section [role="radiogroup"]').count()).toBeGreaterThan(0);
});

test('the book viewer waits for the page list instead of saying there are no scans', async ({ page }) => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  await page.route(/reading\.images\.json/, async (route) => {
    await gate;
    await route.continue();
  });
  const alerts = [];
  page.on('dialog', (dialog) => { alerts.push(dialog.message()); dialog.dismiss(); });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/lesson/r1d3');
  await dismissAuthGate(page);
  const button = page.locator('[data-action="view-book"]').first();
  await expect(button).toBeVisible();
  await button.click();
  await expect(page.locator('[data-book-viewer-notice]')).toHaveText(/Đang tải/);
  await expect(button).toHaveAttribute('aria-busy', 'true');

  release();
  const viewer = page.getByRole('dialog', { name: 'Xem trang sách' });
  await expect(viewer).toBeVisible();
  await expect(viewer.locator('.book-viewer-page').first()).toBeVisible();
  await expect(page.locator('[data-book-viewer-notice]')).toHaveCount(0);
  expect(alerts).toEqual([]);
});

test('lead sentences are paragraphs and worked examples are numbered cards (r5d1)', async ({ page }) => {
  await openLesson(page, 'r5d1');
  const first = page.locator('.reading-section .passage-block').first();
  await expect(first.locator('h4')).toHaveCount(0);
  await expect(first.locator('.passage-lead')).toContainText('こんなふうに見出');
  await expect(first.locator('.passage-example')).toHaveCount(3);
  await expect(first.locator('.passage-example-label').first()).toHaveText('Ví dụ 1');
  await expect(first.locator('.passage-example-en').first()).toHaveAttribute('lang', 'en');
});
