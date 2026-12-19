// js/vocab-due.js — which vocabulary recall cards are due. Kept apart from js/vocab-study.js
// so the daily session (js/study-session.js, on the dashboard's path) and the Ôn tập card
// can count them without loading the drills' model.

import { dueCutoff } from './learning-engine.js';

const time = (value) => {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

/** Is this a word card of the vocabulary book (js/knowledge-items.js), due by today's end? */
export function isDueVocabCard(review, now = new Date()) {
  return review?.source === 'flashcard' && review.categoryId === 'vocabulary' && /^v\d+d\d+:f:word:/.test(review.key || '')
    && time(review.dueAt) > 0 && time(review.dueAt) <= dueCutoff(now);
}

/** The vocabulary word cards due today, mistakes first, then the longest overdue. */
export function dueVocabReviews(reviews, now = new Date()) {
  return (Array.isArray(reviews) ? reviews : []).filter((review) => isDueVocabCard(review, now))
    .sort((a, b) => Number(a.lastResult === 'correct') - Number(b.lastResult === 'correct') || time(a.dueAt) - time(b.dueAt));
}
