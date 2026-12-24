// js/sync.js
// Cloud sync: the offline write queues (lesson completions, reviews), the
// sign-in pull that refreshes the local caches from the server, and a one-time
// carry-over of pre-account local data (idempotent per key, see
// migrateLegacyStorage in js/account-storage.js).

import {
  getClient,
  currentUser,
} from './supabase.js';
import {
  writeProgressMapExternal,
  writeStreak,
  setSettings,
  getSettings,
  findLesson,
} from './store.js';
import { normalizeGoal } from './daily-goal.js';
import { readStreakStatus, statusFromServer, writeStreakStatus } from './streak.js';
import { getProfile, normalizeProfile, saveProfile } from './profile.js';
import { isSafeImageDataUrl, sanitizeProfileName } from './profile-avatar.js';
import { legacyLessonId } from './review-recovery.js';
import { ensureLessonContent } from './book-content.js?v=97';
import { examHistoryStore, fetchExamHistory } from './exam-history.js';
import { migrateLegacyStorage, STORAGE_CLEARED_EVENT, STORAGE_OWNER_KEY, writeDurably } from './account-storage.js';
import { learningState, REVIEW_CAPACITY } from './learning-state.js';
import { mergeReviewCollections, reviewFromRow, reviewToRow } from './review-sync.js';
import { applyAnswerKeyMigration } from './learning-engine.js';
import { REVIEW_KEY_MIGRATIONS } from './review-migrations.js';
import { flushStudyState, noteCloudSync, onAppReturn, pullStudyState, redrawIfIdle, serverNow, studyStatePendingCount } from './study-state-sync.js';
import { activityLog } from './activity-log.js';

const COMPLETION_QUEUE_KEY = 'n2_completion_queue_v1';
// Known offline: skip a flush that could only fail item by item.
const isOffline = () => globalThis.navigator?.onLine === false;
const REVIEW_QUEUE_KEY = 'n2_review_sync_queue_v1';
// The learner's own profile changes the account has not confirmed: at most one { userId, patch } each.
const PROFILE_QUEUE_KEY = 'n2_profile_queue_v1';

// Category of a lesson id, for the completion RPC. The loaded curriculum is
// authoritative; before it loads, the id's own prefix (k1d1 → kanji) decides.
const CATEGORY_BY_PREFIX = { k: 'kanji', v: 'vocabulary', g: 'grammar', r: 'reading', l: 'listening' };
export function categoryForLesson(lessonId) {
  const found = findLesson(lessonId);
  if (found?.category?.id) return found.category.id;
  return CATEGORY_BY_PREFIX[String(lessonId || '').charAt(0)] || '';
}

async function fetchServerProgressIds(sb, userId) {
  const { data, error } = await sb.from('learning_progress').select('lesson_id').eq('user_id', userId);
  if (error) throw error;
  return new Set((data || []).map((row) => row.lesson_id));
}

async function fetchOwnProfileRow(sb, userId, columns) {
  const { data, error } = await sb.from('user_profiles').select(columns).eq('user_id', userId).maybeSingle();
  if (error) throw error;
  return data || {};
}

// Each legacy localStorage key and how it reaches the account. These are still
// the app's live local stores, so nothing here deletes them (see
// migrateLegacyStorage in js/account-storage.js); each step only fills in what
// the server does not have yet, and may run again harmlessly.
//
// Not listed, on purpose: n2_reviews_v1 (pullFromCloud merges local reviews and
// pushes every one the server lacks), n2_streak_v2 (server-owned), and the AI
// histories and caches (tutor, voice, glosses, lesson content), which no part
// of the app reads back from the server.
const LEGACY_KEYS = {
  n2_progress_v2: {
    // Direct writes to learning_progress are revoked; completions go through
    // set_lesson_completion. Lessons the server lacks join the offline queue,
    // whose flush already copes with the 40-a-day cap by leaving the rest
    // queued for the next day, so nothing is lost and nothing is rushed.
    async migrate(value, userId) {
      if (!value || typeof value !== 'object') return;
      const sb = await getClient();
      if (!sb) throw new Error('Supabase unavailable');
      const onServer = await fetchServerProgressIds(sb, userId);
      for (const [lessonId, done] of Object.entries(value)) {
        if (!done || onServer.has(lessonId)) continue;
        const categoryId = categoryForLesson(lessonId);
        if (!categoryId) continue;
        const queued = readCompletionQueue().some((item) => item.userId === userId && item.lessonId === lessonId);
        if (!queued) queueCompletionMutation({ lessonId, categoryId, done: true }, { id: userId });
      }
    },
  },
  n2_profile_v2: {
    // A name and avatar picked before this account existed. Never overwrites a
    // name the account already has (another device's choice wins).
    async migrate(value, userId) {
      const profile = normalizeProfile(value);
      if (!profile.name) return;
      const sb = await getClient();
      if (!sb) throw new Error('Supabase unavailable');
      const row = await fetchOwnProfileRow(sb, userId, 'display_name');
      if (row.display_name) return;
      await pushProfile(userId, { displayName: profile.name, avatarType: profile.avatarType, avatarData: profile.avatarData }, { throwOnError: true });
    },
  },
  n2_settings_v2: {
    // The exam date, when the account has none. Furigana is a per-device
    // reading preference that the server copy already overrides on pull.
    async migrate(value, userId) {
      const date = value && typeof value === 'object' ? value.examTargetDate : '';
      if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
      const sb = await getClient();
      if (!sb) throw new Error('Supabase unavailable');
      const row = await fetchOwnProfileRow(sb, userId, 'exam_target_date');
      if (row.exam_target_date) return;
      await pushProfile(userId, { examTargetDate: date }, { throwOnError: true });
    },
  },
};

/**
 * One-time carry-over of this browser's pre-account data. Returns true when
 * something was migrated. Never throws for a single key: what fails is retried
 * at the next sign-in, and the sign-in sync goes on regardless.
 */
export async function maybeMigrateLocalData(userId) {
  const sb = await getClient();
  if (!sb) return false;
  const id = userId || (await currentUser())?.id;
  if (!id) return false;

  const result = await migrateLegacyStorage({
    storage: localStorage,
    userId: id,
    definitions: LEGACY_KEYS,
  });
  for (const { key, error } of result.failed) {
    console.warn(`[sync] legacy ${key} kept for the next sign-in:`, error?.message || error);
  }
  return result.migrated;
}

// A queue whose last write did not fit in storage (it is full, or blocked) is
// kept here instead, so this page still syncs it and still counts it before a
// sign-out; js/app-health.js tells the learner storage is full. The stored
// copy takes over again at the next write that fits.
const unsavedQueues = new Map();

globalThis.addEventListener?.(STORAGE_CLEARED_EVENT, (event) => { if (!event.detail?.keepQueues) unsavedQueues.clear(); });

function readQueue(key) {
  if (unsavedQueues.has(key)) return [...unsavedQueues.get(key)];
  try {
    const parsed = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeQueue(key, queue) {
  let stored = false;
  try { stored = writeDurably(localStorage, key, JSON.stringify(queue)); } catch { stored = false; }
  if (stored) unsavedQueues.delete(key);
  else {
    unsavedQueues.set(key, [...queue]);
    console.warn(`[sync] ${key} kept in memory: storage refused the write`);
  }
}

function readCompletionQueue() {
  return readQueue(COMPLETION_QUEUE_KEY);
}

function writeCompletionQueue(queue) {
  // One entry per lesson, so the curriculum bounds it. Never truncate: a dropped entry is a lost completion.
  writeQueue(COMPLETION_QUEUE_KEY, queue);
}

function readReviewQueue() {
  return readQueue(REVIEW_QUEUE_KEY);
}

function writeReviewQueue(queue) {
  writeQueue(REVIEW_QUEUE_KEY, queue.slice(-REVIEW_CAPACITY));
}

/** How many queued writes live only in this page's memory (storage refused them). */
export function unsavedQueueCount(userId) {
  let count = 0;
  for (const queue of unsavedQueues.values()) count += queue.filter((item) => !userId || item.userId === userId).length;
  return count;
}

export function queueReviewMutation(review, userId) {
  queueReviewMutations([review], userId);
}

/** Queue several reviews in one read and one write of the queue. */
function queueReviewMutations(reviews, userId) {
  const fresh = new Map();
  for (const review of reviews || []) if (review?.key) fresh.set(review.key, review);
  if (!userId || !fresh.size) return;
  const queuedAt = new Date().toISOString();
  const queue = readReviewQueue().filter((item) => !(item.userId === userId && fresh.has(item.review?.key)));
  for (const review of fresh.values()) queue.push({ userId, review: { ...review }, queuedAt });
  writeReviewQueue(queue);
}

// Whether the database has the v51 review columns (20261219120000_fsrs_streak): null until
// a request tells. The owner applies migrations by hand and may ship the web app first, so
// against an older database the FSRS card stays on this device and rows carry only the old
// columns, with the interval capped at the old 60 days (the due date is sent unchanged).
let reviewColumnsV51 = null;

/** For tests: what this tab believes about the review columns. */
export function reviewColumnsState() { return reviewColumnsV51; }
export function resetReviewColumnsState() { reviewColumnsV51 = null; }

/** PostgREST's answer for a column the database does not have, or the old 60-day check. */
export function isMissingV51ReviewColumns(error) {
  const message = String(error?.message || '');
  if (error?.code === 'PGRST204' || error?.code === '42703') return /fsrs/.test(message) || !message;
  return error?.code === '23514' && /interval_days/.test(message);
}

const reviewRows = (reviews, userId, updatedAt) => reviews.map((review) => ({
  ...reviewToRow(review, userId, { fsrs: reviewColumnsV51 !== false }), updated_at: updatedAt,
}));

/** One upsert (one row is sent as an object, as before); against a database without the v51 columns it is sent again without them. */
async function upsertReviewRows(sb, reviews, userId) {
  // This device's own clock, right or wrong: the server reads from it how far the answers' times are off.
  const updatedAt = new Date().toISOString();
  const send = (rows) => sb.from('learning_reviews').upsert(rows.length === 1 ? rows[0] : rows, { onConflict: 'user_id,review_key' });
  let rows = reviewRows(reviews, userId, updatedAt);
  let { error } = await send(rows);
  if (error && reviewColumnsV51 !== false && isMissingV51ReviewColumns(error)) {
    reviewColumnsV51 = false;
    rows = reviewRows(reviews, userId, updatedAt);
    ({ error } = await send(rows));
  }
  return { rows, error };
}

export async function pushReviewRemote(review, userId) {
  const sb = await getClient();
  if (!sb || !userId || !review?.key || !review?.lessonId) throw new Error('Review sync unavailable');
  if (isOffline()) throw new Error('offline');
  const { rows: [row], error } = await upsertReviewRows(sb, [review], userId);
  if (error) throw error;
  return row;
}

/** Reviews per upsert request: a few hundred KB at most. */
export const REVIEW_BATCH_SIZE = 200;

/**
 * Upsert many reviews, REVIEW_BATCH_SIZE to a request. A batch the server
 * refuses for one bad row (a CHECK, the row cap) is retried row by row so the
 * others still land. Resolves with the keys that reached the server; never
 * throws. `shouldStop()` is asked between requests (an account change).
 */
async function pushReviewsRemote(reviews, userId, { shouldStop = () => false } = {}) {
  const sent = new Set();
  const unique = [...new Map((reviews || []).filter((review) => review?.key && review?.lessonId)
    .map((review) => [review.key, review])).values()];
  const sb = await getClient();
  if (!sb || !userId || !unique.length) return sent;
  for (let start = 0; start < unique.length; start += REVIEW_BATCH_SIZE) {
    if (shouldStop() || isOffline()) break;
    const batch = unique.slice(start, start + REVIEW_BATCH_SIZE);
    let error = null;
    try {
      ({ error } = await upsertReviewRows(sb, batch, userId));
    } catch (thrown) {
      error = thrown;
    }
    if (!error) {
      for (const review of batch) sent.add(review.key);
      continue;
    }
    // A network failure would fail every row the same way: leave the rest queued.
    if (isOffline() || error instanceof TypeError || !error.code) {
      console.warn('[sync] review batch failed:', error?.message || error);
      break;
    }
    let landed = 0;
    for (const review of batch) {
      if (shouldStop()) break;
      try {
        await pushReviewRemote(review, userId);
        sent.add(review.key);
        landed += 1;
      } catch (rowError) { console.warn('[sync] pending review:', rowError?.message || rowError); }
    }
    // Not one row of the batch went through: the server refuses everything
    // (an expired session, say). The rest waits in the queue for next time.
    if (!landed) break;
  }
  return sent;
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
  if (!userId) return 0;
  const queue = readReviewQueue();
  const mine = queue.filter((entry) => entry.userId === userId);
  if (isOffline()) return mine.length;
  if (!mine.length) return 0;
  const ownerChanged = () => localStorage.getItem(STORAGE_OWNER_KEY) !== userId;
  if (ownerChanged()) return mine.length;
  // The stored record is the latest answer; the queued copy stands in when it has gone
  // (capacity) or is older (the answer did not fit in storage). Read once, not once per item.
  const stored = new Map(learningState.getStoredReviews().map((row) => [row.key, row]));
  const latest = ({ review }) => {
    const row = stored.get(review?.key);
    return row && !(Date.parse(row.lastReviewedAt) < Date.parse(review.lastReviewedAt)) ? row : review;
  };
  const sent = await pushReviewsRemote(mine.map(latest), userId, { shouldStop: ownerChanged });
  const succeeded = new Set(mine.filter((item) => sent.has(item.review?.key)).map((item) => JSON.stringify(item)));
  const pending = readReviewQueue().filter((item) => !succeeded.has(JSON.stringify(item)));
  writeReviewQueue(pending);
  return pending.filter((item) => item.userId === userId).length;
}

// Distinguishes two toggles of one lesson queued within the same millisecond.
let completionSequence = 0;

/** Queue a completion toggle (replacing this learner's earlier one for the lesson); returns the entry. */
export function queueCompletionMutation(mutation, user) {
  if (!user?.id || !mutation?.lessonId) return null;
  const queue = readCompletionQueue().filter((item) => !(
    item.userId === user.id && item.lessonId === mutation.lessonId
  ));
  completionSequence += 1;
  const entry = { ...mutation, userId: user.id, queuedAt: new Date().toISOString(), seq: completionSequence };
  queue.push(entry);
  writeCompletionQueue(queue);
  return entry;
}

// Completion requests for one lesson go out one at a time, in the order they
// were made. Sent concurrently, a check followed by an un-check could reach
// the server in the other order and leave the lesson checked there while the
// learner sees it unchecked. Different lessons do not wait on each other, and
// a request that hangs holds the next one back for COMPLETION_ORDER_WAIT_MS at
// most, so a dead connection cannot stall the lesson's sync for the page's life.
export const COMPLETION_ORDER_WAIT_MS = 5000;
const completionChains = new Map();
function inLessonOrder(lessonId, task) {
  const earlier = completionChains.get(lessonId);
  let timer;
  const previous = earlier
    ? Promise.race([earlier, new Promise((resolve) => { timer = setTimeout(resolve, COMPLETION_ORDER_WAIT_MS); })])
      .finally(() => clearTimeout(timer))
    : Promise.resolve();
  const run = previous.then(task, task);
  const tail = run.then(() => {}, () => {});
  completionChains.set(lessonId, tail);
  tail.then(() => { if (completionChains.get(lessonId) === tail) completionChains.delete(lessonId); });
  return run;
}

const sameEntry = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const isQueued = (entry) => readCompletionQueue().some((item) => sameEntry(item, entry));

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

/** The server's answer when a learner passes 40 new completions in one Tokyo day. */
export const DAILY_COMPLETION_LIMIT_ERROR = 'lesson_completion_daily_limit';

export function isDailyCompletionLimit(error) {
  return String(error?.message || error?.details || error?.hint || error || '').includes(DAILY_COMPLETION_LIMIT_ERROR);
}

/** Drop exactly this queued entry — never a later toggle of the same lesson that replaced it. */
function removeCompletionEntry(entry) {
  const queue = readCompletionQueue();
  const next = queue.filter((item) => !sameEntry(item, entry));
  if (next.length !== queue.length) writeCompletionQueue(next);
}

/**
 * Send one completion toggle, outbox first: the mutation is queued before the
 * request and removed only once the server has it. A tab closed mid-request,
 * or a cloud pull that lands while the request is in flight, therefore still
 * sees the learner's intent and never rolls the checkbox back.
 */
export async function syncCompletion(mutation, user) {
  const entry = queueCompletionMutation(mutation, user);
  if (isOffline()) throw new Error('offline');
  return inLessonOrder(mutation.lessonId, async () => {
    const result = await setLessonCompletionRemote(mutation);
    if (entry) removeCompletionEntry(entry);
    return result;
  });
}

/**
 * Push this learner's queued completions. Returns how many of theirs are still
 * pending. Over the daily cap the remaining new completions stay queued for a
 * later day (un-checks still go through); nothing is dropped.
 */
export async function flushCompletionQueue(userId) {
  if (!userId) return 0;
  const queue = readCompletionQueue();
  const mine = queue.filter((item) => item.userId === userId);
  if (isOffline()) return mine.length;
  const succeeded = new Set();
  let capped = false;
  for (const item of mine) {
    if (localStorage.getItem(STORAGE_OWNER_KEY) !== userId) return mine.length;
    if (capped && item.done) continue;
    try {
      // A toggle replaced since the flush began (or already sent by its own
      // request) is skipped: sending it now would overwrite the newer intent.
      const sent = await inLessonOrder(item.lessonId, async () => {
        if (!isQueued(item)) return false;
        await setLessonCompletionRemote(item);
        return true;
      });
      if (sent) succeeded.add(JSON.stringify(item));
    } catch (error) {
      if (isDailyCompletionLimit(error)) capped = true;
      else console.warn('[sync] pending completion:', error?.message || error);
    }
  }
  if (capped) console.info('[sync] daily completion limit reached; the rest stay queued for tomorrow');
  const pending = readCompletionQueue().filter((item) => !succeeded.has(JSON.stringify(item)));
  writeCompletionQueue(pending);
  return pending.filter((item) => item.userId === userId).length;
}

/**
 * Everything of this learner's that waits on this device. Answers go first: recording a lesson
 * (like asking for the streak) settles the days before today from the answers the server has by
 * then, so yesterday's offline answers sent after it came too late to keep the streak.
 */
export async function flushQueues(userId) {
  await flushReviewQueue(userId);
  await flushCompletionQueue(userId);
  await flushProfile(userId);
}

/**
 * Last push before an explicit sign-out. Gives the queues `timeoutMs` to
 * drain and resolves with how many of this learner's writes are still not on
 * the server (0 = safe to sign out). Never throws.
 */
export async function flushBeforeSignOut(userId, { timeoutMs = 8000 } = {}) {
  if (!userId) return 0;
  let timer;
  const flushed = (async () => {
    await flushQueues(userId);
    await flushStudyState(userId);
  })().catch(() => {});
  await Promise.race([flushed, new Promise((resolve) => { timer = setTimeout(resolve, timeoutMs); })]);
  clearTimeout(timer);
  return pendingSyncCount(userId);
}

/** How many queued writes of this learner have not reached the server yet (study state keys included). */
export function pendingSyncCount(userId) {
  if (!userId) return 0;
  return queuedSyncCount(userId) + studyStatePendingCount(userId);
}

/** The lesson, review and profile queues alone. */
export function queuedSyncCount(userId) {
  if (!userId) return 0;
  return [COMPLETION_QUEUE_KEY, REVIEW_QUEUE_KEY, PROFILE_QUEUE_KEY]
    .reduce((sum, key) => sum + readQueue(key).filter((item) => item.userId === userId).length, 0);
}

/**
 * "Đồng bộ ngay": push this learner's queues and study state now, then take what the
 * account's other devices did (lessons, answers, study state, activity), as on sign-in.
 * Resolves with { pending, offline }; never throws.
 */
export async function syncNow(userId) {
  if (!userId) return { pending: 0, offline: isOffline() };
  try {
    await refreshFromAccount(userId);
  } catch (error) {
    console.warn('[sync] refresh failed:', error?.message || error);
  }
  // Past the old-schema back-off, and whatever is still waiting goes now.
  await flushStudyState(userId);
  return { pending: pendingSyncCount(userId), offline: isOffline() };
}

/** Queues out first (a pull rewrites the local copies), then the account's data in. */
export async function refreshFromAccount(userId) {
  if (!userId || isOffline()) return false;
  try {
    await flushQueues(userId);
  } catch (error) {
    console.warn('[sync] queue flush failed:', error?.message || error);
  }
  if (localStorage.getItem(STORAGE_OWNER_KEY) !== userId) return false;
  await pullFromCloud(userId);
  return localStorage.getItem(STORAGE_OWNER_KEY) === userId;
}

// Back in the app after a while (js/study-state-sync.js): the other devices' lessons and
// answers too, then the page drawn again where that is safe — the same pages the sign-in
// pull redraws (js/app.js).
onAppReturn(async (userId) => {
  if (!(await refreshFromAccount(userId))) return;
  await redrawIfIdle({
    when: (route) => (route === '#/review' && Boolean(document.querySelector('.review-session--empty')))
      || (route === '#/mistakes' && Boolean(document.querySelector('.notebook')))
      || (route === '#/session' && Boolean(document.querySelector('[data-session-start]'))),
  });
});

/**
 * The learner's completed lessons after a pull: the server's set, with this
 * learner's own not-yet-synced toggles laid over it. The server is the source
 * of truth — an un-check made on another device removes the lesson here too —
 * and the overlay keeps offline work visible until its queued write lands.
 *
 * @param {Iterable<string>} serverLessonIds
 * @param {Array<{userId:string, lessonId:string, done:boolean}>} queue
 * @param {string} userId
 * @returns {Record<string, true>}
 */
export function mergeServerProgress(serverLessonIds, queue, userId) {
  const map = {};
  for (const id of serverLessonIds || []) if (id) map[id] = true;
  for (const item of Array.isArray(queue) ? queue : []) {
    if (!item || item.userId !== userId || !item.lessonId) continue;
    if (item.done) map[item.lessonId] = true;
    else delete map[item.lessonId];
  }
  return map;
}

/** Ceiling for a stored avatar, matched by a CHECK constraint on the row. */
export const AVATAR_DATA_MAX = 200_000;
// The row's own spelling of a valid avatar (user_profiles_avatar_data_format), case included.
const PRESET_AVATAR_ID = /^[A-Za-z0-9_-]{1,64}$/;
const SERVER_IMAGE_DATA_URL = /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=\s]+$/;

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
    const page = () => sb.from('learning_reviews').select(reviewColumnsV51 === false ? REVIEW_COLUMNS : `${REVIEW_COLUMNS},fsrs`)
      .eq('user_id', userId).order('last_reviewed_at', { ascending: false }).order('review_key').range(offset, offset + pageSize - 1);
    let result = await page();
    if (result.error && reviewColumnsV51 !== false && isMissingV51ReviewColumns(result.error)) {
      reviewColumnsV51 = false;
      result = await page();
    } else if (!result.error && reviewColumnsV51 === null) {
      reviewColumnsV51 = true;
    }
    if (result.error) return { data: null, error: result.error };
    data.push(...(result.data || []));
    if ((result.data || []).length < pageSize) break;
  }
  return { data, error: null };
}

/**
 * A lesson un-checked on another device leaves this device's activity log as well (its days
 * then go out without it), so no device keeps counting it on the day it was first learned.
 */
function forgetUndoneLessons(progress, log = activityLog) {
  try {
    const listed = new Set(Object.values(log.readLocal().days).flatMap((day) => day.l));
    for (const id of listed) if (!progress[id]) log.noteLessonToggle(id, false);
  } catch (error) {
    console.warn('[sync] activity not updated:', error?.message || error);
  }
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
    // What the learner changed here and the account has not confirmed stays as they left it.
    const row = { ...profileRes.data, ...pendingProfile(userId) };
    writeStreak({
      streak: row.streak ?? 0,
      lastDate: row.last_study_date ?? '',
    });
    const settingsPatch = {};
    if (typeof row.furigana === 'boolean') settingsPatch.furigana = row.furigana;
    // None on the account clears only the date it had, cleared on another device: one it
    // never had (an imported backup) stays.
    const { examTargetDate, accountExamDate } = getSettings();
    if (row.exam_target_date) settingsPatch.examTargetDate = settingsPatch.accountExamDate = row.exam_target_date;
    else if (row.exam_target_date === null && examTargetDate === accountExamDate) settingsPatch.examTargetDate = '';
    if (Object.keys(settingsPatch).length) setSettings(settingsPatch);
    // Mirror the server's name/avatar locally so a second device (or a
    // fresh browser profile) shows the same identity without re-asking.
    if (typeof row.display_name === 'string' && row.display_name) {
      saveProfile(mergeProfileFromCloud(row, getProfile()), { own: false });
    }
  }
  if (progressRes.data && !progressRes.error) {
    // Server truth plus this learner's pending queue (see mergeServerProgress).
    // The queue is read now, after the fetch, so a toggle made while the
    // request was in flight is part of the overlay.
    const ids = progressRes.data.map((row) => row.lesson_id);
    const merged = mergeServerProgress(ids, readCompletionQueue(), userId);
    forgetUndoneLessons(merged);
    writeProgressMapExternal(merged);
  }
  if (!reviewsRes.error) {
    const remote = (reviewsRes.data || []).map(reviewFromRow);
    // Cloud rows written before the answer-key verification are migrated like local ones,
    // and every record the migration changed is pushed back so other devices agree.
    const { reviews: merged, changed } = applyAnswerKeyMigration(mergeReviewCollections(learningState.getStoredReviews(), remote, serverNow(userId)), REVIEW_KEY_MIGRATIONS);
    learningState.replaceReviews(merged);
    // This account's record is now on this device: the first-run card may judge it (js/onboarding.js).
    if (progressRes.data && !progressRes.error) setSettings({ cloudSynced: true });
    await loadLegacySources();
    const changedKeys = new Set(changed.map((review) => review.key));
    const remoteByKey = new Map(remote.map((review) => [review.key, review]));
    // Also send a card the database can now hold but lacks (the first sync after the v51 migration).
    const lacksCard = (review) => reviewColumnsV51 === true && review.fsrs && !remoteByKey.get(review.key)?.fsrs
      && Date.parse(review.fsrs.at) === Date.parse(review.lastReviewedAt);
    const toPush = merged.filter((review) => changedKeys.has(review.key)
      || remoteByKey.get(review.key)?.lastReviewedAt !== review.lastReviewedAt || lacksCard(review));
    const ownerChanged = () => localStorage.getItem(STORAGE_OWNER_KEY) !== userId;
    if (ownerChanged()) return;
    const sent = await pushReviewsRemote(toPush, userId, { shouldStop: ownerChanged });
    if (ownerChanged()) return;
    queueReviewMutations(toPush.filter((review) => review.key && !sent.has(review.key)), userId);
  } else {
    await loadLegacySources();
  }
  if (localStorage.getItem(STORAGE_OWNER_KEY) !== userId) return;
  if (progressRes.data && !progressRes.error && !reviewsRes.error) noteCloudSync(userId);
  // Bookmarks, Sổ lỗi sai progress, "Học tiếp" and the study settings of the account's other
  // devices (js/study-state-sync.js), before the caller re-renders. It never throws, and
  // against a database without user_study_state it keeps everything on this device.
  await pullStudyState(userId);
  // After the reviews, so today's answers have reached the server before it settles the
  // streak. Not awaited: the pull's caller re-renders the page when it returns, and the
  // streak repaints itself when its answer arrives (STREAK_UPDATED_EVENT).
  void refreshStreakStatus(userId).catch((error) => console.warn('[sync] streak status:', error?.message || error));
}

// --- streak status (get_streak_status, 20261219120000_fsrs_streak) ---

const goalKey = (goal) => (goal ? `${goal.unit}:${goal.value}` : '');
// Set when the database has no daily-goal columns, so the app stops sending them this session.
let goalColumnsMissing = false;
const isMissingFunction = (error) => error?.code === 'PGRST202' || error?.code === '42883' || /get_streak_status/.test(String(error?.message || ''));
const isMissingColumn = (error) => error?.code === 'PGRST204' || error?.code === '42703';

/**
 * The daily goal travels with the account so the server can count goal days toward rest
 * days. This device's goal is sent when it changed since this device last sent it; a
 * device with no goal of its own takes the account's (another device set it).
 */
async function syncDailyGoal(sb, userId, previous) {
  if (goalColumnsMissing) return;
  const local = normalizeGoal(getSettings().dailyGoal);
  const sent = typeof previous?.goalSent === 'string' ? previous.goalSent : null;
  if (goalKey(local) === (sent ?? '') || (!local && sent === null)) return;
  const { error } = await sb.from('user_profiles')
    .update({ daily_goal_unit: local?.unit ?? null, daily_goal_value: local?.value ?? null }).eq('user_id', userId);
  if (error) {
    if (isMissingColumn(error)) goalColumnsMissing = true;
    else console.warn('[sync] daily goal not saved:', error.message);
    return;
  }
  return goalKey(local);
}

/**
 * Ask the server for the streak (settling it first) and store it for every screen. Against
 * a database without the v51 migration it reads the profile's streak columns as before.
 * Returns the stored status, or null when offline / signed out / the request failed.
 */
export async function refreshStreakStatus(userId) {
  const sb = await getClient();
  if (!sb || !userId || isOffline()) return null;
  const owner = () => localStorage.getItem(STORAGE_OWNER_KEY) === userId;
  if (!owner()) return null;
  await flushReviewQueue(userId); // before the server settles yesterday (flushQueues)
  const previous = readStreakStatus();
  const mine = previous?.userId === userId ? previous : null;
  let goalSent = mine?.goalSent ?? null;
  try {
    const sent = await syncDailyGoal(sb, userId, mine);
    if (typeof sent === 'string') goalSent = sent;
  } catch (error) {
    console.warn('[sync] daily goal not saved:', error?.message || error);
  }
  let status = null;
  const { data, error } = await sb.rpc('get_streak_status');
  const row = error ? null : (Array.isArray(data) ? data[0] : data);
  if (row) status = statusFromServer(row, { userId });
  else if (!error || isMissingFunction(error)) {
    // An older database (no rest days yet): the profile's streak, as the app read it before.
    const { data: profile, error: profileError } = await sb.from('user_profiles').select('streak,last_study_date').eq('user_id', userId).maybeSingle();
    if (!profileError && profile) status = statusFromServer(profile, { userId, legacy: true });
  } else {
    console.warn('[sync] streak status unavailable:', error.message);
  }
  if (!status || !owner()) return null;
  // A device without a goal of its own takes the account's.
  if (!normalizeGoal(getSettings().dailyGoal) && goalSent === null && status.goalUnit && status.goalValue) {
    setSettings({ dailyGoal: { unit: status.goalUnit, value: status.goalValue } });
    goalSent = goalKey(normalizeGoal({ unit: status.goalUnit, value: status.goalValue }));
  }
  status.goalSent = goalSent;
  writeStreak({ streak: status.streak, lastDate: status.coveredThrough });
  return writeStreakStatus(status);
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
 * The user_profiles columns for a profile change, only as the row accepts them.
 *
 * The avatar travels with the account: a chosen photo is stored on the row so
 * the same picture shows on every device the learner signs in from, and on the
 * leaderboard for everyone else. js/profile.js has already cropped it to 256px
 * and re-encoded it, so what goes up is tens of KB — the length guard here and
 * the matching CHECK constraint keep it that way.
 */
function profilePatch({ displayName, avatarType, avatarData, examTargetDate }) {
  const patch = {};
  // display_name may hold no control characters (CHECK user_profiles_display_name_plain);
  // a Google name is not sanitised anywhere else.
  if (typeof displayName === 'string') patch.display_name = sanitizeProfileName(displayName.replace(/[\u0000-\u001f\u007f]/g, ' '));
  // The type travels only with bytes the row accepts (CHECK user_profiles_avatar_data_format):
  // 'upload' over a preset id, or the reverse, would refuse the whole update, name included.
  if (avatarType === 'preset' && typeof avatarData === 'string' && PRESET_AVATAR_ID.test(avatarData)) {
    patch.avatar_type = 'preset';
    patch.avatar_data = avatarData;
  }
  if (avatarType === 'upload' && isSafeImageDataUrl(avatarData) && avatarData.length <= AVATAR_DATA_MAX
    && SERVER_IMAGE_DATA_URL.test(avatarData)) {
    patch.avatar_type = 'upload';
    patch.avatar_data = avatarData;
  }
  if (examTargetDate === '' || (typeof examTargetDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(examTargetDate))) {
    patch.exam_target_date = examTargetDate || null;
  }
  return patch;
}

const pendingProfile = (userId) => readQueue(PROFILE_QUEUE_KEY).find((item) => item.userId === userId)?.patch || {};
function keepPendingProfile(userId, patch) {
  const rest = readQueue(PROFILE_QUEUE_KEY).filter((item) => item.userId !== userId);
  writeQueue(PROFILE_QUEUE_KEY, Object.keys(patch).length ? [...rest, { userId, patch }] : rest);
}

/** A change the learner made to their own profile here: kept until the account has it, offline or not. */
export async function syncProfile(userId, change) {
  if (typeof userId !== 'string' || !userId) return;
  keepPendingProfile(userId, { ...pendingProfile(userId), ...profilePatch(change) });
  await flushProfile(userId);
}

async function flushProfile(userId) {
  const patch = pendingProfile(userId);
  if (!Object.keys(patch).length || isOffline()) return;
  const sb = await getClient();
  if (!sb || localStorage.getItem(STORAGE_OWNER_KEY) !== userId) return;
  const { error } = await sb.from('user_profiles').update(patch).eq('user_id', userId);
  if (error) console.warn('[sync] profile not saved:', error.message);
  // Asked again later, unless the row can never hold it (a constraint, SQLSTATE class 22 or 23).
  if (error && !/^2[23]/.test(error.code || '')) return;
  // The date is the account's now: a pull that finds none there knows it was cleared elsewhere.
  if (!error && 'exam_target_date' in patch) setSettings({ accountExamDate: patch.exam_target_date || '' });
  // A column changed again meanwhile waits for its own request.
  keepPendingProfile(userId, Object.fromEntries(Object.entries(pendingProfile(userId)).filter(([column, value]) => patch[column] !== value)));
}

/**
 * Fill in the account's profile (the Google name, pre-account data) once, now or not at all:
 * the caller tries again at the next sign-in. The learner's own changes go through syncProfile.
 * `user_id` is always derived from the authed session — never trusted
 * from the caller. The trigger + RLS WITH CHECK still guards writes.
 */
export async function pushProfile(userId, change, { throwOnError = false } = {}) {
  const sb = await getClient();
  if (!sb) return;
  if (typeof userId !== 'string' || !userId) return;
  const patch = profilePatch(change);
  if (Object.keys(patch).length === 0) return;
  const { error } = await sb
    .from('user_profiles')
    .update(patch)
    .eq('user_id', userId);
  if (error) {
    if (throwOnError) throw error;
    console.warn('[sync] pushProfile failed:', error.message);
  }
}
