// supabase/functions/_shared/exam-rules.js
// What the mock-exam Edge Functions may reveal, and to whom.
//
// exam_content holds the answer key, so every path that turns it into a
// response or an AI prompt goes through one of these functions. Plain
// JavaScript on purpose: Deno bundles it into exam-fetch, exam-review,
// exam-check and exam-review-explain, and Node imports the same file from
// tests/exam-rules.test.mjs, so the tests pin what the server actually runs.

import { attemptEstimate } from './exam-score.js';

/** What exam-review records as the learner's answer to a question left blank. */
export const UNANSWERED_LABEL = '(không trả lời)';

/**
 * Practice mode (v57): answers shown one question at a time by exam-check, at most
 * this many per learner per Tokyo day (consume_exam_checks) — three full sittings.
 */
export const EXAM_CHECKS_PER_DAY = 300;

/** v60: a sitting id the server issued (exam-fetch, start_exam_sitting), as the client returns it. */
export const SITTING_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A sitting id from a request body, or null. */
export function cleanSittingId(value) {
  return typeof value === 'string' && SITTING_ID_PATTERN.test(value) ? value.toLowerCase() : null;
}

/**
 * v60: what exam-review stores a hand-in as. The client's "real" holds only for a sitting
 * this server started and saw no answer shown during (exam_sitting_verdict 'clean').
 * `verdict` is null when the database has no sitting record (before
 * 20261221090000_exam_sittings): the client's word then stands, as before v60.
 * @param {unknown} claimed the mode the client sent
 * @param {'clean'|'checked'|'unknown'|null} verdict
 * @returns {{ mode: 'real'|'practice', note: ''|'checked'|'unverified' }}
 */
export function storedExamMode(claimed, verdict) {
  if (claimed === 'practice') return { mode: 'practice', note: '' };
  if (verdict === null || verdict === undefined) return { mode: 'real', note: '' };
  if (verdict === 'clean') return { mode: 'real', note: '' };
  return { mode: 'practice', note: verdict === 'checked' ? 'checked' : 'unverified' };
}

/** What the learner is told when a real hand-in was stored as practice. */
export const MODE_NOTES = Object.freeze({
  checked: 'Bài này được lưu là bài luyện vì đã xem đáp án trong lúc thi thật.',
  unverified: 'Bài này được lưu là bài luyện vì nộp sau hơn 12 giờ kể từ lúc bắt đầu, hoặc máy chủ không ghi nhận lúc bắt đầu bài thi thật này.',
  again: 'Bài này đã được lưu là bài luyện: đã xem đáp án trong lúc thi thật, nộp sau hơn 12 giờ kể từ lúc bắt đầu, hoặc máy chủ không ghi nhận lúc bắt đầu.',
});

/** At most this many wrong answers are explained per attempt. */
export const MAX_EXPLAINED_QUESTIONS = 30;

/** Ceiling on the JSON list of questions sent to the model, in characters. */
export const MAX_EXPLAIN_PROMPT_CHARS = 24_000;

/** Per-field ceilings inside one explained question. */
export const EXPLAIN_FIELD_LIMITS = Object.freeze({ prompt: 1_200, option: 300, referenceNote: 800 });

/**
 * Did the learner actually pick an answer for this graded row?
 *
 * Rows written since this module exists carry `answered`; older rows are read
 * from their user_answer text, which exam-review has always set to
 * UNANSWERED_LABEL for a blank.
 * @param {Record<string, unknown> | null | undefined} row
 */
export function isAnsweredRow(row) {
  if (!row || typeof row !== 'object') return false;
  if (typeof row.answered === 'boolean') return row.answered;
  const answer = typeof row.user_answer === 'string' ? row.user_answer.trim() : '';
  return answer !== '' && answer !== UNANSWERED_LABEL;
}

/**
 * The rows the AI explains: answered AND wrong, in exam order, capped.
 *
 * Unanswered questions used to count as "wrong", so submitting a single
 * answer and asking for the explanation got the correct answer and a worked
 * explanation for nearly every question in the sitting — the whole key.
 * @param {unknown} detailedReview
 * @param {number} [max]
 * @returns {Array<Record<string, unknown>>}
 */
export function rowsToExplain(detailedReview, max = MAX_EXPLAINED_QUESTIONS) {
  if (!Array.isArray(detailedReview)) return [];
  return detailedReview
    .filter((row) => row && typeof row === 'object' && !row.is_correct && isAnsweredRow(row))
    .slice(0, Math.max(0, max));
}

/**
 * The stored review as the browser may see it. The live row keeps the answer
 * key for the explanation step; the browser gets the correct answer only for
 * a question it answered and got wrong, and an explanation (v111: authored,
 * or AI-written later) for any question it answered. A blank question
 * reveals nothing, whatever its is_correct says.
 * @param {unknown} detailedReview
 */
export function forClient(detailedReview) {
  if (!Array.isArray(detailedReview)) return [];
  return detailedReview.map((row) => {
    const entry = /** @type {Record<string, unknown>} */ (row ?? {});
    if (!isAnsweredRow(entry)) return { ...entry, correct_answer: '', explanation: '', remediation_rule: '' };
    if (!entry.is_correct) return entry;
    return { ...entry, correct_answer: '' };
  });
}

/** A stored attempt (a whole exam_attempts row) as exam-review and exam-review-explain answer it. */
export function attemptForClient(row) {
  return {
    session_id: row.id,
    timestamp: row.created_at,
    jlpt_level: row.jlpt_level,
    source_file: row.source_file,
    score: row.score,
    weakness_tags: row.weakness_tags ?? [],
    detailed_review: forClient(row.detailed_review),
    retest_generated: row.retest_generated,
    retest_questions: row.retest_questions,
    // v57 columns: a row from before them gets the estimate its score gives.
    estimate: attemptEstimate(row),
    mode: row.mode === 'practice' ? 'practice' : 'real',
    section_ms: row.section_ms && typeof row.section_ms === 'object' ? row.section_ms : {},
  };
}

const clip = (value, max) => String(value ?? '').slice(0, max);

/**
 * The question list for the explanation prompt, bounded in count and size.
 * Items are added in exam order until the next one would push the JSON past
 * `maxChars`; the ids that made it in are returned so only those rows are
 * updated with the model's answer.
 *
 * @param {Array<Record<string, unknown>>} rows from rowsToExplain
 * @param {Map<string, { prompt: string, options: string[], answerIndex: number, referenceNote: string }>} byId
 * @param {number} [maxChars]
 * @returns {{ items: Array<Record<string, unknown>>, ids: Set<string>, json: string }}
 */
export function buildExplainItems(rows, byId, maxChars = MAX_EXPLAIN_PROMPT_CHARS) {
  const items = [];
  const ids = new Set();
  let size = 2; // "[]"
  for (const row of rows) {
    const id = String(row.question_id ?? '');
    const q = byId.get(id);
    if (!q) continue;
    const options = (q.options || []).map((option) => clip(option, EXPLAIN_FIELD_LIMITS.option));
    const item = {
      questionId: id,
      prompt: clip(q.prompt, EXPLAIN_FIELD_LIMITS.prompt),
      options,
      userAnswerText: clip(row.user_answer, EXPLAIN_FIELD_LIMITS.option),
      // The key comes from exam_content, not the stored row.
      correctAnswerText: options[q.answerIndex] ?? clip(row.correct_answer, EXPLAIN_FIELD_LIMITS.option),
      referenceNote: clip(q.referenceNote, EXPLAIN_FIELD_LIMITS.referenceNote),
    };
    const encoded = JSON.stringify(item);
    if (size + encoded.length + 1 > maxChars) break;
    size += encoded.length + 1;
    items.push(item);
    ids.add(id);
  }
  return { items, ids, json: JSON.stringify(items) };
}

const str = (value) => (typeof value === 'string' ? value : undefined);
const strings = (value) => (Array.isArray(value) ? value.filter((v) => typeof v === 'string') : []);

/**
 * Exam content with every answer-bearing field removed, by allowlist.
 *
 * Spreading `...section` / `...part` forwarded whatever else the stored JSON
 * carried — a transcript, an answer grid, a note — so the shape the browser
 * sees is now spelled out field by field: what js/exam.js renders, nothing else.
 * @param {Record<string, unknown>} content
 */
export function sanitizeExamContent(content) {
  const sections = Array.isArray(content?.sections) ? content.sections : [];
  return {
    level: str(content?.level),
    sitting: str(content?.sitting),
    sections: sections.filter((s) => s && typeof s === 'object').map((section) => ({
      id: str(section.id),
      nameJa: str(section.nameJa),
      parts: (Array.isArray(section.parts) ? section.parts : []).filter((p) => p && typeof p === 'object').map((part) => ({
        part: str(part.part),
        instructionJa: str(part.instructionJa),
        passages: (Array.isArray(part.passages) ? part.passages : []).filter((p) => p && typeof p === 'object').map((passage) => ({
          id: str(passage.id),
          text: str(passage.text),
        })),
        questions: (Array.isArray(part.questions) ? part.questions : []).filter((q) => q && typeof q === 'object').map((q) => ({
          number: typeof q.number === 'number' ? q.number : undefined,
          passageId: str(q.passageId),
          prompt: str(q.prompt),
          options: strings(q.options),
          // A listening item printed nowhere on the paper: the browser shows
          // 1-4 answer buttons instead of an empty question. Not answer-bearing.
          ...(q.audioOnly === true ? { audioOnly: true } : {}),
        })),
      })),
    })),
  };
}
