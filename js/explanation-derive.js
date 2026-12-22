// js/explanation-derive.js — re-derives a v61 explanation model from book content
// already resident in memory, keyed by lessonId:qN. This is why sync needs no
// migration: the review row keeps only the question identity, and any device
// that has loaded that category can rebuild the same authored/derived/locator
// model after the learner has answered. Nothing here fetches: a category that
// is not loaded simply yields null and the caller shows the honest fallback.
import { explainBookQuestion } from './answer-explanation-producer.js';
import { findLesson, getAuthoredExplanation, getBookContent, getKanjiWordVietnamese, getLessons, getVietnameseExplanation } from './store.js';

const plain = (value) => String(value ?? '').replace(/\{([^{}|]+)\|[^{}]+}/g, '$1').replace(/\s+/g, ' ').trim();
const sameText = (a, b) => plain(a) === plain(b);

function questionsOf(content) {
  return Array.isArray(content?.practice) ? content.practice : Array.isArray(content?.questions) ? content.questions : [];
}

/** Injectable deriver so unit tests can supply content without the app store. */
export function createExplanationDeriver({
  getContent = getBookContent,
  getVietnamese = (lessonId, index) => getVietnameseExplanation(lessonId, index) || '',
  getKanjiWord = (lessonId, index) => getKanjiWordVietnamese(lessonId, index) || '',
  find,
  lessons = getLessons,
  findLesson: findLessonAlias,
  getLessons: getLessonsAlias,
  getKanjiWordVietnamese: getKanjiWordAlias,
  getAuthored = getAuthoredExplanation,
} = {}) {
  find = find || findLessonAlias || findLesson;
  if (getLessonsAlias) lessons = getLessonsAlias;
  if (getKanjiWordAlias) getKanjiWord = getKanjiWordAlias;
  const categoryOf = (lessonId, fallback = '') => find?.(lessonId)?.category?.id || fallback || '';

  function weekContents(lessonId) {
    if (!/d7$/.test(lessonId)) return undefined;
    const found = find?.(lessonId);
    const ids = found?.week?.lessons?.map((lesson) => lesson.id).filter((id) => id !== lessonId)
      || [1, 2, 3, 4, 5, 6].map((day) => `${lessonId.slice(0, -1)}${day}`);
    const pool = ids.map((id) => ({ lessonId: id, content: getContent(id) })).filter((entry) => entry.content);
    return pool.length ? pool : undefined;
  }

  function forQuestion({ categoryId = '', lessonId = '', questionIndex, question } = {}) {
    const content = getContent(lessonId);
    if (!content || !question) return null;
    try {
      return explainBookQuestion({
        categoryId: categoryId || categoryOf(lessonId),
        lessonId,
        questionIndex,
        question,
        content,
        weekContents: weekContents(lessonId),
        getVietnamese: (index, id = lessonId) => getVietnamese(id, index) || '',
        getKanjiWordVietnamese: (index, id = lessonId) => getKanjiWord(id, index) || '',
        authoredExplanation: Number.isInteger(questionIndex) ? getAuthored(lessonId, questionIndex) || '' : '',
      });
    } catch {
      return null;
    }
  }

  function forReview(review = {}) {
    const key = String(review?.key || '');
    const match = key.match(/^([^:]+):q(\d+)$/);
    const lessonId = String(review?.lessonId || match?.[1] || '');
    const questionIndex = match ? Number(match[2]) : NaN;
    if (!lessonId || !Number.isInteger(questionIndex)) return null;
    const content = getContent(lessonId);
    const question = questionsOf(content)[questionIndex];
    if (!question) return null;
    // Identity guard: an old review must never borrow an explanation for a
    // question whose prompt/options/key have since changed.
    if (review.prompt && !sameText(review.prompt, question.prompt)) return null;
    const reviewOptions = Array.isArray(review.options) ? review.options : [];
    const options = Array.isArray(question.options) ? question.options : [];
    if (reviewOptions.length && (reviewOptions.length !== options.length || reviewOptions.some((option, index) => !sameText(option, options[index])))) return null;
    if (Number.isInteger(review.correctIndex) && Number.isInteger(question.answerIndex) && review.correctIndex !== question.answerIndex) return null;
    return forQuestion({ categoryId: review.categoryId || '', lessonId, questionIndex, question });
  }

  return { forQuestion, forReview, lessons };
}

const deriver = createExplanationDeriver();

/** Model for a book question the learner has just answered, or null. */
/** Model re-derived for a stored review (any device), or null when not resident. */
export function deriveExplanationForReview(review) {
  return deriver.forReview(review);
}

/** Merge a derived model under any explanation already stored on the record. */
export function withDerivedExplanation(record = {}, model = null) {
  if (!model) return record;
  return {
    ...record,
    explanation: record.explanation || model.explanation || '',
    evidence: record.evidence || model.evidence,
    knowledge: record.knowledge || model.knowledge,
  };
}

/** Record plus any re-derived model (accepts key or reviewKey); never fetches. */
export function explainedRecord(record = {}) {
  if (record.explanation && (record.knowledge || record.evidence)) return record;
  return withDerivedExplanation(record, deriveExplanationForReview({ ...record, key: record.key || record.reviewKey || '' }));
}
