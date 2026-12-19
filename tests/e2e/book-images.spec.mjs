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

test('the book viewer loads WebP page scans with their real size reserved', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/#/lesson/g1d1');
  await dismissAuthGate(page);
  await expect(page.locator('.lesson-header-title')).toBeVisible();
  // The page list arrives with the book data; until then the button says there are no pages.
  page.on('dialog', (dialog) => dialog.dismiss());
  const images = page.locator('.book-viewer-strip .book-viewer-page');
  await expect(async () => {
    if (!(await images.count())) await page.locator('[data-action="view-book"]').first().click();
    await expect(images.first()).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
  const count = await images.count();
  expect(count).toBeGreaterThan(5);

  const attributes = await images.evaluateAll((nodes) => nodes.map((node) => ({
    src: node.getAttribute('src'),
    width: Number(node.getAttribute('width')),
    height: Number(node.getAttribute('height')),
    boxHeight: node.getBoundingClientRect().height,
    boxWidth: node.getBoundingClientRect().width,
  })));
  for (const image of attributes) {
    expect(image.src).toMatch(/^data\/book\/images\/grammar\/.+\.webp$/);
    expect(image.width).toBeGreaterThan(0);
    expect(image.height).toBeGreaterThan(0);
    // Space is reserved from the attributes before the (lazy) image has loaded.
    expect(Math.abs(image.boxHeight - (image.boxWidth * image.height) / image.width)).toBeLessThan(2);
  }

  // Scroll through the strip so the lazy images load, then check they decoded at their real size.
  const body = page.locator('.book-viewer-body');
  for (let step = 0; step < 30; step += 1) {
    await body.evaluate((node) => { node.scrollTop += node.clientHeight; });
    await page.waitForTimeout(50);
  }
  await expect.poll(() => images.evaluateAll((nodes) => nodes.every((node) => node.complete && node.naturalWidth > 0)), {
    timeout: 15_000,
  }).toBe(true);
  const decoded = await images.evaluateAll((nodes) => nodes.map((node) => [
    node.naturalWidth, node.naturalHeight, Number(node.getAttribute('width')), Number(node.getAttribute('height')),
  ]));
  for (const [naturalWidth, naturalHeight, width, height] of decoded) {
    expect([naturalWidth, naturalHeight]).toEqual([width, height]);
  }

  const response = await page.request.get(attributes[0].src);
  expect(response.ok()).toBe(true);
  expect(response.headers()['content-type']).toBe('image/webp');
});

test('printed figures in reading questions draw from the WebP strips', async ({ page }) => {
  await page.goto('/#/lesson/r1d2');
  await dismissAuthGate(page);
  const figure = page.locator('.quiz-figure image').first();
  await expect(figure).toBeAttached();
  const href = await figure.getAttribute('href');
  expect(href).toMatch(/^data\/book\/images\/reading\/r1d2_p15_\d\.webp$/);
  const response = await page.request.get(href);
  expect(response.ok()).toBe(true);
});
