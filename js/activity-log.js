// js/activity-log.js — a small per-day study log kept on this device.
// Reviews only remember their latest answer and lesson completions carry no
// date, so the stats page, the exam plan's recent pace and the daily goal need
// their own record of what happened on which day. It is written at the points
// where study happens (an answer recorded, a lesson completed, visible study
// time) and is account-scoped: js/account-storage.js clears it on sign-out.
// It is not synced; the activity of another device is not in it.
//
// Shape: { v: 1, since: 'YYYY-MM-DD', days: { 'YYYY-MM-DD': DayEntry }, meta }
// DayEntry: { s: seconds studied, l: lesson ids completed, a: answers, c: correct,
//             n: { categoryId: answers }, w: { categoryId: wrong answers } }

import { addDays, dayKey, isDayKey } from './local-days.js';

export const ACTIVITY_STORAGE_KEY = 'n2_activity_log_v1';
export const ACTIVITY_CHANGED_EVENT = 'n2:activity-changed';
/** Days kept; the stats page looks back 16 weeks, the rest is headroom. */
export const ACTIVITY_RETENTION_DAYS = 400;
/** One tick of study time never credits more than this (sleep, a frozen tab). */
export const MAX_SECONDS_PER_TICK = 60;

const emptyLog = (now) => ({ v: 1, since: dayKey(now), days: {}, meta: {} });

export function emptyDay() {
  return { s: 0, l: [], a: 0, c: 0, n: {}, w: {} };
}

/** A stored day made safe to read: every field present and of the right type. */
export function normalizeDay(entry) {
  const day = emptyDay();
  if (!entry || typeof entry !== 'object') return day;
  day.s = Math.max(0, Number(entry.s) || 0);
  day.l = Array.isArray(entry.l) ? [...new Set(entry.l.filter((id) => typeof id === 'string' && id))] : [];
  day.a = Math.max(0, Math.floor(Number(entry.a) || 0));
  day.c = Math.min(day.a, Math.max(0, Math.floor(Number(entry.c) || 0)));
  for (const field of ['n', 'w']) {
    for (const [category, count] of Object.entries(entry[field] || {})) {
      const value = Math.max(0, Math.floor(Number(count) || 0));
      if (value) day[field][category] = value;
    }
  }
  return day;
}

export function normalizeLog(value, now = new Date()) {
  if (!value || typeof value !== 'object' || !value.days || typeof value.days !== 'object') return emptyLog(now);
  const days = {};
  for (const [key, entry] of Object.entries(value.days)) if (isDayKey(key)) days[key] = normalizeDay(entry);
  const firstDay = Object.keys(days).sort()[0] || dayKey(now);
  const since = isDayKey(value.since) && value.since <= firstDay ? value.since : firstDay;
  const meta = value.meta && typeof value.meta === 'object' ? { ...value.meta } : {};
  return { v: 1, since, days, meta };
}

/** Drop days older than the retention window (never the current one). */
export function pruneLog(log, now = new Date(), retentionDays = ACTIVITY_RETENTION_DAYS) {
  const oldest = addDays(dayKey(now), -(retentionDays - 1));
  for (const key of Object.keys(log.days)) if (key < oldest) delete log.days[key];
  if (log.since < oldest) log.since = oldest;
  return log;
}

// --- pure updates (each returns the same log, mutated) ----------------------

export function applyAnswer(log, { categoryId = '', correct = false, now = new Date() } = {}) {
  const key = dayKey(now);
  const day = log.days[key] = normalizeDay(log.days[key]);
  const category = String(categoryId || 'other');
  day.a += 1;
  if (correct) day.c += 1;
  day.n[category] = (day.n[category] || 0) + 1;
  if (!correct) day.w[category] = (day.w[category] || 0) + 1;
  return log;
}

/** A completion adds the lesson to today; un-completing removes it from every day. */
export function applyLessonToggle(log, { lessonId = '', done = false, now = new Date() } = {}) {
  const id = String(lessonId || '');
  if (!id) return log;
  if (done) {
    const key = dayKey(now);
    const day = log.days[key] = normalizeDay(log.days[key]);
    if (!day.l.includes(id)) day.l.push(id);
    return log;
  }
  for (const [key, entry] of Object.entries(log.days)) {
    if (!entry?.l?.includes(id)) continue;
    log.days[key] = { ...normalizeDay(entry), l: entry.l.filter((item) => item !== id) };
  }
  return log;
}

export function applySeconds(log, { seconds = 0, now = new Date() } = {}) {
  const value = Math.min(MAX_SECONDS_PER_TICK, Math.max(0, Number(seconds) || 0));
  if (!value) return log;
  const key = dayKey(now);
  const day = log.days[key] = normalizeDay(log.days[key]);
  day.s = Math.round((day.s + value) * 10) / 10;
  return log;
}

// --- storage -----------------------------------------------------------------

export function createActivityLog(storage = globalThis.localStorage, { clock = () => new Date(), notify = defaultNotify } = {}) {
  const read = (now = clock()) => {
    try { return normalizeLog(JSON.parse(storage?.getItem(ACTIVITY_STORAGE_KEY) || 'null'), now); } catch { return emptyLog(now); }
  };
  const write = (log, now = clock()) => {
    try { storage?.setItem(ACTIVITY_STORAGE_KEY, JSON.stringify(pruneLog(log, now))); } catch { /* storage full or blocked */ }
    return log;
  };
  const update = (apply, detail) => {
    const now = clock();
    const log = write(apply(read(now), now), now);
    notify({ ...detail, day: dayKey(now) });
    return log;
  };
  return {
    read,
    /** Today's entry (an empty one when nothing happened yet). */
    today(now = clock()) { return normalizeDay(read(now).days[dayKey(now)]); },
    recordAnswer({ categoryId, correct } = {}) {
      return update((log, now) => applyAnswer(log, { categoryId, correct, now }), { kind: 'answer' });
    },
    /** Called with the result of a completion toggle; returns `done` so it can wrap the toggle. */
    noteLessonToggle(lessonId, done) {
      update((log, now) => applyLessonToggle(log, { lessonId, done: Boolean(done), now }), { kind: 'lesson' });
      return done;
    },
    addSeconds(seconds) {
      if (!(Number(seconds) > 0)) return read();
      return update((log, now) => applySeconds(log, { seconds, now }), { kind: 'time' });
    },
    getMeta(name) { return read().meta[name]; },
    setMeta(name, value) {
      const now = clock();
      const log = read(now);
      log.meta[name] = value;
      return write(log, now);
    },
  };
}

function defaultNotify(detail) {
  if (typeof window === 'undefined' || typeof CustomEvent !== 'function') return;
  window.dispatchEvent(new CustomEvent(ACTIVITY_CHANGED_EVENT, { detail }));
}

export const activityLog = createActivityLog();
