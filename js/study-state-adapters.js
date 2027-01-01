// js/study-state-adapters.js — one adapter per synced key: reads a store as the
// account keeps it, writes back what other devices did, checked as the app would
// store it. Most keys share one document; `rows` sets have a row an item.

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
import {
  CLINIC_HIDE_DAYS, CLINIC_SHELVE_DAYS, CLINIC_SLOW_DAYS, CLINIC_STORAGE_KEY, normalizeClinicPlan,
} from './leech-clinic.js';
import { CONFUSABLE_EVIDENCE_KEY } from './confusable-pairs.js';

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

// A set as its store holds it, recomputed only when the stored text changed
// (this runs after every click; a store can hold thousands of entries).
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

// Writes what other devices did; false when nothing changed here.
function store(ctx, key, value) {
  if (!value) return false;
  if (!writeDurably(ctx.storage, key, JSON.stringify(value))) throw new Error('storage is full');
  return true;
}

// Nghe chép: per track [best, attempts] + last practised; per-line scores stay
// on the device that made them. This many newest tracks travel (a few KB).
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

// v98: clinic plan + confusable evidence sync too. Clinic: one item per
// slowed/shelved entry, v=[until,mode], timed when the learner acted (until
// minus the mode's days) so an old plan seeds with real times; hiding is the
// reserved item __hide, keep/unhide tombstones. Evidence: v=[n,lastDay],
// timed at that day plus n; counts only grow.
// v106: document times are server-clock: reading adds ctx.offset to
// until/hideUntil (as capture does for item.t); applying subtracts it from
// item.t and until/hideUntil, like notebook/dictation.
const CLINIC_DAYS = { slow: CLINIC_SLOW_DAYS, shelve: CLINIC_SHELVE_DAYS, hide: CLINIC_HIDE_DAYS };
const clinicItem = (until, mode, offset = 0) => ({ t: until - CLINIC_DAYS[mode] * 864e5, v: [until + offset, mode] });
const isClinicValue = (v) => Array.isArray(v) && v[0] > 0 && Number.isFinite(v[0]) && Object.hasOwn(CLINIC_DAYS, v[1]);
function clinicSyncItems(value, offset = 0) {
  const plan = normalizeClinicPlan(value); const items = {};
  for (const [key, item] of Object.entries(plan.items)) if (key.length <= 160) items[key] = clinicItem(item.until, item.mode, offset);
  if (plan.hideUntil > 0) items.__hide = clinicItem(plan.hideUntil, 'hide', offset);
  return items;
}
const isEvidenceValue = (v) => Array.isArray(v) && Number.isInteger(v[0]) && v[0] >= 1 && v[0] <= 999
  && typeof v[1] === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v[1]) && Number.isFinite(Date.parse(`${v[1]}T00:00:00Z`));
function evidencePairs(value) {
  const pairs = {};
  for (const [id, e] of Object.entries(isPlainObject(value?.pairs) ? value.pairs : {})) {
    if (id && id.length <= 160 && isEvidenceValue([e?.n, e?.lastDay])) pairs[id] = { n: e.n, lastDay: e.lastDay };
  }
  return pairs;
}

// v99: AI-written practice questions sync too, one item per kept question,
// v=[prompt,options,answerIndex,explanationVi,lessonId,about], timed at addedAt.
// Sixty maximum-size questions would outgrow the key's 40,000-byte server cap many
// times over, so only the newest fitting this bound travel (the newest always does);
// one pushed out is tombstoned elsewhere, like one past the local cap of 60. The key
// and cap mirror js/ai-practice.js, not imported: that module renders, and this graph
// is the first screen's.
const AI_PRACTICE_STORAGE_KEY = 'n2_ai_practice_v1';
const AI_PRACTICE_MAX = 60;
const encoder = typeof TextEncoder === 'function' ? new TextEncoder() : null;
const byteLength = (text) => (encoder ? encoder.encode(text).length : text.length);
const practiceText = (value, max) => (typeof value === 'string' ? value.slice(0, max) : null);
const practiceQuestion = (v) => `${v[0]}\u0000${v[1].join('\u0000')}`;
const isPracticeId = (id) => typeof id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(id);
const byNewest = (a, b) => b.t - a.t || (a.id < b.id ? -1 : 1);
function normalizePracticeValue(v) {
  const prompt = Array.isArray(v) ? practiceText(v[0], 400) : null;
  const options = Array.isArray(v?.[1]) && v[1].length >= 2 && v[1].length <= 4
    ? v[1].map((option) => practiceText(option, 120)) : null;
  if (!prompt || !options?.every(Boolean)) return null;
  if (!Number.isInteger(v[2]) || v[2] < 0 || v[2] >= options.length) return null;
  return [prompt, options, v[2], practiceText(v[3], 400) || '',
    /^[kvgrl][1-9]\d?d[1-9]\d?$/.test(v[4] || '') ? v[4] : '', practiceText(v[5], 120) || ''];
}
/** Kept questions as rows, newest first; malformed or duplicate ones left out. */
function practiceEntries(value) {
  const rows = [];
  for (const e of Array.isArray(value) ? value : []) {
    const t = Date.parse(e?.addedAt);
    const v = isPracticeId(e?.id) && t > 0 && normalizePracticeValue(
      [e.prompt, e.options, e.answerIndex, e.explanationVi, e.lessonId, e.about]);
    if (v) rows.push({ id: e.id, t, v });
  }
  const seen = new Set();
  return rows.sort(byNewest).filter(({ id, v }) => {
    const question = practiceQuestion(v);
    if (seen.has(id) || seen.has(question)) return false;
    seen.add(id); seen.add(question);
    return true;
  });
}
function practiceSyncItems(value, ledger = {}) {
  const items = {}; let size = 2;
  for (const { id, t: added, v } of practiceEntries(value)) {
    // Rescued: travels newer than the legacy tombstone; addedAt unchanged.
    const t = Math.max(added, Number(ledger.rescued?.[id]) || 0);
    const cost = byteLength(jsonText(id)) + byteLength(jsonText({ t, v })) + 2;
    if (size > 2 && size + cost > 24_000) break;
    items[id] = { t, v }; size += cost;
  }
  // Only real deletions travel (sentinel old builds ignore).
  const deleted = Object.entries(ledger.deleted || {})
    .filter(([id, t]) => isPracticeId(id) && Number(t) > 0 && !(id in items))
    .sort((a, b) => b[1] - a[1]).slice(0, 200);
  for (const [id, t] of deleted) items[id] = { t: Math.floor(t), v: ['__deleted__'] };
  return items;
}
const PRACTICE_SYNC_KEY = 'n2_ai_practice_sync_v1';
const practiceLedger = (ctx) => {
  const raw = readStoredJSON(ctx.storage, PRACTICE_SYNC_KEY, null);
  return raw && typeof raw === 'object' ? raw : {};
};
function writePracticeLedger(ctx, ledger) {
  for (const part of ['deleted', 'rescued']) ledger[part] = Object.fromEntries(
    Object.entries(ledger[part] || {}).sort((a, b) => b[1] - a[1]).slice(0, 500));
  writeDurably(ctx.storage, PRACTICE_SYNC_KEY, JSON.stringify(ledger));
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
  {
    key: 'clinicPlan', kind: 'set', tombstones: true, intrinsicTimes: true,
    // Not storedItems: synced until depends on ctx.offset; the plan is small.
    readItems: (ctx) => {
      const items = clinicSyncItems(readStoredJSON(ctx.storage, CLINIC_STORAGE_KEY, null), ctx.offset || 0);
      for (const item of Object.values(items)) item.sig = jsonText([item.t, item.v]);
      return items;
    },
    ahead: (mine, theirs, ctx) => mine.t > (theirs ? theirs.t - (ctx?.offset || 0) : 0),
    applyItems: (ctx, items) => {
      const offset = ctx.offset || 0;
      const before = normalizeClinicPlan(readStoredJSON(ctx.storage, CLINIC_STORAGE_KEY, null));
      const plan = normalizeClinicPlan(before); const local = clinicSyncItems(plan);
      for (const [key, item] of Object.entries(items)) {
        // Server clock to this device's, for the comparison and the plan alike.
        if (!key || key.length > 160 || !Number.isFinite(item?.t) || item.t - offset < (local[key]?.t ?? 0)) continue;
        if (item.v === null) { if (key === '__hide') plan.hideUntil = 0; else delete plan.items[key]; }
        else if (isClinicValue(item.v) && (key === '__hide') === (item.v[1] === 'hide')) {
          if (key === '__hide') plan.hideUntil = item.v[0] - offset;
          else plan.items[key] = { until: item.v[0] - offset, mode: item.v[1] };
        }
      }
      const next = normalizeClinicPlan(plan);
      return jsonText(next) !== jsonText(before) && store(ctx, CLINIC_STORAGE_KEY, next);
    },
  },
  {
    key: 'confusableEvidence', kind: 'set', tombstones: false, intrinsicTimes: true,
    readItems: storedItems(CONFUSABLE_EVIDENCE_KEY, (value) => Object.fromEntries(
      Object.entries(evidencePairs(value)).map(([id, e]) => [id, { t: Date.parse(`${e.lastDay}T00:00:00Z`) + e.n, v: [e.n, e.lastDay] }]))),
    ahead: (mine, theirs) => mine.v[0] > (isEvidenceValue(theirs?.v) ? theirs.v[0] : 0),
    applyItems: (ctx, items) => {
      const pairs = evidencePairs(readStoredJSON(ctx.storage, CONFUSABLE_EVIDENCE_KEY, null));
      let changed = false;
      for (const [id, item] of Object.entries(items)) {
        if (!id || id.length > 160 || !isEvidenceValue(item?.v)) continue;
        const [n, lastDay] = item.v;
        if (!pairs[id] || n > pairs[id].n || (n === pairs[id].n && lastDay > pairs[id].lastDay)) {
          pairs[id] = { n, lastDay }; changed = true;
        }
      }
      return changed && store(ctx, CONFUSABLE_EVIDENCE_KEY, { v: 1, pairs });
    },
  },
  {
    // v105: absence from the window is not a deletion.
    key: 'aiPractice', kind: 'set', tombstones: false, intrinsicTimes: true,
    readItems: (ctx) => practiceSyncItems(readStoredJSON(ctx.storage, AI_PRACTICE_STORAGE_KEY, []), practiceLedger(ctx)),
    ahead: (mine, theirs) => theirs?.v === null || mine.t > (theirs?.t ?? 0),
    applyItems: (ctx, items) => {
      const stored = readStoredJSON(ctx.storage, AI_PRACTICE_STORAGE_KEY, []);
      const before = Array.isArray(stored) ? stored : [];
      const kept = new Map(practiceEntries(before).map((row) => [row.id, row]));
      const questions = new Set([...kept.values()].map((row) => practiceQuestion(row.v)));
      const ledger = practiceLedger(ctx);
      let ledgerChanged = false;
      for (const [id, item] of Object.entries(items)) {
        const t = Math.floor(item?.t - ctx.offset); // server clock to this device's
        if (!isPracticeId(id) || !Number.isFinite(t)) continue;
        const row = kept.get(id);
        if (item.v === null) {
          // Legacy tombstone may be the window bug: keep + rescue.
          if (row && t >= row.t && !(Number(ledger.rescued?.[id]) > t)) {
            ledger.rescued = { ...(ledger.rescued || {}), [id]: t + 1 };
            ledgerChanged = true;
          }
        } else if (Array.isArray(item.v) && item.v[0] === '__deleted__') {
          if (row && t < row.t) continue; // kept again after the deletion
          if (row) { kept.delete(id); questions.delete(practiceQuestion(row.v)); }
          if (t > (Number(ledger.deleted?.[id]) || 0)) {
            ledger.deleted = { ...(ledger.deleted || {}), [id]: t };
            ledgerChanged = true;
          }
        } else if (!kept.has(id) && t > 0) {
          const v = normalizePracticeValue(item.v);
          if (v && !questions.has(practiceQuestion(v))) {
            kept.set(id, { id, t, v });
            questions.add(practiceQuestion(v));
          }
        }
      }
      if (ledgerChanged) writePracticeLedger(ctx, ledger);
      const next = [...kept.values()].sort(byNewest)
        .slice(0, AI_PRACTICE_MAX)
        .map(({ id, t, v }) => ({
          id, prompt: v[0], options: v[1], answerIndex: v[2], explanationVi: v[3],
          lessonId: v[4], about: v[5], addedAt: new Date(t).toISOString(), source: 'ai',
        }));
      return jsonText(next) !== jsonText(before) && store(ctx, AI_PRACTICE_STORAGE_KEY, next);
    },
  },
  settingsValue('resume', (value) => normalizeResume(value) || undefined, {
    // Made before this device knew the account's document: its own time decides.
    seedTime: (value) => Date.parse(value.at) || 1,
  }),
  settingsValue('scheduler', normalizeSchedulerValue, { defaultValue: normalizeScheduler(null) }),
  settingsValue('studyMinutes', normalizeStudyMinutes, { defaultValue: 30 }),
  settingsValue('studyFocus', normalizeStudyFocus, { defaultValue: '' }),
  settingsValue('startWeeks', normalizeStartWeeks, { defaultValue: {} }),
  // A finished/skipped guide is not offered again elsewhere; a device with its
  // own answer keeps it. Asking to see it again stays local (sticky).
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
