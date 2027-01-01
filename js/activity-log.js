// js/activity-log.js — per-day study log on this device, account-scoped. Each log
// sends its own days to the account and keeps other logs' days as last fetched;
// read()/today() sum them (lessons once), only own days are written here.
// Shape: { v:1, id, since, days:{day:{s,l,a,c,n,w}}, meta }.

import { addDays, dayKey, isDayKey } from './local-days.js';

export const ACTIVITY_STORAGE_KEY = 'n2_activity_log_v1';
export const ACTIVITY_REMOTE_KEY = 'n2_activity_remote_v1';
export const ACTIVITY_CHANGED_EVENT = 'n2:activity-changed';
export const LOG_ID_PATTERN = /^[A-Za-z0-9-]{8,40}$/;
export const ACTIVITY_RETENTION_DAYS = 400;
export const MAX_SECONDS_PER_TICK = 60;

const emptyLog = (now) => ({ v: 1, since: dayKey(now), days: {}, meta: {} });

export function emptyDay() {
  return { s: 0, l: [], a: 0, c: 0, n: {}, w: {} };
}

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

export function newLogId() {
  const made = globalThis.crypto?.randomUUID?.();
  return made && LOG_ID_PATTERN.test(made) ? made : `log-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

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

export function pruneLog(log, now = new Date(), retentionDays = ACTIVITY_RETENTION_DAYS) {
  const oldest = addDays(dayKey(now), -(retentionDays - 1));
  for (const key of Object.keys(log.days)) if (key < oldest) delete log.days[key];
  if (log.since < oldest) log.since = oldest;
  return log;
}

// --- pure updates (each returns the same log, mutated) ---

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
  log.meta.creditedAt = new Date(now).getTime();
  return log;
}

// --- storage ---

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
        read,
        readLocal,
        readRemote,
        ensureId(now = clock()) {
      const log = readLocal(now);
      if (LOG_ID_PATTERN.test(log.id || '')) return log.id;
      return write(log, now).id;
    },
        writeRemote(logs) {
      const next = JSON.stringify(normalizeRemote({ logs }));
      if (next === raw(ACTIVITY_REMOTE_KEY)) return false;
      try { storage?.setItem(ACTIVITY_REMOTE_KEY, next); } catch { return false; }
      return true;
    },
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
        uncounted(fn) {
      uncountedDepth += 1;
      try {
        return fn();
      } finally {
        uncountedDepth -= 1;
      }
    },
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

function structuredCloneSafe(log) {
  return { ...log, days: Object.fromEntries(Object.entries(log.days).map(([key, entry]) => [key, { ...entry, l: [...entry.l], n: { ...entry.n }, w: { ...entry.w } }])), meta: { ...log.meta } };
}

function defaultNotify(detail) {
  if (typeof window === 'undefined' || typeof CustomEvent !== 'function') return;
  window.dispatchEvent(new CustomEvent(ACTIVITY_CHANGED_EVENT, { detail }));
}

export const activityLog = createActivityLog();
