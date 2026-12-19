// js/exam-review-items.js — "Ôn lại các câu sai": the questions a learner answered wrong
// in a graded mock exam become recall cards in the app's normal FSRS / Sổ lỗi sai path
// (source 'flashcard', due again at once as a wrong answer).
//
// Only after grading, and only from the learner's own graded attempt: a card is made only
// for a question they ANSWERED and got wrong, whose right answer the server returned for
// that reason (exam-review / exam-review-explain hand back no key for a correct or blank
// question — supabase/functions/_shared/exam-rules.js). The question text comes from the
// sitting the learner just took (served by exam-fetch without any key). Nothing here is
// stored before the attempt is graded.

import { mondaiType, parseQuestionId, rowAnswered } from './exam-score.js';

/** At most this many cards from one attempt. */
export const EXAM_REVIEW_LIMIT = 40;

/** The Sổ lỗi sai group of one sitting: "exam:N2-2019-12". */
export function examLessonId(level, sitting) {
  return `exam:${String(level || '')}-${String(sitting || '')}`.slice(0, 32);
}

export function isExamLessonId(lessonId) {
  return typeof lessonId === 'string' && lessonId.startsWith('exam:');
}

/** "Đề thi thử N2 2019-12" for "exam:N2-2019-12". */
export function examLessonTitle(lessonId) {
  const rest = String(lessonId || '').slice(5);
  const dash = rest.indexOf('-');
  return dash > 0 ? `Đề thi thử ${rest.slice(0, dash)} ${rest.slice(dash + 1)}` : `Đề thi thử ${rest}`;
}

export function examReviewKey(level, sitting, questionId) {
  return `${examLessonId(level, sitting)}:${String(questionId || '')}`.slice(0, 240);
}

/** The question (and its part) of a sanitized exam content by section, part and number. */
export function findExamQuestion(content, section, part, number) {
  for (const s of Array.isArray(content?.sections) ? content.sections : []) {
    if (s?.id !== section) continue;
    for (const p of Array.isArray(s.parts) ? s.parts : []) {
      if (p?.part !== part) continue;
      const question = (Array.isArray(p.questions) ? p.questions : []).find((q) => Number(q?.number) === Number(number));
      if (question) return { question, part: p };
    }
  }
  return null;
}

/** Part labels per section, for the 問題 numbering (old / new). */
export function partLabels(content) {
  const out = {};
  for (const s of Array.isArray(content?.sections) ? content.sections : []) {
    out[s.id] = (Array.isArray(s.parts) ? s.parts : []).map((p) => String(p?.part ?? ''));
  }
  return out;
}

/**
 * The cards to record for a graded attempt.
 * @param {{ review: { detailed_review?: Array<Record<string, unknown>> }, content: object, level: string,
 *   sitting: string, existingKeys?: Set<string>, limit?: number }} input
 * @returns {{ items: Array<Record<string, unknown>>, skipped: { audio: number, missing: number, existing: number, over: number } }}
 */
export function buildExamReviewItems({ review, content, level, sitting, existingKeys = new Set(), limit = EXAM_REVIEW_LIMIT }) {
  const skipped = { audio: 0, missing: 0, existing: 0, over: 0 };
  const items = [];
  const labels = partLabels(content);
  const rows = Array.isArray(review?.detailed_review) ? review.detailed_review : [];
  for (const row of rows) {
    if (!row || row.is_correct || !rowAnswered(row)) continue;
    const id = parseQuestionId(row.question_id);
    const found = id ? findExamQuestion(content, id.section, id.part, id.number) : null;
    const correct = typeof row.correct_answer === 'string' ? row.correct_answer.trim() : '';
    if (!found || !correct) { skipped.missing += 1; continue; }
    const { question } = found;
    const prompt = String(question.prompt ?? '').trim();
    // A question printed nowhere (listening answered from the audio alone) has nothing to recall from.
    if (question.audioOnly === true || !prompt || id.section === 'listening') { skipped.audio += 1; continue; }
    const key = examReviewKey(level, sitting, row.question_id);
    if (existingKeys.has(key)) { skipped.existing += 1; continue; }
    if (items.length >= limit) { skipped.over += 1; continue; }
    const options = (Array.isArray(question.options) ? question.options : []).map((option) => String(option ?? ''));
    const correctIndex = options.indexOf(correct);
    const type = mondaiType(id.section, id.part, labels);
    const back = [
      correctIndex >= 0 ? `(${correctIndex + 1}) ${correct}` : correct,
      typeof row.explanation === 'string' && row.explanation.trim() ? row.explanation.trim() : '',
      typeof row.remediation_rule === 'string' && row.remediation_rule.trim() ? `📌 ${row.remediation_rule.trim()}` : '',
      `Đề ${level} ${sitting} · ${id.part} ${type.ja}${id.section === 'reading' ? ' (đoạn văn ở trong đề)' : ''}`,
    ].filter(Boolean).join('\n');
    items.push({
      key,
      lessonId: examLessonId(level, sitting),
      categoryId: type.category,
      prompt: `${prompt}\n${options.map((option, index) => `(${index + 1}) ${option}`).join('　')}`.slice(0, 4000),
      correctAnswer: back.slice(0, 1000),
      selectedAnswer: String(row.user_answer ?? '').slice(0, 1000),
      source: 'flashcard',
      correct: false,
    });
  }
  return { items, skipped };
}
