// Graceful updates and failures (js/app-health.js, sw.js):
//  - a new deploy is offered as "Có bản cập nhật · Tải lại", only the click
//    swaps the service worker and reloads, retired caches go and the image
//    cache stays, and the offer waits while a mock-exam sitting is on screen;
//  - an uncaught error shows one rate-limited toast whose "Báo lỗi" copies a
//    diagnostic without personal data;
//  - a full storage shows a gentle warning.
// The update test serves the app itself on its own port with its own sw.js, so it
// can change sw.js between "deploys" without touching the worktree.
import { test, expect } from './support/test.mjs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';

const ROOT = process.cwd();
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };

/** The app on its own port, with an sw.js that can be "redeployed"; `stall` is a path that never gets an answer. */
async function mirror({ stall = null } = {}) {
  let release = 0;
  let onStall;
  const stalled = new Promise((resolve) => { onStall = resolve; });
  const server = createServer(async (request, response) => {
    const file = decodeURIComponent(new URL(request.url, 'http://app').pathname).replace(/\/$/, '/index.html');
    if (file === stall) { onStall(); return; }
    try {
      const body = await readFile(path.join(ROOT, file));
      response.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
      response.end(file === '/sw.js' ? `${body}\n// release ${release}\n` : body);
    } catch {
      response.writeHead(404).end();
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    origin: `http://127.0.0.1:${server.address().port}`,
    deploy() { release += 1; },
    /** Resolves once the file that never answers has been asked for. */
    stalled,
    close() { server.close(); server.closeAllConnections(); },
  };
}

const updateToast = (page) => page.locator('.app-health__toast[data-kind="update"]');

async function enterPreview(page) {
  const preview = page.getByRole('button', { name: /Xem thử/ });
  if (await preview.count()) await preview.first().click();
}

async function checkForUpdate(page) {
  await page.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update());
}

test('a new deploy is offered, waits for the click, and keeps the image cache', async ({ page }) => {
  test.setTimeout(90_000);
  const app = await mirror();
  try {
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(`${app.origin}/`);
    await enterPreview(page);
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller), null, { timeout: 20_000 });
    // The page told the worker it can offer updates.
    await expect.poll(() => page.evaluate(() => caches.has('n2-update-ui'))).toBe(true);
    await page.evaluate(async () => {
      await caches.open('n2-journal-v1');
      await (await caches.open('n2-images')).put('/kept.webp', new Response('img'));
    });

    app.deploy();
    await checkForUpdate(page);
    await expect(updateToast(page)).toContainText('Có bản cập nhật');
    // Installed and waiting: nothing changes under the learner until they choose.
    expect(await page.evaluate(async () => Boolean((await navigator.serviceWorker.getRegistration()).waiting))).toBe(true);
    await page.evaluate(() => { window.__beforeUpdate = true; });

    await Promise.all([
      page.waitForEvent('load'),
      updateToast(page).getByRole('button', { name: 'Tải lại' }).click(),
    ]);
    await page.waitForFunction(() => !window.__beforeUpdate);
    await expect.poll(() => page.evaluate(async () => {
      const registration = await navigator.serviceWorker.getRegistration();
      return Boolean(registration.waiting);
    })).toBe(false);
    const caches = await page.evaluate(() => caches.keys());
    expect(caches).not.toContain('n2-journal-v1');
    expect(caches).toContain('n2-images');
    expect(await page.evaluate(async () => Boolean(await (await caches.open('n2-images')).match('/kept.webp')))).toBe(true);
    await expect(updateToast(page)).toHaveCount(0);
    expect(errors).toEqual([]);

    // "Để sau" hides the offer without reloading.
    app.deploy();
    await checkForUpdate(page);
    await expect(updateToast(page)).toBeVisible();
    await updateToast(page).getByRole('button', { name: 'Để sau' }).click();
    await expect(updateToast(page)).toHaveCount(0);
  } finally {
    app.close();
  }
});

test('"Tải lại" brings the new version even while the old worker is stuck on a download', async ({ page }) => {
  // The browser keeps the old worker until its work is done: here one background file never arrives.
  const app = await mirror({ stall: '/js/leaderboard.js' });
  try {
    await page.goto(`${app.origin}/`);
    await enterPreview(page);
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller), null, { timeout: 20_000 });
    await page.reload();
    await app.stalled;
    app.deploy();
    await checkForUpdate(page);
    await expect(updateToast(page)).toBeVisible();
    await page.evaluate(() => { window.__beforeUpdate = true; });
    await updateToast(page).getByRole('button', { name: 'Tải lại' }).click();
    await page.waitForFunction(() => !window.__beforeUpdate, null, { timeout: 15_000 });
    await expect(page.locator('#learning-hub')).toBeVisible();
  } finally {
    app.close();
  }
});

test('the update waits while a mock-exam sitting is on screen', async ({ page }) => {
  test.setTimeout(90_000);
  const app = await mirror();
  try {
    await page.goto(`${app.origin}/`);
    await enterPreview(page);
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller), null, { timeout: 20_000 });
    await expect.poll(() => page.evaluate(() => caches.has('n2-update-ui'))).toBe(true);
    // A sitting with time on its clock, and the exam screen open.
    await page.evaluate(() => {
      localStorage.setItem('n2_exam_session_v1', JSON.stringify({
        userId: 'someone', level: 'N2', sitting: '2099-07', phaseIndex: 0,
        phaseDeadline: Date.now() + 60 * 60_000, answers: [['vocab:1:1', 0]],
      }));
      location.hash = '#/exam';
    });
    app.deploy();
    await checkForUpdate(page);
    await expect.poll(() => page.evaluate(async () => Boolean((await navigator.serviceWorker.getRegistration()).waiting))).toBe(true);
    await page.waitForTimeout(1_000);
    await expect(updateToast(page)).toHaveCount(0);
    // Leaving the exam screen offers it.
    await page.evaluate(() => { location.hash = '#/'; });
    await expect(updateToast(page)).toContainText('Có bản cập nhật');
    // Tapped, and straight back into the exam: the reload does not cut into it, and the offer returns.
    await page.evaluate(() => {
      window.__sitting = true;
      document.querySelector('.app-health__toast[data-kind="update"] button').click();
      location.hash = '#/exam';
    });
    await page.waitForTimeout(5_000);
    expect(await page.evaluate(() => window.__sitting)).toBe(true);
    await page.evaluate(() => { location.hash = '#/'; });
    await expect(updateToast(page)).toContainText('Có bản cập nhật');
  } finally {
    app.close();
  }
});

test.describe('errors and storage', () => {
  test.use({ serviceWorkers: 'block' });

  test('an uncaught error shows one toast whose report carries no personal data', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto('/');
    await enterPreview(page);
    await page.evaluate(() => { location.hash = '#/lesson/k1d1'; });
    await page.evaluate(() => {
      setTimeout(() => { throw new Error('boom for learner@example.com 2b6f0cc9-1f8e-4a0e-9c55-6f1d9a3b7e21'); });
      setTimeout(() => { Promise.reject(new Error('second failure')); }, 20);
      setTimeout(() => { Promise.reject(Object.assign(new Error('aborted'), { name: 'AbortError' })); }, 40);
    });
    const toast = page.locator('.app-health__toast[data-kind="error"]');
    await expect(toast).toContainText('Có lỗi, thử tải lại');
    await page.waitForTimeout(300);
    await expect(toast).toHaveCount(1);
    await toast.getByRole('button', { name: 'Báo lỗi' }).click();
    await expect(toast.getByRole('button', { name: 'Đã chép' })).toBeVisible();
    const report = await page.evaluate(() => navigator.clipboard.readText());
    expect(report).toContain('Màn hình: #/lesson/k1d1');
    expect(report).toContain('boom for <email> <id>');
    expect(report).toMatch(/N2 Study Journal v\d+/);
    expect(report).not.toContain('learner@example.com');
    await toast.getByRole('button', { name: 'Đóng thông báo' }).click();
    await expect(toast).toHaveCount(0);
    // The page still works.
    await expect(page.locator('.lesson-page')).toBeVisible();
  });

  test('a full storage warns the learner instead of losing progress silently', async ({ page }) => {
    await page.goto('/');
    await enterPreview(page);
    await page.evaluate(() => {
      const { setItem } = Storage.prototype;
      Storage.prototype.setItem = function guarded(key, value) {
        if (String(key).startsWith('n2_exam_session')) {
          throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
        }
        return setItem.call(this, key, value);
      };
    });
    await page.evaluate(async () => {
      const { writeExamSession } = await import('./js/exam-session.js');
      window.__stored = writeExamSession({ userId: 'u', level: 'N2', sitting: 's', answers: [['a', 1]] });
    });
    expect(await page.evaluate(() => window.__stored)).toBe(false);
    await expect(page.locator('.app-health__toast[data-kind="storage"]')).toContainText('Bộ nhớ trình duyệt đã đầy');
  });
});
