// js/streak-view.js — the streak as every screen shows it (dashboard, stats, profile, pet),
// from the stored server status (js/streak.js) and this device's activity log, plus the
// refresh that keeps the server status current while the learner studies.

import { activityLog, ACTIVITY_CHANGED_EVENT } from './activity-log.js';
import { activeStreak, dailySeries } from './study-stats.js';
import { learningState } from './learning-state.js';
import { STORAGE_OWNER_KEY } from './account-storage.js';
import { STREAK_UPDATED_EVENT, readStreakStatus, restDayBadge, restDayLabel, restDayText, streakStatMarkup, streakView, studiedThisStreakDay } from './streak.js';

const ownerId = () => {
  try { return globalThis.localStorage?.getItem(STORAGE_OWNER_KEY) || ''; } catch { return ''; }
};

/** Today's view of the streak for this device and account. */
export function currentStreakView(now = new Date()) {
  const log = activityLog.read(now);
  const series = dailySeries(log, learningState.getReviews(), { now, days: 60 });
  const reviews = learningState.getReviews();
  return streakView({
    status: readStreakStatus(),
    ownerId: ownerId(),
    deviceStreak: activeStreak(series, now),
    // The server counts Asia/Tokyo days; the device log counts local ones.
    studiedToday: studiedThisStreakDay({ todayEntry: activityLog.today(now), reviews, now }),
    online: globalThis.navigator?.onLine !== false,
    now,
  });
}

/** Re-render every streak on screen in place (the stat, the stats page, the profile card). */
export function paintStreaks(root = globalThis.document) {
  if (!root?.querySelectorAll) return;
  const view = currentStreakView();
  root.querySelectorAll('[data-streak-stat]').forEach((el) => {
    // Keep keyboard focus on the badge across a repaint.
    const focused = el.contains(globalThis.document?.activeElement);
    el.outerHTML = streakStatMarkup(view);
    if (focused) root.querySelector('[data-streak-stat] [data-streak-rest]')?.focus();
  });
  root.querySelectorAll('[data-streak-value]').forEach((el) => { el.textContent = String(view.value); });
  root.querySelectorAll('[data-streak-note]').forEach((el) => {
    el.textContent = view.note ? `· ${view.note}` : '';
    el.hidden = !view.note;
  });
  root.querySelectorAll('[data-streak-rest-slot]').forEach((el) => { el.innerHTML = restDayBadge(view); });
  root.querySelectorAll('[data-streak-rest-card]').forEach((el) => {
    el.hidden = !view.restDays;
    const label = el.querySelector('[data-streak-rest-label]');
    const text = el.querySelector('[data-streak-rest-text]');
    if (label) label.textContent = restDayLabel(view);
    if (text) text.textContent = restDayText(view);
  });
}

/** The profile's streak card: the count, and the rest days spelled out rather than in a tooltip. */
export function profileStreakMarkup(view = currentStreakView()) {
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  return `<section class="profile-streak" aria-labelledby="profile-streak-title">
      <h2 id="profile-streak-title" class="subheading">Chuỗi học</h2>
      <p class="profile-streak__value"><strong data-streak-value>${view.value}</strong> ngày liên tiếp <small class="streak-note" data-streak-note${view.note ? '' : ' hidden'}>${view.note ? `· ${esc(view.note)}` : ''}</small></p>
      <div class="profile-streak__rest" data-streak-rest-card${view.restDays ? '' : ' hidden'}>
        <p class="profile-streak__label"><span aria-hidden="true">☾</span> <span data-streak-rest-label>${esc(restDayLabel(view))}</span></p>
        <p class="profile-streak__hint" data-streak-rest-text>${esc(restDayText(view))}</p>
      </div>
    </section>`;
}

const REFRESH_DELAY_MS = 10_000;
const MIN_GAP_MS = 120_000;

/**
 * Keep the server status fresh: a refresh shortly after study activity (answers, lessons,
 * minutes), when the connection comes back and when the app becomes visible again, never
 * more than once per MIN_GAP_MS. `refresh(userId)` is sync.js refreshStreakStatus.
 */
export function installStreakRefresh(refresh, { getUserId = ownerId } = {}) {
  if (typeof window === 'undefined') return () => {};
  let timer = 0;
  let last = 0;
  const run = async () => {
    timer = 0;
    const userId = getUserId();
    if (!userId || globalThis.navigator?.onLine === false) return;
    last = Date.now();
    try { await refresh(userId); } catch (error) { console.warn('[streak] refresh failed:', error?.message || error); }
  };
  const schedule = (delay = REFRESH_DELAY_MS) => {
    if (timer) return;
    timer = setTimeout(run, Math.max(delay, last + MIN_GAP_MS - Date.now()));
  };
  // Study here shows at once (as an estimate until the server has it), then the refresh confirms it.
  const onActivity = () => { paintStreaks(); schedule(); };
  const onOnline = () => schedule(1_000);
  const onVisible = () => { if (document.visibilityState === 'visible') schedule(1_000); };
  const onUpdated = () => paintStreaks();
  // The rest-day tooltip: hover and keyboard focus show it (CSS); a tap toggles it, Escape
  // and a tap elsewhere close it.
  const closeTips = (except = null) => document.querySelectorAll('[data-streak-rest][aria-expanded="true"]')
    .forEach((button) => { if (button !== except) button.setAttribute('aria-expanded', 'false'); });
  const onClick = (event) => {
    const badge = event.target.closest?.('[data-streak-rest]');
    closeTips(badge);
    if (badge) badge.setAttribute('aria-expanded', String(badge.getAttribute('aria-expanded') !== 'true'));
  };
  const onKey = (event) => {
    if (event.key !== 'Escape') return;
    closeTips();
    // Hide without moving focus; it shows again once the pointer or focus leaves and returns.
    document.querySelectorAll('.streak-rest').forEach((wrap) => wrap.setAttribute('data-tip-dismissed', ''));
  };
  const onLeave = (event) => {
    const wrap = event.target.closest?.('.streak-rest');
    if (wrap && !wrap.contains(event.relatedTarget)) wrap.removeAttribute('data-tip-dismissed');
  };
  document.addEventListener('click', onClick);
  document.addEventListener('keydown', onKey);
  document.addEventListener('focusout', onLeave);
  document.addEventListener('mouseout', onLeave);
  window.addEventListener(ACTIVITY_CHANGED_EVENT, onActivity);
  window.addEventListener('online', onOnline);
  window.addEventListener('offline', onUpdated);
  document.addEventListener('visibilitychange', onVisible);
  window.addEventListener(STREAK_UPDATED_EVENT, onUpdated);
  return () => {
    clearTimeout(timer);
    window.removeEventListener(ACTIVITY_CHANGED_EVENT, onActivity);
    window.removeEventListener('online', onOnline);
    window.removeEventListener('offline', onUpdated);
    document.removeEventListener('visibilitychange', onVisible);
    window.removeEventListener(STREAK_UPDATED_EVENT, onUpdated);
    document.removeEventListener('click', onClick);
    document.removeEventListener('keydown', onKey);
    document.removeEventListener('focusout', onLeave);
    document.removeEventListener('mouseout', onLeave);
  };
}
