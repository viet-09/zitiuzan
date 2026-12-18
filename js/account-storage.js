// Account-safe local storage lifecycle helpers.
// The legacy migration marker is global to this browser: legacy data belongs
// to the first account that claims it and must never be replayed into a second
// account on the same device.

export const LEGACY_MIGRATION_MARKER = 'n2_migrated_v1';

export const USER_SCOPED_STORAGE_KEYS = Object.freeze([
  'n2_progress_v2',
  // Settings carry the exam target date, which is the previous learner's
  // exam schedule. It is synced per account (user_profiles.exam_target_date),
  // so it must not survive a sign-out into the next learner's session.
  'n2_settings_v2',
  'n2_streak_v2',
  'n2_tutor_v2',
  'n2_tutor_context_v2',
  'n2_tutor_memory_v2',
  'n2_voice_transcript_v2',
  'n2_kanji_gloss_v2',
  'n2_profile_v2',
  'n2_profile_prompt_seen_v2',
  'n2_completion_queue_v1',
  'n2_review_sync_queue_v1',
  'n2_reviews_v1',
  'n2_bookmarks_v1',
  'n2_exam_history_cache_v1',
  'n2_pet_memories_v1',
  'n2_kanji_sheet_v1',
  'n2_study_session_v1',
  // Per-day study activity behind the stats page, the exam plan's pace and the daily goal.
  'n2_activity_log_v1',
  // An in-progress mock exam (answers and clock), stamped with its owner.
  'n2_exam_session_v1',
  // Sổ lỗi sai: right answers in a row since each item's last mistake (js/mistake-notebook.js).
  'n2_mistake_notebook_v1',
  // Listening speed and the items last opened from the quick search (js/learning-prefs.js).
  'n2_learning_prefs_v1',
]);

/**
 * The offline write queues. Every entry carries the userId it was made by, and
 * every flush sends only the signed-in learner's own entries, so they are kept
 * when a session ends on its own (expired, revoked, signed out in another tab)
 * or another account signs in: the work syncs when its owner signs back in
 * instead of being lost. Only an explicit Sign Out, after the learner was told
 * what has not synced yet, deletes them.
 */
export const SYNC_QUEUE_KEYS = Object.freeze([
  'n2_completion_queue_v1',
  'n2_review_sync_queue_v1',
]);

export function shouldRunLegacyMigration(markerValue) {
  return markerValue == null || markerValue === '';
}

/**
 * Remove the account's local data. `keepQueues` keeps the owner-stamped offline
 * queues (see SYNC_QUEUE_KEYS) — used whenever the session ends without the
 * learner choosing to sign out.
 */
export function clearUserScopedStorage(storage = globalThis.localStorage, { keepQueues = false } = {}) {
  if (!storage) return;
  for (const key of USER_SCOPED_STORAGE_KEYS) {
    if (keepQueues && SYNC_QUEUE_KEYS.includes(key)) continue;
    try { storage.removeItem(key); } catch { /* storage may be blocked */ }
  }
}

/** Records which account the user-scoped keys belong to. Not itself cleared on sign-out. */
export const STORAGE_OWNER_KEY = 'n2_storage_owner_v1';

/**
 * Make the local user-scoped data belong to `userId`. Data recorded for another
 * account is wiped first; unowned data (from before the owner was recorded) is
 * kept for the account signing in. Returns true when something was wiped.
 */
export function claimUserScopedStorage(userId, storage = globalThis.localStorage) {
  if (!storage || !userId) return false;
  let owner = null;
  try { owner = storage.getItem(STORAGE_OWNER_KEY); } catch { /* storage may be blocked */ }
  const isForeign = Boolean(owner) && owner !== userId;
  if (isForeign) clearUserScopedStorage(storage, { keepQueues: true });
  try { storage.setItem(STORAGE_OWNER_KEY, userId); } catch { /* storage may be blocked */ }
  return isForeign;
}

function readJSON(storage, key) {
  try {
    const raw = storage.getItem(key);
    return raw == null ? null : JSON.parse(raw);
  } catch {
    return null;
  }
}

/** Per-key record of which legacy keys have already been migrated. */
export const LEGACY_MIGRATED_KEYS = 'n2_migrated_keys_v1';

function readMigratedKeys(storage) {
  const value = readJSON(storage, LEGACY_MIGRATED_KEYS);
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

/**
 * Carry each present legacy key into the account, one key at a time.
 *
 * Every key is its own idempotent step: it is recorded in LEGACY_MIGRATED_KEYS
 * the moment it succeeds, so a failure (offline, a server limit) retries only
 * the keys still outstanding on the next sign-in, and one bad key never blocks
 * the others or the rest of the sign-in sync. The global marker is set once
 * every key is done. Nothing is deleted here: these keys are still the app's
 * live local stores, and pullFromCloud reconciles them with the server.
 *
 * `definitions[key].migrate(value, userId)` does the work and resolves when it
 * is safe to record the key as done; it throws to leave the key for next time.
 *
 * @returns {Promise<{migrated: boolean, skipped: boolean, done: string[], failed: Array<{key: string, error: unknown}>}>}
 */
export async function migrateLegacyStorage({ storage, userId, definitions }) {
  if (!storage || !userId || !definitions) {
    return { migrated: false, skipped: true, done: [], failed: [] };
  }
  if (!shouldRunLegacyMigration(storage.getItem(LEGACY_MIGRATION_MARKER))) {
    return { migrated: false, skipped: true, done: [], failed: [] };
  }

  const done = [];
  const failed = [];
  for (const [key, definition] of Object.entries(definitions)) {
    if (readMigratedKeys(storage)[key]) continue;
    const value = readJSON(storage, key);
    try {
      if (value != null && typeof definition?.migrate === 'function') {
        await definition.migrate(value, userId);
        done.push(key);
      }
      // An absent key has nothing to carry over; it is done too.
      const record = readMigratedKeys(storage);
      record[key] = true;
      storage.setItem(LEGACY_MIGRATED_KEYS, JSON.stringify(record));
    } catch (error) {
      failed.push({ key, error });
    }
  }

  if (!failed.length) {
    storage.setItem(LEGACY_MIGRATION_MARKER, '1');
    try { storage.removeItem(LEGACY_MIGRATED_KEYS); } catch { /* storage may be blocked */ }
  }
  return { migrated: done.length > 0, skipped: false, done, failed };
}
