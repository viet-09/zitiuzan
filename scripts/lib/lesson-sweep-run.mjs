// scripts/lib/lesson-sweep-run.mjs — opens one lesson in a Playwright page and
// returns every issue scripts/lib/lesson-sweep-checks.mjs knows to look for.
// Used by scripts/lesson-sweep.mjs (all lessons) and the e2e sample.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { audioIssues, inspectLessonPage, pageTextIssues } from './lesson-sweep-checks.mjs';
import { lessonAudioAssetName } from '../../js/audio-source.js';

const require = createRequire(import.meta.url);
let axeSource = null;
function axe() {
  if (axeSource === null) {
    try { axeSource = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8'); } catch { axeSource = ''; }
  }
  return axeSource;
}

/**
 * Prepares a browser context for the sweep: preview mode ("Xem thử") for the
 * tab, no service worker, no network beyond the app's own origin (audio is
 * checked against the manifest, never downloaded).
 */
export async function prepareContext(context, baseURL) {
  const origin = new URL(baseURL).origin;
  await context.addInitScript(() => {
    try { sessionStorage.setItem('n2_preview_v1', '1'); } catch { /* storage blocked */ }
  });
  await context.route((url) => url.origin !== origin, (route) => {
    const type = route.request().resourceType();
    // Fonts and the Supabase backend are outside this check; keep the page quiet and offline.
    if (type === 'fetch' || type === 'xhr') return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
    return route.abort('blockedbyclient');
  });
}

/** Collects console errors, page errors and failed same-origin requests while `run` executes. */
async function withErrors(page, origin, run) {
  const errors = [];
  const onConsole = (message) => {
    if (message.type() !== 'error') return;
    const text = message.text();
    // A blocked third-party request (fonts, audio) is the sweep's own doing.
    if (/ERR_BLOCKED_BY_CLIENT|net::ERR_FAILED/.test(text)) return;
    errors.push({ type: 'console-error', detail: text.slice(0, 200), sample: message.location()?.url || '' });
  };
  const onPageError = (error) => errors.push({ type: 'console-error', detail: `pageerror: ${String(error?.message || error).slice(0, 200)}` });
  const onResponse = (response) => {
    const url = response.url();
    if (url.startsWith(origin) && response.status() >= 400) errors.push({ type: 'request-failed', detail: `${response.status()} ${url.slice(origin.length)}` });
  };
  const onFailed = (request) => {
    const url = request.url();
    if (url.startsWith(origin) && !/ERR_ABORTED/.test(request.failure()?.errorText || '')) {
      errors.push({ type: 'request-failed', detail: `${request.failure()?.errorText} ${url.slice(origin.length)}` });
    }
  };
  page.on('console', onConsole);
  page.on('pageerror', onPageError);
  page.on('response', onResponse);
  page.on('requestfailed', onFailed);
  try {
    return { result: await run(), errors };
  } finally {
    page.off('console', onConsole);
    page.off('pageerror', onPageError);
    page.off('response', onResponse);
    page.off('requestfailed', onFailed);
  }
}

/** Answers the first question of the lesson and reports whether feedback showed. */
async function answerOneQuestion(page) {
  return page.evaluate(async () => {
    const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
    const question = document.querySelector('#lesson-content .quiz-question:not(.is-answered)');
    if (!question) return { skipped: true };
    const kind = question.dataset.kind || 'choice';
    const click = async (node) => { node?.scrollIntoView({ block: 'center' }); node?.click(); await wait(20); };
    if (kind === 'choice') {
      const price = question.querySelector('.price-tag');
      await click(price || question.querySelector('.quiz-options .quiz-option'));
    } else if (kind === 'multi') {
      await click(question.querySelector('.quiz-options .quiz-option'));
      await click(question.querySelector('[data-action="quiz-check"]'));
    } else if (kind === 'order') {
      for (let guard = 0; guard < 20; guard += 1) {
        const chip = question.querySelector('.order-chips .quiz-option:not(:disabled)');
        if (!chip) break;
        await click(chip);
      }
      await click(question.querySelector('[data-action="quiz-check"]'));
    } else if (kind === 'written') {
      await click(question.querySelector('[data-action="quiz-reveal"]'));
      await click(question.querySelector('[data-action="quiz-self"][data-correct="1"]'));
    }
    await wait(50);
    const status = question.querySelector('.quiz-explain');
    const progress = document.querySelector('[data-lesson-progress-text]')?.textContent || '';
    return {
      kind,
      key: question.dataset.reviewKey,
      answered: question.classList.contains('is-answered'),
      feedback: Boolean(status && !status.hidden && status.textContent.trim()),
      feedbackText: status?.textContent?.trim() || '',
      progress,
    };
  });
}

/**
 * Opens `lessonId` at `width` and returns { issues, info }. Options:
 * interact (Luyện tập link + one answer), viewer (open the 📖 scans when the
 * lesson has any), contrast (axe color-contrast on the lesson body).
 */
export async function sweepLesson(page, {
  baseURL, lessonId, width, height = 900, lessonData = null, scanCount = 0,
  interact = false, viewer = false, contrast = false, repoRoot = process.cwd(),
}) {
  const origin = new URL(baseURL).origin;
  await page.setViewportSize({ width, height });
  const issues = [];
  const info = {};
  const { result, errors } = await withErrors(page, origin, async () => {
    await page.goto(`${baseURL}/#/lesson/${lessonId}`, { waitUntil: 'domcontentloaded' });
    await page.locator('#lesson-content .content-section').first().waitFor({ timeout: 15_000 });
    // Let fonts, images and the Hán Việt hydration settle.
    await page.waitForLoadState('load').catch(() => {});
    await page.evaluate(() => document.fonts?.ready).catch(() => {});
    await page.waitForTimeout(150);
    // Lazy images below the fold count only once loaded: scroll through once.
    await page.evaluate(async () => {
      const step = window.innerHeight;
      for (let y = 0; y < document.documentElement.scrollHeight; y += step) {
        window.scrollTo(0, y);
        await new Promise((resolve) => { requestAnimationFrame(() => resolve()); });
      }
      window.scrollTo(0, 0);
    });
    const found = await page.evaluate(inspectLessonPage, { width });
    const pageIssues = [...found.issues, ...pageTextIssues(found)];
    if (lessonData) pageIssues.push(...audioIssues(found.audioKeys, lessonData, (key) => Boolean(lessonAudioAssetName(key))));
    for (const href of new Set(found.figureHrefs)) {
      if (!href || !fs.existsSync(path.join(repoRoot, href))) pageIssues.push({ type: 'image-failed', detail: `figure scan missing: ${href}` });
    }
    info.questionCount = found.questionCount;
    info.audioKeys = found.audioKeys.length;

    if (interact) {
      const link = page.locator('[data-lesson-practice-link]').first();
      const linkHidden = await link.evaluate((node) => node.hidden).catch(() => true);
      if (found.questionCount > 0) {
        if (linkHidden) pageIssues.push({ type: 'practice-broken', detail: 'Luyện tập link hidden although the lesson has questions' });
        else {
          await link.click();
          await page.waitForTimeout(80);
          const state = await page.evaluate(() => {
            const target = document.getElementById('lesson-practice');
            if (!target) return { target: false };
            const rect = target.getBoundingClientRect();
            return { target: true, focused: document.activeElement === target, top: Math.round(rect.top), route: location.hash };
          });
          if (!state.target) pageIssues.push({ type: 'practice-broken', detail: 'no #lesson-practice target' });
          else if (!state.focused || state.top < -2 || state.top > 400) pageIssues.push({ type: 'practice-broken', detail: `jump landed at ${state.top}px, focused=${state.focused}` });
          if (state.route && !state.route.includes(lessonId)) pageIssues.push({ type: 'practice-broken', detail: `route changed to ${state.route}` });
          const answer = await answerOneQuestion(page);
          info.answer = answer;
          if (!answer.skipped && (!answer.answered || !answer.feedback)) {
            pageIssues.push({ type: 'practice-broken', detail: `${answer.key} (${answer.kind}) answered=${answer.answered} feedback=${answer.feedback}` });
          }
          if (!answer.skipped && !/^1\//.test(answer.progress)) pageIssues.push({ type: 'practice-broken', detail: `progress reads "${answer.progress}" after one answer` });
        }
      } else if (!linkHidden) pageIssues.push({ type: 'practice-broken', detail: 'Luyện tập link shown with no questions' });
    }

    if (viewer) {
      const button = page.locator('[data-action="view-book"]').first();
      await button.click();
      const dialog = page.getByRole('dialog', { name: 'Xem trang sách' });
      if (scanCount > 0) {
        try {
          await dialog.waitFor({ timeout: 10_000 });
          const first = dialog.locator('.book-viewer-page').first();
          await first.waitFor({ timeout: 10_000 });
          await page.waitForFunction(() => {
            const image = document.querySelector('.book-viewer-page');
            return image && image.complete;
          }, null, { timeout: 10_000 });
          const pages = await dialog.locator('.book-viewer-page').evaluateAll((nodes) => nodes.map((node) => ({ ok: !node.complete || node.naturalWidth > 0, alt: node.alt })));
          info.viewerPages = pages.length;
          if (pages.length !== scanCount) pageIssues.push({ type: 'viewer-broken', detail: `${pages.length} page(s) shown, ${scanCount} in the scan list` });
          if (!pages[0]?.ok) pageIssues.push({ type: 'viewer-broken', detail: 'first scan failed to load' });
          if (pages.some((entry) => !entry.alt)) pageIssues.push({ type: 'image-no-alt', detail: 'viewer page without alt' });
          await page.keyboard.press('Escape');
          await dialog.waitFor({ state: 'detached', timeout: 5_000 }).catch(() => pageIssues.push({ type: 'viewer-broken', detail: 'Escape did not close the viewer' }));
        } catch (error) {
          pageIssues.push({ type: 'viewer-broken', detail: `viewer did not open: ${String(error.message).split('\n')[0]}` });
        }
      } else {
        info.viewerPages = 0;
        await page.waitForTimeout(300);
        await page.keyboard.press('Escape');
      }
    }

    if (contrast && axe()) {
      await page.evaluate(axe());
      const violations = await page.evaluate(async () => {
        // eslint-disable-next-line no-undef
        const run = await axe.run('#lesson-content', { runOnly: { type: 'rule', values: ['color-contrast'] }, resultTypes: ['violations'] });
        return run.violations.flatMap((violation) => violation.nodes.map((node) => ({ target: String(node.target), summary: node.any?.[0]?.message || '' })));
      });
      for (const violation of violations) pageIssues.push({ type: 'contrast', detail: violation.target.slice(0, 120), sample: violation.summary });
    }
    return pageIssues;
  });
  issues.push(...result, ...errors);
  return { issues, info };
}
