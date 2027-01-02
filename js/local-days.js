// js/local-days.js — calendar days in the device's local time: dayKey(now) is the
// one app day for activity, plan, stats, goal, session, readiness and weekly report.
// Exception: the account's streak counts days in the zone it has stored (js/streak.js bridges).
// Arithmetic via UTC day numbers from local Y/M/D, so DST cannot drift a day.

const DAY_KEY = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 86_400_000;

const pad = (value) => String(value).padStart(2, '0');

export function dayKey(date = new Date()) {
  const value = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(value.getTime())) return '';
  return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
}

export function isDayKey(value) {
  const match = DAY_KEY.exec(String(value ?? ''));
  if (!match) return false;
  const [, y, m, d] = match.map(Number);
  const probe = new Date(Date.UTC(y, m - 1, d));
  return probe.getUTCFullYear() === y && probe.getUTCMonth() === m - 1 && probe.getUTCDate() === d;
}

export function parseDayKey(key) {
  if (!isDayKey(key)) return null;
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d);
}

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

export function diffDays(fromKey, toKey) {
  return dayNumber(toKey) - dayNumber(fromKey);
}

export function weekdayMonday(key) {
  const number = dayNumber(key);
  // 1970-01-01 was a Thursday (index 3 when Monday is 0).
  return Number.isFinite(number) ? (((number + 3) % 7) + 7) % 7 : NaN;
}

export function weekStart(key) {
  const weekday = weekdayMonday(key);
  return Number.isFinite(weekday) ? addDays(key, -weekday) : '';
}

const WEEKDAY_SHORT = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];
const WEEKDAY_LONG = ['Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy', 'Chủ Nhật'];

export function weekdayShort(key) { return WEEKDAY_SHORT[weekdayMonday(key)] || ''; }
export function weekdayLong(key) { return WEEKDAY_LONG[weekdayMonday(key)] || ''; }

export function shortDate(key) {
  if (!isDayKey(key)) return '';
  const [, m, d] = key.split('-').map(Number);
  return `${d}/${m}`;
}

export function longDate(key) {
  if (!isDayKey(key)) return '';
  return `${weekdayLong(key)}, ${shortDate(key)}/${key.slice(0, 4)}`;
}
