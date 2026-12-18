// js/learning-prefs.js — small study preferences that follow the account on this
// device: the listening speed and the items last opened from the quick search.
// The key is account-scoped (js/account-storage.js), so preview keeps none of it and
// a sign-out clears it; it is not synced to the server.

export const LEARNING_PREFS_KEY = 'n2_learning_prefs_v1';

export function readLearningPrefs(storage = globalThis.localStorage) {
  try {
    const value = JSON.parse(storage?.getItem(LEARNING_PREFS_KEY) || 'null');
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

export function updateLearningPrefs(patch, storage = globalThis.localStorage) {
  const next = { ...readLearningPrefs(storage), ...patch };
  try { storage?.setItem(LEARNING_PREFS_KEY, JSON.stringify(next)); } catch { /* storage full or blocked */ }
  return next;
}
