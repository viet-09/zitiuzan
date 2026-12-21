import { test, expect } from './support/test.mjs';
import axeCore from 'axe-core';
import fs from 'node:fs';

async function dismissAuthGateForComponentChecks(page) {
  const gate = page.locator('.auth-modal');
  await gate.waitFor({ state: 'attached', timeout: 2_000 }).catch(() => {});
  if (await gate.count()) {
    await page.evaluate(() => {
      document.querySelector('.auth-modal')?.remove();
      document.querySelectorAll('[inert]').forEach((element) => {
        element.inert = false;
        element.removeAttribute('aria-hidden');
      });
    });
  }
}

test('the sign-in gate offers a preview, and a legacy guest preference cannot bypass it', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('n2_guest_mode_v1', '1'));
  await page.goto('/');
  // The old guest flag no longer means anything: the gate still stands in front of the app.
  await expect(page.getByRole('heading', { name: 'Bắt đầu học N2' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Đăng nhập bằng Google' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Dùng thử không đăng nhập' })).toHaveCount(0);
  await expect(page.locator('#app')).toHaveAttribute('inert', '');
  await expect(page.locator('.preview-bar')).toHaveCount(0);
  // Escape does not leave the gate; only one of its two buttons does.
  await page.keyboard.press('Escape');
  await expect(page.getByRole('heading', { name: 'Bắt đầu học N2' })).toBeVisible();

  // Preview is an explicit choice, and it grants no account action.
  await page.getByRole('button', { name: 'Xem thử không đăng nhập' }).click();
  await expect(page.getByRole('heading', { name: 'Bắt đầu học N2' })).toHaveCount(0);
  await expect(page.locator('#app')).not.toHaveAttribute('inert', '');
  await expect(page.locator('.preview-bar')).toContainText('Đăng nhập để lưu tiến độ');
  expect(await page.evaluate(() => localStorage.getItem('n2_guest_mode_v1'))).toBeNull();
  await page.goto('/#/review');
  await expect(page.getByRole('heading', { name: 'Ôn tập theo lịch' })).toBeVisible();
  await expect(page.locator('.account-required').getByRole('button', { name: 'Đăng nhập bằng Google' })).toBeVisible();
});

test('adaptive dashboard search and lesson review work end to end', async ({ page }) => {
  await page.goto('/');
  await dismissAuthGateForComponentChecks(page);
  await expect(page.getByRole('heading', { name: 'Hôm nay học gì?' })).toBeVisible();
  await expect(page.locator('.daily-plan .plan-item')).toHaveCount(3);
  await expect(page.locator('.curriculum-browser')).toBeHidden();
  await page.getByRole('button', { name: 'Xem toàn bộ giáo trình' }).click();
  await expect(page).toHaveURL(/#\/curriculum$/);
  await expect(page.locator('.lessons-grid:visible')).toHaveCount(5);
  await expect(page.locator('.lesson-item')).toHaveCount(33);

  // v50: finding a lesson lives in Giáo trình; the dashboard keeps one search, the masthead's Tra cứu.
  const search = page.getByRole('searchbox', { name: 'Tìm trong toàn bộ nội dung N2' });
  await search.fill('ngữ pháp');
  await expect(page.locator('.search-result-grid .plan-item').first()).toBeVisible();
  await page.getByRole('button', { name: /Hôm nay/ }).click();
  await expect(page.getByRole('searchbox', { name: 'Tìm trong toàn bộ nội dung N2' })).toHaveCount(0);
  await expect(page.locator('#learning-hub [data-learn-search]')).toBeVisible();

  await page.goto('/#/lesson/g1d1');
  await dismissAuthGateForComponentChecks(page);
  await expect(page.locator('.lesson-header-title')).toBeVisible();
  const bookmark = page.getByRole('button', { name: 'Lưu bài học' });
  await bookmark.click();
  await expect(page.getByRole('button', { name: 'Bỏ lưu bài học' })).toBeVisible();

  const quiz = page.locator('.quiz-question[data-correct-idx]:not([data-correct-idx="-1"])').first();
  if (await quiz.count()) {
    const correct = Number(await quiz.getAttribute('data-correct-idx'));
    const options = quiz.locator('[data-action="quiz-option"]');
    const wrong = correct === 0 ? 1 : 0;
    await options.nth(wrong).click();
    await expect(quiz).toHaveClass(/is-answered/);
    await expect(quiz.getByRole('button', { name: 'Hỏi gia sư về lỗi này' })).toBeVisible();
  }
});

test('lesson outline reports local quiz progress and book modal contains focus', async ({ page }) => {
  await page.goto('/#/lesson/k1d2');
  await dismissAuthGateForComponentChecks(page);

  const outline = page.getByRole('navigation', { name: 'Mục lục bài học' });
  await expect(outline).toBeVisible();
  await expect(outline.getByText(/0\/\d+ câu/)).toBeVisible();

  const trigger = page.getByRole('button', { name: 'Xem trang sách' });
  await trigger.click();
  await expect(page.locator('body')).toHaveClass(/modal-open/);
  await expect(page.locator('#app')).toHaveAttribute('inert', '');
  const close = page.getByRole('button', { name: 'Đóng trình đọc sách' });
  await expect(close).toBeFocused();
  // The scrolling page strip is the dialog's only other stop (keyboard scrolling); Tab wraps inside.
  await page.keyboard.press('Tab');
  await expect(page.locator('.book-viewer-body')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(close).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('.book-viewer-overlay')).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test('kanji cards open a pen-friendly handwriting pad', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto('/#/lesson/k1d2');
  await dismissAuthGateForComponentChecks(page);

  const openPad = page.getByRole('button', { name: /^Luyện viết chữ / }).first();
  await expect(openPad).toBeVisible();
  await openPad.click();

  const dialog = page.getByRole('dialog', { name: /Luyện viết/ });
  const canvas = dialog.locator('canvas');
  await expect(canvas).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Xóa nét vừa viết' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Làm sạch bảng viết' })).toBeVisible();

  // Guided mode arrives with the lazily fetched stroke data; until it does the
  // pad is freeform, so wait for it rather than racing it.
  const status = dialog.locator('[data-writing-status]');
  await expect(status).toHaveText(/^Nét 1\/\d+$/);

  // A diagonal across the whole sheet is not the first stroke of any kanji, so
  // it must leave no ink behind — that is the gate working.
  const box = await canvas.boundingBox();
  expect(box).not.toBeNull();
  await page.mouse.move(box.x + 50, box.y + 50);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 50, box.y + box.height - 50, { steps: 10 });
  await page.mouse.up();
  await expect(status).not.toHaveText(/^Nét 2\//);

  await dialog.getByRole('button', { name: 'Làm sạch bảng viết' }).click();
  await expect(status).toHaveText(/^Nét 1\/\d+$/);
  await dialog.getByRole('button', { name: 'Đóng bảng luyện viết' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(openPad).toBeFocused();
});

test('the writing pad only accepts the next stroke, drawn the right way round', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 900 });
  await page.goto('/#/lesson/k1d2');
  await dismissAuthGateForComponentChecks(page);
  await page.getByRole('button', { name: /^Luyện viết chữ / }).first().click();

  const dialog = page.getByRole('dialog', { name: /Luyện viết/ });
  const status = dialog.locator('[data-writing-status]');
  await expect(status).toHaveText(/^Nét 1\/\d+$/);

  const outcome = await page.evaluate(async () => {
    const data = await (await fetch('data/kanji-strokes.json')).json();
    const kanji = document.querySelector('.kanji-writing-card h2 span[lang="ja"]').textContent;
    const paths = data.strokes[kanji];
    const canvas = document.querySelector('.kanji-writing-canvas');
    const rect = canvas.getBoundingClientRect();

    const sample = (d, n = 24) => {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('viewBox', `0 0 ${data.viewBox} ${data.viewBox}`);
      svg.style.cssText = 'position:absolute;width:0;height:0';
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', d);
      svg.appendChild(path);
      document.body.appendChild(svg);
      const total = path.getTotalLength();
      const points = Array.from({ length: n }, (_, i) => {
        const point = path.getPointAtLength((total * i) / (n - 1));
        return { x: point.x / data.viewBox, y: point.y / data.viewBox };
      });
      svg.remove();
      return points;
    };
    const draw = (points) => {
      const fire = (type, point) => canvas.dispatchEvent(new PointerEvent(type, {
        pointerId: 1, button: 0, buttons: 1, pointerType: 'mouse', bubbles: true, cancelable: true,
        clientX: rect.left + point.x * rect.width,
        clientY: rect.top + point.y * rect.height,
      }));
      fire('pointerdown', points[0]);
      for (const point of points.slice(1)) fire('pointermove', point);
      fire('pointerup', points[points.length - 1]);
    };
    const read = () => document.querySelector('[data-writing-status]').textContent;

    const steps = { total: paths.length };
    draw(sample(paths[0]));
    steps.afterFirstStroke = read();
    draw([...sample(paths[1])].reverse());
    steps.afterBackwards = read();
    draw(sample(paths[2]));
    steps.afterSkippingAhead = read();
    draw(sample(paths[1]));
    steps.afterCorrectSecond = read();
    return steps;
  });

  expect(outcome.total).toBeGreaterThan(3);
  expect(outcome.afterFirstStroke).toMatch(/^Nét 2\//);
  // Same ink, opposite direction — the whole point of the check.
  expect(outcome.afterBackwards).toMatch(/sai chiều/);
  expect(outcome.afterSkippingAhead).toMatch(/Chưa đúng nét này/);
  expect(outcome.afterCorrectSecond).toMatch(/^Nét 3\//);
});

test('book reader keeps every source image inside one continuous page strip', async ({ page }) => {
  await page.goto('/#/lesson/k1d2');
  await dismissAuthGateForComponentChecks(page);
  await page.getByRole('button', { name: 'Xem trang sách' }).click();

  const strip = page.locator('.book-viewer-strip');
  await expect(strip).toBeVisible();
  await expect(page.locator('.book-viewer-figure')).toHaveCount(0);
  await expect(strip.locator('.book-viewer-page')).toHaveCount(4);
});

test('a due weakness launches a mini-test and updates readiness evidence', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('n2_reviews_v1', JSON.stringify([{
      key: 'g1d1:q0', source: 'lesson-book', lessonId: 'g1d1', categoryId: 'grammar',
      prompt: 'もう雨は降る（　）。',
      options: ['ために', 'に違いない'], correctIndex: 1, correctAnswer: 'に違いない',
      attempts: 2, correctAttempts: 0, lapses: 2, lastResult: 'wrong',
      lastReviewedAt: '2026-08-17T00:00:00Z', dueAt: '2026-08-17T00:00:00Z',
    }]));
  });
  await page.goto('/');
  await dismissAuthGateForComponentChecks(page);

  await page.getByRole('button', { name: 'Ôn 3 phút' }).click();
  await expect(page).toHaveURL(/#\/review$/);
  await expect(page.getByRole('heading', { name: 'Mini-test điểm yếu' })).toBeVisible();
  await page.getByRole('button', { name: 'に違いない' }).click();
  await page.getByRole('button', { name: 'Xem kết quả' }).click();
  await expect(page.getByText(/Độ chính xác hiện tại/)).toBeVisible();
  await expect(page.getByRole('button', { name: /Hỏi gia sư về điểm yếu/ })).toBeVisible();
});

test('pixel desktop companion roams, reacts, drags and keeps its learning quest', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('n2_reviews_v1', JSON.stringify([{
      key: 'g1d1:q0', source: 'lesson-book', lessonId: 'g1d1', categoryId: 'grammar', prompt: '雨が降る（　）。',
      options: ['ために', 'に違いない'], correctIndex: 1, correctAnswer: 'に違いない',
      attempts: 2, correctAttempts: 0, lapses: 2, lastResult: 'wrong',
      lastReviewedAt: '2026-08-17T00:00:00Z', dueAt: '2026-08-17T00:00:00Z',
    }]));
  });
  await page.goto('/');
  await dismissAuthGateForComponentChecks(page);
  const petArt = page.locator('#pet-widget-mount .pixel-pet--fox');
  const petWidget = page.locator('#pet-widget-mount .pet-widget');
  const petCompanion = page.locator('#pet-widget-mount [data-pet-companion]');
  await expect(petArt).toHaveCount(1);
  const rasterSprite = petArt.locator('.pixel-pet__sprite');
  await expect(rasterSprite).toBeVisible();
  await expect(rasterSprite).toHaveCSS('background-image', /fox-motion-atlas\.webp/);
  await expect(petArt.locator('.pixel-pet__svg')).toHaveCount(0);
  const petShadow = await petArt.locator('xpath=..').evaluate((node) => getComputedStyle(node, '::after').display);
  expect(petShadow).toBe('none');
  await expect(petCompanion).toHaveAttribute('data-renderer', 'pixel-sprite');
  await expect(petCompanion).toHaveAttribute('data-companion-ready', 'true');
  await expect(petCompanion).toHaveAttribute('data-pet-state', 'idle');
  // Sample across a whole idle loop: the pose changes, and the rig keeps the
  // sprite breathing between pose changes.
  const idleFramePositions = new Set();
  const idleRigOffsets = new Set();
  for (let sample = 0; sample < 9; sample += 1) {
    idleFramePositions.add(await rasterSprite.evaluate((node) => getComputedStyle(node).backgroundPosition));
    idleRigOffsets.add(await petCompanion.evaluate((node) => node.style.getPropertyValue('--pet-stretch')));
    await page.waitForTimeout(900);
  }
  expect(idleFramePositions.size).toBeGreaterThan(1);
  expect(idleRigOffsets.size).toBeGreaterThan(1);
  await expect(page.locator('#pet-widget-mount')).toHaveCSS('pointer-events', 'none');

  // 0.75 of the drawn 74.4x110.4 mount — see --pet-scale in css/styles.css.
  const compactPetSize = await petCompanion.boundingBox();
  expect(compactPetSize).not.toBeNull();
  expect(compactPetSize.width).toBeCloseTo(55.8, 0);
  expect(compactPetSize.height).toBeCloseTo(82.8, 0);

  const questMarkSize = await page.locator('.pet-widget__quest-toggle span').boundingBox();
  expect(questMarkSize).not.toBeNull();
  expect(questMarkSize.width).toBeLessThanOrEqual(10);
  expect(questMarkSize.height).toBeLessThanOrEqual(10);

  const directInteraction = page.getByRole('button', { name: 'Tương tác trực tiếp với Cáo' });
  const directInteractionSize = await directInteraction.boundingBox();
  expect(directInteractionSize).not.toBeNull();
  const interactionChrome = await directInteraction.evaluate((node) => ({
    label: getComputedStyle(node, '::before').display,
    marker: getComputedStyle(node, '::after').display,
    background: getComputedStyle(node).backgroundColor,
  }));
  expect(interactionChrome).toEqual({
    label: 'none',
    marker: 'none',
    background: 'rgba(0, 0, 0, 0)',
  });

  await directInteraction.click({ position: {
    x: directInteractionSize.width * 0.5,
    y: directInteractionSize.height * 0.2,
  } });
  await expect(petWidget).toHaveAttribute('data-reaction', 'pat');
  await expect(petCompanion).toHaveAttribute('data-pet-state', 'look');
  await expect(page.locator('.pet-widget__bubble')).toContainText(/nựng|thích/i);

  await directInteraction.click({ position: {
    x: directInteractionSize.width * 0.9,
    y: directInteractionSize.height * 0.7,
  } });
  await expect(petWidget).toHaveAttribute('data-reaction', 'tease');
  await expect(petCompanion).toHaveAttribute('data-pet-state', 'play');

  await directInteraction.click({ position: {
    x: directInteractionSize.width * 0.1,
    y: directInteractionSize.height * 0.7,
  } });
  await expect(petWidget).toHaveAttribute('data-reaction', 'highfive');
  await expect(petCompanion).toHaveAttribute('data-pet-state', 'signature');

  const transformBeforeDrag = await page.locator('#pet-widget-mount .streak-pet-mount').evaluate((node) => getComputedStyle(node).transform);
  const dragTarget = directInteraction;
  const dragBox = await dragTarget.boundingBox();
  expect(dragBox).not.toBeNull();
  await page.mouse.move(dragBox.x + dragBox.width / 2, dragBox.y + dragBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(dragBox.x + 96, dragBox.y - 42, { steps: 6 });
  await page.mouse.up();
  const transformAfterDrag = await page.locator('#pet-widget-mount .streak-pet-mount').evaluate((node) => getComputedStyle(node).transform);
  expect(transformAfterDrag).not.toBe(transformBeforeDrag);

  await page.evaluate(() => window.dispatchEvent(new CustomEvent('n2:lesson-complete', {
    detail: { id: 'motion-check', done: true, streak: 0 },
  })));
  await expect(petWidget).toHaveAttribute('data-reaction', 'complete');
  await expect(petCompanion).toHaveAttribute('data-pet-state', 'signature');

  await page.getByRole('button', { name: 'Mở nhiệm vụ học của Cáo' }).click();
  const panel = page.getByRole('region', { name: 'Nhiệm vụ của bạn đồng hành' });
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Ôn 3 phút' })).toBeVisible();
  await expect(panel).toContainText('yếu nhất ở ngữ pháp');
  await expect(petWidget).toHaveAttribute('data-reaction', '', { timeout: 3_000 });
  const sizeBeforeScroll = await petCompanion.boundingBox();
  await page.evaluate(() => window.scrollTo(0, 500));
  await expect(page.locator('#pet-widget-mount')).not.toHaveClass(/is-compact/);
  const sizeAfterScroll = await petCompanion.boundingBox();
  expect(sizeBeforeScroll).not.toBeNull();
  expect(sizeAfterScroll).not.toBeNull();
  expect(Math.abs(sizeAfterScroll.width - sizeBeforeScroll.width)).toBeLessThanOrEqual(0.5);
  expect(Math.abs(sizeAfterScroll.height - sizeBeforeScroll.height)).toBeLessThanOrEqual(0.5);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(petCompanion).toHaveAttribute('data-motion', 'reduced');

  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/#/profile');
  await dismissAuthGateForComponentChecks(page);
  await page.getByRole('combobox', { name: 'Loài' }).selectOption('rabbit');
  const rabbitCompanion = page.locator('#pet-widget-mount [data-pet-companion][data-pet-type="rabbit"]');
  await expect(rabbitCompanion).toHaveAttribute('data-renderer', 'pixel-sprite');
  await expect(rabbitCompanion.locator('.pixel-pet--rabbit')).toBeVisible();
  await expect(page.locator('#btn-account .profile-avatar--rabbit')).toBeVisible();
  await expect(page.getByRole('radio')).toHaveCount(5);
  await page.getByRole('radio', { name: /Elementalist/ }).check();
  const profilePreview = page.locator('[data-pet-preview]');
  await expect(profilePreview).toHaveAttribute('data-pet-skin', 'elementalist');
  await expect(profilePreview.locator('.pixel-pet__sprite')).toHaveCSS('background-image', /rabbit-elementalist\.webp/);
  await page.getByRole('button', { name: 'B về' }).click();
  await expect(profilePreview).toHaveAttribute('data-pet-clip', 'recall');
  await expect.poll(async () => Number(await profilePreview.getAttribute('data-pet-frame'))).toBeGreaterThanOrEqual(12);
  await page.getByRole('combobox', { name: 'Loài' }).selectOption('fox');
  await page.getByRole('radio', { name: /Dawnbringer/ }).check();
  await page.getByRole('button', { name: 'B về' }).click();
  await expect(profilePreview).toHaveAttribute('data-pet-sheet', 'dawnbringer-recall-act-1');
  await expect(profilePreview.locator('.pixel-pet__sprite')).toHaveCSS('background-image', /fox-dawnbringer-recall-act-1\.webp/);
  const recallFrames = new Set();
  const recallSheets = new Set();
  for (let sample = 0; sample < 34; sample += 1) {
    const frame = await profilePreview.getAttribute('data-pet-frame');
    const sheet = await profilePreview.getAttribute('data-pet-sheet');
    recallFrames.add(`${sheet}:${frame}`);
    recallSheets.add(sheet);
    await page.waitForTimeout(100);
  }
  expect(recallFrames.size).toBeGreaterThanOrEqual(22);
  expect(recallSheets.size).toBeGreaterThanOrEqual(2);

  const recallSkins = [
    ['fox', 'peacemaker-high-noon', 'fox-peacemaker-high-noon'],
    ['fox', 'prestige-heartsteel', 'fox-prestige-heartsteel'],
    ['fox', 'high-noon', 'fox-high-noon'],
    ['rabbit', 'elementalist', 'rabbit-elementalist'],
    ['rabbit', 'prestige-spirit-blossom', 'rabbit-prestige-spirit-blossom'],
    ['rabbit', 'dark-cosmic', 'rabbit-dark-cosmic'],
    ['rabbit', 'cosmic', 'rabbit-cosmic'],
  ];
  for (const [type, skinId, asset] of recallSkins) {
    await page.getByRole('combobox', { name: 'Loài' }).selectOption(type);
    await page.locator(`input[name="pet-skin"][value="${skinId}"]`).check();
    await page.getByRole('button', { name: 'B về' }).click();
    await expect(profilePreview).toHaveAttribute('data-pet-sheet', `${skinId}-recall-act-1`);
    await expect(profilePreview.locator('.pixel-pet__sprite')).toHaveCSS(
      'background-image', new RegExp(`${asset}-recall-act-1\\.webp`),
    );
  }
});

test('the tutor conversation fills one viewport instead of scrolling the page', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/#/tutor');
  await dismissAuthGateForComponentChecks(page);

  // The display masthead steps aside on chat routes so the transcript, its
  // toolbar and the input row all fit above the fold together.
  await expect(page.locator('.masthead-title')).toBeHidden();
  // The tutor module loads on first visit; measure once its page is in.
  await expect(page.locator('.chat-wrap')).toBeVisible();
  const geometry = await page.evaluate(() => ({
    documentHeight: document.documentElement.scrollHeight,
    viewportHeight: window.innerHeight,
    wrapBottom: document.querySelector('.chat-wrap').getBoundingClientRect().bottom,
    messages: document.querySelector('.chat-messages').getBoundingClientRect().height,
    // At this width the nav is a left rail, so the viewport bottom is the limit.
    navTop: (() => {
      const nav = document.querySelector('.bottom-nav').getBoundingClientRect();
      return nav.top > window.innerHeight / 2 ? nav.top : window.innerHeight;
    })(),
  }));
  expect(geometry.documentHeight).toBeLessThanOrEqual(geometry.viewportHeight + 1);
  expect(geometry.wrapBottom).toBeLessThanOrEqual(geometry.navTop + 1);
  expect(geometry.messages).toBeGreaterThan(400);

  await expect(page.getByRole('textbox', { name: /câu trả lời/i })).toBeInViewport();
});

test('the voice route keeps its own settings entry point once the masthead collapses', async ({ page }) => {
  await page.goto('/#/voice');
  await dismissAuthGateForComponentChecks(page);

  await expect(page.locator('.masthead-tools')).toBeHidden();
  const settings = page.locator('.voice-page').getByRole('button', { name: /Cài đặt/ });
  await expect(settings).toBeVisible();
  await settings.click();
  await expect(page.getByRole('dialog', { name: /Cài đặt AI/ })).toBeVisible();
});

test('listening audio is not blocked by the policy on its way to the release host', async ({ page }) => {
  // A release URL 302s to a signed host GitHub has already renamed once, and
  // the redirect target is re-checked against media-src — which is how every
  // lesson and exam went silent while the src attributes looked perfectly
  // fine. Offline this test simply sees no request, so it never flakes.
  const blocked = [];
  await page.addInitScript(() => {
    window.__cspViolations = [];
    document.addEventListener('securitypolicyviolation', (event) => {
      window.__cspViolations.push({ directive: event.violatedDirective, uri: event.blockedURI });
    });
  });

  await page.goto('/#/lesson/l1d1');
  await dismissAuthGateForComponentChecks(page);

  const players = page.locator('audio[data-lesson-audio-key]');
  await expect(players.first()).toHaveAttribute('src', /releases\/download\/audio-v1\/lesson-cd1-\d{2}\.mp3$/);

  await page.waitForTimeout(3_000);
  blocked.push(...await page.evaluate(() => window.__cspViolations.filter((v) => v.directive.startsWith('media-src'))));
  expect(blocked, blocked.map((v) => v.uri).join(' | ')).toEqual([]);
});

test('profile offers two matching pet avatars and compresses oversized uploads', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('n2_profile_prompt_seen_v2', '1'));
  await page.goto('/#/profile');
  await dismissAuthGateForComponentChecks(page);
  await page.getByRole('button', { name: 'Chỉnh tên / ảnh đại diện' }).click();

  const dialog = page.getByRole('dialog', { name: 'Chỉnh hồ sơ' });
  await expect(dialog.getByRole('radio')).toHaveCount(2);
  await expect(dialog.getByRole('radio', { name: /Cáo/ })).toBeVisible();
  await expect(dialog.getByRole('radio', { name: /Thỏ/ })).toBeVisible();
  await expect(dialog.getByText(/tự nén/u)).toBeVisible();
  await expect(dialog.getByText(/1,5 MB|4096 px/u)).toHaveCount(0);

  const source = fs.readFileSync(new URL('../../assets/pets/src/fox-motion-sprites.png', import.meta.url));
  const oversized = Buffer.concat([source, Buffer.alloc(2_000_000)]);
  await dialog.locator('input[type="file"]').setInputFiles({
    name: 'avatar-rat-lon.png',
    mimeType: 'image/png',
    buffer: oversized,
  });
  await expect(dialog.locator('[data-profile-status]')).toContainText(/Đã nén/u);
  const previewSource = await dialog.locator('.profile-avatar--upload img').getAttribute('src');
  expect(previewSource).toMatch(/^data:image\/(?:webp|jpeg);base64,/u);
  expect(previewSource.length).toBeLessThan(500_000);
});

test('vocabulary ruby, Japanese font and long text stay intact on mobile', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/#/lesson/v1d3');
  await dismissAuthGateForComponentChecks(page);

  await expect(page.getByText('「おじゃまします。」', { exact: true })).toBeVisible();
  await expect(page.locator('.vocab-section')).not.toContainText('<ruby>');
  await expect(page.locator('.vocab-meaning:empty')).toHaveCount(0);
  const invitation = page.locator('.vocab-item').filter({ has: page.locator('[data-word*="招待する"]') });
  await expect(invitation.locator('ruby')).toHaveCount(4);
  const japaneseFont = await invitation.locator('.vocab-word').evaluate((node) => getComputedStyle(node).fontFamily);
  expect(japaneseFont).toContain('Zen Kaku Gothic New');

  const overflow = await page.evaluate(() => ({
    document: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    broken: [...document.querySelectorAll('.content-section, .vocab-item, .explain-word-btn')]
      .filter((node) => node.scrollWidth - node.clientWidth > 1).length,
  }));
  expect(overflow).toEqual({ document: 0, broken: 0 });
});

test('kanji card separates on and kun readings instead of stacking them over the character', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/#/lesson/k2d1');
  await dismissAuthGateForComponentChecks(page);

  const card = page.locator('.kanji-item').filter({ has: page.locator('[data-kanji="数"]') }).first();
  await expect(card.locator('.kanji-char')).toHaveText('数');
  await expect(card.locator('.kanji-char-row ruby')).toHaveCount(0);
  // v54: the headword opens the kanji's detail sheet (the AI explanation is one tap away in it).
  await expect(card.locator('.kanji-char-row [data-action="kanji-detail"]')).toHaveAttribute('data-word', '数');
  // Every headword renders as real markup, never as literal span text.
  await expect(page.locator('.kanji-item').filter({ hasText: '<span' })).toHaveCount(0);
  await expect(card.locator('.kanji-on .kanji-reading-value')).toHaveText(['スウ']);
  await expect(card.locator('.kanji-kun .kanji-reading-value')).toHaveText(['かず', 'かぞ-える']);
  // Every example word shows its Vietnamese gloss beside the English one.
  await expect(card.locator('.kanji-word-list .book-meaning-vi')).toHaveCount(4);
  // The VN label itself is a CSS ::before, so it never appears in textContent;
  // check its computed content instead.
  const vnLabel = await card.locator('.kanji-word-list .book-meaning-vi').first().evaluate((node) => getComputedStyle(node, '::before').content);
  expect(vnLabel).toContain('VN');
  await expect(card.locator('.kanji-word-list')).toContainText('Chữ số, con số');

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  await card.screenshot({ path: testInfo.outputPath('kanji-readings-375.png') });
});

/** Text as printed: the furigana readings (<rt>) left out. */
const printedText = (locator) => locator.evaluate((el) => {
  const copy = el.cloneNode(true);
  copy.querySelectorAll('rt').forEach((rt) => rt.remove());
  return copy.textContent.replace(/\s+/g, ' ').trim();
});

test('reading dialogue sits directly above its numbered choices like the book', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/#/lesson/r1d2');
  await dismissAuthGateForComponentChecks(page);

  const item = page.locator('.quiz-question[data-review-key="r1d2:q0"]');
  await expect(item).toBeVisible();
  await item.scrollIntoViewIfNeeded();
  const passage = item.locator('.quiz-passage');
  await expect(passage).toBeVisible();
  await expect(passage.locator('.speaker')).toHaveCount(6);
  expect(await printedText(item.locator('.quiz-q-text'))).toContain('次の会話文を読んで');
  expect(await printedText(item.locator('.quiz-q-text'))).not.toContain('セールのハガキか');

  const passageBox = await passage.boundingBox();
  const optionsBox = await item.locator('.quiz-options').boundingBox();
  expect(passageBox).not.toBeNull();
  expect(optionsBox).not.toBeNull();
  expect(optionsBox.y).toBeGreaterThanOrEqual(passageBox.y + passageBox.height - 1);
  expect(optionsBox.y - (passageBox.y + passageBox.height)).toBeLessThan(120);

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  await item.scrollIntoViewIfNeeded();
  await item.screenshot({ path: testInfo.outputPath('reading-r1d2-375.png') });
});

test('reading questions sit directly under the passage they belong to', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/#/lesson/r1d2');
  await dismissAuthGateForComponentChecks(page);
  // The lesson body arrives with its category after the first paint; reading the
  // DOM before that saw an empty page (the order itself was already right).
  await page.locator('[data-review-key="r1d2:q2"]').waitFor({ state: 'attached', timeout: 10_000 });

  // As printed: the explanation, the 練習 conversation with its question, then the 問題
  // instruction, the direct mail with its footnotes under it (one block), and the two questions about them.
  const order = await page.evaluate(() => [...document.querySelectorAll('#lesson-content .quiz-section-title, #lesson-content .passage-block, #lesson-content .reading-section .quiz-question')]
    .map((node) => {
      if (node.matches('.passage-block')) return 'P';
      return node.matches('.quiz-section-title') ? `H:${node.textContent.trim()}` : `Q:${node.dataset.reviewKey || ''}`;
    }));
  expect(order).toEqual(['P', 'H:練習', 'Q:r1d2:q0', 'H:問題', 'P', 'Q:r1d2:q1', 'Q:r1d2:q2']);
  expect(await printedText(page.locator('.passage-instruction'))).toContain('次のダイレクトメールを読んで');

  const problemTitle = page.locator('.passage-block').nth(1);
  await problemTitle.scrollIntoViewIfNeeded();
  const mailBox = await problemTitle.boundingBox();
  const q2Box = await page.locator('[data-review-key="r1d2:q2"]').boundingBox();
  expect(mailBox).not.toBeNull();
  expect(q2Box).not.toBeNull();
  expect(q2Box.y).toBeGreaterThan(mailBox.y);
  await problemTitle.scrollIntoViewIfNeeded();
  await page.locator('.reading-section').screenshot({ path: testInfo.outputPath('reading-r1d2-order-375.png') });
});

test('every kanji lesson separates readings and never prints markup as text', async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  await page.goto('/#/curriculum');
  await dismissAuthGateForComponentChecks(page);
  const kanjiIds = await page.evaluate(() => [...document.querySelectorAll('[data-lesson]')].map((n) => n.dataset.lesson).filter((id) => id?.startsWith('k')));
  const ids = [...new Set(kanjiIds.length ? kanjiIds : ['k1d1', 'k2d1', 'k3d3', 'k2d4'])];
  const problems = [];
  for (const id of ids) {
    await page.goto(`/#/lesson/${id}`);
    await dismissAuthGateForComponentChecks(page);
    await page.locator('.kanji-item').first().waitFor({ state: 'visible', timeout: 10_000 }).catch(() => {});
    const found = await page.evaluate(() => {
      const items = [...document.querySelectorAll('.kanji-item')];
      return items.map((item) => ({
        text: item.querySelector('.kanji-char')?.textContent?.trim() || '',
        on: [...item.querySelectorAll('.kanji-on .kanji-reading-value')].map((n) => n.textContent),
        kun: [...item.querySelectorAll('.kanji-kun .kanji-reading-value')].map((n) => n.textContent),
        rubyInHead: item.querySelectorAll('.kanji-char-row ruby').length,
        literalTag: item.textContent.includes('<span'),
        dotLeftover: [...item.querySelectorAll('.kanji-reading-value')].some((n) => n.textContent.includes('・')),
      }));
    });
    for (const row of found) {
      if (row.literalTag || row.rubyInHead || row.dotLeftover) problems.push([id, row]);
    }
    if (id === ids[0]) await page.locator('.kanji-item').first().screenshot({ path: testInfo.outputPath(`kanji-${id}-375.png`) }).catch(() => {});
  }
  expect(problems).toEqual([]);
});

test('mobile dashboard has no horizontal overflow and passes serious axe checks', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/');
  await dismissAuthGateForComponentChecks(page);
  await expect(page.locator('#learning-hub')).toBeVisible();
  const mobilePet = page.locator('#pet-widget-mount [data-pet-companion]');
  await expect(mobilePet).toHaveAttribute('data-renderer', 'pixel-sprite');
  const mobilePetSize = await mobilePet.boundingBox();
  expect(mobilePetSize).not.toBeNull();
  expect(mobilePetSize.width).toBeCloseTo(48.6, 0);
  expect(mobilePetSize.height).toBeCloseTo(72, 0);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);

  await page.evaluate(axeCore.source);
  const result = await page.evaluate(async () => axe.run(document, {
    runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] },
  }));
  const serious = result.violations.filter((item) => ['serious', 'critical'].includes(item.impact));
  expect(serious, serious.map((item) => `${item.id}: ${item.help}`).join('\n')).toEqual([]);

  await page.goto('/#/lesson/k1d2');
  await dismissAuthGateForComponentChecks(page);
  await page.getByRole('button', { name: 'Xem trang sách' }).click();
  const box = await page.locator('.book-viewer-card').boundingBox();
  expect(box?.x).toBe(0);
  expect(box?.y).toBe(0);
  expect(Math.round(box?.width || 0)).toBe(375);
  expect(Math.round(box?.height || 0)).toBe(812);
});

test('recall cards reveal an answer and schedule a successful recall', async ({ page }) => {
  await page.goto('/#/lesson/g1d1');
  await dismissAuthGateForComponentChecks(page);
  const section = page.locator('[data-lesson-recall]');
  await expect(section).toBeVisible();
  await expect(section.locator('.recall-answer')).toHaveCount(0);
  await section.getByRole('button', { name: 'Xem đáp án' }).click();
  await expect(section.locator('.recall-answer')).toBeVisible();
  await section.getByRole('button', { name: 'Đã nhớ' }).click();
  const reviews = await page.evaluate(() => JSON.parse(localStorage.getItem('n2_reviews_v1') || '[]'));
  // FSRS (v51): a first "Đã nhớ" waits S0(Good) ≈ 3 days.
  expect(reviews.some((row) => row.source === 'flashcard' && row.lastResult === 'correct' && row.intervalDays === 3)).toBe(true);
});

test('VFinal responsive workspace journey and local performance sample', async ({ browser }, testInfo) => {
  test.setTimeout(90_000);
  const samples = [];
  for (const viewport of [{ width: 1440, height: 900 }, { width: 768, height: 1024 }, { width: 390, height: 844 }]) {
    const context = await browser.newContext({ viewport, deviceScaleFactor: 1 });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const start = performance.now();
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await page.getByRole('heading', { name: 'Hôm nay học gì?', includeHidden: true }).waitFor({ state: 'visible' });
    const firstHeadingMs = Math.round(performance.now() - start);
    await dismissAuthGateForComponentChecks(page);
    const metrics = await page.evaluate(() => ({
      viewport: innerWidth,
      document: document.documentElement.scrollWidth,
      resources: performance.getEntriesByType('resource').length,
      transferBytes: performance.getEntriesByType('resource').reduce((sum, entry) => sum + entry.transferSize, 0),
    }));
    expect(metrics.document).toBeLessThanOrEqual(metrics.viewport + 1);
    await page.screenshot({ path: testInfo.outputPath('dashboard-' + viewport.width + '.png'), animations: 'disabled' });
    await page.getByRole('button', { name: 'Xem toàn bộ giáo trình' }).click();
    await expect(page.locator('.lessons-grid:visible')).toHaveCount(5);
    if (viewport.width === 390) {
      await page.goto('/#/lesson/g1d1');
      await dismissAuthGateForComponentChecks(page);
      const recall = page.locator('[data-lesson-recall]');
      await recall.getByRole('button', { name: 'Xem đáp án' }).click();
      await expect(recall.locator('.recall-answer')).toBeVisible();
      await page.screenshot({ path: testInfo.outputPath('recall-390.png'), animations: 'disabled' });
    }
    expect(errors).toEqual([]);
    samples.push({ ...viewport, firstHeadingMs, ...metrics });
    await context.close();
  }
  console.log('VFINAL_LOCAL_METRICS', JSON.stringify(samples));
});

test('legacy review remains accessible without contaminating the daily schedule', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('n2_reviews_v1', JSON.stringify([{
      key: 'g1d1:q0', source: 'lesson', lessonId: 'g1d1', categoryId: 'grammar',
      prompt: '以前の練習', correctAnswer: '旧', attempts: 1, correctAttempts: 0, lapses: 1,
      lastResult: 'wrong', dueAt: '2026-08-17T00:00:00Z', lastReviewedAt: '2026-08-17T00:00:00Z',
    }]));
  });
  await page.goto('/#/review');
  await dismissAuthGateForComponentChecks(page);
  await expect(page.getByRole('heading', { name: 'Chưa có câu đến hạn ôn' })).toBeVisible();
  await page.getByText('Lịch sử ôn cũ (1 bài)', { exact: true }).click();
  await page.getByRole('button', { name: '以前の練習' }).click();
  await expect(page).toHaveURL(/#\/lesson\/g1d1$/);
  await expect(page.getByRole('button', { name: 'Thẻ nhớ', exact: true })).toBeVisible();
});

test('beside the desktop rail the exam sheet and the fox stay clear of it', async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 800 });
  const sitting = { level: 'N2', sitting: '2010-07', sections: ['vocab_grammar', 'reading', 'listening'].map(id => ({
    id, parts: [{ part: '問題1', questions: Array.from({ length: 24 }, (_, i) =>
      ({ number: i + 1, prompt: '選んでください。', options: ['一', '二', '三', '四'] })) }],
  })) };
  // exam-fetch needs a signed-in session; this check is about layout, so serve local data.
  await page.route('**/functions/v1/exam-fetch', (route) => {
    const body = route.request().postDataJSON() || {};
    return route.fulfill({ json: body.sitting ? sitting : { exams: [{ level: 'N2', sitting: '2010-07' }] } });
  });
  await page.goto('/#/exam');
  await dismissAuthGateForComponentChecks(page);
  await page.locator('[data-action="pick-exam"]').first().click();
  await expect(page.locator('.exam-tracker')).toBeVisible();

  const layout = await page.evaluate(() => {
    const app = document.querySelector('#app');
    const sheet = document.querySelector('.exam-tracker').getBoundingClientRect();
    const fox = document.querySelector('#pet-widget-mount > *')?.getBoundingClientRect();
    return {
      columnRight: app.getBoundingClientRect().right - parseFloat(getComputedStyle(app).paddingRight),
      sheetLeft: sheet.left,
      sheetTop: sheet.top,
      mastheadBottom: document.querySelector('.masthead').getBoundingClientRect().bottom,
      railRight: document.querySelector('.bottom-nav').getBoundingClientRect().right,
      foxLeft: fox?.left ?? null,
    };
  });
  expect(layout.columnRight).toBeLessThanOrEqual(layout.sheetLeft);
  expect(layout.sheetTop).toBeGreaterThanOrEqual(layout.mastheadBottom);
  expect(layout.foxLeft).toBeGreaterThanOrEqual(layout.railRight);
});
