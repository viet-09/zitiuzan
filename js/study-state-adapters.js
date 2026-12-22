// js/study-state-adapters.js — what js/study-state-sync.js syncs: one adapter per key, which reads
// a store as the account keeps it and writes back what other devices did, checked as the app
// itself would store it. A key is a value or a set of items. Most share the learner's one
// document; a set that can outgrow it (`rows`) has a row an item (public.user_study_items).

import { writeDurably } from './account-storage.js';
import { DICTATION_CAPACITY, DICTATION_CHANGED_EVENT, DICTATION_STORAGE_KEY } from './dictation-records.js';
import { normalizeListeningRate, normalizeRecentSearch, readLearningPrefs, updateLearningPrefs } from './learning-prefs.js';
import {
  NOTEBOOK_CHANGED_EVENT, NOTEBOOK_STORAGE_KEY, mergeNotebookItems, normalizeNotebook, notebookSyncItems,
} from './mistake-notebook.js';
import { BOOKMARK_STORAGE_KEY } from './learning-state.js';
import { normalizeScheduler } from './review-load.js';
import { normalizeResume } from './resume.js';
import { MINED_KEY, mergeMinedItems, minedSyncItems } from './mined-store.js';
import { SHADOWING_SESSION_KEY, mergeShadowingItems, shadowingSyncItems } from './shadowing-store.js';

export const isPlainObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
export const jsonText = (value) => JSON.stringify(value ?? null);
const STUDY_MINUTE_OPTIONS = [15, 30, 60, 90];

const settingsValue = (field, normalize, { defaultValue, ...extra } = {}) => ({
  key: field,
  kind: 'value',
  read: (ctx) => {
    const value = normalize(ctx.settings.get()[field]);
    return value === undefined || jsonText(value) === jsonText(defaultValue) ? undefined : value;
  },
  apply: (ctx, value) => {
    const next = value == null ? undefined : normalize(value);
    if (value != null && next === undefined) return false;
    ctx.settings.set({ [field]: next });
    return true;
  },
  ...extra,
});

const normalizeStudyMinutes = (value) => (STUDY_MINUTE_OPTIONS.includes(Number(value)) ? Number(value) : undefined);
const normalizeStudyFocus = (value) => (typeof value === 'string' && /^[A-Za-z0-9_-]{0,32}$/.test(value) ? value : undefined);
function normalizeStartWeeks(value) {
  if (!isPlainObject(value)) return undefined;
  const weeks = {};
  for (const [category, week] of Object.entries(value).slice(0, 12)) {
    const number = Number(week);
    if (/^[a-z]{1,24}$/.test(category) && Number.isInteger(number) && number >= 1 && number <= 99) weeks[category] = number;
  }
  return weeks;
}
const normalizeOnboarding = (value) => (value === 'done' || value === 'skipped' ? value : undefined);
const normalizeSchedulerValue = (value) => (isPlainObject(value) ? normalizeScheduler(value) : undefined);
function normalizePet(value) {
  const id = /^[A-Za-z0-9_-]{1,40}$/;
  if (!isPlainObject(value) || !id.test(value.petType || '')) return undefined;
  return { petType: value.petType, petSkin: id.test(value.petSkin || '') ? value.petSkin : '' };
}
const normalizeLessonId = (value) => (typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value) ? value : '');

export function readStoredJSON(storage, key, fallback) {
  try {
    const value = JSON.parse(storage?.getItem(key) || 'null');
    return value ?? fallback;
  } catch {
    return fallback;
  }
}

export function dispatch(type, detail) {
  try {
    if (typeof window !== 'undefined' && typeof CustomEvent === 'function') window.dispatchEvent(new CustomEvent(type, { detail }));
  } catch { /* announcing is best effort */ }
}

/**
 * A set as its store holds it, worked out again only when the stored text changed, with what
 * each item is compared by (`sig`): this runs after every click, and a store can hold
 * thousands of entries.
 */
function storedItems(key, build) {
  let memo = null;
  return ({ storage }) => {
    let raw = null;
    try { raw = storage?.getItem(key) ?? null; } catch { /* blocked: read as empty */ }
    if (memo?.storage === storage && memo.raw === raw) return memo.items;
    let value = null;
    try { value = JSON.parse(raw); } catch { /* unreadable: empty */ }
    const items = build(value);
    for (const item of Object.values(items)) item.sig ||= jsonText([item.t, item.v]);
    memo = { storage, raw, items: Object.freeze(items) };
    return items;
  };
}

/** Writes what other devices did; false when it changed nothing here. Not fitting is an error: it is asked for again. */
function store(ctx, key, value) {
  if (!value) return false;
  if (!writeDurably(ctx.storage, key, JSON.stringify(value))) throw new Error('storage is full');
  return true;
}

/**
 * Nghe chép records: per track the account keeps [best score, attempts] and when it was last
 * practised; the per-line scores stay on the device that made them (they would not fit the
 * document). The newest this many tracks travel (every track of the book fits, a few KB).
 */
export const DICTATION_SYNC_LIMIT = 120;
const clampScore = (value) => Math.max(0, Math.min(100, Math.round(Number(value) || 0)));
const countOf = (value) => Math.max(0, Math.floor(Number(value) || 0));

function dictationSyncItems(value) {
  const rows = [];
  for (const [key, item] of Object.entries(isPlainObject(value?.items) ? value.items : {})) {
    const t = Date.parse(item?.t);
    if (!key.includes('|') || key.length > 160 || !Number.isFinite(t) || t <= 0) continue;
    rows.push([key, { t, v: [clampScore(item.best), countOf(item.n)] }]);
  }
  rows.sort(([a, x], [b, y]) => y.t - x.t || (a < b ? -1 : 1));
  return Object.fromEntries(rows.slice(0, DICTATION_SYNC_LIMIT));
}

/** Luyện theo dạng (js/exam-drill.js): { "type|sitting": { t: when the set was done, v: [right, questions] } }. */
export const EXAM_DRILL_STORAGE_KEY = 'n2_exam_drill_v1';
/** Sets that travel: the newest this many, about 11 KB. */
const EXAM_DRILL_SYNC_LIMIT = 200;
const isDrillSet = (key, item) => /^[a-z-]+\|\d{4}-\d{2}$/.test(key) && item?.t > 0
  && Array.isArray(item.v) && item.v.length === 2 && item.v.every((count) => Number.isInteger(count) && count >= 0);

/** The sets done, newest first; anything malformed is left out. */
export function readExamDrills(storage = globalThis.localStorage) {
  const stored = readStoredJSON(storage, EXAM_DRILL_STORAGE_KEY, null);
  return Object.fromEntries(Object.entries(isPlainObject(stored) ? stored : {})
    .filter(([key, item]) => isDrillSet(key, item)).sort(([, a], [, b]) => b.t - a.t));
}

export const ADAPTERS = Object.freeze([
  {
    key: 'bookmarks',
    kind: 'set',
    tombstones: true,
    readItems: (ctx) => {
      const ids = readStoredJSON(ctx.storage, BOOKMARK_STORAGE_KEY, []);
      const items = {};
      for (const id of Array.isArray(ids) ? ids : []) if (normalizeLessonId(id)) items[id] = { v: 1 };
      return items;
    },
    applyItems: (ctx, items) => {
      const stored = readStoredJSON(ctx.storage, BOOKMARK_STORAGE_KEY, []);
      const current = Array.isArray(stored) ? stored.filter((id) => typeof id === 'string' && id) : [];
      const added = Object.entries(items).filter(([id, item]) => item.v !== null && normalizeLessonId(id) && !current.includes(id))
        .sort(([, a], [, b]) => a.t - b.t).map(([id]) => id);
      const next = [...current.filter((id) => items[id]?.v !== null || !(id in items)), ...added];
      if (jsonText(next) === jsonText(current)) return false;
      writeDurably(ctx.storage, BOOKMARK_STORAGE_KEY, JSON.stringify(next));
      return true;
    },
  },
  {
    key: 'notebook',
    kind: 'set',
    rows: true, // since v86: the document had room for the newest 400 entries
    tombstones: false,
    // Item times are the entries' own (the last answer), on this device's clock.
    intrinsicTimes: true,
    readItems: storedItems(NOTEBOOK_STORAGE_KEY, notebookSyncItems),
    applyItems: (ctx, items) => {
      const local = {};
      // Server times to this device's clock.
      for (const [key, item] of Object.entries(items)) local[key] = { t: item.t - ctx.offset, v: item.v };
      const { notebook, changed } = mergeNotebookItems(normalizeNotebook(readStoredJSON(ctx.storage, NOTEBOOK_STORAGE_KEY, null)), local);
      if (!changed.length) return false;
      store(ctx, NOTEBOOK_STORAGE_KEY, notebook);
      dispatch(NOTEBOOK_CHANGED_EVENT, { synced: true, keys: changed });
      return true;
    },
  },
  {
    key: 'dictation',
    kind: 'set',
    tombstones: false,
    // Item times are when the track was last practised, on this device's clock.
    intrinsicTimes: true,
    readItems: storedItems(DICTATION_STORAGE_KEY, dictationSyncItems),
    ahead: (mine, theirs) => Array.isArray(theirs?.v) && (mine.v[0] > theirs.v[0] || mine.v[1] > theirs.v[1]),
    applyItems: (ctx, items) => {
      const stored = readStoredJSON(ctx.storage, DICTATION_STORAGE_KEY, null);
      const records = isPlainObject(stored?.items) ? { v: 1, items: { ...stored.items } } : { v: 1, items: {} };
      const changed = [];
      for (const [key, item] of Object.entries(items)) {
        if (!key.includes('|') || !Array.isArray(item?.v) || item.v.length < 2 || !item.v.slice(0, 2).every(Number.isFinite)) continue;
        const t = Math.floor(item.t - ctx.offset);
        if (!(t > 0)) continue;
        const local = isPlainObject(records.items[key]) ? records.items[key] : null;
        const localT = Date.parse(local?.t) || 0;
        const best = Math.max(clampScore(local?.best), clampScore(item.v[0]));
        const n = Math.max(countOf(local?.n), countOf(item.v[1]));
        // Better than what came: a second later than it, so the account takes this one back.
        const at = Math.max(localT, best > clampScore(item.v[0]) || n > countOf(item.v[1]) ? t + 1_000 : t);
        if (local && localT === at && clampScore(local.best) === best && countOf(local.n) === n) continue;
        records.items[key] = { ...(local || { lines: {} }), t: new Date(at).toISOString(), n, best };
        changed.push(key);
      }
      if (!changed.length) return false;
      const keys = Object.keys(records.items);
      if (keys.length > DICTATION_CAPACITY) {
        keys.sort((a, b) => (Date.parse(records.items[b].t) || 0) - (Date.parse(records.items[a].t) || 0))
          .slice(DICTATION_CAPACITY).forEach((key) => { delete records.items[key]; });
      }
      writeDurably(ctx.storage, DICTATION_STORAGE_KEY, JSON.stringify(records));
      dispatch(DICTATION_CHANGED_EVENT, { synced: true, keys: changed });
      return true;
    },
  },
  {
    key: 'examDrill',
    kind: 'set',
    tombstones: false,
    intrinsicTimes: true,
    readItems: (ctx) => Object.fromEntries(Object.entries(readExamDrills(ctx.storage)).slice(0, EXAM_DRILL_SYNC_LIMIT)),
    applyItems: (ctx, items) => {
      const sets = readExamDrills(ctx.storage);
      const newer = Object.entries(items).map(([key, item]) => [key, { t: Math.floor(item.t - ctx.offset), v: item.v }])
        .filter(([key, item]) => isDrillSet(key, item) && !(sets[key]?.t >= item.t));
      if (!newer.length) return false;
      writeDurably(ctx.storage, EXAM_DRILL_STORAGE_KEY, JSON.stringify({ ...sets, ...Object.fromEntries(newer) }));
      return true;
    },
  },
  {
    key: 'savedSentences',
    kind: 'set',
    rows: true,
    tombstones: true,
    readItems: storedItems(MINED_KEY, minedSyncItems),
    applyItems: (ctx, items) => store(ctx, MINED_KEY, mergeMinedItems(readStoredJSON(ctx.storage, MINED_KEY, null), items)),
  },
  {
    key: 'shadowing',
    kind: 'set',
    rows: true,
    tombstones: true,
    intrinsicTimes: true,
    readItems: storedItems(SHADOWING_SESSION_KEY, shadowingSyncItems),
    applyItems: (ctx, items) => store(ctx, SHADOWING_SESSION_KEY, mergeShadowingItems(readStoredJSON(ctx.storage, SHADOWING_SESSION_KEY, null), items, ctx.offset)),
  },
  settingsValue('resume', (value) => normalizeResume(value) || undefined, {
    // Made before this device knew the account's document: its own time decides.
    seedTime: (value) => Date.parse(value.at) || 1,
  }),
  settingsValue('scheduler', normalizeSchedulerValue, { defaultValue: normalizeScheduler(null) }),
  settingsValue('studyMinutes', normalizeStudyMinutes, { defaultValue: 30 }),
  settingsValue('studyFocus', normalizeStudyFocus, { defaultValue: '' }),
  settingsValue('startWeeks', normalizeStartWeeks, { defaultValue: {} }),
  // A finished or skipped guide is never offered again on another device, but a device
  // that already has an answer of its own (or was asked to show it again) keeps it.
  // Asking to see the guide again stays on the device that asked (sticky: never sent as a removal).
  settingsValue('onboarding', normalizeOnboarding, { fillOnly: (ctx) => Boolean(ctx.settings.get().onboarding), sticky: true }),
  {
    key: 'pet',
    kind: 'value',
    read: (ctx) => {
      const settings = ctx.settings.get();
      return settings.petType ? normalizePet({ petType: settings.petType, petSkin: settings.petSkin }) : undefined;
    },
    apply: (ctx, value) => {
      const pet = normalizePet(value);
      if (!pet) return false;
      ctx.settings.set({ petType: pet.petType, petSkin: pet.petSkin || undefined });
      return true;
    },
  },
  {
    key: 'listeningRate',
    kind: 'value',
    read: (ctx) => {
      const rate = normalizeListeningRate(readLearningPrefs(ctx.storage).listeningRate);
      return rate === 1 ? undefined : rate;
    },
    apply: (ctx, value) => {
      const rate = value == null ? undefined : normalizeListeningRate(value);
      if (value != null && rate === undefined) return false;
      updateLearningPrefs({ listeningRate: rate }, ctx.storage, { announce: false });
      return true;
    },
  },
  {
    key: 'recentSearch',
    kind: 'value',
    read: (ctx) => {
      const ids = normalizeRecentSearch(readLearningPrefs(ctx.storage).recentSearch);
      return ids.length ? ids : undefined;
    },
    apply: (ctx, value) => {
      if (value != null && !Array.isArray(value)) return false;
      const ids = normalizeRecentSearch(value);
      updateLearningPrefs({ recentSearch: ids.length ? ids : undefined }, ctx.storage, { announce: false });
      return true;
    },
  },
]);

export const SYNCED_KEYS = Object.freeze(ADAPTERS.map((adapter) => adapter.key));
