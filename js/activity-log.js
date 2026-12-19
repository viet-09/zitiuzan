// js/activity-log.js — a small per-day study log kept on this device.
// Reviews only remember their latest answer and lesson completions carry no
// date, so the stats page, the exam plan's recent pace and the daily goal need
// their own record of what happened on which day. It is written at the points
// where study happens (an answer recorded, a lesson completed, visible study
// time) and is account-scoped: js/account-storage.js clears it on sign-out.
//
// Since v53 every device's activity counts. Each log has an id of its own (a new
// one after every sign-out), sends its own days to the account
// (js/study-state-sync.js, public.user_activity_days) and keeps the other logs'
// days as last fetched (n2_activity_remote_v1). read() and today() add them up,
// per day: seconds, answers and skills summed, lessons counted once. Only this
// log's own days are ever written here, so nothing is counted twice.
//
// Shape: { v: 1, id, since: 'YYYY-MM-DD', days: { 'YYYY-MM-DD': DayEntry }, meta }
// DayEntry: { s: seconds studied, l: lesson ids completed, a: answers, c: correct,
//             n: { categoryId: answers }, w: { categoryId: wrong answers } }

import { addDays, dayKey, isDayKey } from './local-days.js';

export const ACTIVITY_STORAGE_KEY = 'n2_activity_log_v1';
/** The other logs' days as last fetched: { v: 1, logs: { logId: { day: DayEntry } } }. */
export const ACTIVITY_REMOTE_KEY = 'n2_activity_remote_v1';
export const ACTIVITY_CHANGED_EVENT = 'n2:activity-changed';
export const LOG_ID_PATTERN = /^[A-Za-z0-9-]{8,40}$/;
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
  if (!value || typeof value !== 'object' || !value.days || typeof value.days !== 'object') {
    const empty = emptyLog(now);
    if (LOG_ID_PATTERN.test(value?.id || '')) empty.id = value.id;
    return empty;
  }
  const days = {};
  for (const [key, entry] of Object.entries(value.days)) if (isDayKey(key)) days[key] = normalizeDay(entry);
  const firstDay = Object.keys(days).sort()[0] || dayKey(now);
  const since = isDayKey(value.since) && value.since <= firstDay ? value.since : firstDay;
  const meta = value.meta && typeof value.meta === 'object' ? { ...value.meta } : {};
  const log = { v: 1, since, days, meta };
  if (LOG_ID_PATTERN.test(value.id || '')) log.id = value.id;
  return log;
}

/** A new log id: random, never derived from the account or the device. */
export function newLogId() {
  const made = globalThis.crypto?.randomUUID?.();
  return made && LOG_ID_PATTERN.test(made) ? made : `log-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** The other logs' days as stored, made safe to read. */
export function normalizeRemote(value) {
  const logs = {};
  for (const [id, days] of Object.entries(value?.logs && typeof value.logs === 'object' ? value.logs : {})) {
    if (!LOG_ID_PATTERN.test(id) || !days || typeof days !== 'object') continue;
    const clean = {};
    for (const [key, entry] of Object.entries(days)) if (isDayKey(key)) clean[key] = normalizeDay(entry);
    if (Object.keys(clean).length) logs[id] = clean;
  }
  return { v: 1, logs };
}

/** Two day entries added up: counts summed, lessons counted once. */
export function addDayEntries(a, b) {
  const x = normalizeDay(a);
  const y = normalizeDay(b);
  const day = {
    s: Math.round((x.s + y.s) * 10) / 10,
    l: [...new Set([...x.l, ...y.l])],
    a: x.a + y.a,
    c: x.c + y.c,
    n: { ...x.n },
    w: { ...x.w },
  };
  for (const field of ['n', 'w']) for (const [category, count] of Object.entries(y[field])) day[field][category] = (day[field][category] || 0) + count;
  return day;
}

/**
 * This log with the other logs' days added (pure). A log never counts its own days twice:
 * remote days filed under this log's own id are ignored, since the local copy is newer.
 * `since` reaches back to the earliest day any log has.
 */
export function combineLogs(local, remote) {
  const combined = { ...local, days: { ...local.days } };
  let earliest = local.since;
  for (const [id, days] of Object.entries(remote?.logs || {})) {
    if (id === local.id) continue;
    for (const [key, entry] of Object.entries(days)) {
      combined.days[key] = combined.days[key] ? addDayEntries(combined.days[key], entry) : normalizeDay(entry);
      if (key < earliest) earliest = key;
    }
  }
  combined.since = earliest;
  return combined;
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
  let uncountedDepth = 0;
  const raw = (key) => {
    try { return storage?.getItem(key) ?? null; } catch { return null; }
  };
  const readLocal = (now = clock()) => {
    try { return normalizeLog(JSON.parse(raw(ACTIVITY_STORAGE_KEY) || 'null'), now); } catch { return emptyLog(now); }
  };
  // read() and today() run on every render and after every answer: each stored text is
  // parsed again only when it changed, and today() adds up today alone.
  const memo = { localRaw: undefined, localDay: '', local: null, remoteRaw: undefined, remote: null, combined: null };
  const parsedLocal = (now) => {
    const text = raw(ACTIVITY_STORAGE_KEY);
    const day = dayKey(now);
    if (memo.local && memo.localRaw === text && memo.localDay === day) return memo.local;
    let local;
    try { local = normalizeLog(JSON.parse(text || 'null'), now); } catch { local = emptyLog(now); }
    Object.assign(memo, { localRaw: text, localDay: day, local, combined: null });
    return local;
  };
  const parsedRemote = () => {
    const text = raw(ACTIVITY_REMOTE_KEY);
    if (memo.remote && memo.remoteRaw === text) return memo.remote;
    let remote;
    try { remote = normalizeRemote(JSON.parse(text || 'null')); } catch { remote = normalizeRemote(null); }
    Object.assign(memo, { remoteRaw: text, remote, combined: null });
    return remote;
  };
  const readRemote = () => parsedRemote();
  const read = (now = clock()) => {
    const local = parsedLocal(now);
    const remote = parsedRemote();
    memo.combined ||= Object.keys(remote.logs).length ? combineLogs(local, remote) : local;
    return structuredCloneSafe(memo.combined);
  };
  const write = (log, now = clock()) => {
    if (!LOG_ID_PATTERN.test(log.id || '')) log.id = newLogId();
    try { storage?.setItem(ACTIVITY_STORAGE_KEY, JSON.stringify(pruneLog(log, now))); } catch { /* storage full or blocked */ }
    return log;
  };
  const update = (apply, detail) => {
    const now = clock();
    const log = write(apply(readLocal(now), now), now);
    notify({ ...detail, day: dayKey(now) });
    return log;
  };
  return {
    /** Every device's activity, added up per day (this log plus the others last fetched). */
    read,
    /** This device's own log, as stored. */
    readLocal,
    /** The other logs' days as last fetched. */
    readRemote,
    /** This log's id, made and stored when it has none yet. */
    ensureId(now = clock()) {
      const log = readLocal(now);
      if (LOG_ID_PATTERN.test(log.id || '')) return log.id;
      return write(log, now).id;
    },
    /** Stores the other logs' days (js/study-state-sync.js); true when they changed. */
    writeRemote(logs) {
      const next = JSON.stringify(normalizeRemote({ logs }));
      if (next === raw(ACTIVITY_REMOTE_KEY)) return false;
      try { storage?.setItem(ACTIVITY_REMOTE_KEY, next); } catch { return false; }
      return true;
    },
    /** Today's entry, every device's added up (an empty one when nothing happened yet). */
    today(now = clock()) {
      const key = dayKey(now);
      const local = parsedLocal(now);
      let day = normalizeDay(local.days[key]);
      for (const [id, days] of Object.entries(parsedRemote().logs)) if (id !== local.id && days[key]) day = addDayEntries(day, days[key]);
      return day;
    },
    recordAnswer({ categoryId, correct } = {}) {
      if (uncountedDepth > 0) return readLocal();
      return update((log, now) => applyAnswer(log, { categoryId, correct, now }), { kind: 'answer' });
    },
    /**
     * v58: runs `fn` with answers not counted as study: records filed rather than answered (an
     * exam's "Ôn lại các câu sai" turns its wrong answers into review cards — they are the
     * exam's, not today's mistakes). The review events still fire, so sync and Sổ lỗi sai see them.
     */
    uncounted(fn) {
      uncountedDepth += 1;
      try {
        return fn();
      } finally {
        uncountedDepth -= 1;
      }
    },
    /** Called with the result of a completion toggle; returns `done` so it can wrap the toggle. */
    noteLessonToggle(lessonId, done) {
      update((log, now) => applyLessonToggle(log, { lessonId, done: Boolean(done), now }), { kind: 'lesson' });
      return done;
    },
    addSeconds(seconds) {
      if (!(Number(seconds) > 0)) return readLocal();
      return update((log, now) => applySeconds(log, { seconds, now }), { kind: 'time' });
    },
    getMeta(name) { return readLocal().meta[name]; },
    setMeta(name, value) {
      const now = clock();
      const log = readLocal(now);
      log.meta[name] = value;
      return write(log, now);
    },
  };
}

/** Callers may change what read() returns; the memo must not change with it. */
function structuredCloneSafe(log) {
  return { ...log, days: Object.fromEntries(Object.entries(log.days).map(([key, entry]) => [key, { ...entry, l: [...entry.l], n: { ...entry.n }, w: { ...entry.w } }])), meta: { ...log.meta } };
}

function defaultNotify(detail) {
  if (typeof window === 'undefined' || typeof CustomEvent !== 'function') return;
  window.dispatchEvent(new CustomEvent(ACTIVITY_CHANGED_EVENT, { detail }));
}

export const activityLog = createActivityLog();
