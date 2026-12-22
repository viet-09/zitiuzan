// js/exam-question.js — what the mock exam (js/exam.js) and the drills by type (js/exam-drill.js) share:
// the signed-in call to the exam functions, and the markup of options, a verdict and a 問題's passages.

import { renderFurigana } from './furigana.js';
import { getClient } from './supabase.js';
import { extractFunctionError } from './gemini.js';
import { escapeHtml as esc } from './html.js';

export async function invokeExamFn(name, body) {
  const sb = await getClient();
  if (!sb) throw new Error('Chưa đăng nhập — vui lòng đăng nhập để làm bài thi thử.');
  const { data, error } = await sb.functions.invoke(name, { body });
  if (error) throw await extractFunctionError(error);
  if (data?.error) throw new Error(data.error);
  return data;
}

/** A working pace, in seconds a question: all of 言語知識・読解 takes about 87 of its 105 minutes. */
export const PACE_SECONDS = Object.freeze({
  'kanji-reading': 15, orthography: 15, 'word-formation': 15, context: 20, paraphrase: 20, usage: 40,
  'grammar-form': 30, 'grammar-order': 60, 'text-grammar': 60,
  'reading-short': 150, 'reading-medium': 140, 'reading-integrated': 240, 'reading-thematic': 200, 'reading-info': 240,
});

/** "45 giây", "3 phút", "2 phút 30 giây". */
export const secondsText = (seconds) => (seconds < 60 ? `${seconds} giây` : `${Math.floor(seconds / 60)} phút${seconds % 60 ? ` ${seconds % 60} giây` : ''}`);

/**
 * A question's options as buttons. `shown`: the answer is out, so they are locked and coloured.
 * `audio`: a question answered from the recording has bare numbers instead of printed Japanese.
 */
export function optionButtons({ key, options, selected = -1, correct = -1, shown = false, disabled = shown, audio = false }) {
  return options.map((option, idx) => {
    const mark = shown
      ? (idx === correct ? ' is-correct' : idx === selected ? ' is-incorrect' : '')
      : idx === selected ? ' is-selected' : '';
    return `<button type="button" class="${audio ? 'exam-audio-choice' : 'quiz-option'}${mark}" data-action="quiz-option" data-key="${esc(key)}" data-idx="${idx}"${audio ? '' : ' lang="ja"'}${shown ? '' : ` aria-pressed="${idx === selected}"`}${disabled ? ' disabled' : ''}>${audio ? esc(option) : renderFurigana(option)}</button>`;
  }).join('');
}

/** "✓ Đúng." or "✗ Chưa đúng — đáp án đúng là (3) …"; `extra` goes under it. */
export function verdictHtml({ isCorrect, correctIndex, options, extra = '' }) {
  const right = options[correctIndex];
  return `<div class="exam-check-result" data-check="${isCorrect ? 'right' : 'wrong'}" role="status"><p>${isCorrect
    ? '✓ Đúng.'
    : `✗ Chưa đúng — đáp án đúng là (${correctIndex + 1})${right ? ` <span lang="ja">${renderFurigana(right)}</span>` : ''}.`}</p>${extra}</div>`;
}

/**
 * The passages and questions of a 問題 in reading order. Short and medium passages each have questions of
 * their own, printed right under them; 統合理解 and 情報検索 need every passage first.
 */
export function partBodyHtml(part, typeKey, questionCard) {
  const passages = Array.isArray(part?.passages) ? part.passages : [];
  const questions = Array.isArray(part?.questions) ? part.questions : [];
  const passage = (item) => `
    <div class="passage-block">
      <div class="passage-text" lang="ja">${renderFurigana(item.text)}</div>
    </div>`;
  const paired = ['reading-short', 'reading-medium'].includes(typeKey)
    && questions.every((question) => passages.some((item) => item.id === question.passageId));
  if (!paired) return passages.map(passage).join('') + questions.map(questionCard).join('');
  return passages.map((item) => passage(item) + questions.filter((question) => question.passageId === item.id).map(questionCard).join('')).join('');
}
