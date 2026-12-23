// js/dictation-records.js — what "Nghe chép" (dictation) remembers, and its step in the daily session: light
// enough for the first screen, which plans the session. The lines themselves are js/dictation.js.
//   · a small record per track: attempts and the best score of each line (n2_dictation_v1,
//     account-scoped like the rest of the study state: preview keeps nothing, a sign-out
//     clears it). Since v54 each track's best score, attempts and last practice follow the
//     account to the learner's other devices (js/study-state-sync.js 'dictation'); the
//     per-line scores stay on the device that made them;
//   · the optional 3-minute dictation step of the daily session.

export const DICTATION_STORAGE_KEY = 'n2_dictation_v1';
export const DICTATION_CHANGED_EVENT = 'n2:dictation-changed';
/** Tracks kept at most (the oldest go first). */
export const DICTATION_CAPACITY = 300;
/** The session step takes about three minutes. */
export const SESSION_MINUTES = 3;

export const trackKey = (lessonId, track) => `${lessonId}|${track}`;

// --- records ---

export function emptyRecords() {
  return { v: 1, items: {} };
}

const clampScore = (value) => Math.max(0, Math.min(100, Math.round(Number(value) || 0)));

/** Records already made safe by createDictationStore().read() (frozen): read as they are. */
const SAFE = new WeakSet();
export const asRecords = (value) => (SAFE.has(value) ? value : normalizeRecords(value));

function deepFreeze(records) {
  for (const item of Object.values(records.items)) {
    for (const row of Object.values(item.lines)) Object.freeze(row);
    Object.freeze(item.lines);
    Object.freeze(item);
  }
  Object.freeze(records.items);
  SAFE.add(Object.freeze(records));
  return records;
}

/** A stored record made safe to read (a new object): { items: { track: { t, n, best, lines: { id: [best, attempts, last] } } } }. */
export function normalizeRecords(value) {
  const records = emptyRecords();
  if (!value || typeof value !== 'object' || !value.items || typeof value.items !== 'object') return records;
  for (const [key, item] of Object.entries(value.items)) {
    if (!key.includes('|') || !item || typeof item !== 'object') continue;
    const lines = {};
    for (const [id, row] of Object.entries(item.lines || {})) {
      if (!/^\d+\.\d+$/.test(id) || !Array.isArray(row)) continue;
      lines[id] = [clampScore(row[0]), Math.max(0, Math.floor(Number(row[1]) || 0)), clampScore(row[2])];
    }
    const t = Date.parse(item.t);
    records.items[key] = {
      t: Number.isFinite(t) ? new Date(t).toISOString() : new Date(0).toISOString(),
      n: Math.max(0, Math.floor(Number(item.n) || 0)),
      best: clampScore(item.best),
      lines,
    };
  }
  return records;
}

/** One checked dictation into the records (a new object). */
export function recordAttempt(records, { lessonId, track, line, score }, now = new Date()) {
  const next = normalizeRecords(records);
  const key = trackKey(lessonId, track);
  const item = next.items[key] || { t: '', n: 0, best: 0, lines: {} };
  const value = clampScore(score);
  const [best = 0, attempts = 0] = item.lines[line] || [];
  item.lines[line] = [Math.max(best, value), attempts + 1, value];
  item.n += 1;
  item.best = Math.max(item.best, value);
  item.t = (now instanceof Date ? now : new Date(now)).toISOString();
  next.items[key] = item;
  const keys = Object.keys(next.items);
  if (keys.length > DICTATION_CAPACITY) {
    keys.sort((a, b) => Date.parse(next.items[b].t) - Date.parse(next.items[a].t))
      .slice(DICTATION_CAPACITY).forEach((old) => { delete next.items[old]; });
  }
  return next;
}

/** What the records say of one track: { attempts, best, average (of lines tried), tried, lines }. */
export function trackSummary(records, lessonId, track, lineCount = 0) {
  const item = asRecords(records).items[trackKey(lessonId, track)];
  if (!item) return { attempts: 0, best: 0, average: 0, tried: 0, lines: {}, lineCount };
  const bests = Object.values(item.lines).map((row) => row[0]);
  return {
    attempts: item.n,
    best: item.best,
    average: bests.length ? Math.round(bests.reduce((sum, value) => sum + value, 0) / bests.length) : 0,
    tried: bests.length,
    lines: item.lines,
    lineCount,
    at: item.t,
  };
}

/** One dialogue check = one attempt; same stored schema (v93). */
export function recordDialogueAttempt(records, { lessonId, track, score, turns = [] }, now = new Date()) {
  const next = normalizeRecords(records);
  const key = trackKey(lessonId, track);
  const item = next.items[key] || { t: '', n: 0, best: 0, lines: {} };
  for (const turn of turns) {
    if (!/^\d+\.\d+$/.test(String(turn?.id || ''))) continue;
    const value = clampScore(turn.score);
    const [best = 0, attempts = 0] = item.lines[turn.id] || [];
    item.lines[turn.id] = [Math.max(best, value), attempts + 1, value];
  }
  item.n += 1;
  item.best = Math.max(item.best, clampScore(score));
  item.t = (now instanceof Date ? now : new Date(now)).toISOString();
  next.items[key] = item;
  const keys = Object.keys(next.items);
  if (keys.length > DICTATION_CAPACITY) {
    keys.sort((a, b) => Date.parse(next.items[b].t) - Date.parse(next.items[a].t))
      .slice(DICTATION_CAPACITY).forEach((old) => { delete next.items[old]; });
  }
  return next;
}

export function createDictationStore(storage = globalThis.localStorage, { notify = defaultNotify } = {}) {
  // A transcript paints a chip per line from these records: the stored text is parsed again
  // only when it changed, and what is read is frozen so every caller can share it.
  const memo = { raw: undefined, records: null };
  const read = () => {
    let raw = null;
    try { raw = storage?.getItem(DICTATION_STORAGE_KEY) ?? null; } catch { raw = null; }
    if (memo.records && memo.raw === raw) return memo.records;
    let records;
    try { records = normalizeRecords(JSON.parse(raw || 'null')); } catch { records = emptyRecords(); }
    Object.assign(memo, { raw, records: deepFreeze(records) });
    return memo.records;
  };
  return {
    read,
    record(attempt, now = new Date()) {
      const next = recordAttempt(read(), attempt, now);
      try { storage?.setItem(DICTATION_STORAGE_KEY, JSON.stringify(next)); } catch { /* storage full or blocked: the score still shows */ }
      notify({ key: trackKey(attempt.lessonId, attempt.track), line: attempt.line, score: clampScore(attempt.score) });
      return next;
    },
    recordDialogue(attempt, now = new Date()) {
      const next = recordDialogueAttempt(read(), attempt, now);
      try { storage?.setItem(DICTATION_STORAGE_KEY, JSON.stringify(next)); } catch { /* score still shows */ }
      notify({ key: trackKey(attempt.lessonId, attempt.track), score: clampScore(attempt.score), turns: attempt.turns?.length || 0 });
      return next;
    },
  };
}

function defaultNotify(detail) {
  if (typeof window === 'undefined' || typeof CustomEvent !== 'function') return;
  window.dispatchEvent(new CustomEvent(DICTATION_CHANGED_EVENT, { detail }));
}

export const dictationStore = createDictationStore();

// --- the session step ---

export const dayNumber = (day) => [...String(day)].reduce((sum, ch) => (sum * 31 + ch.charCodeAt(0)) >>> 0, 7);

/** Listening lessons the learner has finished, in curriculum order. */
export function doneListeningLessons(lessons, progress = {}) {
  const category = lessons?.categories?.find((item) => item.id === 'listening');
  return (category?.weeks || []).flatMap((week) => week.lessons || []).map((lesson) => lesson.id).filter((id) => progress?.[id]);
}

/**
 * Adds the 3-minute "Nghe chép" step before the summary, when the learner has finished at
 * least one listening lesson. The lesson is the one dictated least recently (never first),
 * the day decides among equals. The plan is returned as it was otherwise.
 */
export function addDictationStep(plan, { lessons, progress, records = emptyRecords() } = {}) {
  if (!plan || !Array.isArray(plan.steps) || plan.steps.some((step) => step.kind === 'dictation')) return plan;
  const done = doneListeningLessons(lessons, progress);
  if (!done.length) return plan;
  const items = asRecords(records).items;
  const last = (lessonId) => Math.max(0, ...Object.entries(items)
    .filter(([key]) => key.startsWith(`${lessonId}|`)).map(([, item]) => Date.parse(item.t) || 0));
  const offset = dayNumber(plan.day) % done.length;
  const rotated = [...done.slice(offset), ...done.slice(0, offset)];
  const lessonId = rotated.reduce((best, id) => (last(id) < last(best) ? id : best), rotated[0]);
  const step = { kind: 'dictation', phase: 'dictation', title: 'Nghe chép', minutes: SESSION_MINUTES, lessonId };
  const summaryAt = plan.steps.findIndex((entry) => entry.kind === 'summary');
  const steps = [...plan.steps];
  steps.splice(summaryAt < 0 ? steps.length : summaryAt, 0, step);
  return { ...plan, steps };
}
