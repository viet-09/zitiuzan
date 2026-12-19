// js/mistake-notebook.js — Sổ lỗi sai: every question or card the learner got wrong,
// kept until it has been answered right CLEAR_AFTER times in a row (Bunpro/Migii style).
//
// The spaced-repetition records (js/learning-state.js) already say what was answered wrong,
// and they sync to the account. This module only adds what they cannot hold: how many
// times in a row an item has been right since its last mistake, counted on every correct
// answer (a same-day re-drill included, which the scheduler deliberately ignores), and
// when an item was moved to "Đã thuộc". That small record lives on this device under an
// account-scoped key (js/account-storage.js), so preview keeps nothing and a sign-out
// clears it. Since v52 its newest entries also follow the account (js/study-state-sync.js:
// notebookSyncItems / mergeNotebookItems, each entry merged by its last answer's time), so
// an item learned or put back on one device shows the same on the others. Before an entry
// arrives, the streak comes from the synced record: the FSRS card counts right answers in a
// row itself; a record the old scheduler wrote last is read from its interval, which that
// scheduler only grew 1 → 3 → 7 days on spaced right answers.

import { isPracticeForm, isRetentionEvidence, reviewRequiresLesson } from './learning-engine.js';

export const NOTEBOOK_STORAGE_KEY = 'n2_mistake_notebook_v1';
export const NOTEBOOK_CHANGED_EVENT = 'n2:notebook-changed';
/** Right this many times in a row and an item counts as learned. */
export const CLEAR_AFTER = 3;
/** Wrong this many times and an item is a "leech": repeating it again helps little. */
export const LEECH_LAPSES = 8;
/** Local records kept at most (the oldest untouched ones go first). */
export const NOTEBOOK_CAPACITY = 3000;

const time = (value) => {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
};
const iso = (now) => (now instanceof Date ? now : new Date(now)).toISOString();

/** Streak implied by a scheduler interval: 0 → 0, 1 → 1, 3 → 2, 7+ → 3. */
export function streakFromInterval(intervalDays) {
  const days = Number(intervalDays) || 0;
  if (days >= 7) return 3;
  if (days >= 3) return 2;
  if (days >= 1) return 1;
  return 0;
}

/**
 * Right answers in a row a synced record shows: the FSRS card's own count when the card
 * belongs to the latest answer, else the count its interval implies.
 */
export function streakFromReview(review) {
  const card = review?.fsrs;
  const run = Number(card?.run);
  if (card && Number.isInteger(run) && run >= 0 && Date.parse(card.at) === Date.parse(review.lastReviewedAt)) return run;
  return streakFromInterval(review?.intervalDays);
}

export function emptyNotebook() {
  return { v: 1, items: {} };
}

/** A stored notebook made safe to read. Entry: { s: streak, w: wrong count here, t: last answer, c: learned at | null }. */
export function normalizeNotebook(value) {
  const notebook = emptyNotebook();
  if (!value || typeof value !== 'object' || !value.items || typeof value.items !== 'object') return notebook;
  for (const [key, entry] of Object.entries(value.items)) {
    if (!key || !entry || typeof entry !== 'object') continue;
    notebook.items[key] = {
      s: Math.max(0, Math.min(99, Math.floor(Number(entry.s) || 0))),
      w: Math.max(0, Math.floor(Number(entry.w) || 0)),
      t: time(entry.t) ? new Date(time(entry.t)).toISOString() : new Date(0).toISOString(),
      c: time(entry.c) ? new Date(time(entry.c)).toISOString() : null,
    };
  }
  return notebook;
}

function prune(notebook) {
  const keys = Object.keys(notebook.items);
  if (keys.length <= NOTEBOOK_CAPACITY) return notebook;
  keys.sort((a, b) => time(notebook.items[b].t) - time(notebook.items[a].t))
    .slice(NOTEBOOK_CAPACITY)
    .forEach((key) => { delete notebook.items[key]; });
  return notebook;
}

/** True for a record the notebook follows: graded book questions and recall cards, not AI or retired ones. */
export function isNotebookEvidence(review) {
  return Boolean(review?.key) && isRetentionEvidence(review) && review.source !== 'retired';
}

/**
 * Applies one recorded answer (the review record as it is after the answer) to the notebook.
 * A wrong answer files the item, or files it again; a right one moves its streak on, and
 * the CLEAR_AFTER-th in a row marks it learned. Right answers to items that were never
 * wrong change nothing. Returns { notebook, cleared } — cleared is true when this answer
 * moved the item to "Đã thuộc".
 */
export function applyAnswer(notebook, review, now = new Date()) {
  if (!isNotebookEvidence(review)) return { notebook, cleared: false };
  const key = review.key;
  const entry = notebook.items[key];
  const at = iso(now);
  if (review.lastResult === 'wrong') {
    notebook.items[key] = { s: 0, w: (entry?.w || 0) + 1, t: at, c: null };
    return { notebook: prune(notebook), cleared: false };
  }
  const everWrong = entry || (Number(review.lapses) || 0) > 0;
  if (!everWrong) return { notebook, cleared: false };
  if (entry?.c) {
    notebook.items[key] = { ...entry, t: at };
    return { notebook, cleared: false };
  }
  // An item this device has not filed yet (wrong on another device, or before the
  // notebook existed) starts from what its synced interval already shows.
  const base = entry ? entry.s : Math.max(0, streakFromReview(review) - 1);
  const s = base + 1;
  const cleared = s >= CLEAR_AFTER;
  notebook.items[key] = { s, w: entry?.w || 0, t: at, c: cleared ? at : null };
  return { notebook: prune(notebook), cleared };
}

/** Puts a learned item back among the ones being fixed. */
export function restoreItem(notebook, key, now = new Date()) {
  const entry = notebook.items[key];
  notebook.items[key] = { s: 0, w: entry?.w || 0, t: iso(now), c: null };
  return notebook;
}

/** How an item can be practised away from its lesson: 'choice', 'form', 'card' or '' (only in the lesson). */
export function drillKind(review) {
  if (review?.source === 'flashcard') return review.prompt && review.correctAnswer ? 'card' : '';
  if (isPracticeForm(review)) return 'form';
  if (reviewRequiresLesson(review)) return '';
  const options = Array.isArray(review?.options) ? review.options.filter(Boolean) : [];
  const index = Number(review?.correctIndex);
  return options.length >= 2 && Number.isInteger(index) && index >= 0 && index < options.length ? 'choice' : '';
}

/**
 * The notebook as the learner sees it: one entry per item ever answered wrong.
 * The local streak counts while this device saw the item's latest answer; otherwise the
 * synced record decides (a wrong latest answer resets it, an interval implies a streak).
 */
export function buildNotebook(reviews, stored = emptyNotebook(), now = new Date()) {
  const items = stored?.items || {};
  const seen = new Set();
  const entries = [];
  const nowTime = (now instanceof Date ? now : new Date(now)).getTime();
  for (const review of Array.isArray(reviews) ? reviews : []) {
    if (!isNotebookEvidence(review) || seen.has(review.key)) continue;
    seen.add(review.key);
    const local = items[review.key];
    const lapses = Math.max(0, Number(review.lapses) || 0);
    if (!local && !lapses && review.lastResult !== 'wrong') continue;
    // This device recorded the latest answer (allow a second of clock skew between the two writes).
    const isCurrent = Boolean(local) && time(local.t) >= time(review.lastReviewedAt) - 1000;
    let streak;
    let clearedAt = null;
    if (review.lastResult === 'wrong') streak = 0;
    else if (isCurrent) {
      streak = local.s;
      clearedAt = local.c;
    } else streak = streakFromReview(review);
    if (!clearedAt && streak >= CLEAR_AFTER) clearedAt = isCurrent ? local.t : review.lastReviewedAt || null;
    const wrongTimes = Math.max(lapses, local?.w || 0, review.lastResult === 'wrong' ? 1 : 0);
    entries.push({
      key: review.key,
      review,
      lessonId: String(review.lessonId || ''),
      categoryId: String(review.categoryId || 'other'),
      streak: Math.min(streak, CLEAR_AFTER),
      learned: Boolean(clearedAt),
      learnedAt: clearedAt,
      wrongTimes,
      leech: wrongTimes >= LEECH_LAPSES,
      lastAt: Math.max(time(review.lastReviewedAt), time(local?.t)),
      due: time(review.dueAt) > 0 && time(review.dueAt) <= nowTime,
      drill: drillKind(review),
    });
  }
  return entries.sort(compareEntries);
}

/** Being fixed first, the hardest and most recent first; learned items by when they were learned. */
export function compareEntries(a, b) {
  return Number(a.learned) - Number(b.learned)
    || (a.learned ? time(b.learnedAt) - time(a.learnedAt) : 0)
    || Number(b.leech) - Number(a.leech)
    || a.streak - b.streak
    || b.lastAt - a.lastAt
    || a.key.localeCompare(b.key);
}

/** Counts for the header and the skill filter. */
export function summarizeNotebook(entries) {
  const summary = { active: 0, learned: 0, leeches: 0, drillable: 0, byCategory: {} };
  for (const entry of entries || []) {
    const bucket = summary.byCategory[entry.categoryId] ||= { active: 0, learned: 0 };
    if (entry.learned) {
      summary.learned += 1;
      bucket.learned += 1;
      continue;
    }
    summary.active += 1;
    bucket.active += 1;
    if (entry.leech) summary.leeches += 1;
    if (entry.drill) summary.drillable += 1;
  }
  return summary;
}

/** Entries matching a skill ('' = all), a lesson ('' = all) and a status ('active' | 'learned'). */
export function filterNotebook(entries, { categoryId = '', lessonId = '', status = 'active' } = {}) {
  return (entries || []).filter((entry) => (!categoryId || entry.categoryId === categoryId)
    && (!lessonId || entry.lessonId === lessonId)
    && (status === 'learned' ? entry.learned : !entry.learned));
}

/**
 * One drill round: items being fixed that can be practised here, leeches held back to
 * at most two per round (they need the lesson more than repetition), the rest by priority.
 */
export function pickDrillRound(entries, { size = 10, categoryId = '', lessonId = '' } = {}) {
  const pool = filterNotebook(entries, { categoryId, lessonId, status: 'active' }).filter((entry) => entry.drill);
  const leeches = pool.filter((entry) => entry.leech).slice(0, 2);
  const rest = pool.filter((entry) => !entry.leech);
  return [...rest, ...leeches].sort(compareEntries).slice(0, Math.max(1, size));
}

/**
 * Where a wrongly answered item goes back into a running round: a few questions later
 * (never straight away, so the answer is not just still in mind), at most once.
 * Returns the new queue.
 */
export function requeueAfterMistake(queue, index, { gap = 3, alreadyRequeued = false } = {}) {
  if (alreadyRequeued || index < 0 || index >= queue.length) return queue;
  const next = [...queue];
  const position = Math.min(next.length, index + 1 + gap);
  next.splice(position, 0, { ...queue[index], retry: true });
  return next;
}

// --- across devices (js/study-state-sync.js) ------------------------------------

/** Entries that follow the account: the newest this many (a few dozen KB at most). */
export const NOTEBOOK_SYNC_LIMIT = 400;

/**
 * The newest entries as synced items: { key: { t: last answer (ms), v: [streak, wrong count,
 * learned at in seconds or 0] } }.
 */
export function notebookSyncItems(notebook, limit = NOTEBOOK_SYNC_LIMIT) {
  const entries = Object.entries(normalizeNotebook(notebook).items)
    .sort(([keyA, a], [keyB, b]) => time(b.t) - time(a.t) || (keyA < keyB ? -1 : 1))
    .slice(0, Math.max(0, limit));
  const items = {};
  for (const [key, entry] of entries) {
    items[key] = { t: time(entry.t), v: [entry.s, entry.w, entry.c ? Math.floor(time(entry.c) / 1000) : 0] };
  }
  return items;
}

/** One synced item back into an entry, or null when it is malformed. */
export function entryFromSyncItem(item) {
  const t = Number(item?.t);
  const v = item?.v;
  if (!Number.isFinite(t) || t <= 0 || !Array.isArray(v) || v.length < 3) return null;
  const learned = Number(v[2]);
  return normalizeNotebook({ items: { x: {
    s: v[0], w: v[1], t: new Date(t).toISOString(), c: Number.isFinite(learned) && learned > 0 ? new Date(learned * 1000).toISOString() : null,
  } } }).items.x;
}

/**
 * Lays synced items over the local notebook: an item replaces the local entry when its last
 * answer is newer; nothing local is removed except by the capacity limit. Returns
 * { notebook, changed } (the keys that changed).
 */
export function mergeNotebookItems(notebook, items) {
  const next = normalizeNotebook(notebook);
  const changed = [];
  for (const [key, item] of Object.entries(items || {})) {
    if (!key || item?.v == null) continue;
    const entry = entryFromSyncItem(item);
    if (!entry) continue;
    const local = next.items[key];
    if (local && time(local.t) >= time(entry.t)) continue;
    next.items[key] = entry;
    changed.push(key);
  }
  return { notebook: changed.length ? prune(next) : next, changed };
}

// --- storage -----------------------------------------------------------------

export function createNotebookStore(storage = globalThis.localStorage, { notify = defaultNotify } = {}) {
  const read = () => {
    try { return normalizeNotebook(JSON.parse(storage?.getItem(NOTEBOOK_STORAGE_KEY) || 'null')); } catch { return emptyNotebook(); }
  };
  const write = (notebook) => {
    try { storage?.setItem(NOTEBOOK_STORAGE_KEY, JSON.stringify(notebook)); } catch { /* storage full or blocked */ }
    return notebook;
  };
  return {
    read,
    /** Feeds one recorded answer in; returns true when it moved the item to "Đã thuộc". */
    record(review, now = new Date()) {
      const before = read();
      const had = JSON.stringify(before.items[review?.key] || null);
      const { notebook, cleared } = applyAnswer(before, review, now);
      if (JSON.stringify(notebook.items[review?.key] || null) !== had) {
        write(notebook);
        notify({ key: review.key, cleared });
      }
      return cleared;
    },
    restore(key, now = new Date()) {
      write(restoreItem(read(), key, now));
      notify({ key, restored: true });
    },
  };
}

function defaultNotify(detail) {
  if (typeof window === 'undefined' || typeof CustomEvent !== 'function') return;
  window.dispatchEvent(new CustomEvent(NOTEBOOK_CHANGED_EVENT, { detail }));
}

export const notebookStore = createNotebookStore();
