// js/local-days.js — calendar-day helpers in the browser's own local time.
//
// The app's day (v60, one rule everywhere a learner sees days): the device's local
// calendar day, dayKey(now). The activity log (js/activity-log.js) files study under it,
// and every view built on that log uses it too: the study plan and its "days left"
// (js/study-plan.js), the heatmap and weekly bars (js/study-stats.js), the daily goal
// (js/daily-goal.js), "today's session" (js/study-session.js), the readiness card's days
// left (js/readiness.js) and the weekly report's Monday–Sunday weeks (js/weekly-report.js).
// A learner in Việt Nam (UTC+7) who studies at 23:00 on Sunday sees it in that Sunday's
// week, and the plan and the readiness card count the same days to the exam.
// The one exception is the streak, which the server counts in Asia/Tokyo days
// (get_streak_status); js/streak.js tokyoDay and studiedThisStreakDay bridge the two.
//
// Day arithmetic goes through
// UTC day numbers built from the local Y/M/D, so a DST jump can never turn one
// calendar day into 23 or 25 hours of drift.

const DAY_KEY = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 86_400_000;

const pad = (value) => String(value).padStart(2, '0');

/** YYYY-MM-DD of `date` in local time ('' for an invalid date). */
export function dayKey(date = new Date()) {
  const value = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(value.getTime())) return '';
  return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
}

/** True for a real calendar day written as YYYY-MM-DD (rejects 2026-02-30). */
export function isDayKey(value) {
  const match = DAY_KEY.exec(String(value ?? ''));
  if (!match) return false;
  const [, y, m, d] = match.map(Number);
  const probe = new Date(Date.UTC(y, m - 1, d));
  return probe.getUTCFullYear() === y && probe.getUTCMonth() === m - 1 && probe.getUTCDate() === d;
}

/** Local midnight at the start of the day `key` names, or null. */
export function parseDayKey(key) {
  if (!isDayKey(key)) return null;
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d);
}

/** Days since 1970-01-01 for a day key — a DST-free integer for arithmetic. */
export function dayNumber(key) {
  if (!isDayKey(key)) return NaN;
  const [y, m, d] = key.split('-').map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / MS_PER_DAY);
}

export function keyFromDayNumber(number) {
  const date = new Date(number * MS_PER_DAY);
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

export function addDays(key, days) {
  const number = dayNumber(key);
  return Number.isFinite(number) ? keyFromDayNumber(number + Math.trunc(days)) : '';
}

/** Whole calendar days from `fromKey` to `toKey` (negative when `toKey` is earlier). */
export function diffDays(fromKey, toKey) {
  return dayNumber(toKey) - dayNumber(fromKey);
}

/** 0 = Monday … 6 = Sunday. */
export function weekdayMonday(key) {
  const number = dayNumber(key);
  // 1970-01-01 was a Thursday (index 3 when Monday is 0).
  return Number.isFinite(number) ? (((number + 3) % 7) + 7) % 7 : NaN;
}

/** The Monday that starts the week containing `key`. */
export function weekStart(key) {
  const weekday = weekdayMonday(key);
  return Number.isFinite(weekday) ? addDays(key, -weekday) : '';
}

const WEEKDAY_SHORT = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];
const WEEKDAY_LONG = ['Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy', 'Chủ Nhật'];

export function weekdayShort(key) { return WEEKDAY_SHORT[weekdayMonday(key)] || ''; }
export function weekdayLong(key) { return WEEKDAY_LONG[weekdayMonday(key)] || ''; }

/** "5/7" — Vietnamese day/month. */
export function shortDate(key) {
  if (!isDayKey(key)) return '';
  const [, m, d] = key.split('-').map(Number);
  return `${d}/${m}`;
}

/** "Chủ Nhật, 5/7/2027". */
export function longDate(key) {
  if (!isDayKey(key)) return '';
  return `${weekdayLong(key)}, ${shortDate(key)}/${key.slice(0, 4)}`;
}
