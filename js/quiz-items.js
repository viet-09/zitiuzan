// js/quiz-items.js — the book's practice questions in every printed form: single choice, "choose every correct
// option" (multi), sentence ordering (order) and written answers. Shared by the lesson page and the study session so
// both grade the same way and label the answer's provenance the same way.
import { renderFurigana } from './furigana.js';
import { pagePointer } from './book-layout.js';
import { guessToggleMarkup, renderAnswerExplanation } from './answer-explanation.js';
import { deriveExplanationForReview } from './explanation-derive.js';
import { escapeHtml } from './html.js';
const KINDS = new Set(['choice', 'multi', 'order', 'written']);
/** Which form the question takes; anything unknown is plain single choice. */
export function quizItemKind(question) {
  return KINDS.has(question?.type) ? question.type : 'choice';
}
function validIndexList(list, size) {
  return Array.isArray(list) && list.length > 0 && new Set(list).size === list.length
    && list.every((index) => Number.isInteger(index) && index >= 0 && index < size);
}
/**
 * Where the stored answer comes from, as the learner must be told:
 * 'book' (read from the printed key), 'ai-solved' (a model's guess) or
 * 'unverified' (no key, or a stored key nobody matched to the page).
 * Data written before answers were labelled carries no answerSource and was
 * extracted from the book, so it counts as 'book'.
 */
export function answerProvenance(question) {
  const kind = quizItemKind(question);
  const size = Array.isArray(question?.options) ? question.options.length : 0;
  const hasKey = kind === 'multi' ? validIndexList(question.answerIndices, size)
    : kind === 'order' ? validIndexList(question.answerOrder, size) && question.answerOrder.length === size
      : kind === 'written' ? Boolean(String(question?.answerText || '').trim())
        : Number.isInteger(question?.answerIndex) && question.answerIndex >= 0 && question.answerIndex < size;
  if (!hasKey) return 'unverified';
  if (question?.answerSource === 'ai-solved') return 'ai-solved';
  if (question?.answerSource === 'unverified') return 'unverified';
  return 'book';
}
const PROVENANCE_NOTE = {
  'ai-solved': 'Đáp án tham khảo do AI suy luận, chưa đối chiếu sách.',
  unverified: 'Chưa có đáp án in trong sách cho câu này — đáp án hiển thị (nếu có) chỉ để tham khảo.',
};
const ANSWER_LABEL = {
  book: 'Đáp án in trong sách',
  'ai-solved': 'Đáp án tham khảo (AI suy luận, chưa đối chiếu sách)',
  unverified: 'Đáp án tham khảo (chưa đối chiếu sách)',
};
function answerLabel(provenance) {
  return ANSWER_LABEL[provenance] || ANSWER_LABEL.unverified;
}
function optionButtons(options, action, extra = '') {
  return options.map((option, index) => `<button type="button" class="quiz-option" data-action="${action}" data-idx="${index}"${extra} lang="ja">${renderFurigana(option)}</button>`).join('');
}
/**
 * The choices of a one-answer question: a radio group, so it reads (and looks, with round
 * markers) as "pick one". Only a choose-all question keeps square, pressable markers.
 * Picking a choice still answers at once, as before.
 */
export function singleChoiceOptions(options, { className = 'quiz-options', hidden = false, label = 'Chọn một đáp án' } = {}) {
  return `<div class="${className} is-single" role="radiogroup" aria-label="${escapeHtml(label)}"${hidden ? ' hidden' : ''}>${optionButtons(options, 'quiz-option', ' role="radio" aria-checked="false"')}</div>`;
}
/** Arrow keys move between the choices of a radio group, as they do between native radios. */
export function handleQuizKeydown(event) {
  const option = event?.target?.closest?.('[role="radio"]');
  const group = option?.closest?.('[role="radiogroup"]');
  const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[event.key];
  if (!group || !step) return false;
  const radios = [...group.querySelectorAll('[role="radio"]')].filter((radio) => !radio.disabled);
  if (radios.length < 2) return false;
  const index = radios.indexOf(option);
  radios[(index + step + radios.length) % radios.length].focus();
  event.preventDefault();
  return true;
}
// A "read the dialogue, then choose" item stores the whole dialogue inside its prompt after one instruction line. The
// book prints that dialogue as its own passage directly above the numbered choices, so split it back out: the first
// line stays the question text, the rest becomes a passage block.
const SPEAKER_LINE = /^((?:\{[^{}|]+\|[^{}]+\}|[^\s：:{}（(※《「]){1,10}(?:（(?:\{注\|[^{}]+\}|注)\d*）)?)[：:]\s*/;
const isStageLine = (line) => /^《.+》$/.test(line.trim());
// Footnotes, the book's English remark (＊) and a source credit in brackets.
const isNoteLine = (line) => /^(?:[（(]注\d*[）)]|＊|（.*）$)/.test(plain(line).trim());
export function splitQuestionPassage(prompt) {
  const lines = String(prompt || '').split(/\n+/).filter(Boolean);
  if (lines.length < 3) return { instruction: String(prompt || ''), passageLines: [] };
  const body = lines.slice(1);
  // Footnotes and indented continuations belong to the dialogue as printed, so they ride along once at least two real
  // speaker or stage lines anchor the block. Lines before the first speaker line never qualify.
  const dialogueLines = body.filter((line) => SPEAKER_LINE.test(line) || isStageLine(line));
  const trailingNotes = body.filter(isNoteLine);
  const continuations = body.filter((line) => /^\s+\S/.test(line));
  const accounted = dialogueLines.length + trailingNotes.length + continuations.length;
  if (dialogueLines.length < 2 || accounted !== body.length) {
    return { instruction: String(prompt || ''), passageLines: [] };
  }
  return { instruction: lines[0], passageLines: body };
}
/** A printed conversation: speaker names in their own column, stage lines and footnotes set apart. */
export function renderDialogue(lines) {
  const body = lines.map((line) => {
    const match = isNoteLine(line) ? null : line.match(SPEAKER_LINE);
    if (match) {
      return `<p class="line"><span class="speaker">${renderFurigana(match[1])}</span><span>${renderFurigana(line.slice(match[0].length))}</span></p>`;
    }
    // 《…》 around a whole line is a printed stage direction, not the underline markup.
    if (isStageLine(line)) return `<p class="line"><span class="line-text quiz-passage-stage">《${renderFurigana(line.trim().slice(1, -1))}》</span></p>`;
    // An indented line goes on with the turn above it: it keeps the speaker's text column.
    if (/^\s+\S/.test(line) && !isNoteLine(line)) return `<p class="line is-continued"><span class="speaker" aria-hidden="true"></span><span>${renderFurigana(line.trim())}</span></p>`;
    return `<p class="line"><span class="line-text${isNoteLine(line) ? ' quiz-passage-note' : ''}">${renderFurigana(line.trim())}</span></p>`;
  }).join('');
  return `<div class="quiz-passage script-frame" lang="ja">${body}</div>`;
}
/** Whether lines read as a conversation (two or more speaker turns). */
export const isDialogue = (lines) => lines.filter((line) => !isNoteLine(line) && SPEAKER_LINE.test(line)).length > 1;
/** One CD track as a labelled player; js/lesson-audio.js gives it its source. */
export function renderAudioTrack(track, label = '') {
  if (!track) return '<p class="text-muted">Audio của phần này chưa có trong bộ nguồn.</p>';
  return `
    <figure class="lesson-audio-track">
      <figcaption>${label ? `<strong lang="ja">${escapeHtml(label)}</strong> ` : ''}${escapeHtml(track.label || 'Audio')}</figcaption>
      <audio controls preload="metadata" data-lesson-audio-key="${escapeHtml(track.src || '')}">Trình duyệt không hỗ trợ phát âm thanh.</audio>
    </figure>`;
}
/** A printed figure (js/book-layout.js). The page CSP forbids inline styles, so a viewBox does the cropping. */
export function renderFigure(figure) {
  if (!figure) return '';
  const crops = figure.crops.map(({ crop, width, images }) => `<svg viewBox="${crop}" width="${width}" aria-hidden="true">${images
    .map((image) => `<image href="data/book/images/${escapeHtml(image.file)}" y="${image.y}" width="${image.width}" height="${image.height}"/>`).join('')}</svg>`).join('');
  return `<div class="quiz-figure" role="img" aria-label="${escapeHtml(figure.alt)}">${crops}</div>`;
}
/* --- Printed tables --- */
/** Tables this wide do not fit a phone: they scroll sideways and keep their first column in view. */
export const WIDE_TABLE_COLUMNS = 4;
export const TABLE_SCROLL_HINT = 'Kéo ngang để xem thêm →';
/**
 * A printed table from js/book-layout.js passageParts rows. Two columns are label and value;
 * a wider table starts with its header row, whose blank cells (the book leaves the row-label
 * columns empty) stay blank instead of looking like missing headings. A table of
 * WIDE_TABLE_COLUMNS or more scrolls inside a focusable, named region with a hint that
 * bindTableScroll() shows only while there is more to the right.
 */
export function renderPassageTable(rows) {
  const width = Math.max(0, ...rows.map((row) => row.length));
  const hasHeader = width > 2 && rows.length > 1;
  const isWide = width >= WIDE_TABLE_COLUMNS;
  const body = rows.map((row, index) => {
    // A ※ remark printed between rows spans the table; its text stays in view while it scrolls.
    if (row.length === 1) return `<tr><td colspan="${width}" class="passage-table-remark"><span>${renderFurigana(row[0])}</span></td></tr>`;
    const cells = row.map((text, column) => {
      if (index === 0 && hasHeader) {
        return text ? `<th scope="col">${renderFurigana(text)}</th>` : '<td class="passage-table-blank"></td>';
      }
      if (column === 0 && hasHeader) return `<th scope="row">${renderFurigana(text)}</th>`;
      return `<td>${renderFurigana(text)}</td>`;
    });
    return `<tr>${cells.join('')}</tr>`;
  }).join('');
  const headings = hasHeader ? rows[0].filter(Boolean).map((text) => plain(text).replace(/\s+/g, ' ').trim()) : [];
  const label = [
    `Bảng ${width} cột trong bài đọc`,
    headings.length ? `: ${headings.join(', ')}` : '',
    isWide ? '. Cuộn ngang để xem hết các cột.' : '',
  ].join('');
  const table = `<table class="passage-table${isWide ? ' is-wide' : ''}" lang="ja"><tbody>${body}</tbody></table>`;
  return `<div class="passage-table-scroller${isWide ? ' is-wide' : ''}" data-table-scroller>`
    + (isWide ? `<p class="table-scroll-hint" data-table-scroll-hint hidden aria-hidden="true">${TABLE_SCROLL_HINT}</p>` : '')
    + `<div class="passage-table-wrap" role="region" aria-label="${escapeHtml(label)}" tabindex="0">${table}</div></div>`;
}
/** Marks which edges of one table region still hide columns, and hides the hint once used. */
export function updateTableScroll(scroller) {
  const wrap = scroller?.querySelector?.('.passage-table-wrap');
  if (!wrap) return;
  const max = wrap.scrollWidth - wrap.clientWidth;
  const overflow = max > 2;
  if (wrap.scrollLeft > 8) scroller.classList.add('was-scrolled');
  scroller.classList.toggle('has-overflow', overflow);
  scroller.classList.toggle('can-scroll-left', overflow && wrap.scrollLeft > 2);
  scroller.classList.toggle('can-scroll-right', overflow && wrap.scrollLeft < max - 2);
  const hint = scroller.querySelector('[data-table-scroll-hint]');
  if (hint) hint.hidden = !overflow || scroller.classList.contains('was-scrolled');
}
let tableResizeBound = false;
/** Wires every table region under root (idempotent); call again after anything changes their width. */
export function bindTableScroll(root) {
  const scrollers = [...(root?.querySelectorAll?.('[data-table-scroller]') || [])];
  for (const scroller of scrollers) {
    if (scroller.dataset.scrollBound === undefined) {
      scroller.dataset.scrollBound = '';
      scroller.querySelector('.passage-table-wrap')
        ?.addEventListener('scroll', () => updateTableScroll(scroller), { passive: true });
    }
    updateTableScroll(scroller);
  }
  if (!tableResizeBound && typeof window !== 'undefined') {
    tableResizeBound = true;
    const refresh = () => document.querySelectorAll('[data-table-scroller]').forEach(updateTableScroll);
    window.addEventListener('resize', refresh, { passive: true });
    // Ruby and the Japanese web font change the table's width after the first paint.
    document.fonts?.ready?.then(refresh).catch?.(() => {});
  }
}
/** Says where "右の文章" and the like are on screen; '' when the text points to no other page. */
export function renderPagePointer(text) {
  const pointer = pagePointer(text);
  return pointer ? `<p class="quiz-instruction">Trong sách giấy, <span lang="ja">${pointer.term}</span> ${pointer.paper}. Trên web, đó là ${pointer.place}.</p>` : '';
}
/** The conversation a question calls 左ページ, reopened beside it; a lost source page is said plainly. */
function renderLeftPage(lines) {
  if (!lines) return '';
  if (!lines.length) return '<p class="readiness-evidence">Câu này hỏi về hội thoại ở trang bên trái (<span lang="ja">左ページ</span>), nhưng file sách nguồn bị thiếu đúng trang đó nên web chưa có. Hãy xem trang này trong sách giấy trước khi trả lời.</p>';
  return `<details class="quiz-left-page"><summary><span lang="ja">左ページ</span> = hội thoại phần <span lang="ja">練習</span> ở trên. Bấm để xem lại ngay tại đây</summary>${renderDialogue(lines)}</details>`;
}
/** Where the learner finds what is not printed: in the audio, or as numbers on a figure. */
function choiceHint({ range, isNumeric, isSpoken, isListening, hasNumbersOnFigure }) {
  if (hasNumbersOnFigure) return `${isSpoken ? 'Đề được đọc trong audio. ' : ''}Các lựa chọn ${range} là số ghi trên hình.`;
  if (isListening && isNumeric) return `${isSpoken ? 'Đề và các' : 'Các'} lựa chọn ${range} được đọc trong audio.`;
  if (isSpoken) return 'Đề được đọc trong audio.';
  return isNumeric ? `Các lựa chọn ${range} là hình in trong sách — mở 📖 Xem sách để so.` : '';
}
function renderChoiceBody(options, { categoryId, verified, figure, isSpoken, guess = true }) {
  // Bare "1 2 3 4": in listening the choices are spoken, and a verified reading item
  // points at figures printed on the page. An unverified reading item lost its choices.
  const numericOnly = options.length > 2 && options.every((value, i) => String(value).trim() === String(i + 1));
  const suspectNumeric = numericOnly && categoryId === 'reading' && !verified;
  const meaning = suspectNumeric ? '' : choiceHint({
    range: `1–${options.length}`, isNumeric: numericOnly, isSpoken, isListening: categoryId === 'listening', hasNumbersOnFigure: Boolean(figure?.isChoices),
  });
  const hint = meaning ? `<p class="quiz-instruction">${meaning}</p>` : '';
  const isPrice = options.length >= 2
    && options.every((o) => /[\d,]+円/.test(String(o).replace(/\{([^|}]+)\|[^}]+\}/g, '$1')));
  const priceTags = isPrice
    ? `<div class="price-tag-row" role="radiogroup" aria-label="Chọn một mức giá">${options.map((o, i) => `<button type="button" class="price-tag" data-action="quiz-option" data-idx="${i}" role="radio" aria-checked="false" lang="ja">${renderFurigana(o)}</button>`).join('')}</div>`
    : '';
  return {
    suspectNumeric,
    isPrice,
    html: `${hint}${priceTags}${singleChoiceOptions(options, { hidden: isPrice })}${guess ? guessToggleMarkup(false, 'data-action="quiz-guess"') : ''}`,
  };
}
function renderMultiBody(options) {
  return `
      <p class="quiz-instruction">Chọn <strong>tất cả</strong> đáp án đúng rồi bấm Kiểm tra.</p>
      <div class="quiz-options is-multi" role="group" aria-label="Chọn tất cả đáp án đúng">${optionButtons(options, 'quiz-toggle', ' aria-pressed="false"')}</div>
      <button type="button" class="study-btn quiz-check" data-action="quiz-check" disabled>Kiểm tra</button>`;
}
function renderOrderBody(options) {
  const slots = options.map((_, slot) => `<button type="button" class="order-slot" data-action="order-unplace" data-slot="${slot}" aria-label="Ô ${slot + 1}: trống" disabled><span class="order-slot-num">${slot + 1}</span><span class="order-slot-text" lang="ja"></span></button>`).join('');
  return `
      <p class="quiz-instruction">Chạm các mảnh theo đúng thứ tự để điền ${options.length} chỗ trống. Chạm một ô đã điền để gỡ ra.</p>
      <div class="order-tray" aria-label="Câu bạn đang ghép">${slots}</div>
      <div class="quiz-options order-chips" role="group" aria-label="Các mảnh câu">${optionButtons(options, 'order-place')}</div>
      <button type="button" class="study-btn quiz-check" data-action="quiz-check" disabled>Kiểm tra</button>`;
}
function renderWrittenBody() {
  return `
      <p class="quiz-instruction">Tự viết câu trả lời ra giấy hoặc trong đầu, rồi mở đáp án để so và tự chấm.</p>
      <button type="button" class="study-btn" data-action="quiz-reveal">Hiện đáp án của sách</button>
      <div class="recall-actions" data-self-grade hidden>
        <button type="button" class="study-btn" data-action="quiz-self" data-correct="0">Chưa đúng</button>
        <button type="button" class="complete-modal-btn" data-action="quiz-self" data-correct="1">Đúng</button>
      </div>`;
}
/** Written items print their parts ("①ひ＿こし…") above the answer button. */
const renderWrittenParts = (options) => (options.length
  ? `<ul class="quiz-written-parts" lang="ja">${options.map((option) => `<li>${renderFurigana(option)}</li>`).join('')}</ul>` : '');
/**
 * One question as markup. `reviewKey` names it in the spaced-repetition log;
 * `header` is optional markup placed above the prompt. A question from js/book-layout.js may
 * carry `shown` (the printed text where the stored prompt or options are only numbers),
 * `figure` and `leftPage`; what is recorded and graded stays the stored question.
 */
export function renderQuizItem(question, { reviewKey = '', header = '', categoryId = '', guess = true } = {}) {
  const options = Array.isArray(question?.options) ? question.options.map(String) : [];
  const kind = quizItemKind(question);
  const prompt = question?.prompt || question?.q || '';
  const { instruction, passageLines } = splitQuestionPassage(question?.shown?.prompt ?? prompt);
  const shownOptions = question?.shown?.options || options;
  let provenance = answerProvenance(question);
  let body = '';
  let extraClass = '';
  const data = { kind, reviewKey, categoryId, answerSource: provenance, reviewPrompt: prompt, reviewOptions: JSON.stringify(options), correctIdx: -1, explanation: question?.explanation ? String(question.explanation) : undefined };
  if (kind === 'multi') {
    body = renderMultiBody(options);
    if (provenance !== 'unverified') data.answerSet = question.answerIndices.join(',');
  } else if (kind === 'order') {
    body = renderOrderBody(options);
    if (provenance !== 'unverified') data.answerOrder = question.answerOrder.join(',');
  } else if (kind === 'written') {
    body = renderWrittenParts(shownOptions) + renderWrittenBody();
    data.answerText = String(question?.answerText || '');
  } else {
    const choice = renderChoiceBody(shownOptions, {
      categoryId, guess,
      verified: question?.answerSource === 'book-key',
      figure: question?.figure,
      // From chapter 2 on the book prints no question: the CD reads it out.
      isSpoken: categoryId === 'listening' && /^(?:質問\d)?$/.test(plain(instruction).trim()),
    });
    body = choice.html;
    if (choice.isPrice) extraClass = ' quiz-question-price';
    if (choice.suspectNumeric || options.length < 2) provenance = 'unverified';
    data.answerSource = provenance;
    data.correctIdx = provenance === 'unverified' && !(question?.answerSource === 'unverified' && Number.isInteger(question?.answerIndex))
      ? -1
      : Number(question.answerIndex);
    if (choice.suspectNumeric || options.length < 2 || !(data.correctIdx >= 0 && data.correctIdx < options.length)) data.correctIdx = -1;
  }
  const attrs = Object.entries(data)
    .filter(([, value]) => value !== undefined && value !== '')
    .map(([name, value]) => ` data-${name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}="${escapeHtml(value)}"`)
    .join('');
  const note = PROVENANCE_NOTE[provenance] ? `<p class="readiness-evidence">${PROVENANCE_NOTE[provenance]}</p>` : '';
  return `
    <div class="quiz-question${extraClass}"${attrs}>
      ${header}
      ${note}
      ${instruction ? `<div class="quiz-q-text" lang="ja">${renderFurigana(instruction)}</div>` : ''}
      ${renderPagePointer(instruction)}
      ${renderLeftPage(question?.leftPage)}
      ${passageLines.length ? renderDialogue(passageLines) : ''}
      ${renderFigure(question?.figure)}
      ${body}
      <div class="quiz-explain" role="status" hidden></div>
    </div>`;
}
const numbersOf = (value) => String(value || '').split(',').filter((part) => part !== '').map(Number);
const optionText = (container, index) => JSON.parse(container.dataset.reviewOptions || '[]')[index] || '';
const plain = (text) => String(text).replace(/\{([^|}]+)\|[^}]+\}/g, '$1');
function derivedModel(container) {
  if (container.dataset.answerSource === 'unverified') return null;
  let options = [];
  try { options = JSON.parse(container.dataset.reviewOptions || '[]'); } catch { options = []; }
  return deriveExplanationForReview({
    key: container.dataset.reviewKey || '',
    categoryId: container.dataset.categoryId || '',
    prompt: container.dataset.reviewPrompt || '',
    options,
    correctIndex: Number(container.dataset.correctIdx),
  });
}
function finish(container, message, detail = {}) {
  container.classList.add('is-answered');
  container.querySelectorAll('button[data-action]').forEach((button) => {
    if (button.dataset.action !== 'ask-tutor') button.disabled = true;
  });
  const status = container.querySelector('.quiz-explain');
  if (status) {
    status.hidden = false;
    const model = typeof detail.isCorrect === 'boolean' ? derivedModel(container) : null;
    const explanation = renderAnswerExplanation({
      isCorrect: detail.isCorrect,
      correctAnswer: detail.correctAnswer,
      chosenAnswer: detail.chosenAnswer,
      explanation: container.dataset.explanation || container.dataset.revisionNote || model?.explanation || '',
      evidence: detail.evidence || model?.evidence,
      knowledge: detail.knowledge || model?.knowledge,
      questionId: container.dataset.reviewKey,
      prompt: container.dataset.reviewPrompt || '', options: (() => { try { return JSON.parse(container.dataset.reviewOptions || '[]'); } catch { return []; } })(),
      lessonId: container.dataset.lessonId || '', categoryId: container.dataset.categoryId || '', kind: container.dataset.kind || '', source: container.dataset.answerSource === 'unverified' ? 'unverified' : 'book',
    });
    status.innerHTML = `<p class="quiz-verdict">${escapeHtml(message)}</p>${explanation}`;
  }
}
function gradeChoice(container, button) {
  const correct = Number(container.dataset.correctIdx);
  const selected = Number(button.dataset.idx);
  const referenceOnly = container.dataset.answerSource === 'unverified';
  const targets = container.classList.contains('quiz-question-price')
    ? [...container.querySelectorAll('.price-tag')]
    : [...container.querySelectorAll('.quiz-option')];
  targets.forEach((option) => {
    const index = Number(option.dataset.idx);
    if (referenceOnly) {
      if (index === selected) option.classList.add('is-unverified');
      return;
    }
    if (correct >= 0 && index === correct) option.classList.add('is-correct');
    else if (index === selected) option.classList.add(correct < 0 ? 'is-unverified' : 'is-incorrect');
  });
  const guessedNote = container.dataset.guessed === '1' && selected === correct && !referenceOnly
    ? ' Bạn đã đánh dấu chưa chắc — câu này sẽ ôn lại sớm hơn.' : '';
  const answer = (correct >= 0 && targets[correct]
    ? `${answerLabel(container.dataset.answerSource)}: ${targets[correct].textContent.trim()}`
    : 'Đáp án của câu này chưa được xác minh.') + guessedNote;
  container.dataset.selectedIdx = String(selected);
  targets.forEach((option) => option.setAttribute('aria-checked', String(Number(option.dataset.idx) === selected)));
  finish(container, answer, { isCorrect: !referenceOnly && correct >= 0 ? selected === correct : null, correctAnswer: correct >= 0 ? optionText(container, correct) : '', chosenAnswer: optionText(container, selected) });
  return { kind: 'choice', selected, correctIndex: correct, isCorrect: !referenceOnly && correct >= 0 ? selected === correct : null };
}
/** The option's printed label ("a." → a, "3 …" → 3), else its position. */
const optionLabel = (container, index) => /^\s*([a-zA-Z]|\d{1,2})[.．\s]/.exec(plain(optionText(container, index)))?.[1] || String(index + 1);
function gradeMulti(container) {
  const answer = numbersOf(container.dataset.answerSet);
  const options = [...container.querySelectorAll('.quiz-option')];
  const chosen = options.filter((option) => option.getAttribute('aria-pressed') === 'true').map((option) => Number(option.dataset.idx));
  if (!chosen.length) {
    const status = container.querySelector('.quiz-explain');
    if (status) { status.hidden = false; status.textContent = 'Chọn ít nhất một phương án trước khi kiểm tra.'; }
    return null;
  }
  const hasKey = answer.length > 0;
  options.forEach((option) => {
    const index = Number(option.dataset.idx);
    if (hasKey && answer.includes(index)) option.classList.add('is-correct');
    else if (chosen.includes(index)) option.classList.add(hasKey ? 'is-incorrect' : 'is-unverified');
  });
  const isCorrect = hasKey ? answer.length === chosen.length && answer.every((index) => chosen.includes(index)) : null;
  const message = hasKey
    ? `${isCorrect ? 'Chính xác.' : 'Chưa đúng.'} ${answerLabel(container.dataset.answerSource)}: ${answer.map((index) => optionLabel(container, index)).join('・')}`
    : 'Đáp án của câu này chưa được xác minh.';
  finish(container, message, { isCorrect, correctAnswer: answer.map((index) => optionText(container, index)).join(' / '), chosenAnswer: chosen.map((index) => optionText(container, index)).join(' / ') });
  return { kind: 'multi', selected: chosen, isCorrect };
}
function placedOrder(container) {
  return [...container.querySelectorAll('.order-slot')].map((slot) => (slot.dataset.idx === undefined ? null : Number(slot.dataset.idx)));
}
/** The printed sentence with its blanks filled in answer order (just the parts if the blanks don't line up). */
function assembledSentence(prompt, parts) {
  const pieces = plain(prompt || '').replace(/^[①-⑳]\s*/, '').split(/＿{2,}/);
  if (pieces.length !== parts.length + 1) return parts.map(plain).join(' ');
  return pieces.reduce((text, piece, index) => text + piece.trim() + (index < parts.length ? plain(parts[index]) : ''), '');
}
function gradeOrder(container) {
  const answer = numbersOf(container.dataset.answerOrder);
  const placed = placedOrder(container);
  const hasKey = answer.length === placed.length;
  container.querySelectorAll('.order-slot').forEach((slot, position) => {
    if (hasKey) slot.classList.add(placed[position] === answer[position] ? 'is-correct' : 'is-incorrect');
  });
  const isCorrect = hasKey ? placed.every((index, position) => index === answer[position]) : null;
  const sentence = hasKey ? assembledSentence(container.dataset.reviewPrompt, answer.map((index) => optionText(container, index))) : '';
  const message = hasKey
    ? `${isCorrect ? 'Chính xác.' : 'Chưa đúng.'} ${answerLabel(container.dataset.answerSource)}: ${answer.map((index) => index + 1).join('→')} — ${sentence}`
    : 'Đáp án của câu này chưa được xác minh.';
  finish(container, message, { isCorrect, correctAnswer: sentence, chosenAnswer: placed.map((index) => optionText(container, index)).join(' → ') });
  return { kind: 'order', selected: placed, isCorrect };
}
function toggleMulti(container, button) {
  const pressed = button.getAttribute('aria-pressed') !== 'true';
  button.setAttribute('aria-pressed', String(pressed));
  button.classList.toggle('is-selected', pressed);
  const check = container.querySelector('[data-action="quiz-check"]');
  if (check) check.disabled = !container.querySelector('.quiz-option[aria-pressed="true"]');
}
function syncOrderControls(container) {
  const slots = [...container.querySelectorAll('.order-slot')];
  const check = container.querySelector('[data-action="quiz-check"]');
  if (check) check.disabled = slots.some((slot) => slot.dataset.idx === undefined);
}
function placeChip(container, chip) {
  const slot = [...container.querySelectorAll('.order-slot')].find((candidate) => candidate.dataset.idx === undefined);
  if (!slot) return;
  slot.dataset.idx = chip.dataset.idx;
  slot.querySelector('.order-slot-text').innerHTML = chip.innerHTML;
  slot.disabled = false;
  slot.setAttribute('aria-label', `Ô ${Number(slot.dataset.slot) + 1}: ${chip.textContent.trim()} — chạm để gỡ`);
  chip.disabled = true;
  chip.classList.add('is-placed');
  syncOrderControls(container);
  const next = container.querySelector('.order-chips .quiz-option:not(:disabled)') || container.querySelector('[data-action="quiz-check"]');
  next?.focus?.();
}
function unplaceSlot(container, slot) {
  if (slot.dataset.idx === undefined) return;
  const chip = container.querySelector(`.order-chips .quiz-option[data-idx="${slot.dataset.idx}"]`);
  if (chip) {
    chip.disabled = false;
    chip.classList.remove('is-placed');
  }
  delete slot.dataset.idx;
  slot.querySelector('.order-slot-text').textContent = '';
  slot.disabled = true;
  slot.setAttribute('aria-label', `Ô ${Number(slot.dataset.slot) + 1}: trống`);
  syncOrderControls(container);
  chip?.focus?.();
}
/** Shows the printed answer and asks the learner to grade what they wrote; nothing is recorded yet. */
function revealWritten(container, button) {
  const status = container.querySelector('.quiz-explain');
  status.hidden = false;
  status.textContent = `${answerLabel(container.dataset.answerSource)}: ${plain(container.dataset.answerText || '')}`;
  const grades = container.querySelector('[data-self-grade]');
  grades.hidden = false;
  button.remove();
  grades.querySelector('button')?.focus?.();
}
/** What the spaced-repetition log keeps about a graded question; correctIndex -1 means no single right option. */
export function reviewEntry({ container, kind, selected, correctIndex = -1, isCorrect }) {
  const data = container.dataset;
  const options = JSON.parse(data.reviewOptions || '[]');
  const join = (indexes) => indexes.map((index) => options[index]).join(kind === 'order' ? ' → ' : ' / ');
  const answers = {
    choice: () => [options[correctIndex], options[selected]],
    multi: () => [join(numbersOf(data.answerSet)), join(selected)],
    order: () => [join(numbersOf(data.answerOrder)), join(selected)],
    written: () => [data.answerText, isCorrect ? 'Tự chấm: đúng' : 'Tự chấm: chưa đúng'],
  };
  const [correctAnswer, selectedAnswer] = answers[kind]();
  const model = isCorrect === false ? derivedModel(container) : null;
  return { prompt: data.reviewPrompt || 'Câu hỏi ôn tập', options, correctIndex, correctAnswer, selectedAnswer, correct: isCorrect === true, ...(data.guessed === '1' ? { guessed: true } : {}), explanation: data.explanation || data.revisionNote || model?.explanation || '', ...(model?.evidence ? { evidence: model.evidence } : {}), ...(model?.knowledge ? { knowledge: model.knowledge } : {}) };
}
export const QUIZ_ACTIONS = new Set(['quiz-option', 'quiz-guess', 'quiz-toggle', 'quiz-check', 'order-place', 'order-unplace', 'quiz-reveal', 'quiz-self']);
/**
 * Applies one click to its question. Returns the grading result when the
 * question has just been answered ({ kind, isCorrect, ... }; isCorrect is null
 * when there is no verified key to grade against), otherwise null.
 */
export function handleQuizAction(action, button) {
  const container = button?.closest?.('.quiz-question');
  if (!container || container.classList.contains('is-answered')) return null;
  const kind = container.dataset.kind || 'choice';
  if (action === 'quiz-guess' && kind === 'choice') {
    const on = container.dataset.guessed !== '1';
    container.dataset.guessed = on ? '1' : '';
    button.setAttribute('aria-pressed', String(on));
    return null;
  }
  if (action === 'quiz-option' && kind === 'choice') return { container, ...gradeChoice(container, button) };
  if (action === 'quiz-toggle' && kind === 'multi') toggleMulti(container, button);
  else if (action === 'order-place' && kind === 'order') placeChip(container, button);
  else if (action === 'order-unplace' && kind === 'order') unplaceSlot(container, button);
  else if (action === 'quiz-check' && kind === 'multi') {
    const result = gradeMulti(container);
    return result && { container, ...result };
  }
  else if (action === 'quiz-check' && kind === 'order' && !placedOrder(container).includes(null)) return { container, ...gradeOrder(container) };
  else if (action === 'quiz-reveal' && kind === 'written') revealWritten(container, button);
  else if (action === 'quiz-self' && kind === 'written') {
    finish(container, container.querySelector('.quiz-explain').textContent, { isCorrect: button.dataset.correct === '1', correctAnswer: container.dataset.answerText || '', chosenAnswer: button.dataset.correct === '1' ? container.dataset.answerText || '' : 'Tự chấm: chưa đúng' });
    return { container, kind: 'written', isCorrect: button.dataset.correct === '1' };
  }
  return null;
}
