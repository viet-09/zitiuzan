// js/exam-results.js — the results screen of a graded mock exam, as HTML strings for
// js/exam.js: the JLPT-style estimate (labelled as an estimate), each section against its
// 19-point floor with the time it took, the 問題 breakdown with a drill for each weak
// type, the learner's answer against the right one for every question they answered
// wrong, the blank ones (whose key is never sent — see supabase/functions/_shared/
// exam-rules.js), progress over attempts and a careful pass likelihood.

import { renderFurigana } from './furigana.js';
import {
  PASS_SECTION, SCORED_SECTIONS, attemptEstimate, estimateFromScore, isEstimate, mondaiBreakdown,
  mondaiType, parseQuestionId, partNumber, passLikelihood, rowAnswered, weakMondai,
} from './exam-score.js';
import { PACE_SECONDS, secondsText } from './exam-question.js';
import { renderExamProgress } from './exam-chart.js';
import { examReviewKey, findExamQuestion } from './exam-review-items.js';
import { isRetentionEvidence } from './learning-engine.js';
import { recallNow } from './fsrs.js';
import { focusFromExamRow, installTutorLinks, tutorLinkMarkup } from './tutor-context.js';
import { isSimpleRecognitionQuestion, renderAnswerExplanation } from './answer-explanation.js';
import { escapeHtml as esc } from './html.js';

// v58: "Hỏi gia sư về lỗi này" under each wrong answer opens the tutor in a sheet on it.
installTutorLinks();


/** Where a type is practised: on past exams, or for 聴解 in the book's lessons. */
const practiceHref = (type) => (type.href && type.category !== 'listening' ? `#/exam/drill/${type.key}` : type.href);

const SECTION_LABEL_JA = Object.freeze({ vocab_grammar: '文字・語彙・文法', reading: '読解', listening: '聴解' });
const SECTION_SHORT_JA = Object.freeze({ vocab_grammar: '言語知識', reading: '読解', listening: '聴解' });

/** "38 phút", "1 giờ 5 phút", "dưới 1 phút". */
export function formatMinutes(ms) {
  const minutes = Math.round((Number(ms) || 0) / 60_000);
  if (minutes < 1) return 'dưới 1 phút';
  if (minutes < 60) return `${minutes} phút`;
  const rest = minutes % 60;
  return `${Math.floor(minutes / 60)} giờ${rest ? ` ${rest} phút` : ''}`;
}

/**
 * The estimate to show for a graded review, and where it came from: the server's stored
 * one, or (an older server) computed here from the graded score.
 */
export function reviewEstimate(review) {
  if (isEstimate(review?.estimate)) return { estimate: attemptEstimate(review), source: 'server' };
  const computed = estimateFromScore(review?.score);
  return computed ? { estimate: computed, source: 'device' } : { estimate: null, source: 'none' };
}

/** FSRS recall now over the learner's 言語知識 items (kanji, vocabulary, grammar). */
export function languageRecall(reviews, now = new Date()) {
  let sum = 0;
  let count = 0;
  for (const review of Array.isArray(reviews) ? reviews : []) {
    if (!isRetentionEvidence(review) || !['kanji', 'vocabulary', 'grammar'].includes(review.categoryId)) continue;
    const recall = recallNow(review, now);
    if (recall == null) continue;
    sum += recall;
    count += 1;
  }
  return { recall: count ? sum / count : null, items: count };
}

function verdictText(estimate) {
  if (!estimate) return { key: 'unknown', text: 'Chưa ước tính được' };
  if (estimate.pass === true) return { key: 'pass', text: 'Đạt (ước tính)' };
  if (estimate.pass === false) return { key: 'fail', text: 'Chưa đạt (ước tính)' };
  return { key: 'unknown', text: 'Chưa đủ ba phần để kết luận' };
}

export function estimateNote(source) {
  return `<p class="exam-estimate-note"><strong>Điểm ước tính.</strong> Mỗi phần được quy đổi theo tỷ lệ điểm đúng ra thang 0–60 (đề có trọng số thì tính theo điểm), tổng 0–180; đạt khi tổng từ 90 và mỗi phần từ 19. JLPT thật dùng điểm quy đổi không công bố, nên điểm thật có thể khác.${source === 'device' ? ' Máy chủ chưa gửi ước tính nên app tính từ kết quả chấm.' : ''} <a href="https://www.jlpt.jp/e/guideline/results.html" target="_blank" rel="noopener noreferrer">Quy tắc chính thức</a>.</p>`;
}

const timesOf = (review) => (review?.section_ms && typeof review.section_ms === 'object' ? review.section_ms : {});

function sectionCards(review, estimate) {
  const bySection = review?.score?.bySection || {};
  const times = timesOf(review);
  return SCORED_SECTIONS.map((section) => {
    const entry = estimate?.sections?.[section.id];
    const scaled = Number.isFinite(entry?.scaled) ? entry.scaled : null;
    const counts = bySection[section.contentId];
    const low = scaled != null && scaled < PASS_SECTION;
    const time = Number(times[section.contentId]) > 0 ? `<span class="exam-section-card__time">⏱ ${esc(formatMinutes(times[section.contentId]))}</span>` : '';
    return `
      <div class="exam-section-card${low ? ' is-low' : ''}" data-section="${esc(section.id)}">
        <p class="exam-section-card__name"><span lang="ja">${esc(section.ja)}</span><span>${esc(section.label)}</span></p>
        <p class="exam-section-card__score"><strong>${scaled == null ? '—' : scaled}</strong><small>/60</small></p>
        ${scaled == null ? '<p class="exam-section-card__meta">Chưa chấm được phần này</p>' : `
        <div class="exam-meter" role="img" aria-label="${esc(`${section.label}: ${scaled} trên 60, tối thiểu 19`)}">
          <span class="exam-meter__fill" data-meter="${Math.round((scaled / 60) * 100)}"></span>
          <span class="exam-meter__floor" aria-hidden="true"></span>
        </div>`}
        <p class="exam-section-card__meta">${counts ? `Đúng ${esc(counts.correct)}/${esc(counts.total)} câu` : ''}${low ? ' · <strong>dưới mức tối thiểu 19</strong>' : ''}</p>
        ${time}
      </div>`;
  }).join('');
}

/** Seconds spent on each question answered of a written 問題, against the pace to hold; null when not measured. */
function mondaiPace(entry, times) {
  const answered = entry.correct + entry.wrong;
  const pace = PACE_SECONDS[entry.type.key];
  const ms = Number(times[`m${partNumber(entry.part)}`]);
  if (!pace || !answered || !(ms > 0)) return null;
  const extra = ms - answered * pace * 1000;
  // Slow: at least a minute lost, and a fifth over the pace.
  return { part: entry.part, seconds: Math.max(1, Math.round(ms / answered / 1000)), pace, extra, slow: extra >= 60_000 && extra >= answered * pace * 200 };
}

function mondaiTable(breakdown, times) {
  if (!breakdown.length) return '';
  const paces = breakdown.map((entry) => mondaiPace(entry, times));
  const [slowest] = paces.filter((pace) => pace?.slow).sort((a, b) => b.extra - a.extra);
  const note = slowest
    ? `<p>Bạn mất thêm nhiều thời gian nhất ở <span lang="ja">${esc(slowest.part)}</span>: khoảng ${formatMinutes(slowest.extra)} so với nhịp nên giữ.</p>`
    : paces.some(Boolean) ? '<p>Bạn giữ được nhịp ở các dạng đã làm.</p>' : '';
  const rows = breakdown.map((entry, index) => {
    const weak = entry.total >= 2 && entry.accuracy < 70;
    const pace = paces[index];
    return `<tr${weak ? ' class="is-weak"' : ''}>
      <th scope="row"><span lang="ja">${esc(entry.part)}</span><small lang="ja">${esc(SECTION_SHORT_JA[entry.section] || entry.section)}</small></th>
      <td><span lang="ja">${esc(entry.type.ja)}</span><small>${esc(entry.type.label)}</small>${pace ? `<small>${secondsText(pace.seconds)}/câu · nên ${secondsText(pace.pace)}${pace.slow ? ' · <strong>chậm</strong>' : ''}</small>` : ''}${entry.type.href && (weak || pace?.slow) ? `<a class="learn-link exam-mondai__drill" href="${esc(practiceHref(entry.type))}">Luyện dạng này<span class="sr-only">: ${esc(entry.type.label)}</span></a>` : ''}</td>
      <td>${entry.correct}/${entry.total}<span class="exam-mondai__bar" aria-hidden="true"><span data-meter="${entry.accuracy}"></span></span></td>
      <td>${entry.wrong}</td><td>${entry.blank}</td>
    </tr>`;
  }).join('');
  return `
    <section class="exam-mondai" aria-labelledby="exam-mondai-title">
      <h3 class="subheading" id="exam-mondai-title">Theo dạng câu hỏi (<span lang="ja">問題</span>)</h3>
      ${note}
      <div class="stats-table__scroll exam-mondai__scroll" tabindex="0" role="region" aria-label="Kết quả theo dạng câu hỏi">
        <table class="exam-mondai__table">
          <caption class="sr-only">Số câu đúng, sai và bỏ trống ở từng 問題</caption>
          <thead><tr><th scope="col"><span lang="ja">問題</span></th><th scope="col">Dạng</th><th scope="col">Đúng</th><th scope="col">Sai</th><th scope="col">Trống</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    </section>`;
}

function weakDrills(breakdown) {
  const weak = weakMondai(breakdown).filter((entry) => entry.type.href);
  if (!weak.length) return '';
  return `
    <section class="exam-weak" aria-labelledby="exam-weak-title">
      <h3 class="subheading" id="exam-weak-title">Nên luyện tiếp</h3>
      <ul class="exam-weak__list">${weak.map((entry) => `
        <li><a class="exam-weak__link" href="${esc(practiceHref(entry.type))}">
          <span class="exam-weak__type"><span lang="ja">${esc(entry.type.ja)}</span> · ${esc(entry.type.label)}</span>
          <span class="exam-weak__score">đúng ${entry.correct}/${entry.total}</span>
          <span class="exam-weak__go" aria-hidden="true">→</span>
        </a></li>`).join('')}</ul>
    </section>`;
}

function optionList(question, userAnswer, correctAnswer) {
  const options = Array.isArray(question?.options) ? question.options : [];
  if (!options.length) return '';
  return `<ol class="exam-answer-options">${options.map((option) => {
    const isRight = option === correctAnswer;
    const isMine = option === userAnswer;
    const mark = isRight ? '<span class="exam-answer-options__mark" aria-label="đáp án đúng">✓</span>' : isMine ? '<span class="exam-answer-options__mark" aria-label="bạn chọn">✗</span>' : '';
    return `<li class="${isRight ? 'is-correct' : isMine ? 'is-incorrect' : ''}" lang="ja">${mark}${renderFurigana(option)}</li>`;
  }).join('')}</ol>`;
}

function reviewItem(row, content, flagged = false) {
  const id = parseQuestionId(row.question_id);
  const found = id && content ? findExamQuestion(content, id.section, id.part, id.number) : null;
  const prompt = String(found?.question?.prompt ?? '').trim();
  // The options with the right one and the learner's marked, when the question is loaded.
  // A right answer comes without a key: it is the one the learner gave.
  const options = found && !found.question?.audioOnly ? optionList(found.question, row.user_answer, row.is_correct ? row.user_answer : row.correct_answer) : '';
  const where = id ? `${SECTION_LABEL_JA[id.section] || id.section} ${id.part} · câu ${id.number}` : String(row.question_id ?? '');
  const type = id ? mondaiType(id.section, id.part) : null;
  const simpleCorrect = row.is_correct && isSimpleRecognitionQuestion({
    prompt, options: found?.question?.options, passage: found?.question?.passage || found?.question?.context,
    categoryId: type?.category || '', questionType: type?.key || '',
  });
  return `
    <article class="exam-review-item">
      <div class="exam-review-id" lang="ja">${flagged ? '⚑ ' : ''}${esc(where)}${flagged ? ' · đã đánh dấu' : ''}</div>
      ${prompt ? `<p class="exam-review-prompt" lang="ja">${renderFurigana(prompt)}</p>` : found?.question?.audioOnly ? '<p class="exam-review-prompt">🎧 Câu nghe không in trên đề.</p>' : ''}
      ${row.is_correct ? `${options}<p class="exam-answer-legend">✓ Bạn trả lời đúng${options ? '' : `: <span lang="ja">${esc(row.user_answer)}</span>`}</p>
      ${simpleCorrect ? '' : `<details class="answer-explanation__locator"><summary>Vì sao đúng?</summary>${renderAnswerExplanation({ isCorrect: true, correctAnswer: row.user_answer, chosenAnswer: row.user_answer, explanation: row.explanation, whyChosenWrong: row.remediation_rule ? `Quy tắc cần nhớ: ${row.remediation_rule}` : '', questionId: content ? examReviewKey(content.level, content.sitting, row.question_id) : '', prompt, options: found?.question?.options, passage: found?.question?.passage || found?.question?.context, categoryId: type?.category || '', questionType: type?.key || '', source: 'exam' })}</details>`}
    </article>` : `${options ? `${options}<p class="exam-answer-legend">✓ đáp án đúng · ✗ bạn chọn</p>` : `
      <div class="correction-original">Bạn chọn: <span lang="ja">${esc(row.user_answer)}</span></div>
      ${row.correct_answer ? `<div class="correction-fixed">Đáp án đúng: <span lang="ja">${esc(row.correct_answer)}</span></div>` : ''}`}
      ${renderAnswerExplanation({ isCorrect: false, correctAnswer: row.correct_answer, chosenAnswer: row.user_answer, explanation: row.explanation, whyChosenWrong: row.remediation_rule ? `Quy tắc cần nhớ: ${row.remediation_rule}` : '', questionId: content ? examReviewKey(content.level, content.sitting, row.question_id) : '', prompt, options: found?.question?.options, passage: found?.question?.passage || found?.question?.context, categoryId: type?.category || '', questionType: type?.key || '', source: 'exam' })}
      <p class="exam-review-tutor">${tutorLinkMarkup({ focus: focusFromExamRow(row, found?.question || null, where), origin: 'exam' })}</p>
    </article>`}`;
}

function reviewList(review, content, flaggedKeys = [], resultFilter = 'wrong') {
  const flagged = new Set(flaggedKeys);
  const keyOf = (row) => { const id = parseQuestionId(row.question_id); return id ? `${id.section}:${id.part}:${id.number}` : String(row.question_id || ''); };
  const all = (review?.detailed_review || []).filter(Boolean);
  const rows = resultFilter === 'flagged'
    ? all.filter((row) => flagged.has(keyOf(row)))
    : resultFilter === 'wrong-flagged'
      ? all.filter((row) => !row.is_correct && flagged.has(keyOf(row)))
      : all.filter((row) => !row.is_correct);
  const answered = rows.filter(rowAnswered);
  const blank = rows.filter((row) => !rowAnswered(row));
  if (!rows.length) return `<p class="dash-empty-state">${resultFilter === 'wrong' ? '🎉 Làm đúng hết! Không có câu nào cần xem lại.' : 'Không có câu nào trong bộ lọc này.'}</p>`;
  const blankHtml = blank.length ? `
    <details class="exam-blank">
      <summary>Câu bỏ trống (${blank.length})</summary>
      <p class="exam-blank__why">Câu bỏ trống không hiện đáp án: app chỉ gửi đáp án của câu bạn đã chọn, để một bài nộp trắng không lấy được cả bộ đáp án. Hãy làm lại đề này hoặc dùng chế độ luyện để xem từng câu.</p>
      <ul class="exam-blank__list">${blank.map((row) => {
        const id = parseQuestionId(row.question_id);
        return `<li lang="ja">${esc(id ? `${SECTION_LABEL_JA[id.section] || id.section} ${id.part} · ${id.number}` : row.question_id)}</li>`;
      }).join('')}</ul>
    </details>` : '';
  return `${reviewGroups(answered, content, flagged, keyOf)}${blankHtml}`;
}

/** v58: more answers than this come grouped by section, the first group open. */
export const WRONG_GROUP_AFTER = 8;

/**
 * The answers to look at again, in exam order. A few are listed as they are; more (on a phone a sitting
 * with 50 wrong answers was a page 18 000 px long) come in one group per section, the first
 * open and the others one tap away.
 */
function reviewGroups(answered, content, flagged, keyOf) {
  if (answered.length <= WRONG_GROUP_AFTER) return answered.map((row) => reviewItem(row, content, flagged.has(keyOf(row)))).join('');
  const what = answered.some((row) => row.is_correct) ? 'câu' : 'câu sai';
  const groups = new Map();
  for (const row of answered) {
    const section = parseQuestionId(row.question_id)?.section || '';
    if (!groups.has(section)) groups.set(section, []);
    groups.get(section).push(row);
  }
  return [...groups.entries()].map(([section, rows], index) => `
    <details class="exam-review-group"${index === 0 ? ' open' : ''}>
      <summary><span lang="ja">${esc(SECTION_LABEL_JA[section] || section || 'Khác')}</span> · ${rows.length} ${what}</summary>
      ${rows.map((row) => reviewItem(row, content, flagged.has(keyOf(row)))).join('')}
    </details>`).join('');
}

/** The pass likelihood card (or why there is none yet). */
export function renderLikelihood(history, { reviews = [], now = new Date(), headingLevel = 3 } = {}) {
  const { recall, items } = languageRecall(reviews, now);
  const result = passLikelihood(history, { recall, recallItems: items, now });
  const h = Math.min(6, Math.max(2, headingLevel));
  const head = `<h${h} class="exam-likelihood__title" id="exam-likelihood-title">Dự đoán đỗ <small>· ước tính</small></h${h}>`;
  if (result.status !== 'ok') {
    return `<section class="exam-likelihood is-empty" aria-labelledby="exam-likelihood-title">${head}
      <p>Chưa đủ dữ liệu. Làm một đề thi thử đủ ba phần (trong 180 ngày gần đây) để có dự đoán.</p></section>`;
  }
  const weakest = SCORED_SECTIONS.find((section) => section.id === result.weakest);
  const basis = result.basis;
  return `<section class="exam-likelihood" aria-labelledby="exam-likelihood-title" data-band="${esc(result.band)}">${head}
    <p class="exam-likelihood__value"><strong>${esc(result.band)}</strong> · khoảng ${Math.round(result.probability * 100)}%</p>
    <p>Dự kiến khoảng <strong>${result.projected.total}/180</strong> (dao động ±${result.margin}). Phần cần lo nhất: ${esc(weakest?.label || '')} ~${result.projected.sections[result.weakest]}/60.</p>
    <details class="exam-likelihood__basis">
      <summary>Dựa trên gì và chắc đến đâu</summary>
      <ul>
        <li>${basis.attempts} lần thi gần nhất (trong 180 ngày), lần mới tính nặng hơn${basis.practice ? `; ${basis.practice} lần ở chế độ luyện chỉ tính một nửa` : ''}.</li>
        <li>${basis.recall == null ? 'Chưa đủ thẻ ôn Hán tự, từ vựng, ngữ pháp để tính trí nhớ FSRS.' : `Trí nhớ FSRS hiện tại của Hán tự, từ vựng, ngữ pháp khoảng ${Math.round(basis.recall * 100)}% (${basis.recallShift > 0 ? '+' : ''}${basis.recallShift} điểm cho phần Kiến thức ngôn ngữ).`}</li>
        <li>Sai số của một đề thi thử (càng nhiều lần thi càng nhỏ) cộng với sai số vì đề thi thử khác đề thật${basis.staleDays > 60 ? ', và lần thi gần nhất đã cách đây hơn 60 ngày' : ''}. Với ${basis.attempts === 1 ? (basis.practice ? 'một lần thi ở chế độ luyện' : 'một lần thi') : `${basis.attempts} lần thi`}, dự đoán không vượt quá ${Math.round(basis.cap * 100)}%${basis.cap < 0.95 ? ' — thi thêm (chế độ thi thật) để dự đoán chắc hơn' : ''}.</li>
      </ul>
    </details>
    <p class="exam-likelihood__note">Đây là ước lượng để định hướng ôn tập, không phải lời hứa đỗ hay trượt.</p>
  </section>`;
}

/**
 * The whole results screen.
 * @param {{ review: object, content?: object|null, meta: { level: string, sitting: string, mode?: string },
 *   history?: object[], reviews?: object[], ui?: object, now?: Date }} input
 */
export function renderResults({ review, content = null, meta, history = [], reviews = [], ui = {}, now = new Date(), flaggedKeys = [], resultFilter = 'wrong' }) {
  const { estimate, source } = reviewEstimate(review);
  const verdict = verdictText(estimate);
  const breakdown = mondaiBreakdown(review?.detailed_review);
  const mode = review?.mode === 'practice' || meta?.mode === 'practice' ? 'practice' : 'real';
  const wrongRows = (review?.detailed_review || []).filter((row) => row && !row.is_correct && rowAnswered(row));
  const wrongCount = wrongRows.length;
  const tags = Array.isArray(review?.weakness_tags) && review.weakness_tags.length
    ? `<div class="exam-weakness-tags">${review.weakness_tags.map((tag) => `<span class="tag-chip">${esc(tag)}</span>`).join('')}</div>` : '';
  const filter = flaggedKeys.length ? resultFilter : 'wrong'; // a past attempt keeps no flags
  const added = ui.reviewAdded;
  const reviewAction = added
    ? `<p class="exam-review-added" role="status">${added.count ? `Đã thêm ${added.count} câu vào Ôn tập và Sổ lỗi sai.` : added.existing ? 'Các câu sai đã có trong Ôn tập.' : 'Không có câu nào thành thẻ ôn được.'}${added.skippedAudio ? ` ${added.skippedAudio} câu nghe không in trên đề nên không thành thẻ.` : ''} <a class="learn-link" href="#/mistakes">Mở Sổ lỗi sai</a></p>`
    : wrongCount ? `<button type="button" class="complete-modal-btn" data-action="exam-add-review"${content ? '' : ' disabled'}>Ôn lại các câu sai (${wrongCount})</button>${content ? '' : '<small class="exam-review-wait">Đang tải đề để tạo thẻ ôn…</small>'}` : '';
  const retest = review?.retest_generated && Array.isArray(review.retest_questions) && review.retest_questions.length
    ? `<button type="button" class="study-btn" data-action="exam-start-retest">Làm bài luyện tập củng cố (${review.retest_questions.length} câu)</button>` : '';
  // One request explains what fits in a prompt; the button stays while some of the 30 wrong
  // answers the server explains per attempt (MAX_EXPLAINED_QUESTIONS) are still waiting.
  const canExplain = wrongRows.slice(0, 30).some((row) => !row.explanation && !row.explain_attempted);
  // Explained, but the second AI call gave no retest: it can be asked for by itself.
  const ask = canExplain ? 'Nhờ AI giải thích câu sai'
    : !review?.retest_generated && wrongRows.some((row) => row.explanation) ? 'Nhờ AI soạn bài luyện tập củng cố' : '';
  return `
    <section class="exam-page exam-results">
      <h2 class="sr-only" data-route-heading>Kết quả thi thử</h2>
      <header class="exam-review-head exam-results__head">
        <p class="eyebrow">${esc(meta?.level)} · ${esc(meta?.sitting)} · ${mode === 'practice' ? 'Chế độ luyện' : 'Chế độ thi thật'}</p>
        <h1 class="section-heading">Kết quả: ${esc(review?.score?.total)}/${esc(review?.score?.max)} câu đúng</h1>
        <div class="exam-verdict" data-verdict="${verdict.key}">
          <p class="exam-verdict__score"><strong>${estimate?.complete ? estimate.total : '—'}</strong><small>/180</small></p>
          <p class="exam-verdict__label">${esc(verdict.text)}</p>
        </div>
        ${estimateNote(source)}
      </header>
      <section class="exam-sections" aria-label="Điểm ước tính từng phần">${sectionCards(review, estimate)}</section>
      ${weakDrills(breakdown)}
      ${mondaiTable(breakdown, timesOf(review))}
      <section class="exam-results__actions" aria-label="Việc tiếp theo">
        ${reviewAction}
        ${ask ? `<button type="button" class="study-btn" data-action="exam-view-detail"${ui.explainLoading ? ' disabled' : ''}>${ui.explainLoading ? 'AI đang soạn…' : ask}</button>` : ''}
        ${retest}
      </section>
      ${ui.explainError ? `<p class="dash-empty-state" role="alert">${esc(ui.explainError)}</p>` : ''}
      ${ui.notice ? `<p class="exam-results__notice" role="status">${esc(ui.notice)}</p>` : ''}
      ${tags}
      <section class="exam-review-section" aria-labelledby="exam-review-title">
        <h3 class="subheading" id="exam-review-title">Xem lại câu sai</h3>
        ${flaggedKeys.length ? `<div class="exam-result-filters" role="group" aria-label="Lọc câu xem lại">
          ${[['wrong','Tất cả câu sai'],['flagged','Đã đánh dấu'],['wrong-flagged','Sai và đã đánh dấu']].map(([value,label]) => `<button type="button" class="study-btn${filter === value ? ' is-active' : ''}" data-result-filter="${value}" aria-pressed="${filter === value}">${label}</button>`).join('')}
        </div>` : ''}
        <div class="exam-review-list">${reviewList(review, content, flaggedKeys, filter)}</div>
      </section>
      <div class="exam-results__progress">
        ${renderExamProgress(history, { headingId: 'exam-results-progress' })}
        ${renderLikelihood(history, { reviews, now })}
      </div>
      <footer class="exam-submit-bar">
        <button type="button" class="tts-btn back-btn" data-action="exam-exit">← Chọn đề khác</button>
      </footer>
    </section>`;
}
