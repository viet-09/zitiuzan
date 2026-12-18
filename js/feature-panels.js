// js/feature-panels.js — the dashboard band with the exam-date plan and the
// daily goal (ring, goal picker, reminders). js/dashboard.js gives it one
// container; everything here re-renders itself in place.

import { getLessons, getProgressMap, getSettings, setSettings } from './store.js';
import { currentUser } from './supabase.js';
import { pushProfile } from './sync.js';
import { activityLog } from './activity-log.js';
import { buildStudyPlan, recentPace, remainingByCategory, upcomingJlptDates } from './study-plan.js';
import {
  GOAL_OPTIONS, buildReminderIcs, goalProgress, normalizeGoal, normalizeReminder,
} from './daily-goal.js';
import { celebrateIfMet, checkReminder, notificationPermission, GOAL_REACHED_EVENT } from './feature-runtime.js';
import { dayKey, isDayKey, longDate, shortDate } from './local-days.js';
import { requireAccount } from './auth-gate.js';
import { isPreview } from './preview-mode.js';
import { learningState } from './learning-state.js';
import { buildNotebook, notebookStore, summarizeNotebook } from './mistake-notebook.js';

const SKILL_SHORT = Object.freeze({ kanji: 'Hán tự', vocabulary: 'Từ vựng', grammar: 'Ngữ pháp', reading: 'Đọc hiểu', listening: 'Nghe hiểu' });
const STATUS = Object.freeze({
  'on-track': { label: 'Đúng tiến độ', tone: 'ok' },
  'slightly-behind': { label: 'Chậm một chút', tone: 'warn' },
  behind: { label: 'Cần tăng tốc', tone: 'alert' },
  measuring: { label: 'Đang đo nhịp học', tone: 'neutral' },
  crunch: { label: 'Giai đoạn nước rút', tone: 'alert' },
  complete: { label: 'Đã học hết giáo trình', tone: 'ok' },
  past: { label: 'Ngày thi đã qua', tone: 'neutral' },
  'exam-day': { label: 'Hôm nay là ngày thi', tone: 'ok' },
});
const RING_RADIUS = 52;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;

const number1 = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 1 });

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]));
}

/** "1,3 bài/ngày", or per week when it is under one a day. */
export function paceText(perDay) {
  if (!(perDay > 0)) return '0 bài/ngày';
  if (perDay >= 1) return `${number1.format(Math.round(perDay * 10) / 10)} bài/ngày`;
  return `${Math.ceil(perDay * 7 - 1e-9)} bài/tuần`;
}

export function currentPlan(now = new Date()) {
  const settings = getSettings();
  const categories = remainingByCategory(getLessons(), getProgressMap(), settings.startWeeks);
  return buildStudyPlan({ categories, targetDate: settings.examTargetDate, now, recent: recentPace(activityLog.read(now), now) });
}

// --- exam plan card ----------------------------------------------------------

function quickPicks(selected) {
  return upcomingJlptDates(new Date(), 2).map((key) => `
    <button type="button" class="plan-chip" data-plan-date="${key}" aria-pressed="${key === selected}">
      JLPT ${shortDate(key)}/${key.slice(0, 4)}
    </button>`).join('');
}

function dateEditor(plan, open) {
  const fields = `
    <div class="plan-date">
      <label class="plan-date__field">Ngày thi mục tiêu
        <input type="date" data-plan-date-input value="${escapeHtml(plan.targetDate)}">
      </label>
      <div class="plan-date__picks" role="group" aria-label="Chọn nhanh kỳ thi JLPT sắp tới">${quickPicks(plan.targetDate)}</div>
      ${plan.targetDate ? '<button type="button" class="plan-link" data-plan-clear>Xóa ngày thi</button>' : ''}
      <p class="plan-hint">JLPT thi vào Chủ Nhật đầu tiên của tháng 7 và tháng 12.</p>
    </div>`;
  return open ? fields : `<details class="plan-date-details"><summary>Đổi ngày thi</summary>${fields}</details>`;
}

function weeklySplit(plan) {
  const rows = (plan.weekly?.split || []).filter((row) => row.count > 0);
  if (!rows.length) return '';
  return `
    <div class="plan-week">
      <p class="plan-heading">Gợi ý 7 ngày tới · ${plan.weekly.target} bài</p>
      <ul class="plan-week__split">
        ${rows.map((row) => `<li data-cat="${escapeHtml(row.id)}"><span>${escapeHtml(SKILL_SHORT[row.id] || row.name)}</span><strong>${row.count}</strong></li>`).join('')}
      </ul>
    </div>`;
}

function guidance(plan) {
  const recent = plan.recent || {};
  const reserve = plan.reserveDays ? ` (chừa ${plan.reserveDays} ngày cuối để ôn tổng và thi thử)` : '';
  switch (plan.status) {
    case 'unset':
      return 'Đặt ngày thi để biết mỗi tuần cần học bao nhiêu bài và bạn có đang kịp tiến độ không.';
    case 'past':
      return `Kỳ thi ${longDate(plan.targetDate)} đã qua. Chọn kỳ tiếp theo để lập kế hoạch mới.`;
    case 'exam-day':
      return 'Chúc bạn thi thật tốt! Hôm nay chỉ cần xem lại vài lỗi sai quen thuộc và giữ tinh thần thoải mái.';
    case 'complete':
      return `Bạn đã xong ${plan.done}/${plan.total} bài. ${plan.daysLeft} ngày còn lại dành cho ôn lỗi sai và đề thi thử.`;
    case 'crunch':
      return `Còn ${plan.daysLeft} ngày cho ${plan.remaining} bài — không đủ để học kỹ từng bài. Hãy ưu tiên ôn lỗi sai, ngữ pháp và từ vựng, rồi làm đề thi thử để quen nhịp.`;
    case 'measuring':
      return `Cần thêm vài ngày học để đo nhịp của bạn. Để học hết trước ${longDate(plan.finishBy)}${reserve}, mỗi tuần khoảng ${plan.weekly.target} bài là đủ.`;
    case 'on-track':
      return `Nhịp ${paceText(recent.perDay)} trong ${recent.measuredDays} ngày qua sẽ đưa bạn học xong khoảng ${longDate(plan.projectedFinish)} — trước mốc ${shortDate(plan.finishBy)}${reserve}.`;
    default: {
      // Count the gap against the weekly target and the recent pace as shown, so the numbers add up.
      const shownWeek = (recent.perDay || 0) >= 1 ? Math.round(recent.perDay * 7) : Math.ceil((recent.perDay || 0) * 7 - 1e-9);
      const gap = Math.max(1, plan.weekly.target - shownWeek);
      return `${recent.measuredDays} ngày qua bạn học ${paceText(recent.perDay)}, cần khoảng ${paceText(plan.perDay)}. Thêm ${gap} bài mỗi tuần là kịp — chia đều, không cần học dồn.`;
    }
  }
}

function sessionAdvice(plan, settings) {
  if (!['on-track', 'slightly-behind', 'behind', 'measuring', 'crunch'].includes(plan.status)) return '';
  const current = Number(settings.studyMinutes) || 30;
  const suggested = plan.status === 'crunch' ? 90 : plan.suggestedMinutes;
  if (suggested <= current) return `<p class="plan-session">Phiên <strong>${current} phút</strong> mỗi ngày là đủ cho nhịp này.</p>`;
  return `
    <p class="plan-session">Phiên ${current} phút hơi ngắn cho nhịp này.
      <button type="button" class="plan-link" data-plan-minutes="${suggested}">Đổi sang phiên ${suggested} phút</button>
    </p>`;
}

function planActions(plan) {
  if (plan.status === 'complete' || plan.status === 'crunch') {
    return `<div class="plan-actions"><a class="study-btn" href="#/mistakes">Ôn lỗi sai</a><a class="study-btn" href="#/exam">Mở thi thử</a></div>`;
  }
  return '';
}

function renderPlanCard(plan, settings) {
  const status = STATUS[plan.status];
  const hasDate = Boolean(plan.targetDate);
  const showMetrics = !['unset', 'past', 'exam-day'].includes(plan.status);
  const countdown = hasDate && plan.daysLeft >= 0 ? `
    <p class="plan-countdown">
      <span class="plan-countdown__days"${plan.daysLeft === 0 ? ' lang="ja"' : ''}>${plan.daysLeft === 0 ? '今日' : plan.daysLeft}</span>
      <span class="plan-countdown__unit">${plan.daysLeft === 0 ? 'ngày thi' : 'ngày<br>đến kỳ thi'}</span>
    </p>` : '';
  const recentText = plan.recent?.measuredDays
    ? paceText(plan.recent.perDay)
    : 'Chưa có dữ liệu';
  return `
    <article class="exam-plan" data-plan-status="${plan.status}" aria-labelledby="exam-plan-title">
      <div class="exam-plan__top">
        <div>
          <p class="eyebrow"><span lang="ja">試験日</span> · Ngày thi</p>
          <h3 id="exam-plan-title" class="exam-plan__title" tabindex="-1">${hasDate ? escapeHtml(longDate(plan.targetDate)) : 'Bạn thi kỳ nào?'}</h3>
          ${status ? `<p class="plan-status" data-tone="${status.tone}">${status.label}</p>` : ''}
        </div>
        ${countdown}
      </div>
      <p class="plan-guidance">${escapeHtml(guidance(plan))}</p>
      ${showMetrics ? `<dl class="plan-metrics">
        <div><dt>Còn lại</dt><dd>${plan.remaining}<small> / ${plan.total - plan.skipped} bài</small></dd></div>
        <div><dt>Nhịp cần</dt><dd>${plan.status === 'complete' ? '—' : escapeHtml(paceText(plan.perDay))}</dd></div>
        <div><dt>${plan.recent?.measuredDays === 1 ? 'Hôm nay' : `${plan.recent?.measuredDays || 14} ngày qua`}</dt><dd>${escapeHtml(recentText)}</dd></div>
      </dl>` : ''}
      ${plan.skipped && showMetrics ? `<p class="plan-hint">Không tính ${plan.skipped} bài trước tuần bắt đầu do kiểm tra đầu vào gợi ý.</p>` : ''}
      ${showMetrics ? weeklySplit(plan) : ''}
      ${sessionAdvice(plan, settings)}
      ${planActions(plan)}
      ${dateEditor(plan, !hasDate || plan.status === 'past')}
    </article>`;
}

// --- daily goal card -----------------------------------------------------------

function goalRing(progress, animate) {
  const filled = RING_LENGTH * progress.ratio;
  const unit = progress.goal.unit === 'minutes' ? 'phút' : 'câu & bài';
  return `
    <div class="goal-ring${progress.met ? ' is-met' : ''}${animate ? ' is-celebrating' : ''}" role="progressbar"
      aria-label="Mục tiêu hôm nay" aria-valuemin="0" aria-valuemax="${progress.target}" aria-valuenow="${Math.min(progress.value, progress.target)}"
      aria-valuetext="${progress.value} trên ${progress.target} ${unit}${progress.met ? ', đã đạt' : ''}">
      <svg viewBox="0 0 120 120" aria-hidden="true" focusable="false">
        <circle class="goal-ring__track" cx="60" cy="60" r="${RING_RADIUS}" />
        <circle class="goal-ring__value" cx="60" cy="60" r="${RING_RADIUS}" transform="rotate(-90 60 60)"
          stroke-dasharray="${filled.toFixed(2)} ${RING_LENGTH.toFixed(2)}" />
      </svg>
      <div class="goal-ring__label" aria-hidden="true">
        <strong>${progress.value}</strong>
        <span>/ ${progress.target} ${unit}</span>
      </div>
      ${progress.met ? '<span class="goal-stamp goal-ring__stamp" lang="ja" aria-hidden="true">達成</span>' : ''}
    </div>`;
}

function goalPicker(goal) {
  const unit = goal?.unit || 'minutes';
  const options = GOAL_OPTIONS[unit];
  return `
    <fieldset class="goal-picker">
      <legend>Mục tiêu mỗi ngày</legend>
      <div class="goal-picker__units" role="radiogroup" aria-label="Tính mục tiêu theo">
        ${[['minutes', 'Theo phút'], ['items', 'Theo câu & bài']].map(([value, label]) => `
          <label class="goal-unit"><input type="radio" name="goal-unit" value="${value}"${unit === value ? ' checked' : ''} data-goal-unit> <span>${label}</span></label>`).join('')}
      </div>
      <div class="goal-picker__values">
        ${options.map((value) => `
          <label class="plan-chip goal-value"><input type="radio" name="goal-value" value="${value}"${goal?.value === value && goal.unit === unit ? ' checked' : ''} data-goal-value> <span>${value} ${unit === 'minutes' ? 'phút' : 'câu'}</span></label>`).join('')}
      </div>
      <p class="plan-hint">${unit === 'minutes'
        ? 'Tính thời gian bạn thật sự học trong bài, ôn tập, thi thử và luyện với gia sư.'
        : 'Mỗi câu trả lời, thẻ ghi nhớ hay bài học hoàn thành tính là một.'}</p>
    </fieldset>`;
}

function reminderBlock(settings) {
  const reminder = normalizeReminder(settings.studyReminder);
  const permission = notificationPermission();
  let notify;
  if (permission === 'unsupported') {
    notify = '<p class="plan-hint">Trình duyệt này không hiện được thông báo — tệp lịch ở trên là cách nhắc chắc chắn nhất.</p>';
  } else if (permission === 'denied') {
    notify = '<p class="plan-hint">Trình duyệt đang chặn thông báo của trang này. Bạn có thể cho phép lại trong phần cài đặt trang web.</p>';
  } else if (permission === 'granted' && reminder.notify) {
    notify = `<p class="plan-hint">Đang bật: khi ứng dụng đang mở mà sau ${reminder.time} bạn chưa đạt mục tiêu, sẽ có một thông báo nhẹ.</p>
      <button type="button" class="plan-link" data-reminder-notify="off">Tắt nhắc trong ứng dụng</button>`;
  } else {
    notify = `<button type="button" class="study-btn" data-reminder-notify="on">Bật nhắc trong ứng dụng</button>
      <p class="plan-hint">Chỉ khi ứng dụng đang mở: sau ${reminder.time} mà chưa đạt mục tiêu, bạn sẽ nhận một thông báo.</p>`;
  }
  return `
    <details class="goal-reminder"${settings.studyReminder ? ' open' : ''}>
      <summary>Nhắc học mỗi ngày</summary>
      <div class="goal-reminder__body">
        <label class="plan-date__field">Giờ nhắc
          <input type="time" data-reminder-time value="${reminder.time}" step="300">
        </label>
        <button type="button" class="complete-modal-btn" data-reminder-ics>Thêm nhắc học vào lịch</button>
        <p class="plan-hint">Tải tệp <span lang="en">.ics</span> lặp lại mỗi ngày lúc ${reminder.time} theo giờ trên thiết bị, có báo thức${settings.examTargetDate && settings.examTargetDate > dayKey() ? ` và tự dừng sau ngày thi ${shortDate(settings.examTargetDate)}` : ''}. Mở tệp để thêm vào Lịch Google, Apple hoặc Outlook.</p>
        <div class="goal-reminder__notify" aria-live="polite">${notify}</div>
      </div>
    </details>`;
}

function renderGoalCard(settings, animate, pickerOpen) {
  const goal = normalizeGoal(settings.dailyGoal);
  const today = activityLog.today();
  const progress = goalProgress(goal, today);
  const summary = `
    <dl class="goal-today" aria-label="Hôm nay đã học">
      <div><dt>Phút học</dt><dd>${progress.minutes}</dd></div>
      <div><dt>Câu trả lời</dt><dd>${today.a}</dd></div>
      <div><dt>Bài xong</dt><dd>${today.l.length}</dd></div>
    </dl>`;
  return `
    <article class="goal-card" aria-labelledby="goal-card-title">
      <p class="eyebrow"><span lang="ja">今日の目標</span> · Mục tiêu hôm nay</p>
      <h3 id="goal-card-title" class="goal-card__title">${goal ? (progress.met ? 'Đã đạt mục tiêu' : 'Hôm nay của bạn') : 'Chọn nhịp học mỗi ngày'}</h3>
      ${goal ? `<div class="goal-card__ring">${goalRing(progress, animate)}${summary}</div>` : '<p class="plan-guidance">Một mục tiêu nhỏ, đều đặn mỗi ngày hiệu quả hơn những buổi học dồn.</p>'}
      ${goal ? `<details class="goal-change"${pickerOpen ? ' open' : ''}><summary>Đổi mục tiêu</summary>${goalPicker(goal)}</details>` : goalPicker(null)}
      ${reminderBlock(settings)}
      <p class="sr-only" aria-live="polite" data-goal-live></p>
    </article>`;
}

// --- band ------------------------------------------------------------------------

function downloadIcs(settings) {
  const reminder = normalizeReminder(settings.studyReminder);
  const goal = normalizeGoal(settings.dailyGoal);
  const target = isDayKey(settings.examTargetDate) && settings.examTargetDate > dayKey() ? settings.examTargetDate : '';
  const ics = buildReminderIcs({
    time: reminder.time,
    durationMinutes: goal?.unit === 'minutes' ? goal.value : 20,
    untilDay: target,
    url: `${location.origin}${location.pathname}#/session`,
  });
  const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = 'nhac-hoc-n2.ics';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

export async function saveTargetDate(value) {
  setSettings({ examTargetDate: value });
  try {
    const user = await currentUser();
    if (user?.id) await pushProfile(user.id, { examTargetDate: value });
  } catch (error) {
    // The local choice stays usable offline; the profile sync carries it later.
    console.warn('[plan] target date sync deferred:', error?.message || error);
  }
}

/** The way into Sổ lỗi sai, with how many items are still being fixed ('' while there are none). */
function notebookLink() {
  if (isPreview()) return '';
  const { active } = summarizeNotebook(buildNotebook(learningState.getReviews(), notebookStore.read()));
  if (!active) return '';
  return `<a class="study-btn" href="#/mistakes" aria-label="Sổ lỗi sai: ${active} câu đang sửa">Sổ lỗi sai <span class="plan-band__count" aria-hidden="true">${active}</span></a>`;
}

/** Render the plan + goal band into `container` (re-renders itself on every change). */
let activeBand = null;
let goalListener = false;

export function renderPlanBand(container, { animate = false, announce = '', focus = '', pickerOpen = false } = {}) {
  if (!container) return;
  activeBand = container;
  if (!goalListener) {
    goalListener = true;
    // Reached while the band is on screen (e.g. a lowered goal): replay the ring with its stamp.
    window.addEventListener(GOAL_REACHED_EVENT, () => {
      if (activeBand?.isConnected) renderPlanBand(activeBand, { animate: true });
    });
    // The session length picked in "Hôm nay học gì?" changes the plan's session advice.
    document.addEventListener('change', (event) => {
      if (event.target.matches?.('[data-study-minutes]') && activeBand?.isConnected) queueMicrotask(() => renderPlanBand(activeBand));
    });
  }
  const settings = getSettings();
  const plan = currentPlan();
  container.innerHTML = `
    <header class="plan-band__head">
      <div>
        <p class="eyebrow"><span lang="ja">計画と目標</span> · Kế hoạch</p>
        <h2 id="plan-band-title">Đường tới ngày thi</h2>
      </div>
      <div class="plan-band__links">
        ${notebookLink()}
        <a class="study-btn plan-band__stats" href="#/stats">Thống kê học tập <span aria-hidden="true">→</span></a>
      </div>
    </header>
    <div class="plan-band__grid">
      ${renderPlanCard(plan, settings)}
      ${renderGoalCard(settings, animate, pickerOpen)}
    </div>`;
  // A live region only speaks a change made after it is in the page.
  if (announce) setTimeout(() => { const live = container.querySelector('[data-goal-live]'); if (live) live.textContent = announce; }, 60);
  if (focus) container.querySelector(focus)?.focus();

  const rerender = (options) => renderPlanBand(container, options);
  // In preview the plan and the goal are shown but not set: they belong to an account.
  const ACCOUNT_CONTROLS = '[data-plan-date], [data-plan-clear], [data-plan-minutes], [data-reminder-ics], [data-reminder-notify]';
  container.onclick = async (event) => {
    const control = event.target.closest(ACCOUNT_CONTROLS);
    if (control && !requireAccount(control.closest('.goal-card') ? 'đặt mục tiêu mỗi ngày' : 'lập kế hoạch tới ngày thi')) return;
    const pick = event.target.closest('[data-plan-date]');
    if (pick) {
      await saveTargetDate(pick.dataset.planDate);
      rerender({ focus: `[data-plan-date="${pick.dataset.planDate}"]` });
      return;
    }
    if (event.target.closest('[data-plan-clear]')) {
      await saveTargetDate('');
      rerender({ focus: '[data-plan-date-input]' });
      return;
    }
    const minutes = event.target.closest('[data-plan-minutes]')?.dataset.planMinutes;
    if (minutes) {
      // Go through the session-length picker so the "today" plan above re-renders with it.
      const select = document.querySelector('[data-study-minutes]');
      if (select) {
        select.value = minutes;
        select.dispatchEvent(new Event('change', { bubbles: true }));
      } else {
        setSettings({ studyMinutes: Number(minutes) });
      }
      // After the re-render the change listener queued, so focus lands on the new card.
      queueMicrotask(() => rerender({ focus: '#exam-plan-title', announce: `Đã đổi sang phiên ${minutes} phút.` }));
      return;
    }
    if (event.target.closest('[data-reminder-ics]')) {
      if (!settings.studyReminder) setSettings({ studyReminder: normalizeReminder(null) });
      downloadIcs(getSettings());
      container.querySelector('[data-goal-live]').textContent = 'Đã tải tệp nhắc học. Mở tệp để thêm vào lịch.';
      return;
    }
    const notify = event.target.closest('[data-reminder-notify]')?.dataset.reminderNotify;
    if (notify === 'on') {
      // Asked only here, from the learner's own click.
      let permission = notificationPermission();
      if (permission === 'default') {
        try { permission = await Notification.requestPermission(); } catch { permission = notificationPermission(); }
      }
      setSettings({ studyReminder: { ...normalizeReminder(getSettings().studyReminder), notify: permission === 'granted' } });
      rerender({ focus: '[data-reminder-notify], [data-reminder-time]', announce: permission === 'granted' ? 'Đã bật nhắc trong ứng dụng.' : 'Thông báo chưa được cho phép.' });
      if (permission === 'granted') checkReminder();
      return;
    }
    if (notify === 'off') {
      setSettings({ studyReminder: { ...normalizeReminder(getSettings().studyReminder), notify: false } });
      rerender({ focus: '[data-reminder-notify]', announce: 'Đã tắt nhắc trong ứng dụng.' });
    }
  };
  container.onchange = async (event) => {
    const target = event.target;
    if (target.matches('[data-plan-date-input], [data-goal-unit], [data-goal-value], [data-reminder-time]')
        && !requireAccount(target.closest('.goal-card') ? 'đặt mục tiêu mỗi ngày' : 'lập kế hoạch tới ngày thi')) {
      rerender({});
      return;
    }
    if (target.matches('[data-plan-date-input]')) {
      const value = isDayKey(target.value) ? target.value : '';
      await saveTargetDate(value);
      rerender({ focus: '[data-plan-date-input]' });
      return;
    }
    if (target.matches('[data-goal-unit]')) {
      // Switching unit re-renders the value chips for that unit; the goal is saved on the value pick.
      const current = normalizeGoal(getSettings().dailyGoal);
      const unit = target.value;
      const value = current?.unit === unit ? current.value : GOAL_OPTIONS[unit][1];
      setSettings({ dailyGoal: { unit, value } });
      const celebrated = celebrateIfMet();
      rerender({ animate: celebrated, pickerOpen: true, focus: `[data-goal-unit][value="${unit}"]`, announce: `Mục tiêu: ${value} ${unit === 'minutes' ? 'phút' : 'câu & bài'} mỗi ngày.` });
      return;
    }
    if (target.matches('[data-goal-value]')) {
      const unit = container.querySelector('[data-goal-unit]:checked')?.value || 'minutes';
      setSettings({ dailyGoal: { unit, value: Number(target.value) } });
      const celebrated = celebrateIfMet();
      rerender({ animate: celebrated, pickerOpen: true, focus: `[data-goal-value][value="${target.value}"]`, announce: `Mục tiêu: ${target.value} ${unit === 'minutes' ? 'phút' : 'câu & bài'} mỗi ngày.` });
      return;
    }
    if (target.matches('[data-reminder-time]') && /^\d{2}:\d{2}$/.test(target.value)) {
      setSettings({ studyReminder: { ...normalizeReminder(getSettings().studyReminder), time: target.value } });
      rerender({ focus: '[data-reminder-time]' });
    }
  };
}
