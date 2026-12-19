// js/onboarding.js — the first-run "Bắt đầu trong 1 phút" card on the dashboard.
//
// Three short steps for a learner with nothing recorded yet:
//   1. which JLPT sitting (the exam-date plan in js/feature-panels.js),
//   2. how long a day (the daily goal in js/daily-goal.js, plus the session length),
//   3. where to start — the placement check, or the guided session from week 1.
// It sits inline above "Hôm nay học gì?" instead of blocking the page, and is
// skippable at every step. The finished/skipped mark lives in the account-scoped
// settings, so it follows the account's storage rules like the choices it makes.

import { getSettings, setSettings, getProgressMap } from './store.js';
import { learningState } from './learning-state.js';
import { examHistoryStore } from './exam-history.js';
import { upcomingJlptDates } from './study-plan.js';
import { normalizeGoal } from './daily-goal.js';
import { longDate } from './local-days.js';
import { navigate } from './router.js';
import { isPreview } from './preview-mode.js';
import { saveTargetDate } from './feature-panels.js';

export const DAILY_MINUTE_CHOICES = Object.freeze([
  { minutes: 10, label: '10 phút', hint: 'Nhẹ nhàng · vài câu ôn' },
  { minutes: 20, label: '20 phút', hint: 'Đều đặn · một bài mỗi ngày' },
  { minutes: 30, label: '30 phút', hint: 'Nghiêm túc · bài mới + ôn' },
  { minutes: 45, label: '45 phút', hint: 'Tăng tốc · gần ngày thi' },
]);

/** The dashboard's session lengths are 15/30/60/90; pick the one that holds the daily goal. */
export function sessionMinutesForGoal(minutes) {
  return [15, 30, 60, 90].find((option) => option >= Number(minutes)) || 90;
}

/**
 * Whether to offer the card: not in preview, never finished or skipped, and
 * nothing recorded yet — no lesson done, no answer, no exam, no plan or goal.
 * `synced` is false until this account's data has been pulled on this device once
 * (js/sync.js marks settings.cloudSynced): before that, a returning learner on a new
 * device looks like a new one. Asked for again from Cài đặt, it shows regardless.
 */
export function shouldOfferOnboarding({ preview = false, settings = {}, progress = {}, reviewCount = 0, examCount = 0, synced = true } = {}) {
  if (preview) return false;
  if (settings.onboarding === 'done' || settings.onboarding === 'skipped') return false;
  if (!synced && settings.onboarding !== 'again') return false;
  if (settings.examTargetDate || normalizeGoal(settings.dailyGoal)) return false;
  if (Object.values(progress || {}).some(Boolean)) return false;
  return !(reviewCount > 0 || examCount > 0);
}

export function onboardingEligible() {
  const settings = getSettings();
  return shouldOfferOnboarding({
    preview: isPreview(),
    settings,
    synced: settings.cloudSynced === true,
    progress: getProgressMap(),
    reviewCount: learningState.getStoredReviews().length,
    examCount: examHistoryStore.get().length,
  });
}

/** Show the card again (from Cài đặt). Choices already made stay; the card starts at step 1. */
export function restartOnboarding() {
  setSettings({ onboarding: 'again' });
  state.step = 1;
  state.forced = true;
  navigate('#/');
}

const state = { step: 1, forced: false };

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]));
}

function stepper(step) {
  const names = ['Mục tiêu', 'Mỗi ngày', 'Bắt đầu'];
  return `<ol class="onboarding__steps" aria-label="Các bước">${names.map((name, index) => {
    const number = index + 1;
    const status = number < step ? 'is-done' : number === step ? 'is-current' : '';
    return `<li class="${status}"${number === step ? ' aria-current="step"' : ''}><span aria-hidden="true">${number}</span>${name}</li>`;
  }).join('')}</ol>`;
}

function stepOne(settings) {
  const dates = upcomingJlptDates(new Date(), 2);
  const choices = dates.map((key, index) => `
    <button type="button" class="onboarding__choice${settings.examTargetDate === key ? ' is-selected' : ''}" data-onboarding-date="${key}" aria-pressed="${settings.examTargetDate === key}">
      <strong>Tháng ${Number(key.slice(5, 7))}/${key.slice(0, 4)}</strong>
      <span>${escapeHtml(longDate(key))}${index === 0 ? ' · kỳ gần nhất' : ''}</span>
    </button>`).join('');
  return `
    <h2 class="onboarding__title" id="onboarding-title" tabindex="-1">Bạn định thi JLPT N2 kỳ nào?</h2>
    <p class="onboarding__lede">Ứng dụng chia giáo trình theo số ngày còn lại, để mỗi tuần bạn biết cần học bao nhiêu.</p>
    <div class="onboarding__choices">
      ${choices}
      <button type="button" class="onboarding__choice onboarding__choice--quiet" data-onboarding-date="">
        <strong>Chưa chọn ngày</strong><span>Học theo nhịp của mình, đặt sau cũng được</span>
      </button>
    </div>`;
}

function stepTwo(settings) {
  const goal = normalizeGoal(settings.dailyGoal);
  const current = goal?.unit === 'minutes' ? goal.value : 0;
  return `
    <h2 class="onboarding__title" id="onboarding-title" tabindex="-1">Mỗi ngày bạn dành bao lâu?</h2>
    <p class="onboarding__lede">Một mục tiêu nhỏ mà đều hiệu quả hơn những buổi học dồn. Đổi lúc nào cũng được.</p>
    <div class="onboarding__choices onboarding__choices--grid">
      ${DAILY_MINUTE_CHOICES.map((choice) => `
        <button type="button" class="onboarding__choice${current === choice.minutes ? ' is-selected' : ''}" data-onboarding-minutes="${choice.minutes}" aria-pressed="${current === choice.minutes}">
          <strong>${choice.label}</strong><span>${escapeHtml(choice.hint)}</span>
        </button>`).join('')}
    </div>`;
}

function stepThree(settings) {
  const goal = normalizeGoal(settings.dailyGoal);
  const plan = [
    settings.examTargetDate ? `thi ngày ${escapeHtml(longDate(settings.examTargetDate))}` : '',
    goal ? `${goal.value} ${goal.unit === 'minutes' ? 'phút' : 'câu & bài'} mỗi ngày` : '',
  ].filter(Boolean).join(' · ');
  return `
    <h2 class="onboarding__title" id="onboarding-title" tabindex="-1">Bắt đầu từ đâu?</h2>
    ${plan ? `<p class="onboarding__lede">Kế hoạch của bạn: <strong>${plan}</strong>.</p>` : '<p class="onboarding__lede">Chọn cách bắt đầu phù hợp với bạn.</p>'}
    <div class="onboarding__choices onboarding__choices--start">
      <button type="button" class="onboarding__choice onboarding__choice--primary" data-onboarding-start="placement">
        <strong>Kiểm tra đầu vào</strong>
        <span>12 câu, khoảng 5 phút. Gợi ý tuần bắt đầu cho từng kỹ năng nên bạn không phải học lại phần đã vững.</span>
      </button>
      <button type="button" class="onboarding__choice" data-onboarding-start="session">
        <strong>Học từ tuần 1</strong>
        <span>Vào phiên học đầu tiên ngay: hán tự, từ vựng và ngữ pháp của ngày 1.</span>
      </button>
    </div>`;
}

/** Render the card into `container`, or hide it when it does not apply. */
export function renderOnboarding(container, { onClose } = {}) {
  if (!container) return false;
  if (!state.forced && !onboardingEligible()) {
    container.hidden = true;
    container.innerHTML = '';
    return false;
  }
  if (isPreview()) {
    container.hidden = true;
    return false;
  }
  const settings = getSettings();
  const step = state.step;
  container.hidden = false;
  container.innerHTML = `
    <div class="onboarding__head">
      <p class="eyebrow"><span lang="ja">はじめに</span> · Bắt đầu trong 1 phút</p>
      ${stepper(step)}
    </div>
    <div class="onboarding__body">
      ${step === 1 ? stepOne(settings) : step === 2 ? stepTwo(settings) : stepThree(settings)}
    </div>
    <div class="onboarding__foot">
      ${step > 1 ? '<button type="button" class="back-btn" data-onboarding-back>← Quay lại</button>' : '<span></span>'}
      <button type="button" class="onboarding__skip" data-onboarding-skip>Bỏ qua, tự khám phá</button>
    </div>
    <p class="sr-only" role="status" aria-live="polite" data-onboarding-live></p>`;

  const finish = (mark) => {
    setSettings({ onboarding: mark });
    state.step = 1;
    state.forced = false;
    container.hidden = true;
    container.innerHTML = '';
    onClose?.(mark);
  };
  const go = (next) => {
    // The choices made so far would end eligibility; a card in progress stays until finished.
    state.forced = true;
    state.step = next;
    renderOnboarding(container, { onClose });
    container.querySelector('#onboarding-title')?.focus({ preventScroll: true });
  };

  container.onclick = async (event) => {
    const target = event.target.closest('button');
    if (!target || !container.contains(target)) return;
    if (target.matches('[data-onboarding-skip]')) {
      finish('skipped');
      return;
    }
    if (target.matches('[data-onboarding-back]')) {
      go(Math.max(1, state.step - 1));
      return;
    }
    if (target.dataset.onboardingDate !== undefined) {
      await saveTargetDate(target.dataset.onboardingDate);
      go(2);
      return;
    }
    if (target.dataset.onboardingMinutes) {
      const minutes = Number(target.dataset.onboardingMinutes);
      setSettings({ dailyGoal: { unit: 'minutes', value: minutes }, studyMinutes: sessionMinutesForGoal(minutes) });
      go(3);
      return;
    }
    const start = target.dataset.onboardingStart;
    if (start) {
      finish('done');
      navigate(start === 'placement' ? '#/placement' : '#/session');
    }
  };
  return true;
}
