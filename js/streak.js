// js/streak.js — one streak for the whole app.
//
// Signed in, the streak is the server's (get_streak_status, Asia/Tokyo days, rest days
// included); js/sync.js refreshes it and stores it here. While the latest server answer is
// not today's, or today's study has not reached the server yet, the app shows an estimate
// built from that answer and this device's activity, and says so. In preview (no account)
// there is no server streak: the count comes from this device's activity log.
//
// Rest days ("ngày nghỉ"): meeting the daily goal 7 days in a row earns one, at most 2 are
// held, and one is used by itself for a missed day. The server decides all of it; this
// module only shows it, without pressure: no countdowns, no warnings about losing anything.

import { addDays, dayKey, diffDays, isDayKey, shortDate } from './local-days.js';

export const STREAK_STATUS_KEY = 'n2_streak_status_v1';
export const STREAK_UPDATED_EVENT = 'n2:streak-updated';
export const FREEZE_TARGET = 7;
export const FREEZE_MAX = 2;

const TOKYO = (() => {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit' });
  } catch {
    return null;
  }
})();

/** YYYY-MM-DD in Asia/Tokyo, the server's streak day. */
export function tokyoDay(now = new Date()) {
  const date = now instanceof Date ? now : new Date(now);
  if (!TOKYO) return dayKey(date);
  const parts = Object.fromEntries(TOKYO.formatToParts(date).map((part) => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

/**
 * Did this device record study in the current streak day (Asia/Tokyo)? The device's
 * activity log is kept by local day, which for a learner west of Tokyo (Việt Nam: the Tokyo
 * day starts at 22:00) is a different day for part of every evening: then only answers
 * timed after Tokyo midnight count. `todayEntry` is the log's entry for the local day.
 */
export function studiedThisStreakDay({ todayEntry = null, reviews = [], now = new Date() } = {}) {
  const at = now instanceof Date ? now : new Date(now);
  const day = tokyoDay(at);
  const tokyoStart = Date.parse(`${day}T00:00:00+09:00`);
  const answeredSince = (Array.isArray(reviews) ? reviews : []).some((review) => Date.parse(review?.lastReviewedAt) >= tokyoStart);
  if (answeredSince) return true;
  const entry = todayEntry || {};
  const logActive = Number(entry.a) > 0 || (Array.isArray(entry.l) && entry.l.length > 0) || Number(entry.s) >= 60;
  // The local day lies inside the Tokyo day only when they share a date and the local
  // midnight is not before Tokyo's (devices east of Tokyo start their day earlier).
  const localStart = new Date(at.getTime()).setHours(0, 0, 0, 0);
  return logActive && dayKey(at) === day && localStart >= tokyoStart;
}

const int = (value, max = 100_000) => {
  const number = Math.floor(Number(value));
  return Number.isFinite(number) ? Math.min(max, Math.max(0, number)) : 0;
};
const day = (value) => (isDayKey(value) ? value : '');

/** A get_streak_status row (or the older profile columns) as the stored status. */
export function statusFromServer(row, { userId = '', fetchedAt = new Date(), legacy = false } = {}) {
  const source = row && typeof row === 'object' ? row : {};
  const today = day(source.today) || tokyoDay(fetchedAt);
  const lastStudyDate = day(source.last_study_date);
  const coveredThrough = day(source.covered_through) || lastStudyDate;
  // The older database keeps a stale count after a missed day; the app always showed it as 0.
  const alive = coveredThrough && coveredThrough >= addDays(today, -1);
  return {
    userId: String(userId || ''),
    streak: legacy && !alive ? 0 : int(source.streak),
    lastStudyDate,
    coveredThrough,
    freezes: legacy ? 0 : Math.min(FREEZE_MAX, int(source.freezes)),
    freezeProgress: legacy ? 0 : Math.min(FREEZE_TARGET - 1, int(source.freeze_progress)),
    freezeUsedOn: legacy ? '' : day(source.freeze_used_on),
    today,
    studiedToday: legacy ? lastStudyDate === today : source.studied_today === true,
    goalMetToday: source.goal_met_today === true,
    goalUnit: ['minutes', 'items'].includes(source.daily_goal_unit) ? source.daily_goal_unit : '',
    goalValue: int(source.daily_goal_value, 600),
    restDays: !legacy,
    fetchedAt: new Date(fetchedAt).toISOString(),
  };
}

export function readStreakStatus(storage = globalThis.localStorage) {
  try {
    const value = JSON.parse(storage?.getItem(STREAK_STATUS_KEY) || 'null');
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

export function writeStreakStatus(status, storage = globalThis.localStorage) {
  try { storage?.setItem(STREAK_STATUS_KEY, JSON.stringify(status)); } catch { /* storage full or blocked */ }
  if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
    window.dispatchEvent(new CustomEvent(STREAK_UPDATED_EVENT, { detail: { status } }));
  }
  return status;
}

/**
 * What to show. Inputs:
 *   status        the stored server status (or null)
 *   ownerId       the signed-in account on this device ('' in preview / signed out)
 *   deviceStreak  the device's own count (consecutive active days in the activity log)
 *   studiedToday  this device recorded study today
 *   online        navigator.onLine
 * Returns { value, source: 'server'|'estimate'|'device', freezes, freezeProgress,
 *   freezeUsedOn, restDays, note }.
 */
export function streakView({ status = null, ownerId = '', deviceStreak = 0, studiedToday = false, online = true, now = new Date() } = {}) {
  const today = tokyoDay(now);
  const yesterday = addDays(today, -1);
  if (!ownerId) {
    return { value: int(deviceStreak), source: 'device', freezes: 0, freezeProgress: 0, freezeUsedOn: '', restDays: false, note: 'trên thiết bị này' };
  }
  const mine = status && status.userId === ownerId ? status : null;
  if (!mine) {
    return { value: int(deviceStreak), source: 'estimate', freezes: 0, freezeProgress: 0, freezeUsedOn: '', restDays: false, note: 'ước tính, chưa đồng bộ' };
  }
  const extra = { freezes: int(mine.freezes), freezeProgress: int(mine.freezeProgress), freezeUsedOn: day(mine.freezeUsedOn), restDays: mine.restDays === true, hasGoal: Boolean(mine.goalUnit) };
  const studiedNotSent = studiedToday && !mine.studiedToday;
  if (mine.today === today) {
    if (!studiedNotSent) return { value: int(mine.streak), source: 'server', ...extra, note: '' };
    // Studied today on this device, and the server has not seen it yet.
    const next = mine.coveredThrough === yesterday && mine.streak > 0 ? int(mine.streak) + 1 : Math.max(1, int(mine.streak));
    return { value: next, source: 'estimate', ...extra, note: online ? 'đang đồng bộ' : 'ước tính, chưa đồng bộ' };
  }
  // The last answer is from an earlier day: assume no study since then, except today here.
  const covered = day(mine.coveredThrough);
  const missed = covered ? Math.max(0, diffDays(covered, yesterday)) : Infinity;
  const kept = mine.streak > 0 && missed <= int(mine.freezes);
  const base = kept ? int(mine.streak) : 0;
  const value = studiedToday ? (kept ? base + 1 : 1) : base;
  return { value, source: 'estimate', ...extra, freezes: kept ? int(mine.freezes) - Math.min(missed, int(mine.freezes)) : int(mine.freezes), note: 'ước tính, chưa đồng bộ' };
}

/** The explanation behind the rest-day badge, in plain words. */
export function restDayText(view, { now = new Date(), hasGoal = view.hasGoal !== false } = {}) {
  const lines = ['Ngày nghỉ giữ nguyên chuỗi học khi bạn lỡ một ngày, và được dùng tự động.'];
  lines.push(hasGoal
    ? `Cứ ${FREEZE_TARGET} ngày liền đạt mục tiêu hằng ngày, bạn có thêm 1 ngày nghỉ (giữ tối đa ${FREEZE_MAX}).`
    : `Cứ ${FREEZE_TARGET} ngày liền có học, bạn có thêm 1 ngày nghỉ (giữ tối đa ${FREEZE_MAX}).`);
  if (view.freezes >= FREEZE_MAX) lines.push(`Bạn đang giữ đủ ${FREEZE_MAX} ngày nghỉ.`);
  else lines.push(`Hiện đã được ${view.freezeProgress}/${FREEZE_TARGET} ngày liền.`);
  const used = view.freezeUsedOn;
  if (used && diffDays(used, tokyoDay(now)) <= 7) lines.push(`Ngày ${shortDate(used)} đã dùng 1 ngày nghỉ, chuỗi học vẫn được giữ.`);
  return lines.join(' ');
}

const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (ch) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[ch]));

/** "1 ngày nghỉ" when one is held, else the progress toward the next. */
export function restDayLabel(view) {
  return view.freezes > 0 ? `${view.freezes} ngày nghỉ` : `Ngày nghỉ ${view.freezeProgress}/${FREEZE_TARGET}`;
}

let tipSequence = 0;

/** The badge with its tooltip: shown on hover and on keyboard focus, read with the badge. */
export function restDayBadge(view, options = {}) {
  if (!view.restDays) return '';
  const id = `streak-rest-tip-${(tipSequence += 1)}`;
  return `<span class="streak-rest">
      <button type="button" class="streak-rest__badge" aria-describedby="${id}" aria-expanded="false" data-streak-rest><span class="streak-rest__icon" aria-hidden="true">☾</span>${escapeHtml(restDayLabel(view))}</button>
      <span class="streak-rest__tip" role="tooltip" id="${id}">${escapeHtml(restDayText(view, options))}</span>
    </span>`;
}

/** The dashboard's "Chuỗi học" stat. */
export function streakStatMarkup(view, options = {}) {
  return `<div class="stat-item stat-streak" data-streak-stat data-streak-source="${view.source}">
      <div class="stat-value">${view.value} ngày</div>
      <div class="stat-label">Chuỗi học${view.note ? ` <span class="streak-note">· ${escapeHtml(view.note)}</span>` : ''}</div>
      ${restDayBadge(view, options)}
    </div>`;
}
