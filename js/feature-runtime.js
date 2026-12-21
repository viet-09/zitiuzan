// js/feature-runtime.js — the always-on side of the plan/stats/goal features,
// started once from js/app.js:
//   · counts visible study time on study routes into the activity log,
//   · records every answered question from the review event,
//   · shows a quiet celebration the first time today's goal is reached,
//   · fires the opt-in in-app reminder notification.
// Lesson completions are recorded where they happen (js/completion.js).

import { getSettings } from './store.js';
import { REVIEW_RECORDED_EVENT } from './learning-state.js';
import { ROUTE_CHANGED_EVENT } from './router.js';
import { activityLog, ACTIVITY_CHANGED_EVENT } from './activity-log.js';
import { goalLabel, goalProgress, normalizeReminder, shouldRemind } from './daily-goal.js';
import { dayKey } from './local-days.js';
import { onBeforeAccountClear } from './account-storage.js';
import { diagnosticsStore } from './learning-diagnostics.js';
import { confusableEvidence, loadConfusablePairs, matchConfusablePair } from './confusable-pairs.js';

export const GOAL_REACHED_EVENT = 'n2:goal-reached';
/** Routes where time on the page is study time. */
export const STUDY_ROUTES = Object.freeze(['lesson', 'review', 'session', 'placement', 'exam', 'voice', 'tutor']);
const TICK_MS = 15_000;
/** No key, tap or scroll for this long and the page is not being studied (audio playing aside). */
const IDLE_MS = 8 * 60_000;
const REMINDER_CHECK_MS = 60_000;

let installed = false;
let lastTick = 0;
let lastInput = Date.now();
// The interval since the last tick is judged by the page as it was at that tick:
// a route change or a hidden tab only takes effect from the moment it happened.
let tickRoute = 'dashboard';
let tickVisible = false;
let checkingGoal = false;

const currentRoute = () => document.documentElement.dataset.route || 'dashboard';

function mediaPlaying() {
  return [...document.querySelectorAll('audio, video')].some((media) => !media.paused && !media.ended);
}

/** Credit the time since the last tick, if it was spent studying. */
function tick() {
  const now = Date.now();
  const elapsed = lastTick ? (now - lastTick) / 1000 : 0;
  const studying = tickVisible && STUDY_ROUTES.includes(tickRoute) && (now - lastInput < IDLE_MS || mediaPlaying());
  lastTick = now;
  tickRoute = currentRoute();
  tickVisible = document.visibilityState === 'visible';
  if (elapsed > 0 && studying) activityLog.addSeconds(elapsed);
}

export function todayGoalProgress() {
  return goalProgress(getSettings().dailyGoal, activityLog.today());
}

/**
 * Celebrate once per day when today's goal is met. Returns true when this call
 * celebrated (the dashboard ring uses it to play its stamp).
 */
export function celebrateIfMet() {
  if (checkingGoal) return false;
  checkingGoal = true;
  try {
    const progress = todayGoalProgress();
    const today = dayKey();
    if (!progress.met || activityLog.getMeta('celebrated') === today) return false;
    activityLog.setMeta('celebrated', today);
    showGoalToast(progress);
    window.dispatchEvent(new CustomEvent(GOAL_REACHED_EVENT, { detail: { progress } }));
    return true;
  } finally {
    checkingGoal = false;
  }
}

function showGoalToast(progress) {
  document.querySelector('.goal-toast')?.remove();
  const toast = document.createElement('div');
  toast.className = 'goal-toast';
  toast.setAttribute('role', 'status');
  toast.innerHTML = `
    <span class="goal-stamp" lang="ja" aria-hidden="true">達成</span>
    <div class="goal-toast__text">
      <strong>Đã đạt mục tiêu hôm nay</strong>
      <span>${goalLabel(progress)} · Học thêm hay nghỉ đều ổn.</span>
    </div>
    <button type="button" class="goal-toast__close" aria-label="Đóng thông báo">×</button>`;
  const close = () => toast.remove();
  toast.querySelector('button').addEventListener('click', close);
  document.body.append(toast);
  setTimeout(close, 7000);
}

// --- reminder ---

export function notificationPermission() {
  return typeof Notification === 'function' ? Notification.permission : 'unsupported';
}

async function showReminderNotification(progress) {
  const title = 'Đến giờ học N2 rồi';
  const body = progress.goal
    ? `Hôm nay: ${goalLabel(progress)}. Một phiên ngắn là đủ giữ nhịp.`
    : 'Một phiên ngắn hôm nay là đủ giữ nhịp ôn thi.';
  const options = { body, tag: 'n2-daily-reminder', icon: './icons/app-icon-192.png', lang: 'vi' };
  try {
    // A service worker notification works in installed PWAs (iOS has no page-level Notification).
    const registration = await navigator.serviceWorker?.getRegistration?.();
    if (registration?.showNotification) {
      await registration.showNotification(title, options);
      return;
    }
  } catch { /* fall back to a page notification */ }
  try {
    const notification = new Notification(title, options);
    notification.onclick = () => { window.focus(); location.hash = '#/session'; notification.close(); };
  } catch (error) {
    console.warn('[reminder] notification failed:', error?.message || error);
  }
}

export function checkReminder(now = new Date()) {
  const settings = getSettings();
  const today = activityLog.today(now);
  const progress = goalProgress(settings.dailyGoal, today);
  const remind = shouldRemind({
    now,
    reminder: normalizeReminder(settings.studyReminder),
    permission: notificationPermission(),
    progress,
    studiedToday: today.s >= 60 || today.a > 0 || today.l.length > 0,
    lastNotifiedDay: activityLog.getMeta('notified'),
  });
  if (!remind) return false;
  activityLog.setMeta('notified', dayKey(now));
  void showReminderNotification(progress);
  return true;
}

export function installStudyFeatures() {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  const markInput = () => { lastInput = Date.now(); };
  for (const type of ['pointerdown', 'keydown', 'scroll', 'touchstart', 'wheel']) {
    window.addEventListener(type, markInput, { passive: true, capture: true });
  }
  window.addEventListener(REVIEW_RECORDED_EVENT, (event) => {
    const review = event.detail?.review;
    if (review) {
      activityLog.recordAnswer({ categoryId: review.categoryId, correct: review.lastResult === 'correct' });
      // v67: aggregate-only local measurement (true retention, repeat errors).
      diagnosticsStore.recordAnswer({ previous: event.detail?.previous || null, review });
      // v71: a wrong answer that is the other side of a curated pair counts, locally.
      if (review.lastResult !== 'correct') loadConfusablePairs().then((pairs) => {
        const hit = matchConfusablePair(pairs, review);
        if (hit) confusableEvidence.record(hit.pair.id);
      });
    }
  });
  window.addEventListener(ACTIVITY_CHANGED_EVENT, () => { celebrateIfMet(); });
  window.addEventListener(ROUTE_CHANGED_EVENT, () => { tick(); markInput(); });
  document.addEventListener('visibilitychange', () => {
    tick();
    if (document.visibilityState === 'visible') checkReminder();
  });
  window.addEventListener('pagehide', tick);
  // A session that ends on its own clears the account's data: the seconds since the last
  // tick are credited first, so js/study-state-sync.js keeps them with the unsent days.
  onBeforeAccountClear(tick, { order: -1 });
  tick();
  setInterval(tick, TICK_MS);
  setInterval(() => checkReminder(), REMINDER_CHECK_MS);
  setTimeout(() => checkReminder(), 5_000);
}
