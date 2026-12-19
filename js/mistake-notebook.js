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
  // The text of each "Câu này nghe khó" line, on this device only (the key finds it again).
  if (value.marks && typeof value.marks === 'object') {
    for (const [key, text] of Object.entries(value.marks)) {
      if (isListeningMark(key) && typeof text === 'string' && text && notebook.items[key]) (notebook.marks ||= {})[key] = text.slice(0, 600);
    }
  }
  return notebook;
}

function prune(notebook) {
  const keys = Object.keys(notebook.items);
  if (keys.length <= NOTEBOOK_CAPACITY) return notebook;
  keys.sort((a, b) => time(notebook.items[b].t) - time(notebook.items[a].t))
    .slice(NOTEBOOK_CAPACITY)
    .forEach((key) => {
      delete notebook.items[key];
      if (notebook.marks) delete notebook.marks[key];
    });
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
  entries.push(...listeningMarkEntries(stored));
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

// --- "Câu này nghe khó": listening lines (js/listening-practice.js) ------------------
//
// A line of a listening transcript the learner marked as hard to hear is an item of its
// own, with no spaced-repetition record behind it: its entry lives in the same items under
// a key of its own (so it follows the account like any entry), and it moves on like the
// others, through dictations of that line (heard right: HEARD_RIGHT % or better).

export const LISTENING_MARK_PREFIX = 'listen:';

export const isListeningMark = (key) => typeof key === 'string' && key.startsWith(LISTENING_MARK_PREFIX);

/** The key of one line: lesson, CD track, line id (js/dictation.js) and a fingerprint of its text. */
export function listeningMarkKey({ lessonId, track, line, hash = '' }) {
  return `${LISTENING_MARK_PREFIX}${lessonId}|${track}|${line}|${hash}`;
}

/** { lessonId, track, line, hash } of a listening key, or null. */
export function parseListeningMarkKey(key) {
  if (!isListeningMark(key)) return null;
  const [lessonId, track, line, hash = ''] = key.slice(LISTENING_MARK_PREFIX.length).split('|');
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(lessonId || '') || !track || !/^\d+\.\d+$/.test(line || '')) return null;
  return { lessonId, track, line, hash };
}

/** Files a listening line: wrong once more, its streak back to 0 (learned or not). */
export function markListeningLine(notebook, key, text = '', now = new Date()) {
  if (!parseListeningMarkKey(key)) return notebook;
  const entry = notebook.items[key];
  notebook.items[key] = { s: 0, w: (entry?.w || 0) + 1, t: iso(now), c: null };
  if (text) (notebook.marks ||= {})[key] = String(text).slice(0, 600);
  return prune(notebook);
}

/** The learner says the line is clear now: it goes to "Đã thuộc" (and can be put back). */
export function unmarkListeningLine(notebook, key, now = new Date()) {
  const entry = notebook.items[key];
  if (!entry || entry.c) return notebook;
  notebook.items[key] = { ...entry, t: iso(now), c: iso(now) };
  return notebook;
}

/**
 * A dictation of a filed line. Lines never filed, or already learned, are left as they are;
 * a miss counts as one more wrong time; CLEAR_AFTER right in a row moves it to "Đã thuộc".
 */
export function applyListeningResult(notebook, key, correct, now = new Date()) {
  const entry = notebook.items[key];
  if (!parseListeningMarkKey(key) || !entry || entry.c) return { notebook, cleared: false };
  const at = iso(now);
  if (!correct) {
    notebook.items[key] = { s: 0, w: entry.w + 1, t: at, c: null };
    return { notebook, cleared: false };
  }
  const s = entry.s + 1;
  const cleared = s >= CLEAR_AFTER;
  notebook.items[key] = { s, w: entry.w, t: at, c: cleared ? at : null };
  return { notebook, cleared };
}

/**
 * The listening lines of a stored notebook as notebook entries. Their `review` is not a
 * spaced-repetition record: source 'listening-mark', the line's text as `prompt` when this
 * device knows it ('' when it was marked on another one), never drilled outside its lesson.
 */
export function listeningMarkEntries(stored) {
  const entries = [];
  for (const [key, local] of Object.entries(stored?.items || {})) {
    const parsed = parseListeningMarkKey(key);
    if (!parsed || !local) continue;
    const wrongTimes = Math.max(1, local.w || 0);
    entries.push({
      key,
      review: {
        key, lessonId: parsed.lessonId, categoryId: 'listening', source: 'listening-mark', prompt: stored.marks?.[key] || '',
        correctAnswer: '', track: parsed.track, line: parsed.line, lastReviewedAt: local.t,
      },
      lessonId: parsed.lessonId,
      categoryId: 'listening',
      streak: Math.min(local.s || 0, CLEAR_AFTER),
      learned: Boolean(local.c),
      learnedAt: local.c,
      wrongTimes,
      leech: wrongTimes >= LEECH_LAPSES,
      lastAt: time(local.t),
      due: false,
      drill: '',
      listening: parsed,
    });
  }
  return entries;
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
    /** "Câu này nghe khó": files a listening line (again). */
    markListening(key, text = '', now = new Date()) {
      write(markListeningLine(read(), key, text, now));
      notify({ key, listening: 'marked' });
    },
    /** "Đã nghe rõ": moves a marked line to "Đã thuộc". */
    unmarkListening(key, now = new Date()) {
      const before = read();
      if (!before.items[key] || before.items[key].c) return;
      write(unmarkListeningLine(before, key, now));
      notify({ key, listening: 'cleared' });
    },
    /** A dictation of a marked line: right (score ≥ HEARD_RIGHT) or not. Returns true when it moved it to "Đã thuộc". */
    listeningResult(key, correct, now = new Date()) {
      const before = read();
      const had = JSON.stringify(before.items[key] || null);
      const { notebook, cleared } = applyListeningResult(before, key, correct, now);
      if (JSON.stringify(notebook.items[key] || null) !== had) {
        write(notebook);
        notify({ key, cleared, listening: 'answered' });
      }
      return cleared;
    },
    /** 'active', 'learned' or '' for a listening line. */
    listeningState(key) {
      const entry = read().items[key];
      if (!entry) return '';
      return entry.c ? 'learned' : 'active';
    },
  };
}

function defaultNotify(detail) {
  if (typeof window === 'undefined' || typeof CustomEvent !== 'function') return;
  window.dispatchEvent(new CustomEvent(NOTEBOOK_CHANGED_EVENT, { detail }));
}

export const notebookStore = createNotebookStore();
