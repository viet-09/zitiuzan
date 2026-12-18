// js/daily-goal.js — daily goal, progress and reminder logic (pure, no DOM).
// The goal is kept in the account-scoped settings (n2_settings_v2) as
// `dailyGoal: { unit: 'minutes'|'items', value }` and the reminder as
// `studyReminder: { time: 'HH:MM', notify: boolean }`.

import { addDays, dayKey, isDayKey } from './local-days.js';

export const GOAL_OPTIONS = Object.freeze({
  minutes: Object.freeze([10, 20, 30, 45]),
  items: Object.freeze([15, 30, 50, 80]),
});
export const DEFAULT_REMINDER_TIME = '20:00';

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function isTime(value) { return TIME.test(String(value ?? '')); }

/** A stored goal made safe, or null when none (or an invalid one) is set. */
export function normalizeGoal(goal) {
  if (!goal || typeof goal !== 'object') return null;
  const unit = goal.unit === 'items' ? 'items' : goal.unit === 'minutes' ? 'minutes' : '';
  const value = Math.round(Number(goal.value));
  if (!unit || !Number.isFinite(value) || value < 1 || value > 600) return null;
  return { unit, value };
}

export function normalizeReminder(reminder) {
  return {
    time: isTime(reminder?.time) ? reminder.time : DEFAULT_REMINDER_TIME,
    notify: reminder?.notify === true,
  };
}

/**
 * Today's progress toward the goal. Minutes are whole minutes of study time;
 * items are answers (questions and recall cards) plus finished lessons.
 */
export function goalProgress(goal, day) {
  const safe = normalizeGoal(goal);
  const minutes = Math.floor(Math.max(0, Number(day?.s) || 0) / 60);
  const items = Math.max(0, Number(day?.a) || 0) + (Array.isArray(day?.l) ? day.l.length : 0);
  if (!safe) return { goal: null, value: 0, target: 0, ratio: 0, met: false, minutes, items };
  const value = safe.unit === 'minutes' ? minutes : items;
  return { goal: safe, value, target: safe.value, ratio: Math.min(1, value / safe.value), met: value >= safe.value, minutes, items };
}

/** "12/20 phút" · "8/30 câu & bài". */
export function goalLabel(progress) {
  if (!progress?.goal) return '';
  return `${progress.value}/${progress.target} ${progress.goal.unit === 'minutes' ? 'phút' : 'câu & bài'}`;
}

/** Minutes after local midnight for 'HH:MM'. */
export function minutesOfDay(time) {
  if (!isTime(time)) return NaN;
  const [h, m] = time.split(':').map(Number);
  return h * 60 + m;
}

/**
 * Whether the in-app reminder should fire now: notifications on and allowed,
 * the reminder time has passed today, today's goal is not met (with no goal,
 * nothing studied yet) and today has not been reminded already.
 */
export function shouldRemind({ now = new Date(), reminder, permission = 'default', progress, studiedToday = false, lastNotifiedDay = '' } = {}) {
  const safe = normalizeReminder(reminder);
  if (!safe.notify || permission !== 'granted') return false;
  if (lastNotifiedDay === dayKey(now)) return false;
  if (now.getHours() * 60 + now.getMinutes() < minutesOfDay(safe.time)) return false;
  if (progress?.goal) return !progress.met;
  return !studiedToday;
}

// --- iCalendar (RFC 5545) ----------------------------------------------------

/** TEXT value escaping (RFC 5545 §3.3.11). */
export function escapeIcsText(value) {
  return String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r\n|\r|\n/g, '\\n');
}

/**
 * Fold a content line to at most 75 octets per physical line (§3.1): the
 * continuation starts with one space. Splits only between characters, so a
 * multi-byte UTF-8 sequence (Vietnamese, Japanese) is never cut in half.
 */
export function foldIcsLine(line) {
  const encoder = new TextEncoder();
  const parts = [];
  let current = '';
  let bytes = 0;
  for (const char of String(line)) {
    const size = encoder.encode(char).length;
    const limit = parts.length ? 74 : 75; // continuation lines spend one octet on the leading space
    if (bytes + size > limit) {
      parts.push(current);
      current = '';
      bytes = 0;
    }
    current += char;
    bytes += size;
  }
  parts.push(current);
  return parts.join('\r\n ');
}

const pad = (value) => String(value).padStart(2, '0');

/** UTC timestamp form 19980118T230000Z. */
export function icsUtc(date) {
  return `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}T${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`;
}

/** Floating local form 19980118T230000 for a day key and 'HH:MM'. */
export function icsLocal(day, time, seconds = '00') {
  return `${day.replace(/-/g, '')}T${time.replace(':', '')}${seconds}`;
}

/** The first day the reminder fires: today if the time is still ahead, else tomorrow. */
export function firstReminderDay(time, now = new Date()) {
  const today = dayKey(now);
  return now.getHours() * 60 + now.getMinutes() < minutesOfDay(time) ? today : addDays(today, 1);
}

export function randomUid(random = Math.random) {
  const hex = () => Math.floor(random() * 0x100000000).toString(16).padStart(8, '0');
  return `${hex()}${hex()}-${hex()}`;
}

/**
 * A daily recurring reminder as an .ics file.
 *
 * Times are FLOATING local times (no TZID, no Z): "20:00 every day, wherever I
 * am". RFC 5545 requires a VTIMEZONE block for every TZID used, and writing a
 * correct one for an arbitrary browser zone means shipping DST rules; a
 * floating time needs none, every calendar app shows it at the chosen wall
 * clock time, and it keeps doing so when the learner travels. Per §3.3.10 an
 * UNTIL paired with a floating DTSTART is floating too.
 */
export function buildReminderIcs({
  time = DEFAULT_REMINDER_TIME,
  now = new Date(),
  durationMinutes = 20,
  untilDay = '',
  uid = randomUid(),
  title = 'Học tiếng Nhật N2 · 日本語の勉強',
  description = 'Một phiên học ngắn mỗi ngày giữ nhịp ôn thi JLPT N2.',
  url = '',
} = {}) {
  const safeTime = isTime(time) ? time : DEFAULT_REMINDER_TIME;
  const start = firstReminderDay(safeTime, now);
  const minutes = Math.min(240, Math.max(5, Math.round(Number(durationMinutes) || 20)));
  const until = isDayKey(untilDay) && untilDay >= start ? `;UNTIL=${icsLocal(untilDay, '23:59', '59')}` : '';
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//N2 Study Journal//Daily reminder//VI',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${uid}@n2-study-journal`,
    `DTSTAMP:${icsUtc(now)}`,
    `DTSTART:${icsLocal(start, safeTime)}`,
    `DURATION:PT${minutes}M`,
    `RRULE:FREQ=DAILY${until}`,
    `SUMMARY:${escapeIcsText(title)}`,
    `DESCRIPTION:${escapeIcsText(url ? `${description}\n${url}` : description)}`,
    'TRANSP:TRANSPARENT',
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    `DESCRIPTION:${escapeIcsText('Đến giờ học N2')}`,
    'TRIGGER:PT0M',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  return `${lines.map(foldIcsLine).join('\r\n')}\r\n`;
}
