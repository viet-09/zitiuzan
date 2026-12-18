// js/sync.js
// First-login migration: read every legacy localStorage key, write to Supabase,
// then clear local. Subsequent loads: pull from DB into in-memory caches.
// Idempotent via a per-user migration flag in localStorage.

import {
  getClient,
  currentUser,
} from './supabase.js';
import {
  writeProgressMapExternal,
  getProgressMap,
  writeStreak,
  setSettings,
} from './store.js';
import { getProfile, normalizeProfile, saveProfile } from './profile.js';
import { isSafeImageDataUrl } from './profile-avatar.js';
import { legacyLessonId } from './review-recovery.js';
import { ensureLessonContent } from './book-content.js?v=47';
import { examHistoryStore, fetchExamHistory } from './exam-history.js';
import { migrateLegacyStorage, STORAGE_OWNER_KEY } from './account-storage.js';
import { learningState, REVIEW_CAPACITY } from './learning-state.js';
import { mergeReviewCollections, reviewFromRow, reviewToRow } from './review-sync.js';
import { applyAnswerKeyMigration } from './learning-engine.js';
import { REVIEW_KEY_MIGRATIONS } from './review-migrations.js';

const COMPLETION_QUEUE_KEY = 'n2_completion_queue_v1';
const REVIEW_QUEUE_KEY = 'n2_review_sync_queue_v1';

// Map each legacy localStorage key → { table, mapper }.
// `mapper(legacyValue, userId)` returns the rows to upsert (with user_id set).
// Returning [] / null / undefined skips the table for that key.
const LEGACY_KEYS = {
  n2_progress_v2: {
    table: 'learning_progress',
    map(value, userId) {
      if (!value || typeof value !== 'object') return [];
      const rows = [];
      for (const [lessonId, done] of Object.entries(value)) {
        if (done) {
          // category_id is recovered later via lesson lookup; we just leave it
          // blank and let the dashboard backfill if needed.
          rows.push({ user_id: userId, lesson_id: lessonId, category_id: '' });
        }
      }
      return rows;
    },
  },
  n2_streak_v2: {
    table: 'user_profiles',
    map(value, userId) {
      // Legacy migration used to push streak/last_study_date into
      // user_profiles, but those columns are now server-owned: the RLS
      // guard added in 20261021100000_profile_column_guards restores the
      // old values for browser sessions, so pushing them was a no-op.
      // touch_user_streak is only meant to be called after the user
      // actually studies, so a migrated streak cannot be replayed as a
      // gaming vector. Drop the suggestion and migrate nothing for this key;
      // the Http-only baseline now starts at zero so the learner re-earns it.
      return null;
    },
  },
  n2_profile_v2: {
    table: 'user_profiles',
    map(value, userId) {
      // The avatar migrates with the name — a photo picked before this account
      // existed should not be lost just because it lived in localStorage.
      const profile = normalizeProfile(value);
      return {
        user_id: userId,
        display_name: profile.name,
        avatar_type: profile.avatarType,
        avatar_data: profile.avatarData,
      };
    },
  },
  n2_settings_v2: {
    table: 'user_profiles',
    map(value, userId) {
      if (!value || typeof value !== 'object') return null;
      // API key intentionally NOT migrated — Edge Function owns AI calls now.
      const patch = { user_id: userId };
      if (typeof value.furigana === 'boolean') patch.furigana = value.furigana;
      if (typeof value.examTargetDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value.examTargetDate)) {
        patch.exam_target_date = value.examTargetDate;
      }
      return Object.keys(patch).length > 1 ? patch : null;
    },
  },
  n2_reviews_v1: {
    table: 'learning_reviews',
    map(value, userId) {
      return Array.isArray(value) ? value.map((review) => reviewToRow(review, userId)).filter((row) => row.review_key && row.lesson_id) : [];
    },
  },
  n2_content_v2: {
    table: 'lesson_content_cache',
    map(value, userId) {
      if (!value || typeof value !== 'object') return [];
      return Object.entries(value).map(([lessonId, payload]) => ({
        user_id: userId,
        lesson_id: lessonId,
        payload: payload ?? null,
      }));
    },
  },
  n2_tutor_v2: {
    table: 'tutor_messages',
    map(value, userId) {
      if (!Array.isArray(value)) return [];
      return value
        .filter((m) => m && (m.role === 'user' || m.role === 'model') && typeof m.text === 'string')
        .map((m) => ({ user_id: userId, role: m.role, text: m.text.slice(0, 4000) }));
    },
  },
  n2_tutor_memory_v2: {
    table: 'user_profiles',
    map(value, userId) {
      if (typeof value !== 'string' || !value) return null;
      return { user_id: userId, tutor_memory: value.slice(0, 600) };
    },
  },
  n2_voice_transcript_v2: {
    table: 'voice_messages',
    map(value, userId) {
      if (!Array.isArray(value)) return [];
      return value
        .filter((m) => m && (m.role === 'user' || m.role === 'model') && typeof m.text === 'string')
        .map((m) => ({
          user_id: userId,
          topic: typeof m.topic === 'string' ? m.topic : 'free',
          role: m.role,
          text: m.text.slice(0, 4000),
        }));
    },
  },
  n2_kanji_gloss_v2: {
    table: 'kanji_gloss_cache',
    map(value, userId) {
      if (!value || typeof value !== 'object') return [];
      return Object.entries(value).map(([key, payload]) => ({
        user_id: userId,
        key: String(key),
        payload: payload ?? null,
      }));
    },
  },
};

/**
 * One-shot LocalStorage → Supabase migration. Returns true if any data was
 * pushed, false if nothing to do ( no legacy data or already migrated ).
 */
export async function maybeMigrateLocalData() {
  const sb = await getClient();
  if (!sb) return false;
  const user = await currentUser();
  if (!user) return false;

  const result = await migrateLegacyStorage({
    storage: localStorage,
    userId: user.id,
    definitions: LEGACY_KEYS,
    upsert: (table, rows) => sb.from(table).upsert(rows),
  });
  return result.migrated;
}

function readCompletionQueue() {
  try {
    const parsed = JSON.parse(localStorage.getItem(COMPLETION_QUEUE_KEY) || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeCompletionQueue(queue) {
  // One entry per lesson, so the curriculum bounds it. Never truncate: a dropped entry is a lost completion.
  try { localStorage.setItem(COMPLETION_QUEUE_KEY, JSON.stringify(queue)); } catch (error) { console.warn('[sync] cannot persist completion queue:', error?.message || error); }
}

function readReviewQueue() {
  try {
    const parsed = JSON.parse(localStorage.getItem(REVIEW_QUEUE_KEY) || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeReviewQueue(queue) {
  try { localStorage.setItem(REVIEW_QUEUE_KEY, JSON.stringify(queue.slice(-REVIEW_CAPACITY))); } catch (error) { console.warn('[sync] cannot persist review queue:', error?.message || error); }
}

export function queueReviewMutation(review, userId) {
  if (!userId || !review?.key) return;
  const queue = readReviewQueue().filter((item) => !(item.userId === userId && item.review?.key === review.key));
  queue.push({ userId, review: { ...review }, queuedAt: new Date().toISOString() });
  writeReviewQueue(queue);
}

export async function pushReviewRemote(review, userId) {
  const sb = await getClient();
  if (!sb || !userId || !review?.key || !review?.lessonId) throw new Error('Review sync unavailable');
  const row = { ...reviewToRow(review, userId), updated_at: new Date().toISOString() };
  const { error } = await sb.from('learning_reviews').upsert(row, { onConflict: 'user_id,review_key' });
  if (error) throw error;
  return row;
}

export async function syncReviewRemote(review, userId) {
  try {
    await pushReviewRemote(review, userId);
  } catch (error) {
    queueReviewMutation(review, userId);
    throw error;
  }
}

export async function flushReviewQueue(userId) {
  if (!userId) return;
  const queue = readReviewQueue();
  const succeeded = new Set();
  for (const item of queue.filter((entry) => entry.userId === userId)) {
    if (localStorage.getItem(STORAGE_OWNER_KEY) !== userId) return queue.length;
    const review = learningState.getStoredReviews().find((row) => row.key === item.review?.key) || item.review;
    try {
      await pushReviewRemote(review, userId);
      succeeded.add(JSON.stringify(item));
    } catch (error) { console.warn('[sync] pending review:', error?.message || error); }
  }
  const pending = readReviewQueue().filter((item) => !succeeded.has(JSON.stringify(item)));
  writeReviewQueue(pending);
  return pending.filter((item) => item.userId === userId).length;
}

export function queueCompletionMutation(mutation, user) {
  if (!user?.id || !mutation?.lessonId) return;
  const queue = readCompletionQueue().filter((item) => !(
    item.userId === user.id && item.lessonId === mutation.lessonId
  ));
  queue.push({ ...mutation, userId: user.id, queuedAt: new Date().toISOString() });
  writeCompletionQueue(queue);
}

export async function setLessonCompletionRemote({ lessonId, categoryId, done }) {
  const sb = await getClient();
  if (!sb) throw new Error('Supabase unavailable');
  const { data, error } = await sb.rpc('set_lesson_completion', {
    p_lesson_id: lessonId,
    p_category_id: categoryId,
    p_done: Boolean(done),
  });
  if (error) throw error;
  const row = Array.isArray(data) ? data[0] : data;
  return row ? { streak: Number(row.streak) || 0, lastDate: row.last_date || '' } : null;
}

export async function flushCompletionQueue(userId) {
  if (!userId) return;
  const queue = readCompletionQueue();
  const mine = queue.filter((item) => item.userId === userId);
  const succeeded = new Set();
  for (const item of mine) {
    if (localStorage.getItem(STORAGE_OWNER_KEY) !== userId) return mine.length;
    try {
      await setLessonCompletionRemote(item);
      succeeded.add(JSON.stringify(item));
    } catch (error) { console.warn('[sync] pending completion:', error?.message || error); }
  }
  const pending = readCompletionQueue().filter((item) => !succeeded.has(JSON.stringify(item)));
  writeCompletionQueue(pending);
  return pending.filter((item) => item.userId === userId).length;
}

/** Ceiling for a stored avatar, matched by a CHECK constraint on the row. */
export const AVATAR_DATA_MAX = 200_000;

/**
 * Decide what the local profile should look like after a cloud pull.
 *
 * The server row is authoritative now that photos sync, so a picture chosen on
 * another device arrives here. The one exception is the window between
 * saveProfile writing locally and pushProfile landing: the row still says
 * 'upload' but carries no bytes yet, and copying that over would snap the
 * fresh photo back to the pet sprite. The pull runs on every sign-in and token
 * refresh, so that window is hit often enough to matter.
 *
 * @param {{display_name?: string, avatar_type?: string, avatar_data?: string}} row
 * @param {{avatarType?: string, avatarData?: string}} local
 */
export function mergeProfileFromCloud(row, local) {
  const remotePhoto = row?.avatar_type === 'upload' && isSafeImageDataUrl(row?.avatar_data);
  const localPhoto = local?.avatarType === 'upload' && isSafeImageDataUrl(local?.avatarData);
  const keepLocalPhoto = row?.avatar_type === 'upload' && !remotePhoto && localPhoto;
  return {
    name: row?.display_name ?? '',
    avatarType: keepLocalPhoto ? 'upload' : row?.avatar_type,
    avatarData: keepLocalPhoto ? local.avatarData : row?.avatar_data,
  };
}

const REVIEW_COLUMNS = 'review_key,lesson_id,category_id,prompt,correct_answer,options,correct_index,selected_answer,source,attempts,correct_attempts,lapses,interval_days,last_result,last_reviewed_at,due_at';

async function fetchAllReviews(sb, userId) {
  const pageSize = 500;
  const data = [];
  for (let offset = 0; offset < REVIEW_CAPACITY; offset += pageSize) {
    const result = await sb.from('learning_reviews').select(REVIEW_COLUMNS).eq('user_id', userId)
      .order('last_reviewed_at', { ascending: false }).order('review_key').range(offset, offset + pageSize - 1);
    if (result.error) return { data: null, error: result.error };
    data.push(...(result.data || []));
    if ((result.data || []).length < pageSize) break;
  }
  return { data, error: null };
}

/**
 * Pull the authed user's data from Supabase and seed the in-memory caches
 * so the rest of the app can keep reading from store.js as before.
 */
export async function pullFromCloud(userId) {
  const sb = await getClient();
  if (!sb || !userId) return;

  const [profileRes, progressRes, reviewsRes, history] = await Promise.all([
    sb.from('user_profiles').select('display_name,avatar_type,avatar_data,streak,last_study_date,furigana,exam_target_date').eq('user_id', userId).maybeSingle(),
    sb.from('learning_progress').select('lesson_id').eq('user_id', userId),
    fetchAllReviews(sb, userId),
    fetchExamHistory(sb, userId).catch(() => {
      console.warn('[sync] exam history unavailable, retaining last snapshot');
      return null;
    }),
  ]);

  if (localStorage.getItem(STORAGE_OWNER_KEY) !== userId || (await sb.auth.getSession()).data.session?.user?.id !== userId) return;
  if (history) examHistoryStore.replace(history);

  if (profileRes.data) {
    writeStreak({
      streak: profileRes.data.streak ?? 0,
      lastDate: profileRes.data.last_study_date ?? '',
    });
    const settingsPatch = {};
    if (typeof profileRes.data.furigana === 'boolean') settingsPatch.furigana = profileRes.data.furigana;
    if (typeof profileRes.data.exam_target_date === 'string') settingsPatch.examTargetDate = profileRes.data.exam_target_date;
    if (Object.keys(settingsPatch).length) setSettings(settingsPatch);
    // Mirror the server's name/avatar locally so a second device (or a
    // fresh browser profile) shows the same identity without re-asking.
    if (typeof profileRes.data.display_name === 'string' && profileRes.data.display_name) {
      saveProfile(mergeProfileFromCloud(profileRes.data, getProfile()));
    }
  }
  if (progressRes.data) {
    // Union, not replace. The local map can hold lessons completed while
    // offline whose queued mutation has not reached the server yet; replacing
    // it with the server view silently dropped those completions from the
    // dashboard until the next push.
    //
    // `learning_progress` is server-authoritative for "done": an un-check
    // sends `set_lesson_completion(..., done=false)`, which deletes the row
    // (`supabase/schema.sql` ~507). So a queued un-check that has not landed
    // leaves no server row, and the union merge simply does NOT add that lesson
    // back — the offline intent is preserved by omission, without resurrecting
    // a counter or clobbering progress other accounts earned on the same
    // device. The union only ever adds progress.
    const map = getProgressMap();
    for (const row of progressRes.data) map[row.lesson_id] = true;
    writeProgressMapExternal(map);
  }
  if (!reviewsRes.error) {
    const remote = (reviewsRes.data || []).map(reviewFromRow);
    // Cloud rows written before the answer-key verification are migrated like local ones,
    // and every record the migration changed is pushed back so other devices agree.
    const { reviews: merged, changed } = applyAnswerKeyMigration(mergeReviewCollections(learningState.getStoredReviews(), remote), REVIEW_KEY_MIGRATIONS);
    learningState.replaceReviews(merged);
    await loadLegacySources();
    const changedKeys = new Set(changed.map((review) => review.key));
    const remoteByKey = new Map(remote.map((review) => [review.key, review.lastReviewedAt]));
    for (const review of merged) {
      if (localStorage.getItem(STORAGE_OWNER_KEY) !== userId) return;
      if (!changedKeys.has(review.key) && remoteByKey.get(review.key) === review.lastReviewedAt) continue;
      try { await pushReviewRemote(review, userId); } catch { queueReviewMutation(review, userId); }
    }
  } else {
    await loadLegacySources();
  }
}

async function loadLegacySources() {
  const ids = learningState.getStoredReviews().map(legacyLessonId).filter(Boolean);
  const categories = new Map(ids.map(id => [id[0], id]));
  await Promise.all([...categories.values()].map(ensureLessonContent));
}

/**
 * If the server profile has no display name yet, seed it from the Google
 * OAuth profile (user_metadata.full_name / name) so a first-time Google
 * sign-in shows a real name on the leaderboard without a manual prompt.
 * Never overwrites an existing name — call before pullFromCloud so the
 * seeded value gets mirrored locally in the same pass.
 */
export async function maybeSeedProfileFromGoogle(user) {
  const sb = await getClient();
  if (!sb || !user?.id) return;

  const { data } = await sb.from('user_profiles').select('display_name').eq('user_id', user.id).maybeSingle();
  if (data && data.display_name) return;

  const meta = user.user_metadata || {};
  const googleName = (typeof meta.full_name === 'string' && meta.full_name.trim())
    || (typeof meta.name === 'string' && meta.name.trim())
    || '';
  if (!googleName) return;

  await pushProfile(user.id, { displayName: googleName });
}

/**
 * Push a single done-flag toggle to the server. Fire-and-forget.
 */
export async function pushProgressToggle(userId, lessonId, categoryId, isDone) {
  const sb = await getClient();
  if (!sb) return;
  if (isDone) {
    const { error } = await sb
      .from('learning_progress')
      .upsert({ user_id: userId, lesson_id: lessonId, category_id: categoryId });
    if (error) console.warn('[sync] pushProgressToggle failed:', error.message);
  } else {
    const { error } = await sb
      .from('learning_progress')
      .delete()
      .eq('user_id', userId)
      .eq('lesson_id', lessonId);
    if (error) console.warn('[sync] pushProgressToggle delete failed:', error.message);
  }
}

/**
 * Increment streak via the DB-side function. Returns the new {streak, lastDate}
 * or null on failure / no auth.
 */
export async function pushTouchStreak(userId) {
  const sb = await getClient();
  if (!sb) return null;
  const { data, error } = await sb.rpc('touch_user_streak', { p_user_id: userId });
  if (error || !Array.isArray(data) || !data[0]) return null;
  return { streak: data[0].streak, lastDate: data[0].last_date };
}

/**
 * Push the user's profile (display_name + avatar) to Supabase.
 * `user_id` is always derived from the authed session — never trusted
 * from the caller. The trigger + RLS WITH CHECK still guards writes.
 *
 * The avatar travels with the account: a chosen photo is stored on the row so
 * the same picture shows on every device the learner signs in from, and on the
 * leaderboard for everyone else. js/profile.js has already cropped it to 256px
 * and re-encoded it, so what goes up is tens of KB — the length guard here and
 * the matching CHECK constraint keep it that way.
 */
export async function pushProfile(userId, { displayName, avatarType, avatarData, examTargetDate }) {
  const sb = await getClient();
  if (!sb) return;
  if (typeof userId !== 'string' || !userId) return;
  const patch = {};
  if (typeof displayName === 'string') patch.display_name = displayName.slice(0, 40);
  if (avatarType === 'preset' || avatarType === 'upload') patch.avatar_type = avatarType;
  if (avatarType === 'preset' && typeof avatarData === 'string' && avatarData.length <= 64) {
    patch.avatar_data = avatarData;
  }
  if (avatarType === 'upload' && isSafeImageDataUrl(avatarData) && avatarData.length <= AVATAR_DATA_MAX) {
    patch.avatar_data = avatarData;
  }
  if (examTargetDate === '' || (typeof examTargetDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(examTargetDate))) {
    patch.exam_target_date = examTargetDate || null;
  }
  if (Object.keys(patch).length === 0) return;
  const { error } = await sb
    .from('user_profiles')
    .update(patch)
    .eq('user_id', userId);
  if (error) console.warn('[sync] pushProfile failed:', error.message);
}
