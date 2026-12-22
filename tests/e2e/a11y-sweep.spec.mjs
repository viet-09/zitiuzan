// Accessibility sweep: axe-core over every route and dialog, in the light and
// the dark theme, on a small phone (360px, v60; 390px until v59) and a desktop (1440px)
// viewport.
// Serious and critical violations fail; everything axe finds is written to
// $A11Y_REPORT (JSON lines) when that variable is set, for the audit report.
// Signed-in screens use an isolated Supabase fixture on a *.supabase.co host
// the CSP allows, so nothing leaves the test.
import { test, expect } from './support/test.mjs';
import axeCore from 'axe-core';
import fs from 'node:fs';
import { setUp } from './support/fixture-account.mjs';
import { installFakeSpeech } from './support/speech.mjs';
import { HISTORY, routeExam, startSitting, takeToResults } from './support/exam-fixture.mjs';
import { fakeAudio, LESSON as LISTENING_LESSON } from './support/listening.mjs';

test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });

const heading = (name) => async (page) => {
  await expect(page.getByRole('heading', { name }).first()).toBeVisible();
};
const dialog = (name) => async (page) => {
  await expect(page.getByRole('dialog', { name }).first()).toBeVisible();
};
const lessonReady = async (page) => {
  await expect(page.locator('#lesson-content .content-section, .lesson-page .content-section').first()).toBeVisible();
};
/** A v58 gemini-proxy that answers every tutor turn with one short reply. */
const stubTutor = (page) => page.route('**/functions/v1/gemini-proxy', (route) => {
  const body = route.request().postDataJSON() || {};
  const budget = { used: 2, limit: 240, remaining: 238 };
  if (body.mode === 'status') return route.fulfill({ json: { protocol: 2, budget } });
  return route.fulfill({ json: { protocol: 2, text: 'Câu này dùng {〜っぽい|っぽい}: nói khuynh hướng. Bạn thử đặt một câu nhé?', budget } });
});

export const SCENARIOS = [
  { name: 'sign-in gate', mode: 'gate', path: '/', ready: dialog('Bắt đầu học N2') },
  { name: 'preview dashboard', mode: 'preview', path: '/', ready: async (page) => {
    await expect(page.getByRole('complementary', { name: 'Chế độ xem thử' })).toBeVisible();
    await heading('Hôm nay học gì?')(page);
  } },
  { name: 'preview account page', mode: 'preview', path: '/#/review', ready: heading('Ôn tập theo lịch') },
  { name: 'dashboard', mode: 'account', path: '/', ready: heading('Hôm nay học gì?') },
  { name: 'onboarding', mode: 'fresh', path: '/', ready: async (page) => { await expect(page.locator('#onboarding')).toBeVisible(); } },
  { name: 'settings dialog', mode: 'account', path: '/', ready: heading('Hôm nay học gì?'),
    open: async (page) => { await page.locator('#btn-settings').click(); await dialog('Cài đặt')(page); } },
  { name: 'notices dialog', mode: 'account', path: '/', ready: heading('Hôm nay học gì?'),
    open: async (page) => { await page.locator('#btn-notices').click(); await expect(page.locator('.feedback-item')).toBeVisible(); } },
  { name: 'curriculum', mode: 'account', path: '/#/curriculum', ready: async (page) => {
    await expect(page.locator('.curriculum-browser, .curriculum-page').first()).toBeVisible();
  } },
  ...['k1d1', 'v1d1', 'g1d1', 'r1d4', 'l3d3'].map((id) => ({ name: `lesson ${id}`, mode: 'account', path: `/#/lesson/${id}`, ready: lessonReady })),
  { name: 'book viewer', mode: 'account', path: '/#/lesson/k1d2', ready: lessonReady,
    open: async (page) => {
      await page.getByRole('button', { name: 'Xem trang sách' }).first().click();
      await expect(page.locator('.book-viewer-strip')).toBeVisible();
    } },
  { name: 'kanji sheet', mode: 'account', path: '/#/lesson/k1d1', ready: lessonReady,
    open: async (page) => {
      await page.locator('[data-action="practice-sheet"]').first().click();
      await expect(page.locator('.kanji-sheet-card')).toBeVisible();
    } },
  { name: 'kanji writing pad', mode: 'account', path: '/#/lesson/k1d1', ready: lessonReady,
    open: async (page) => {
      await page.locator('[data-action="practice-kanji"]').first().click();
      await expect(page.locator('.kanji-writing-card')).toBeVisible();
    } },
  { name: 'review', mode: 'account', path: '/#/review', ready: async (page) => {
    await expect(page.locator('.review-session').first()).toBeVisible();
  } },
  { name: 'study session', mode: 'account', path: '/#/session', ready: async (page) => {
    await expect(page.locator('#app .review-session').first()).toBeVisible();
  } },
  { name: 'placement', mode: 'account', path: '/#/placement', ready: async (page) => {
    await expect(page.locator('#app .review-session').first()).toBeVisible();
  } },
  { name: 'voice', mode: 'account', path: '/#/voice', ready: async (page) => {
    await expect(page.locator('#app [data-route-heading]').first()).toBeAttached();
  } },
  { name: 'exam sitting', mode: 'account', path: '/#/exam', ready: async (page) => {
    await expect(page.locator('[data-action="pick-exam"]').first()).toBeVisible();
  }, open: async (page) => {
    await page.locator('[data-action="pick-exam"]').first().click();
    await expect(page.locator('.exam-tracker')).toBeVisible();
  } },
  { name: 'stats', mode: 'account', path: '/#/stats', ready: heading('Nhịp học của bạn') },
  { name: 'exam picker', mode: 'account', path: '/#/exam', ready: async (page) => {
    await expect(page.locator('[data-action="pick-exam"]').first()).toBeVisible();
  } },
  { name: 'tutor', mode: 'account', path: '/#/tutor', ready: async (page) => {
    await expect(page.getByRole('textbox', { name: 'Câu trả lời hoặc câu hỏi cho gia sư' })).toBeVisible();
  } },
  { name: 'profile', mode: 'account', path: '/#/profile', ready: async (page) => {
    await expect(page.locator('[data-action="edit-profile"]')).toBeVisible();
  } },
  { name: 'profile dialog', mode: 'account', path: '/#/profile', ready: async (page) => {
    await expect(page.locator('[data-action="edit-profile"]')).toBeVisible();
  }, open: async (page) => {
    await page.locator('[data-action="edit-profile"]').click();
    await expect(page.locator('.profile-modal__card')).toBeVisible();
  } },
  { name: 'mistake notebook', mode: 'account', path: '/#/mistakes', ready: async (page) => {
    await expect(page.locator('#app .notebook').first()).toBeVisible();
  } },
  // v50: the session settings opened in the session card, with the masthead's offline mark.
  { name: 'dashboard settings + offline', mode: 'account', path: '/', ready: heading('Hôm nay học gì?'),
    open: async (page) => {
      await page.locator('.session-settings summary').click();
      await expect(page.locator('[data-study-minutes]')).toBeVisible();
      await page.evaluate(() => window.dispatchEvent(new Event('offline')));
      await expect(page.locator('[data-network-status]')).toBeVisible();
    } },
  { name: 'curriculum lesson search', mode: 'account', path: '/#/curriculum', ready: async (page) => {
    await expect(page.locator('.curriculum-browser')).toBeVisible();
  }, open: async (page) => {
    await page.waitForLoadState('networkidle'); // the sign-in pull's one redraw lands first
    await page.getByRole('searchbox', { name: 'Tìm trong toàn bộ nội dung N2' }).fill('ngữ pháp');
    // The first search loads every category of the book (about 2 MB); under a
    // full parallel run that can take longer than the default 10 s.
    await expect(page.locator('.search-result-grid .plan-item').first()).toBeVisible({ timeout: 30_000 });
  } },
  { name: 'leaderboard', mode: 'account', path: '/#/leaderboard', ready: async (page) => {
    await expect(page.locator('.lb-table tbody tr').first()).toBeVisible();
  } },
  // v54: the kanji drills, a round answered, and the kanji detail sheet.
  { name: 'kanji drills', mode: 'account', path: '/#/kanji', ready: async (page) => {
    await expect(page.locator('.kq-mode').first()).toBeVisible();
  } },
  { name: 'kanji drill round', mode: 'account', path: '/#/kanji/confusable', ready: async (page) => {
    await expect(page.locator('.kq-option').first()).toBeVisible();
  }, open: async (page) => {
    await page.locator('.kq-option').first().click();
    await expect(page.locator('.kq-feedback')).toBeVisible();
  } },
  { name: 'kanji reading drill', mode: 'account', path: '/#/kanji/reading', ready: async (page) => {
    await expect(page.locator('[data-kq-input]')).toBeVisible();
  } },
  { name: 'kanji detail sheet', mode: 'account', path: '/#/lesson/k1d1', ready: lessonReady,
    open: async (page) => {
      await page.locator('.kanji-item [data-action="kanji-detail"]').first().click();
      await expect(page.locator('.kanji-detail .kd-words')).toBeVisible();
      await expect(page.locator('.kanji-detail .kd-strokes')).toBeVisible();
    } },
  // v55: the grammar drills: the hub with a so-sánh card open, a blank answered, an ordering.
  { name: 'grammar drills', mode: 'account', path: '/#/grammar', ready: async (page) => {
    await expect(page.locator('.gq-mode').first()).toBeVisible();
  }, open: async (page) => {
    await page.locator('[data-gq-pair]').first().click();
    await expect(page.locator('.gq-compare')).toBeVisible();
  } },
  { name: 'grammar blank round', mode: 'account', path: '/#/grammar/cloze/g5d4', ready: async (page) => {
    await expect(page.locator('[data-gq-option]').first()).toBeVisible();
  }, open: async (page) => {
    await page.locator('[data-gq-option]').first().click();
    await expect(page.locator('.gq-feedback')).toBeVisible();
    const compare = page.locator('[data-gq-compare]');
    if (await compare.count()) {
      await compare.click();
      await expect(page.locator('.gq-compare')).toBeVisible();
    }
  } },
  { name: 'grammar ordering round', mode: 'account', path: '/#/grammar/order/g1d1', ready: async (page) => {
    await expect(page.locator('[data-gq-chunk]').first()).toBeVisible();
  } },
  // v56: the vocabulary drills and the 🔊 buttons, on a device with a Japanese voice (a stand-in).
  { name: 'vocab drills', mode: 'account', path: '/#/vocab', init: installFakeSpeech, ready: async (page) => {
    await expect(page.locator('.vq-mode')).toHaveCount(5);
  } },
  { name: 'vocab listening round', mode: 'account', path: '/#/vocab/listen/v1d1', init: installFakeSpeech, ready: async (page) => {
    await expect(page.locator('[data-vq-play]')).toBeVisible();
  }, open: async (page) => {
    await page.locator('[data-vq-option]').first().click();
    await expect(page.locator('.vq-feedback .speak-btn').first()).toBeVisible();
  } },
  { name: 'vocab typing round', mode: 'account', path: '/#/vocab/type/v2d3', init: installFakeSpeech, ready: async (page) => {
    await expect(page.locator('[data-vq-input]')).toBeVisible();
  }, open: async (page) => {
    await page.locator('[data-vq-giveup]').click();
    await expect(page.locator('.vq-feedback')).toBeVisible();
  } },
  { name: 'vocab sentence round', mode: 'account', path: '/#/vocab/cloze/v5d4', init: installFakeSpeech, ready: async (page) => {
    await expect(page.locator('[data-vq-option]').first()).toBeVisible();
  }, open: async (page) => {
    await page.locator('[data-vq-option]').first().click();
    await expect(page.locator('.vq-feedback')).toBeVisible();
  } },
  { name: 'lesson v4d1 with a Japanese voice', mode: 'account', path: '/#/lesson/v4d1', init: installFakeSpeech, ready: async (page) => {
    await lessonReady(page);
    await expect(page.locator('.vocab-word .speak-btn').first()).toBeVisible();
  } },
  // v57: the mock exam's progress and pass estimate, a practice sitting with a checked
  // question, and the results that teach.
  { name: 'exam picker with progress', mode: 'account', path: '/#/exam', init: (page) => routeExam(page, { history: HISTORY }), ready: async (page) => {
    await expect(page.locator('.exam-likelihood')).toBeVisible();
  } },
  { name: 'exam practice sitting', mode: 'account', path: '/#/exam', init: async (page) => {
    await routeExam(page);
    // Each viewport starts a new sitting rather than resuming the last one.
    await page.addInitScript(() => localStorage.removeItem('n2_exam_session_v1'));
  }, ready: async (page) => {
    await expect(page.locator('[data-action="pick-exam"]').first()).toBeVisible();
  }, open: async (page) => {
    await startSitting(page, 'practice');
    const card = page.locator('.quiz-question').first();
    await card.locator('[data-action="quiz-option"]').nth(1).click();
    await card.locator('[data-action="exam-check"]').click();
    await expect(card.locator('.exam-check-result')).toBeVisible();
  } },
  // v80: Luyện theo dạng — the list of types, and a set with a right and a wrong answer.
  { name: 'exam drill types', mode: 'account', path: '/#/exam/drill', init: (page) => routeExam(page), ready: heading('Luyện theo dạng') },
  { name: 'exam drill set', mode: 'account', path: '/#/exam/drill/kanji-reading', init: (page) => routeExam(page), ready: async (page) => {
    await expect(page.locator('.quiz-question').first()).toBeVisible();
  }, open: async (page) => {
    await page.locator('.quiz-question').nth(0).locator('[data-action="quiz-option"]').nth(0).click();
    await page.locator('.quiz-question').nth(1).locator('[data-action="quiz-option"]').nth(2).click();
    await expect(page.locator('.exam-check-result')).toHaveCount(2);
  } },
  { name: 'exam results', mode: 'account', path: '/#/exam', init: (page) => routeExam(page, { history: HISTORY }), ready: async (page) => {
    await expect(page.locator('[data-action="pick-exam"]').first()).toBeVisible();
  }, open: async (page) => {
    await takeToResults(page, 'real');
    await page.locator('.exam-blank summary').click();
  } },
  { name: 'settings dialog without a Japanese voice', mode: 'account', path: '/', init: (page) => installFakeSpeech(page, { voices: 'none' }), ready: heading('Hôm nay học gì?'),
    open: async (page) => {
      await page.locator('#btn-settings').click();
      await dialog('Cài đặt')(page);
      await page.locator('[data-settings-speech-group] summary').click();
      await expect(page.locator('[data-settings-speech]')).toBeVisible();
    } },
  // v60: every route at 360px — listening with Nghe chép open, the tutor sheet over a lesson,
  // a lesson and the stats page in preview mode.
  { name: 'listening dictation', mode: 'account', path: `/#/lesson/${LISTENING_LESSON}`, init: fakeAudio, ready: lessonReady,
    open: async (page) => {
      const mode = page.locator('.lp [data-lp-mode="dictation"]').first();
      await mode.click();
      await expect(mode).toHaveAttribute('aria-expanded', 'true');
    } },
  { name: 'tutor sheet', mode: 'account', path: '/#/lesson/g1d1', init: stubTutor, ready: lessonReady,
    open: async (page) => {
      await page.locator('.tutor-lesson-btn').first().click();
      const sheet = page.getByRole('dialog', { name: 'Hỏi gia sư AI' });
      await expect(sheet.locator('.chat-msg.model').first()).toBeVisible();
    } },
  { name: 'preview lesson', mode: 'preview', path: '/#/lesson/v1d1', ready: lessonReady },
  { name: 'preview stats', mode: 'preview', path: '/#/stats', ready: async (page) => {
    await expect(page.locator('.account-required')).toBeVisible();
  } },
];

const VIEWPORTS = [{ width: 360, height: 780 }, { width: 1440, height: 900 }];

async function scan(page) {
  await page.evaluate(axeCore.source);
  return page.evaluate(async () => {
    // A button that has just been enabled is still fading in: measured halfway, its contrast is nobody's.
    await Promise.allSettled(document.getAnimations().filter((animation) => animation instanceof CSSTransition).map((animation) => animation.finished));
    const result = await window.axe.run(document, { resultTypes: ['violations'] });
    return result.violations.map((v) => ({
      id: v.id, impact: v.impact, help: v.help,
      nodes: v.nodes.slice(0, 6).map((n) => ({ target: n.target.join(' '), summary: (n.failureSummary || '').split('\n').slice(0, 3).join(' ') })),
      count: v.nodes.length,
    }));
  });
}

for (const scenario of SCENARIOS) {
  for (const theme of ['light', 'dark']) {
    test(`axe: ${scenario.name} (${theme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: theme });
      await setUp(page, scenario.mode);
      if (scenario.init) await scenario.init(page);
      const problems = [];
      for (const viewport of VIEWPORTS) {
        await page.setViewportSize(viewport);
        // A fresh document per viewport: a hash-only goto would keep the last one's dialog open.
        await page.goto('about:blank');
        await page.goto(scenario.path);
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
        await scenario.ready(page);
        if (scenario.open) await scenario.open(page);
        // Let late paints (lazy avatars, furigana, the fox) settle.
        await page.waitForTimeout(300);
        const violations = await scan(page);
        if (process.env.A11Y_REPORT) {
          fs.appendFileSync(process.env.A11Y_REPORT, `${JSON.stringify({ scenario: scenario.name, theme, width: viewport.width, violations })}\n`);
        }
        for (const v of violations) {
          if (v.impact === 'serious' || v.impact === 'critical') {
            problems.push(`${viewport.width}px ${v.id} (${v.impact}): ${v.help}\n    ${v.nodes.map((n) => `${n.target} — ${n.summary}`).join('\n    ')}`);
          }
        }
      }
      expect(problems, problems.join('\n')).toEqual([]);
    });
  }
}
