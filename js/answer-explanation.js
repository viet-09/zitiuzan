// js/answer-explanation.js — one honest explanation layer for a wrong answer.
// It only normalizes data already on the device: authored notes first, then a
// deterministic knowledge/evidence summary, then an explicit fallback. It never
// calls AI, changes grading, or writes learning state.
import { renderFurigana } from './furigana.js';
import { escapeHtml } from './html.js';

const clean = (value) => String(value ?? '').trim();
const plain = (value) => clean(value).replace(/\{([^{}|]+)\|[^{}]+\}/g, '$1');

function derivedText(knowledge, evidence) {
  const title = plain(knowledge?.title);
  const reading = plain(knowledge?.reading);
  const meaning = clean(knowledge?.meaningVi || knowledge?.meaning);
  const connection = plain(knowledge?.connection);
  const parts = [];
  if (title) parts.push(`Mục cần nhớ: ${title}${reading && reading !== title ? ` (${reading})` : ''}${meaning ? ` — ${meaning}` : ''}.`);
  else if (meaning) parts.push(`Nghĩa cần nhớ: ${meaning}.`);
  if (connection) parts.push(`Cách nối trong sách: ${connection}.`);
  if (!parts.length && evidence?.text) parts.push('Căn cứ nằm trong đoạn được trích dưới đây.');
  return parts.join(' ');
}

/**
 * Normalize a wrong answer for display. Correct/ungraded answers return null so
 * existing success feedback and exam secrecy stay exactly as they were.
 */
export function buildAnswerExplanation(input = {}) {
  if (input.isCorrect !== false) return null;
  const authored = clean(input.explanation || input.note || input.remediationRule);
  const knowledge = input.knowledge && typeof input.knowledge === 'object' ? input.knowledge : null;
  const evidence = input.evidence && typeof input.evidence === 'object' && clean(input.evidence.text)
    ? { text: clean(input.evidence.text).slice(0, 1600), highlight: clean(input.evidence.highlight).slice(0, 240), lang: input.evidence.lang === 'en' ? 'en' : 'ja', kind: input.evidence.kind === 'locator' ? 'locator' : 'anchor' }
    : null;
  const derived = derivedText(knowledge, evidence?.kind === 'anchor' ? evidence : null);
  const source = authored ? 'authored' : derived ? 'derived' : evidence?.kind === 'locator' ? 'locator' : 'none';
  return {
    source,
    correctAnswer: clean(input.correctAnswer),
    chosenAnswer: clean(input.chosenAnswer),
    whyCorrect: authored || derived || (source === 'locator' ? 'Chưa có giải thích sẵn cho câu này. Nguồn trong bài ở dưới để bạn đối chiếu — đây không phải lời giải thích.' : 'Chưa có giải thích sẵn cho câu này.'),
    whyChosenWrong: clean(input.whyChosenWrong),
    evidence,
    knowledge,
  };
}

function evidenceHtml(evidence) {
  if (!evidence) return '';
  const { text, highlight, lang, kind } = evidence;
  let body = renderFurigana(text);
  if (highlight) {
    const renderedHighlight = renderFurigana(highlight);
    if (body.includes(renderedHighlight)) body = body.replace(renderedHighlight, `<mark>${renderedHighlight}</mark>`);
  }
  const quote = `<blockquote class="answer-explanation__evidence" lang="${lang}">${body}</blockquote>`;
  return kind === 'locator'
    ? `<details class="answer-explanation__locator"><summary>Nguồn trong bài để đối chiếu</summary>${quote}</details>`
    : quote;
}

/** Opens the feedback form (js/notices.js) with this question's id in it: a review key, "k1d2:q3" or "exam:N2-…". */
export const reportLinkMarkup = (questionId) => (questionId
  ? `<button type="button" class="learn-link" data-report="${escapeHtml(questionId)}">Báo câu này</button>` : '');

/** Markup for the explanation only; callers keep their existing verdict and CTA. */
export function renderAnswerExplanation(input = {}) {
  const model = buildAnswerExplanation(input);
  if (!model) return '';
  const chosen = model.chosenAnswer && plain(model.chosenAnswer) !== plain(model.correctAnswer)
    ? `<p class="answer-explanation__chosen">Bạn chọn: <span lang="ja">${renderFurigana(model.chosenAnswer)}</span></p>` : '';
  const wrong = model.whyChosenWrong
    ? `<p class="answer-explanation__why-wrong">${renderFurigana(model.whyChosenWrong)}</p>` : '';
  return `<div class="answer-explanation" data-answer-explanation data-explanation-source="${model.source}">
    <p class="answer-explanation__label">Vì sao?</p>
    ${chosen}
    <p class="answer-explanation__why">${renderFurigana(model.whyCorrect)}</p>
    ${wrong}
    ${evidenceHtml(model.evidence)}
    ${reportLinkMarkup(input.questionId)}
  </div>`;
}


/** Notebook/list rendering: only a real authored/derived/locator explanation, never fallback spam. */
export function renderReviewExplanation(review = {}, { chosenAnswer = review?.selectedAnswer } = {}) {
  const input = {
    isCorrect: false,
    correctAnswer: review?.correctAnswer,
    chosenAnswer,
    explanation: review?.explanation,
    evidence: review?.evidence,
    knowledge: review?.knowledge,
  };
  return buildAnswerExplanation(input)?.source === 'none' ? '' : renderAnswerExplanation(input);
}
