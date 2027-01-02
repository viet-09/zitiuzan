import { MAX_INTERVAL_DAYS, compactCard, normalizeCard } from './fsrs.js';

/** interval_days allowed by a database without 20261219120000_fsrs_streak (and by clients before v51). */
export const LEGACY_INTERVAL_CAP = 60;

const CATEGORY_IDS = new Set(['kanji', 'vocabulary', 'grammar', 'reading', 'listening']);
const RESULT_IDS = new Set(['correct', 'wrong']);

function text(value, max = 4000) {
  return String(value ?? '').slice(0, max);
}

function count(value, max = 1_000_000) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(max, Math.max(0, Math.floor(number))) : 0;
}

function iso(value) {
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : new Date(0).toISOString();
}

function options(value) {
  return Array.isArray(value) ? value.map((item) => text(item, 500)).filter(Boolean).slice(0, 8) : [];
}

/**
 * Convert the browser SRS shape into the owner-scoped database row. With `fsrs: false`
 * (a database without the v51 migration) the row has only the old columns and an
 * interval capped at 60 days; the due date is sent as it is either way.
 */
export function reviewToRow(review, userId, { fsrs = true } = {}) {
  const source = review && typeof review === 'object' ? review : {};
  const attempts = count(source.attempts);
  const rawCorrectIndex = Number(source.correctIndex);
  const correctIndex = Number.isInteger(rawCorrectIndex) && rawCorrectIndex >= -1 && rawCorrectIndex <= 7
    ? rawCorrectIndex
    : -1;
  return {
    user_id: text(userId, 64),
    review_key: text(source.key, 240),
    lesson_id: text(source.lessonId, 32),
    category_id: CATEGORY_IDS.has(source.categoryId) ? source.categoryId : 'grammar',
    prompt: text(source.prompt),
    correct_answer: text(source.correctAnswer, 1000),
    options: options(source.options),
    correct_index: correctIndex,
    selected_answer: text(source.selectedAnswer, 1000),
    source: text(source.source || 'lesson', 32),
    attempts,
    correct_attempts: Math.min(attempts, count(source.correctAttempts)),
    lapses: Math.min(attempts, count(source.lapses)),
    interval_days: count(source.intervalDays, fsrs ? MAX_INTERVAL_DAYS : LEGACY_INTERVAL_CAP),
    last_result: RESULT_IDS.has(source.lastResult) ? source.lastResult : 'wrong',
    last_reviewed_at: iso(source.lastReviewedAt),
    due_at: iso(source.dueAt),
    ...(fsrs ? { fsrs: cardFor(source) } : {}),
  };
}

/**
 * The record's FSRS card when it belongs to the record's latest answer, else null. "Tôi chưa chắc"
 * travels inside it (no column of its own); older versions read past the extra key.
 */
function cardFor(review) {
  const stored = normalizeCard(review?.fsrs);
  const card = stored && Date.parse(stored.at) === Date.parse(review.lastReviewedAt) ? compactCard(stored) : null;
  return review.guessed === true ? { ...(card || { at: iso(review.lastReviewedAt) }), guessed: true } : card;
}

/** Convert a Supabase row back to the stable local SRS shape. */
export function reviewFromRow(row) {
  const source = row && typeof row === 'object' ? row : {};
  return {
    key: text(source.review_key, 240),
    lessonId: text(source.lesson_id, 32),
    categoryId: CATEGORY_IDS.has(source.category_id) ? source.category_id : 'grammar',
    prompt: text(source.prompt),
    correctAnswer: text(source.correct_answer, 1000),
    options: options(source.options),
    correctIndex: Number.isInteger(Number(source.correct_index)) ? Number(source.correct_index) : -1,
    selectedAnswer: text(source.selected_answer, 1000),
    source: text(source.source || 'lesson', 32),
    attempts: count(source.attempts),
    correctAttempts: count(source.correct_attempts),
    lapses: count(source.lapses),
    intervalDays: count(source.interval_days, MAX_INTERVAL_DAYS),
    lastResult: RESULT_IDS.has(source.last_result) ? source.last_result : 'wrong',
    lastReviewedAt: iso(source.last_reviewed_at),
    dueAt: iso(source.due_at),
    ...(normalizeCard(source.fsrs) ? { fsrs: compactCard(normalizeCard(source.fsrs)) } : {}),
    // Only for the answer it was given with: a version from before v51 updates the row without `fsrs`.
    ...(source.fsrs?.guessed === true && Date.parse(source.fsrs.at) === Date.parse(source.last_reviewed_at) ? { guessed: true } : {}),
  };
}

/** A stamp further ahead of the server's clock than this was made by a clock that runs ahead. */
const CLOCK_SLACK_MS = 5 * 60_000;

function reviewedAt(review) {
  const timestamp = Date.parse(review?.lastReviewedAt);
  return Number.isFinite(timestamp) ? timestamp : 0;
}

/**
 * Latest-review-wins merge used after login and after reconnecting offline work. When
 * both sides hold the same answer, what only this device keeps (the FSRS card on a
 * database without the v51 columns, the previous due date) is kept. An answer given on
 * another device was given to the item as this one still has it: its due date here is the
 * previous one, which is how the daily limit knows a review was done (js/review-load.js).
 * As many attempts here: the same answer with its time put right, or both devices answered.
 * An answer of this device stamped after `now` (the server's clock, when it is known) would beat
 * every later one until that time comes, so the account's copy stands: the server has put its
 * time right (20261223150000_review_clock).
 */
const sameQuestion = (a, b) => text(a?.prompt) === text(b?.prompt)
  && text(a?.correctAnswer, 1000) === text(b?.correctAnswer, 1000)
  && Number(a?.correctIndex) === Number(b?.correctIndex)
  && JSON.stringify(options(a?.options)) === JSON.stringify(options(b?.options));

function rescueLocalExplanation(winner, loser) {
  if (!sameQuestion(winner, loser)) return winner;
  const next = { ...winner };
  if (!next.explanation && loser.explanation) next.explanation = text(loser.explanation, 1200);
  if (!next.evidence && loser.evidence && typeof loser.evidence === 'object') next.evidence = loser.evidence;
  if (!next.knowledge && loser.knowledge && typeof loser.knowledge === 'object') next.knowledge = loser.knowledge;
  return next;
}

export function mergeReviewCollections(localReviews, remoteReviews, now = Infinity) {
  const local = Array.isArray(localReviews) ? localReviews : [];
  const merged = new Map();
  for (const [index, review] of [...local, ...(Array.isArray(remoteReviews) ? remoteReviews : [])].entries()) {
    const key = text(review?.key, 240);
    if (!key) continue;
    const current = merged.get(key);
    const at = reviewedAt(review);
    const currentAt = index >= local.length && reviewedAt(current) > now + CLOCK_SLACK_MS ? 0 : reviewedAt(current);
    if (!current) merged.set(key, { ...review, key });
    else if (at > currentAt) {
      merged.set(key, rescueLocalExplanation({ ...review, key, prevDueAt: review.prevDueAt || (review.attempts === current.attempts ? current.prevDueAt : current.dueAt) || '' }, current));
    }
    else if (at === currentAt) {
      const next = rescueLocalExplanation({ ...review, key }, current);
      if (!next.fsrs && current.fsrs) next.fsrs = current.fsrs;
      if (!next.prevDueAt && current.prevDueAt) next.prevDueAt = current.prevDueAt;
      if (current.guessed === true) next.guessed = true;
      merged.set(key, next);
    } else {
      merged.set(key, rescueLocalExplanation(current, { ...review, key }));
    }
  }
  return [...merged.values()].sort((a, b) => reviewedAt(b) - reviewedAt(a) || a.key.localeCompare(b.key));
}
