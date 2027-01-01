// Loads the kanji book, âm Hán Việt and look-alikes; builds the kanji index.

import { getBookContent, getExampleSentence, getKanjiWordVietnamese, getLessons, getVietnameseExplanation } from './store.js';
import { ensureLessonContent } from './book-content.js?v=109';
import { hanVietOf, loadHanViet } from './kanji-hanviet.js';
import { bookDistractorPairs, buildKanjiIndex, findConfusables } from './kanji-study.js';

let similarPromise = null;
let cached = { signature: '', index: null, bookPairs: [] };
let confusableCache = { index: null, signature: '', value: null };

const json = (request) => request.then((response) => (response.ok ? response.json() : null)).catch(() => null);

/** data/kanji-similar.json's table ({} when it cannot be read: shape evidence is then left out). */
export function loadSimilar() {
  similarPromise ||= json(fetch('data/kanji-similar.json')).then((data) => {
    if (!data) similarPromise = null;
    return data?.similar && typeof data.similar === 'object' ? data.similar : {};
  });
  return similarPromise;
}

/** The first lesson of a category: loading it brings in the whole category file. */
function leadLesson(categoryId) {
  const category = getLessons()?.categories?.find((entry) => entry.id === categoryId);
  return category?.weeks?.[0]?.lessons?.[0]?.id || '';
}

/** The kanji index; `vocabulary: true` also loads the vocabulary book. */
export async function loadKanjiIndex({ vocabulary = false } = {}) {
  const [kanjiStatus, vocabularyStatus] = await Promise.all([
    ensureLessonContent(leadLesson('kanji')),
    vocabulary ? ensureLessonContent(leadLesson('vocabulary')) : Promise.resolve('skipped'),
    loadHanViet().catch(() => null),
  ]);
  const vocabularyLoaded = Boolean(getBookContent(leadLesson('vocabulary')));
  const signature = `${kanjiStatus}|${vocabularyLoaded}`;
  if (cached.signature !== signature || !cached.index) {
    const index = buildKanjiIndex({
      lessons: getLessons(),
      getContent: getBookContent,
      getVietnamese: getVietnameseExplanation,
      getKanjiWordVietnamese,
      hanViet: hanVietOf,
      getExample: (id, i) => getExampleSentence('kanji', id, i),
    });
    const kanjiLessons = getLessons()?.categories?.find((entry) => entry.id === 'kanji')?.weeks?.flatMap((week) => week.lessons || []) || [];
    cached = { signature, index, bookPairs: bookDistractorPairs(kanjiLessons.map((lesson) => getBookContent(lesson.id)).filter(Boolean)) };
  }
  return { index: cached.index, kanji: kanjiStatus, vocabulary: vocabularyStatus };
}

/** Confusable kanji for the loaded index and these records (recomputed only when they change). */
export async function loadConfusables(index, reviews = []) {
  const similar = await loadSimilar();
  const latest = (reviews || []).reduce((max, review) => (String(review?.lastReviewedAt || '') > max ? String(review.lastReviewedAt) : max), '');
  const signature = `${Object.keys(similar).length}|${(reviews || []).length}|${latest}`;
  if (confusableCache.index !== index || confusableCache.signature !== signature) {
    confusableCache = { index, signature, value: findConfusables(index, { similar, reviews, bookPairs: index === cached.index ? cached.bookPairs : [] }) };
  }
  return confusableCache.value;
}
