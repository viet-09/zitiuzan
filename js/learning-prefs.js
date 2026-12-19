// js/learning-prefs.js — small study preferences: the listening speed and the items last
// opened from the quick search. The key is account-scoped (js/account-storage.js), so
// preview keeps none of it and a sign-out clears it. Since v52 both follow the account to
// the learner's other devices (js/study-state-sync.js); every change is announced so the
// sync can send it.

import { announceStudyStateChange } from './account-storage.js';

export const LEARNING_PREFS_KEY = 'n2_learning_prefs_v1';
/** Recent quick-search items kept (and synced) at most. */
export const RECENT_SEARCH_MAX = 12;

export function readLearningPrefs(storage = globalThis.localStorage) {
  try {
    const value = JSON.parse(storage?.getItem(LEARNING_PREFS_KEY) || 'null');
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

export function updateLearningPrefs(patch, storage = globalThis.localStorage, { announce = true } = {}) {
  const next = { ...readLearningPrefs(storage), ...patch };
  for (const [key, value] of Object.entries(next)) if (value === undefined) delete next[key];
  try { storage?.setItem(LEARNING_PREFS_KEY, JSON.stringify(next)); } catch { /* storage full or blocked */ }
  if (announce) announceStudyStateChange({ key: LEARNING_PREFS_KEY });
  return next;
}

/** A listening speed as stored and synced: a sane playback rate, or undefined. */
export function normalizeListeningRate(value) {
  const rate = Number(value);
  return Number.isFinite(rate) && rate >= 0.5 && rate <= 2 ? Math.round(rate * 100) / 100 : undefined;
}

/** Recent quick-search ids as stored and synced: short unique strings, newest first. */
export function normalizeRecentSearch(value) {
  if (!Array.isArray(value)) return [];
  const ids = value.filter((id) => typeof id === 'string' && id && id.length <= 120 && !/[\u0000-\u001f]/.test(id));
  return [...new Set(ids)].slice(0, RECENT_SEARCH_MAX);
}
