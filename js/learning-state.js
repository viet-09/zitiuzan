import { writeDurably } from './account-storage.js';
import { recoverReview } from './review-recovery.js';
import { examCardQuestion, isExamLessonId } from './exam-review-items.js';
import { getBookContent, getSettings } from './store.js';
import { normalizeScheduler } from './review-load.js';
import { applyAnswerKeyMigration, getDueReviews, recordReviewResult } from './learning-engine.js';

export const REVIEW_STORAGE_KEY = 'n2_reviews_v1';
export const BOOKMARK_STORAGE_KEY = 'n2_bookmarks_v1';
export const REVIEW_RECORDED_EVENT = 'n2:review-recorded';
export const REVIEW_CAPACITY = 6000;

/** A stored record as the app asks it. */
const readReview = (row) => examCardQuestion(row) || recoverReview(row, getBookContent);

function readJSON(storage, key, fallback) {
  try {
    const parsed = JSON.parse(storage?.getItem(key) || 'null');
    return parsed == null ? fallback : parsed;
  } catch {
    return fallback;
  }
}

/** Full storage: the caches the server can give again make room, or the learner is told. */
function writeJSON(storage, key, value) {
  writeDurably(storage, key, JSON.stringify(value));
}

/** The scheduler the learner chose in Cài đặt (FSRS on, 90% retention by default). */
function currentScheduler() {
  try {
    const { fsrs, retention } = normalizeScheduler(getSettings()?.scheduler);
    return { fsrs, retention };
  } catch {
    return normalizeScheduler(null);
  }
}

export function createLearningState(storage = globalThis.localStorage, { scheduler = currentScheduler } = {}) {
  const getStoredReviews = () => {
    const value = readJSON(storage, REVIEW_STORAGE_KEY, []);
    return Array.isArray(value) ? value.filter((item) => item && typeof item === 'object') : [];
  };
  // Keep original rows intact until a learner submits a fresh answer.
  const getReviews = () => getStoredReviews().map(readReview);
  const getBookmarks = () => {
    const value = readJSON(storage, BOOKMARK_STORAGE_KEY, []);
    return Array.isArray(value)
      ? [...new Set(value.filter((id) => typeof id === 'string' && id))]
      : [];
  };

  const replaceReviews = (items) => {
    const reviews = Array.isArray(items)
      ? items.filter((item) => item && typeof item === 'object' && typeof item.key === 'string')
        .sort((a, b) => (Date.parse(b.lastReviewedAt) || 0) - (Date.parse(a.lastReviewedAt) || 0)).slice(0, REVIEW_CAPACITY)
      : [];
    writeJSON(storage, REVIEW_STORAGE_KEY, reviews);
    return reviews;
  };

  return {
    getReviews, getStoredReviews,
    replaceReviews,
    /** Applies the answer-key migration table to stored records; returns the records it changed. */
    migrateAnswerKeys(table, now = new Date()) {
      const { reviews, changed } = applyAnswerKeyMigration(getStoredReviews(), table, now);
      if (changed.length) replaceReviews(reviews);
      return changed;
    },
    getDueReviews(now = new Date()) {
      return getDueReviews(getReviews(), now);
    },
    recordReview(input) {
      const reviews = getStoredReviews();
      const index = reviews.findIndex((item) => item.key === String(input?.key || ''));
      const stored = reviews[index];
      const isExamCard = isExamLessonId(stored?.lessonId);
      const previous = stored ? (isExamCard ? stored : recoverReview(stored, getBookContent)) : null;
      // An exam card is asked as a question but kept as the card it is: other devices and versions read the same text.
      const { prompt, options, correctIndex, correctAnswer, explanation, ...answer } = input || {};
      const next = recordReviewResult(previous, { scheduler: scheduler(), ...(isExamCard && answer.source === 'mini-test' ? answer : input) });
      if (stored) reviews[index] = next;
      else reviews.push(next);
      writeJSON(storage, REVIEW_STORAGE_KEY, reviews.sort((a, b) => (Date.parse(b.lastReviewedAt) || 0) - (Date.parse(a.lastReviewedAt) || 0)).slice(0, REVIEW_CAPACITY));
      if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
        window.dispatchEvent(new CustomEvent(REVIEW_RECORDED_EVENT, { detail: { review: { ...next }, previous: previous ? { ...previous } : null } }));
      }
      return next;
    },
    getBookmarks,
    isBookmarked(lessonId) {
      return getBookmarks().includes(String(lessonId || ''));
    },
    toggleBookmark(lessonId) {
      const id = String(lessonId || '');
      if (!id) return false;
      const bookmarks = getBookmarks();
      const index = bookmarks.indexOf(id);
      if (index >= 0) bookmarks.splice(index, 1);
      else bookmarks.push(id);
      writeJSON(storage, BOOKMARK_STORAGE_KEY, bookmarks);
      return index < 0;
    },
  };
}

export const learningState = createLearningState();
