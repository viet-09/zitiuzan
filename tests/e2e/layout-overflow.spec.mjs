// Phone and tablet layout: no route may scroll sideways, at the largest text size either (v89), every
// control is big enough for a thumb, and the sign-in gate must not shift while it settles (fonts, the
// preview bar, the fox).
import { test, expect } from './support/test.mjs';
import fs from 'node:fs';
import { setUp } from './support/fixture-account.mjs';
import { installFakeSpeech } from './support/speech.mjs';
import { HISTORY, routeExam, startSitting, takeToResults } from './support/exam-fixture.mjs';
import { fakeAudio, LESSON as LISTENING_LESSON } from './support/listening.mjs';
import { smallFields, smallTargets } from './support/targets.mjs';

test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });

const lessons = JSON.parse(fs.readFileSync('data/lessons.json', 'utf8'))
  .categories.flatMap((category) => category.weeks.flatMap((week) => week.lessons.map((lesson) => lesson.id)));

const ROUTES = [
  { name: 'sign-in gate', mode: 'gate', path: '/', ready: '.auth-modal__card' },
  { name: 'preview dashboard', mode: 'preview', path: '/', ready: '.preview-bar' },
  { name: 'onboarding', mode: 'fresh', path: '/', ready: '#onboarding' },
  { name: 'dashboard', mode: 'account', path: '/', ready: '#learning-hub-title' },
  { name: 'curriculum', mode: 'account', path: '/#/curriculum', ready: '.curriculum-browser' },
  { name: 'curriculum lesson search', mode: 'account', path: '/#/curriculum', ready: '.curriculum-browser', then: async (page) => {
    await page.waitForLoadState('networkidle'); // the sign-in pull's one redraw lands first
    await page.getByRole('searchbox', { name: 'Tìm trong toàn bộ nội dung N2' }).fill('ngữ pháp');
    await expect(page.locator('.search-result-grid .plan-item').first()).toBeVisible();
  } },
  { name: 'dashboard settings + offline', mode: 'account', path: '/', ready: '#learning-hub-title', then: async (page) => {
    await page.locator('.session-settings summary').click();
    await page.evaluate(() => window.dispatchEvent(new Event('offline')));
    await expect(page.locator('[data-network-status]')).toBeVisible();
  } },
  { name: 'mistake notebook', mode: 'account', path: '/#/mistakes', ready: '#app .notebook' },
  { name: 'review', mode: 'account', path: '/#/review', ready: '.review-session' },
  { name: 'session', mode: 'account', path: '/#/session', ready: '[data-route-heading]' },
  { name: 'placement', mode: 'account', path: '/#/placement', ready: '#app .review-session' },
  { name: 'stats', mode: 'account', path: '/#/stats', ready: '[data-route-heading]' },
  { name: 'exam picker', mode: 'account', path: '/#/exam', ready: '[data-action="pick-exam"]' },
  { name: 'exam sitting', mode: 'account', path: '/#/exam', ready: '[data-action="pick-exam"]', then: async (page) => {
    await page.locator('[data-action="pick-exam"]').first().click();
    await expect(page.locator('.exam-tracker')).toBeVisible();
  } },
  { name: 'tutor', mode: 'account', path: '/#/tutor', ready: '[data-route-heading]' },
  { name: 'voice', mode: 'account', path: '/#/voice', ready: '[data-route-heading]' },
  { name: 'profile', mode: 'account', path: '/#/profile', ready: '[data-action="edit-profile"]' },
  { name: 'leaderboard', mode: 'account', path: '/#/leaderboard', ready: '.lb-table tbody tr' },
  // v54: the kanji drills (a round answered, with its feedback) and the kanji detail sheet.
  { name: 'kanji drills', mode: 'account', path: '/#/kanji', ready: '.kq-mode' },
  { name: 'kanji drill round', mode: 'account', path: '/#/kanji/confusable', ready: '.kq-option', then: async (page) => {
    await page.locator('.kq-option').first().click();
    await expect(page.locator('.kq-feedback')).toBeVisible();
  } },
  { name: 'kanji reading drill', mode: 'account', path: '/#/kanji/reading', ready: '[data-kq-input]', then: async (page) => {
    await page.locator('[data-kq-giveup]').click();
    await expect(page.locator('.kq-feedback')).toBeVisible();
  } },
  { name: 'kanji detail sheet', mode: 'account', path: '/#/lesson/k1d1', ready: '.kanji-item', then: async (page) => {
    await page.locator('.kanji-item [data-action="kanji-detail"]').first().click();
    await expect(page.locator('.kanji-detail .kd-words')).toBeVisible();
  } },
  { name: 'preview kanji drill', mode: 'preview', path: '/#/kanji/meaning', ready: '.kq-option' },
  // v55: the grammar drills: the hub with a so-sánh card, each drill answered.
  { name: 'grammar drills', mode: 'account', path: '/#/grammar', ready: '.gq-mode', then: async (page) => {
    await page.locator('[data-gq-pair]').first().click();
    await expect(page.locator('.gq-compare')).toBeVisible();
  } },
  { name: 'grammar blank round', mode: 'account', path: '/#/grammar/cloze/g6d6', ready: '[data-gq-option]', then: async (page) => {
    await page.locator('[data-gq-option]').first().click();
    await expect(page.locator('.gq-feedback')).toBeVisible();
  } },
  { name: 'grammar ordering round', mode: 'account', path: '/#/grammar/order/g8d1', ready: '[data-gq-chunk]', then: async (page) => {
    await page.locator('[data-gq-chunk]').first().click();
    await expect(page.locator('.gq-feedback')).toBeVisible();
  } },
  { name: 'preview grammar connection drill', mode: 'preview', path: '/#/grammar/connect/g2d3', ready: '[data-gq-option]', then: async (page) => {
    await page.locator('[data-gq-option]').first().click();
    await expect(page.locator('.gq-rule')).toBeVisible();
  } },
  // v56: the vocabulary drills, each answered (every route here runs with a Japanese voice, so
  // the 🔊 buttons are on screen).
  { name: 'vocab drills', mode: 'account', path: '/#/vocab', ready: '.vq-mode' },
  { name: 'vocab listening round', mode: 'account', path: '/#/vocab/listen/v3d2', ready: '[data-vq-play]', then: async (page) => {
    await page.locator('[data-vq-option]').first().click();
    await expect(page.locator('.vq-feedback')).toBeVisible();
  } },
  { name: 'vocab typing round', mode: 'account', path: '/#/vocab/type/v6d1', ready: '[data-vq-input]', then: async (page) => {
    await page.locator('[data-vq-input]').fill('まちがい');
    await page.locator('[data-vq-input]').press('Enter');
    await expect(page.locator('.vq-feedback')).toBeVisible();
  } },
  { name: 'vocab reading round', mode: 'account', path: '/#/vocab/reading/v7d2', ready: '[data-vq-option]', then: async (page) => {
    await page.locator('[data-vq-option]').first().click();
    await expect(page.locator('.vq-feedback')).toBeVisible();
  } },
  { name: 'vocab sentence round', mode: 'account', path: '/#/vocab/cloze/v8d1', ready: '[data-vq-option]', then: async (page) => {
    await page.locator('[data-vq-option]').first().click();
    await expect(page.locator('.vq-feedback')).toBeVisible();
  } },
  { name: 'preview vocab meaning drill', mode: 'preview', path: '/#/vocab/meaning', ready: '[data-vq-option]' },
  // v57: the mock exam's results, a practice sitting, the picker with progress (routed last,
  // since the exam routes stay on the page).
  { name: 'exam results', mode: 'account', path: '/#/exam', ready: '[data-action="pick-exam"]', then: async (page) => {
    await routeExam(page, { history: HISTORY });
    await takeToResults(page, 'real');
  } },
  { name: 'exam picker with progress', mode: 'account', path: '/#/exam', ready: '.exam-likelihood' },
  { name: 'stats with mock exams', mode: 'account', path: '/#/stats', ready: '.stats-exam svg.exam-chart' },
  { name: 'exam practice sitting', mode: 'account', path: '/#/exam', ready: '[data-action="pick-exam"]', then: async (page) => {
    await startSitting(page, 'practice');
    await page.locator('.quiz-question').first().locator('[data-action="quiz-option"]').first().click();
    await page.locator('[data-action="exam-check"]').first().click();
    await expect(page.locator('.exam-check-result').first()).toBeVisible();
  } },
  { name: 'preview account page', mode: 'preview', path: '/#/stats', ready: '.account-required' },
  // v60: every route at 360/390/430 — a lesson of each part of the book, the dialogs and
  // sheets, listening with Nghe chép open, the tutor sheet, preview lessons.
  ...['k1d1', 'v1d1', 'g1d1', 'r1d4', 'l3d3'].map((id) => ({ name: `lesson ${id}`, mode: 'account', path: `/#/lesson/${id}`, ready: '.lesson-page .content-section' })),
  { name: 'settings dialog', mode: 'account', path: '/', ready: '#learning-hub-title', then: async (page) => {
    await page.locator('#btn-settings').click();
    await expect(page.getByRole('dialog', { name: 'Cài đặt' })).toBeVisible();
  } },
  { name: 'profile dialog', mode: 'account', path: '/#/profile', ready: '[data-action="edit-profile"]', then: async (page) => {
    await page.locator('[data-action="edit-profile"]').click();
    await expect(page.locator('.profile-modal__card')).toBeVisible();
  } },
  { name: 'book viewer', mode: 'account', path: '/#/lesson/k1d2', ready: '.lesson-page .content-section', then: async (page) => {
    await page.getByRole('button', { name: 'Xem trang sách' }).first().click();
    await expect(page.locator('.book-viewer-strip')).toBeVisible();
  } },
  { name: 'kanji sheet', mode: 'account', path: '/#/lesson/k1d1', ready: '.kanji-item', then: async (page) => {
    await page.locator('[data-action="practice-sheet"]').first().click();
    await expect(page.locator('.kanji-sheet-card')).toBeVisible();
  } },
  { name: 'kanji writing pad', mode: 'account', path: '/#/lesson/k1d1', ready: '.kanji-item', then: async (page) => {
    await page.locator('[data-action="practice-kanji"]').first().click();
    await expect(page.locator('.kanji-writing-card')).toBeVisible();
  } },
  { name: 'listening dictation', mode: 'account', path: `/#/lesson/${LISTENING_LESSON}`, ready: '.lp [data-lp-mode="dictation"]', then: async (page) => {
    const mode = page.locator('.lp [data-lp-mode="dictation"]').first();
    await mode.click();
    await expect(mode).toHaveAttribute('aria-expanded', 'true');
  } },
  { name: 'tutor sheet', mode: 'account', path: '/#/lesson/g1d1', ready: '.tutor-lesson-btn', then: async (page) => {
    await page.locator('.tutor-lesson-btn').first().click();
    await expect(page.getByRole('dialog', { name: 'Hỏi gia sư AI' }).locator('.chat-msg.model').first()).toBeVisible();
  } },
  { name: 'preview lesson', mode: 'preview', path: '/#/lesson/g1d1', ready: '.lesson-page .content-section' },
];

/** A v58 gemini-proxy that answers every tutor turn with one short reply. */
const stubTutor = (page) => page.route('**/functions/v1/gemini-proxy', (route) => {
  const body = route.request().postDataJSON() || {};
  const budget = { used: 2, limit: 240, remaining: 238 };
  if (body.mode === 'status') return route.fulfill({ json: { protocol: 2, budget } });
  return route.fulfill({ json: { protocol: 2, text: 'Câu này dùng {〜っぽい|っぽい}: nói khuynh hướng. Bạn thử đặt một câu nhé?', budget } });
});

/** How far the page scrolls sideways, and the widest offenders when it does. */
async function sidewaysOverflow(page) {
  return page.evaluate(() => {
    const scroller = document.scrollingElement;
    const overflow = scroller.scrollWidth - window.innerWidth;
    if (overflow <= 0) return { overflow, offenders: [] };
    const offenders = [...document.querySelectorAll('body *')]
      .filter((element) => {
        const box = element.getBoundingClientRect();
        if (!box.width || box.right <= window.innerWidth + 1) return false;
        for (let parent = element.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
          const style = getComputedStyle(parent);
          if (/(auto|scroll|hidden|clip)/.test(style.overflowX)) return false;
        }
        return getComputedStyle(element).position !== 'fixed';
      })
      .slice(0, 6)
      .map((element) => `${element.tagName.toLowerCase()}${element.id ? `#${element.id}` : ''}.${[...element.classList].join('.')} right=${Math.round(element.getBoundingClientRect().right)}`);
    return { overflow, offenders };
  });
}

for (const { width, text = '' } of [{ width: 360 }, { width: 360, text: 'larger' }, { width: 390 }, { width: 430 }, { width: 768 }]) {
  test(`no route scrolls sideways at ${width}px${text ? ' with the largest text' : ''}`, async ({ browser }) => {
    test.setTimeout(240_000);
    const failures = [];
    for (const mode of ['gate', 'preview', 'fresh', 'account']) {
      // Each state starts from an empty browser profile.
      const context = await browser.newContext({ viewport: { width, height: 800 }, serviceWorkers: 'block', reducedMotion: 'reduce' });
      const page = await context.newPage();
      await setUp(page, mode);
      if (text) await page.addInitScript((size) => localStorage.setItem('n2_text_size_v1', size), text);
      await installFakeSpeech(page);
      await fakeAudio(page);
      await stubTutor(page);
      for (const route of ROUTES.filter((entry) => entry.mode === mode)) {
        await page.goto('about:blank');
        await page.goto(route.path);
        await expect(page.locator(route.ready).first()).toBeAttached();
        if (route.then) await route.then(page);
        await page.waitForTimeout(150);
        const { overflow, offenders } = await sidewaysOverflow(page);
        if (overflow > 0) failures.push(`${route.name}: ${overflow}px wider than the viewport\n    ${offenders.join('\n    ')}`);
        const small = width === 360 && !text ? await smallTargets(page) : [];
        if (small.length) failures.push(`${route.name}: too small for a thumb\n    ${small.join('\n    ')}`);
        const fields = width === 360 && !text ? await smallFields(page) : [];
        if (fields.length) failures.push(`${route.name}: an iPhone zooms into\n    ${fields.join('\n    ')}`);
      }
      await context.close();
    }
    expect(failures, failures.join('\n')).toEqual([]);
  });
}

test('no lesson scrolls sideways on a 360px phone', async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 360, height: 800 });
  await setUp(page, 'account');
  // With a Japanese voice the 🔊 buttons beside words and sentences are on screen too.
  await installFakeSpeech(page);
  await page.goto('/#/curriculum');
  await expect(page.locator('.curriculum-browser')).toBeVisible();
  const failures = [];
  for (const id of lessons) {
    // Mark what is on screen, then wait for the next lesson to replace it.
    await page.evaluate((lessonId) => {
      document.querySelector('#app > *')?.setAttribute('data-stale', '');
      location.hash = `#/lesson/${lessonId}`;
    }, id);
    await page.locator('#app > .lesson-page:not([data-stale])').waitFor({ state: 'attached' });
    const { overflow, offenders } = await sidewaysOverflow(page);
    if (overflow > 0) failures.push(`${id}: ${overflow}px\n    ${offenders.join('\n    ')}`);
  }
  expect(failures, failures.join('\n')).toEqual([]);
});

test('the sign-in gate does not shift while it settles', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    window.__shifts = 0;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) if (!entry.hadRecentInput) window.__shifts += entry.value;
    }).observe({ type: 'layout-shift', buffered: true });
  });
  await setUp(page, 'gate');
  await page.goto('/');
  await expect(page.getByRole('dialog', { name: 'Bắt đầu học N2' })).toBeVisible();
  await page.waitForTimeout(1200);
  expect(await page.evaluate(() => window.__shifts)).toBeLessThan(0.01);
});

test('on a wide screen the companion strolls about the page and never stops on a button', async ({ page }) => {
  // A fixed walk, three minutes of it in a moment.
  await page.addInitScript(() => {
    let seed = 1;
    Math.random = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
  });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.clock.install();
  await setUp(page, 'account');
  await page.goto('/#/curriculum');
  await page.locator('[data-companion-ready="true"]').waitFor({ state: 'attached' });
  await page.evaluate(() => {
    document.querySelector('.streak-pet-mount').style.setProperty('transition', 'none', 'important');
    return document.fonts.ready.then(() => {});
  });
  const look = () => page.evaluate(() => {
    const pet = document.querySelector('[data-pet-direct-interaction]').getBoundingClientRect();
    return {
      at: `${Math.round(pet.x)},${Math.round(pet.y)}`,
      over: [...document.querySelectorAll('#app a[href], #app button')].filter((el) => {
        const box = el.getBoundingClientRect();
        return box.width > 0 && box.left < pet.right && box.right > pet.left && box.top < pet.bottom && box.bottom > pet.top;
      }).map((el) => el.className),
    };
  });
  const home = (await look()).at;
  const stops = new Map();
  for (let jump = 0; jump < 40; jump += 1) {
    await page.clock.fastForward(4500);
    const { at, over } = await look();
    if (at !== home) stops.set(at, over);
  }
  expect(stops.size).toBeGreaterThan(0);
  expect([...stops].filter(([, over]) => over.length)).toEqual([]);
});
