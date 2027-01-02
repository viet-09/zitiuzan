
import { addDays, dayKey, diffDays, isDayKey, shortDate } from './local-days.js';
import { escapeHtml } from './html.js';

export const STREAK_STATUS_KEY = 'n2_streak_status_v1';
export const STREAK_UPDATED_EVENT = 'n2:streak-updated';
export const FREEZE_TARGET = 7;
export const FREEZE_MAX = 2;

// The server counts the streak in the account's time zone (v114): the one its device sent, and
// until then, or before the v114 migration, this one.
const TOKYO = 'Asia/Tokyo';
const LONGEST_DAY_MS = 25 * 3_600_000; // the day a daylight-saving clock goes back

/** This device's zone as the browser names it, e.g. Asia/Saigon; '' where it has no name. */
export function deviceZone() {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch { return ''; }
}

const zoneFormats = new Map();
/** What a clock in `timeZone` shows; null for a zone the browser does not know. */
function zoneClock(now, timeZone) {
  if (!zoneFormats.has(timeZone)) {
    let format = null;
    try {
      format = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    } catch { /* unknown zone */ }
    zoneFormats.set(timeZone, format);
  }
  const parts = zoneFormats.get(timeZone)?.formatToParts(now);
  return parts ? Object.fromEntries(parts.map((part) => [part.type, part.value])) : null;
}

/** YYYY-MM-DD of `now` in the streak's time zone. */
export function streakDay(now = new Date(), timeZone = TOKYO) {
  const date = now instanceof Date ? now : new Date(now);
  const clock = zoneClock(date, timeZone);
  return clock ? `${clock.year}-${clock.month}-${clock.day}` : dayKey(date);
}

export const tokyoDay = (now) => streakDay(now);

/**
 * Did this device record study in the current streak day? The device's activity log is kept by
 * local day. Where the streak counts in another zone, a local day can hold parts of two streak
 * days: then only answers timed inside this one count. `todayEntry` is the log's entry for the
 * local day.
 */
export function studiedThisStreakDay({ todayEntry = null, reviews = [], now = new Date(), timeZone } = {}) {
  const at = now instanceof Date ? now : new Date(now);
  const today = streakDay(at, timeZone);
  const answered = (Array.isArray(reviews) ? reviews : []).some((review) => {
    const time = Date.parse(review?.lastReviewedAt);
    return time > at.getTime() - LONGEST_DAY_MS && streakDay(time, timeZone) === today;
  });
  if (answered) return true;
  const entry = todayEntry || {};
  const logActive = Number(entry.a) > 0 || (Array.isArray(entry.l) && entry.l.length > 0) || Number(entry.s) >= 60;
  return logActive && streakDay(new Date(at.getTime()).setHours(0, 0, 0, 0), timeZone) === today;
}

const int = (value, max = 100_000) => {
  const number = Math.floor(Number(value));
  return Number.isFinite(number) ? Math.min(max, Math.max(0, number)) : 0;
};
const day = (value) => (isDayKey(value) ? value : '');

/** A get_streak_status_in_zone row (or an older database's answer) as the stored status. */
export function statusFromServer(row, { userId = '', fetchedAt = new Date(), legacy = false } = {}) {
  const source = row && typeof row === 'object' ? row : {};
  const timeZone = String(source.time_zone || TOKYO);
  const today = day(source.today) || streakDay(fetchedAt, timeZone);
  const lastStudyDate = day(source.last_study_date);
  const coveredThrough = day(source.covered_through) || lastStudyDate;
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
    timeZone,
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
 *   freezeUsedOn, restDays, note }, with the account's timeZone once its status is known.
 */
export function streakView({ status = null, ownerId = '', deviceStreak = 0, studiedToday = false, online = true, now = new Date() } = {}) {
  if (!ownerId) {
    return { value: int(deviceStreak), source: 'device', freezes: 0, freezeProgress: 0, freezeUsedOn: '', restDays: false, note: 'trên thiết bị này' };
  }
  const mine = status && status.userId === ownerId ? status : null;
  if (!mine) {
    return { value: int(deviceStreak), source: 'estimate', freezes: 0, freezeProgress: 0, freezeUsedOn: '', restDays: false, note: 'ước tính, chưa đồng bộ' };
  }
  const today = streakDay(now, mine.timeZone);
  const yesterday = addDays(today, -1);
  const extra = { freezes: int(mine.freezes), freezeProgress: int(mine.freezeProgress), freezeUsedOn: day(mine.freezeUsedOn), restDays: mine.restDays === true, hasGoal: Boolean(mine.goalUnit), timeZone: mine.timeZone };
  const studiedNotSent = studiedToday && !mine.studiedToday;
  if (mine.today === today) {
    if (!studiedNotSent) return { value: int(mine.streak), source: 'server', ...extra, note: '' };
    const next = mine.coveredThrough === yesterday && mine.streak > 0 ? int(mine.streak) + 1 : Math.max(1, int(mine.streak));
    return { value: next, source: 'estimate', ...extra, note: online ? 'đang đồng bộ' : 'ước tính, chưa đồng bộ' };
  }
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
  if (used && diffDays(used, streakDay(now, view.timeZone)) <= 7) lines.push(`Ngày ${shortDate(used)} đã dùng 1 ngày nghỉ, chuỗi học vẫn được giữ.`);
  return lines.join(' ');
}


/** "1 ngày nghỉ" when one is held, else the progress toward the next. */
export function restDayLabel(view) {
  return view.freezes > 0 ? `${view.freezes} ngày nghỉ` : `Ngày nghỉ ${view.freezeProgress}/${FREEZE_TARGET}`;
}

/** When the account's streak day begins on this device's clock; '' where that is midnight, and for a streak of the device's own. */
export function streakBoundaryText(view, { now = new Date(), timeZone = deviceZone() } = {}) {
  const here = view.timeZone && zoneClock(now, timeZone);
  const there = here && zoneClock(now, view.timeZone);
  if (!there) return '';
  const minutes = (clock) => Number(clock.hour) * 60 + Number(clock.minute);
  const start = (minutes(here) - minutes(there) + 1440) % 1440;
  if (!start) return '';
  const time = [Math.floor(start / 60), start % 60].map((part) => String(part).padStart(2, '0')).join(':');
  return `Ngày chuỗi học theo ${view.timeZone === TOKYO ? 'giờ Tokyo' : 'múi giờ đã lưu trên tài khoản'} — ngày mới bắt đầu lúc ${time} giờ trên máy này.`;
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
  const boundary = streakBoundaryText(view, options);
  return `<div class="stat-item stat-streak" data-streak-stat data-streak-source="${view.source}">
      <div class="stat-value">${view.value} ngày</div>
      <div class="stat-label">Chuỗi học${view.note ? ` <span class="streak-note">· ${escapeHtml(view.note)}</span>` : ''}</div>
      ${boundary ? `<div class="stat-label streak-boundary">${escapeHtml(boundary)}</div>` : ''}
      ${restDayBadge(view, options)}
    </div>`;
}
