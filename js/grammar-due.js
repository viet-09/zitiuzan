// js/grammar-due.js — which grammar recall cards are due. Kept apart from js/grammar-study.js
// so the daily session (js/study-session.js, on the dashboard's path) can plan its "Ngữ pháp"
// step without loading the drills' model and the pattern table.

import { dueCutoff } from './learning-engine.js';

const time = (value) => {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

/** Is this a grammar recall card due by today's end? */
export function isDueGrammarCard(review, now = new Date()) {
  return review?.source === 'flashcard' && review.categoryId === 'grammar' && /:f:grammar:/.test(review.key || '')
    && time(review.dueAt) > 0 && time(review.dueAt) <= dueCutoff(now);
}

/** The grammar recall cards due today, mistakes first, then the longest overdue. */
export function dueGrammarReviews(reviews, now = new Date()) {
  return (Array.isArray(reviews) ? reviews : []).filter((review) => isDueGrammarCard(review, now))
    .sort((a, b) => Number(a.lastResult === 'correct') - Number(b.lastResult === 'correct') || time(a.dueAt) - time(b.dueAt));
}
