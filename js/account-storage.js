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
]);

export function shouldRunLegacyMigration(markerValue) {
  return markerValue == null || markerValue === '';
}

export function clearUserScopedStorage(storage = globalThis.localStorage) {
  if (!storage) return;
  for (const key of USER_SCOPED_STORAGE_KEYS) {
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
  if (isForeign) clearUserScopedStorage(storage);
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

/**
 * Migrate every present legacy entry as a single logical operation. Local
 * values are removed only after all remote writes succeed.
 */
export async function migrateLegacyStorage({ storage, userId, definitions, upsert }) {
  if (!storage || !userId || !definitions || typeof upsert !== 'function') {
    return { migrated: false, skipped: true };
  }
  if (!shouldRunLegacyMigration(storage.getItem(LEGACY_MIGRATION_MARKER))) {
    return { migrated: false, skipped: true };
  }

  const migratedKeys = [];
  for (const [key, definition] of Object.entries(definitions)) {
    const raw = readJSON(storage, key);
    if (raw == null) continue;
    const rows = definition.map(raw, userId);
    if (!rows || (Array.isArray(rows) && rows.length === 0)) continue;
    const result = await upsert(definition.table, rows);
    if (result?.error) {
      const error = result.error instanceof Error
        ? result.error
        : new Error(result.error.message || String(result.error));
      throw error;
    }
    migratedKeys.push(key);
  }

  for (const key of migratedKeys) storage.removeItem(key);
  storage.setItem(LEGACY_MIGRATION_MARKER, '1');
  return { migrated: migratedKeys.length > 0, skipped: false };
}
