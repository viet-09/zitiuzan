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
  // v58: the tutor's language and hint preferences, and the practice questions it wrote that
  // the learner kept (js/tutor-context.js, js/ai-practice.js).
  'n2_tutor_prefs_v1',
  'n2_ai_practice_v1',
  'n2_voice_transcript_v2',
  'n2_kanji_gloss_v2',
  'n2_profile_v2',
  'n2_profile_prompt_seen_v2',
  'n2_completion_queue_v1',
  'n2_review_sync_queue_v1',
  'n2_profile_queue_v1',
  'n2_reviews_v1',
  'n2_bookmarks_v1',
  'n2_exam_history_cache_v1',
  'n2_pet_memories_v1',
  'n2_kanji_sheet_v1',
  'n2_study_session_v1',
  // The words the session's kanji step has counted (js/kanji-study.js KANJI_STEP_STORAGE_KEY).
  'n2_kanji_step_v1',
  // Per-day study activity behind the stats page, the exam plan's pace and the daily goal,
  // and the account's other devices' days as last fetched (js/activity-log.js).
  'n2_activity_log_v1',
  'n2_activity_remote_v1',
  // An in-progress mock exam (answers and clock), stamped with its owner.
  'n2_exam_session_v1',
  // Sổ lỗi sai: right answers in a row since each item's last mistake (js/mistake-notebook.js).
  'n2_mistake_notebook_v1',
  // Listening speed and the items last opened from the quick search (js/learning-prefs.js).
  'n2_learning_prefs_v1',
  // The server's streak and rest days as last fetched (js/streak.js).
  'n2_streak_status_v1',
  // Nghe chép: attempts and best score of each transcript line, per track (js/dictation.js).
  'n2_dictation_v1',
  // Study state changes not yet merged on the server, per learner (js/study-state-sync.js).
  'n2_study_state_v1',
  // v59: the achievements this device has announced and the weekly recap dismissed (js/achievements.js).
  'n2_progress_marks_v1',
  // v67: local aggregate learning diagnostics (js/learning-diagnostics.js).
  'n2_learning_diagnostics_v1',
  // v68: leech-clinic plan on this device (js/leech-clinic.js).
  'n2_leech_clinic_v1',
  // v71: local confusable-pair counts (js/confusable-pairs.js).
  'n2_confusable_evidence_v1',
  'n2_shadowing_session_v1',
  'n2_mined_sentences_v1',
  'n2_import_backup_v1',
  // v79: feedback typed but not sent yet (js/notices.js).
  'n2_feedback_draft_v1',
  'n2_feedback_waiting_v1',
  // v80: the sets done in Luyện theo dạng (js/exam-drill.js).
  'n2_exam_drill_v1',
]);

/** js/study-state-sync.js: per learner, the changes not yet on the server and what was last synced. */
export const STUDY_STATE_STORAGE_KEY = 'n2_study_state_v1';

/**
 * Dispatched on window by a module that just changed a piece of study state the account
 * syncs (js/study-state-sync.js listens, and sends it a moment later).
 */
export const STUDY_STATE_CHANGED_EVENT = 'n2:study-state-changed';

export function announceStudyStateChange(detail = {}) {
  dispatch(STUDY_STATE_CHANGED_EVENT, detail);
}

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
  'n2_profile_queue_v1',
  // Kept as its changes alone (see stripStudyStateToPending): what was last synced, and
  // so what the device's copies looked like, goes with the rest of the account's data.
  'n2_study_state_v1',
]);

/**
 * Keep only each learner's unsent study state changes (and study time). The rest of the record (what this
 * device last synced) describes local copies that are being cleared: kept, it would make
 * the next comparison read the cleared copies as the learner removing everything.
 */
export function stripStudyStateToPending(storage = globalThis.localStorage) {
  if (!storage) return;
  try {
    const raw = storage.getItem(STUDY_STATE_STORAGE_KEY);
    if (raw == null) return;
    const parsed = JSON.parse(raw);
    const users = {};
    for (const [userId, slot] of Object.entries(parsed?.users || {})) {
      const pending = slot && typeof slot.pending === 'object' && slot.pending ? slot.pending : null;
      // Study time not sent yet, of a log that is being cleared (js/study-state-sync.js).
      const activity = slot && typeof slot.activityPending === 'object' && slot.activityPending ? slot.activityPending : null;
      const kept = {};
      if (pending && Object.keys(pending).length) kept.pending = pending;
      if (activity && Object.keys(activity).length) kept.activityPending = activity;
      if (Object.keys(kept).length) users[userId] = kept;
    }
    if (Object.keys(users).length) storage.setItem(STUDY_STATE_STORAGE_KEY, JSON.stringify({ v: 1, users }));
    else storage.removeItem(STUDY_STATE_STORAGE_KEY);
  } catch {
    try { storage.removeItem(STUDY_STATE_STORAGE_KEY); } catch { /* storage may be blocked */ }
  }
}

export function shouldRunLegacyMigration(markerValue) {
  return markerValue == null || markerValue === '';
}

/**
 * Remove the account's local data. `keepQueues` keeps the owner-stamped offline
 * queues (see SYNC_QUEUE_KEYS) — used whenever the session ends without the
 * learner choosing to sign out.
 */
export function clearUserScopedStorage(storage = globalThis.localStorage, { keepQueues = false, indexedDB = globalThis.indexedDB } = {}) {
  if (!storage) return;
  // What a module must keep from the data about to go (js/study-state-sync.js: study time
  // not sent yet joins the queues) runs first.
  for (const { hook } of beforeClearHooks) {
    try { hook({ storage, keepQueues }); } catch { /* a hook's failure never blocks the clear */ }
  }
  for (const key of USER_SCOPED_STORAGE_KEYS) {
    if (keepQueues && SYNC_QUEUE_KEYS.includes(key)) continue;
    try { storage.removeItem(key); } catch { /* storage may be blocked */ }
  }
  if (keepQueues) stripStudyStateToPending(storage);
  // The learner's recorded voice goes with an explicit sign-out. A session that ends on its
  // own keeps it for its owner, like the queues (the takes are owner-stamped).
  else purgeDeviceRecordings({ storage, indexedDB });
  // What modules hold in memory goes too: queue entries that did not fit in storage
  // (js/sync.js, unless the queues are kept), the name and picture (js/profile.js).
  dispatch(STORAGE_CLEARED_EVENT, { keepQueues });
}

/** [{ hook, order }] kept sorted by order, then by registration. */
let beforeClearHooks = [];
/**
 * Runs `hook({ storage, keepQueues })` at the start of every clearUserScopedStorage(), while
 * the account's data and STORAGE_OWNER_KEY (its owner) are still there. Returns a remover.
 * A lower `order` runs first: a hook that writes what is still pending (js/feature-runtime.js:
 * study time since its last tick, order -1) runs before the hooks that keep it (order 0).
 */
export function onBeforeAccountClear(hook, { order = 0 } = {}) {
  if (typeof hook !== 'function') return () => {};
  const entry = { hook, order: Number.isFinite(order) ? order : 0 };
  beforeClearHooks = [...beforeClearHooks, entry].sort((a, b) => a.order - b.order);
  return () => { beforeClearHooks = beforeClearHooks.filter((item) => item !== entry); };
}

// --- recordings kept on this device (IndexedDB) ---

/** Databases that hold the learner's own recordings: js/shadowing.js TAKES_DB_NAME. */
export const DEVICE_RECORDING_DATABASES = Object.freeze(['n2-shadowing-v1']);
/**
 * Set while a delete of those databases is not confirmed yet: the reload that follows a
 * sign-out can cut it short, and the next start finishes it. Not account data: it says
 * that this device still holds a signed-out learner's recordings.
 */
export const RECORDINGS_PURGE_KEY = 'n2_recordings_purge_v1';

/** Deletes the recording databases; the marker goes when the browser confirms. */
export function purgeDeviceRecordings({ storage = globalThis.localStorage, indexedDB = globalThis.indexedDB } = {}) {
  if (!indexedDB?.deleteDatabase) return false;
  try { storage?.setItem(RECORDINGS_PURGE_KEY, '1'); } catch { /* storage may be blocked */ }
  let left = DEVICE_RECORDING_DATABASES.length;
  for (const name of DEVICE_RECORDING_DATABASES) {
    try {
      const request = indexedDB.deleteDatabase(name);
      request.onsuccess = () => {
        left -= 1;
        if (!left) {
          try { storage?.removeItem(RECORDINGS_PURGE_KEY); } catch { /* storage may be blocked */ }
        }
      };
      // Blocked by a connection still open in another tab: the delete goes ahead once it closes.
      request.onerror = () => {};
    } catch { /* private mode without IndexedDB: kept marked, tried again next start */ }
  }
  return true;
}

/** At start: finish a delete an earlier page could not (see RECORDINGS_PURGE_KEY). */
export function resumeRecordingsPurge({ storage = globalThis.localStorage, indexedDB = globalThis.indexedDB } = {}) {
  let marked = null;
  try { marked = storage?.getItem(RECORDINGS_PURGE_KEY); } catch { return false; }
  return marked ? purgeDeviceRecordings({ storage, indexedDB }) : false;
}

/** Dispatched on window after clearUserScopedStorage(); `detail.keepQueues` as it was called. */
export const STORAGE_CLEARED_EVENT = 'n2:storage-cleared';

function dispatch(type, detail) {
  try {
    const target = globalThis.window ?? globalThis;
    if (typeof target.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
      target.dispatchEvent(new CustomEvent(type, { detail }));
    }
  } catch { /* announcing is best effort */ }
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

// --- writes that must not be lost when the browser's storage is full ---

/** Dispatched on window when a write that matters could not be stored. */
export const STORAGE_QUOTA_EVENT = 'n2:storage-quota';

/**
 * Local copies of server data, safe to drop to make room: the exam history
 * cache is re-read from the server, and a kanji gloss is asked for again.
 */
export const EVICTABLE_STORAGE_KEYS = Object.freeze([
  'n2_exam_history_cache_v1',
  'n2_kanji_gloss_v2',
]);

/** A storage write refused for lack of space, in any browser's spelling. */
export function isQuotaError(error) {
  if (!error || typeof error !== 'object') return false;
  return error.name === 'QuotaExceededError'
    || error.name === 'NS_ERROR_DOM_QUOTA_REACHED'
    || error.code === 22
    || error.code === 1014;
}

/**
 * Store `value` (a string) under `key`. When storage is full, drop the
 * evictable caches and try once more. Returns true when the value is stored;
 * on failure it announces STORAGE_QUOTA_EVENT (quota only) and returns false,
 * so the caller can keep the data some other way instead of losing it.
 *
 * @param {Storage | undefined} storage
 * @param {string} key
 * @param {string} value
 */
export function writeDurably(storage, key, value, { evictable = EVICTABLE_STORAGE_KEYS } = {}) {
  if (!storage) return false;
  try {
    storage.setItem(key, value);
    return true;
  } catch (error) {
    if (!isQuotaError(error)) return false;
  }
  for (const other of evictable) {
    if (other === key) continue;
    try { storage.removeItem(other); } catch { /* keep going */ }
  }
  try {
    storage.setItem(key, value);
    return true;
  } catch (error) {
    if (isQuotaError(error)) dispatch(STORAGE_QUOTA_EVENT, { key });
    return false;
  }
}
