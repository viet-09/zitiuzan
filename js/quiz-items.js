// js/quiz-items.js — the book's practice questions in every printed form:
// single choice, "choose every correct option" (multi), sentence ordering
// (order) and written answers. Shared by the lesson page and the study session
// so both grade the same way and label the answer's provenance the same way.
import { renderFurigana } from './furigana.js';

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[char]));
}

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

export function answerLabel(provenance) {
  return ANSWER_LABEL[provenance] || ANSWER_LABEL.unverified;
}

function optionButtons(options, action, extra = '') {
  return options.map((option, index) => `<button type="button" class="quiz-option" data-action="${action}" data-idx="${index}"${extra} lang="ja">${renderFurigana(option)}</button>`).join('');
}

// A "read the dialogue, then choose" item stores the whole dialogue inside
// its prompt after one instruction line. The book prints that dialogue as
// its own passage directly above the numbered choices, so split it back out:
// the first line stays the question text, the rest becomes a passage block.
// Only dialogue-shaped lines split; listening options and vocabulary blanks
// keep their multi-line prompts untouched. The full prompt still goes into
// data-review-prompt, so grading, tutor context and reviews are unchanged.
const SPEAKER_LINE = /^[^\s：:]{1,10}[：:]/;
const STAGE_LINE = /^《[^》]+》$/;
const NOTE_LINE = /^[（(]注\d*[）)]/;

export function splitQuestionPassage(prompt) {
  const lines = String(prompt || '').split(/\n+/).filter(Boolean);
  if (lines.length < 3) return { instruction: String(prompt || ''), passageLines: [] };
  const body = lines.slice(1);
  // Footnotes and indented continuations belong to the dialogue as printed,
  // so they ride along once at least two real speaker or stage lines anchor
  // the block. Lines before the first speaker line never qualify.
  const dialogueLines = body.filter((line) => SPEAKER_LINE.test(line) || STAGE_LINE.test(line.trim()));
  const trailingNotes = body.filter((line) => NOTE_LINE.test(line.trim()));
  const continuations = body.filter((line) => /^\s+\S/.test(line));
  const accounted = dialogueLines.length + trailingNotes.length + continuations.length;
  if (dialogueLines.length < 2 || accounted !== body.length) {
    return { instruction: String(prompt || ''), passageLines: [] };
  }
  return { instruction: lines[0], passageLines: body };
}

function renderQuestionPassage(lines) {
  const body = lines.map((line) => {
    const match = line.match(SPEAKER_LINE);
    if (match) {
      const speaker = match[0].replace(/[：:]\s*$/, '');
      const rest = line.slice(match[0].length);
      return `<p class="line"><span class="speaker">${escapeHtml(speaker)}</span>${renderFurigana(rest)}</p>`;
    }
    if (NOTE_LINE.test(line.trim())) {
      return `<p class="line"><span class="line-text quiz-passage-note">${renderFurigana(line.trim())}</span></p>`;
    }
    return `<p class="line"><span class="line-text">${renderFurigana(line)}</span></p>`;
  }).join('');
  return `<div class="quiz-passage script-frame" lang="ja">${body}</div>`;
}

function renderChoiceBody(options, { categoryId, verified }) {
  // Bare "1 2 3 4": in listening the choices are spoken, and a verified reading item
  // points at figures printed on the page. An unverified reading item lost its choices.
  const numericOnly = options.length > 2 && options.every((value, i) => String(value).trim() === String(i + 1));
  const suspectNumeric = numericOnly && categoryId === 'reading' && !verified;
  const hint = numericOnly && !suspectNumeric
    ? `<p class="quiz-instruction">${categoryId === 'listening' ? 'Các lựa chọn 1–4 được đọc trong audio.' : 'Các lựa chọn 1–4 là hình in trong sách — mở 📖 Xem sách để so.'}</p>`
    : '';
  const isPrice = options.length >= 2
    && options.every((o) => /[\d,]+円/.test(String(o).replace(/\{([^|}]+)\|[^}]+\}/g, '$1')));
  const priceTags = isPrice
    ? `<div class="price-tag-row" aria-label="選択肢（金額）">${options.map((o, i) => `<button type="button" class="price-tag" data-action="quiz-option" data-idx="${i}" lang="ja">${renderFurigana(o)}</button>`).join('')}</div>`
    : '';
  return {
    suspectNumeric,
    isPrice,
    html: `${hint}${priceTags}<div class="quiz-options"${isPrice ? ' hidden' : ''}>${optionButtons(options, 'quiz-option')}</div>`,
  };
}

function renderMultiBody(options) {
  return `
      <p class="quiz-instruction">Chọn <strong>tất cả</strong> đáp án đúng rồi bấm Kiểm tra.</p>
      <div class="quiz-options" role="group" aria-label="Các lựa chọn">${optionButtons(options, 'quiz-toggle', ' aria-pressed="false"')}</div>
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
      <p class="quiz-instruction">Tự viết câu trả lời ra giấy hoặc trong đầu, rồi mở đáp án để so.</p>
      <button type="button" class="study-btn" data-action="quiz-reveal">Hiện đáp án của sách</button>`;
}

/**
 * One question as markup. `reviewKey` names it in the spaced-repetition log;
 * `header` is optional markup placed above the prompt.
 */
export function renderQuizItem(question, { reviewKey = '', header = '', categoryId = '' } = {}) {
  const options = Array.isArray(question?.options) ? question.options.map(String) : [];
  const kind = quizItemKind(question);
  const prompt = question?.prompt || question?.q || '';
  const { instruction, passageLines } = splitQuestionPassage(prompt);
  let provenance = answerProvenance(question);
  let body = '';
  let extraClass = '';
  const data = { kind, reviewKey, answerSource: provenance, reviewPrompt: prompt, reviewOptions: JSON.stringify(options), correctIdx: -1, explanation: question?.explanation ? String(question.explanation) : undefined };

  if (kind === 'multi') {
    body = renderMultiBody(options);
    if (provenance !== 'unverified') data.answerSet = question.answerIndices.join(',');
  } else if (kind === 'order') {
    body = renderOrderBody(options);
    if (provenance !== 'unverified') data.answerOrder = question.answerOrder.join(',');
  } else if (kind === 'written') {
    body = renderWrittenBody();
    data.answerText = String(question?.answerText || '');
  } else {
    const choice = renderChoiceBody(options, { categoryId, verified: question?.answerSource === 'book-key' });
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
      <div class="quiz-q-text" lang="ja">${renderFurigana(instruction)}</div>
      ${passageLines.length ? renderQuestionPassage(passageLines) : ''}
      ${body}
      <div class="quiz-explain" role="status" hidden></div>
    </div>`;
}

const numbersOf = (value) => String(value || '').split(',').filter((part) => part !== '').map(Number);
const optionText = (container, index) => JSON.parse(container.dataset.reviewOptions || '[]')[index] || '';
const plain = (text) => String(text).replace(/\{([^|}]+)\|[^}]+\}/g, '$1');

function finish(container, message) {
  // The book's printed correction (○/× items) or a revision question's reason.
  const extra = container.dataset.explanation ? `Sách sửa: ${container.dataset.explanation}` : container.dataset.revisionNote || '';
  if (extra) message = `${message} — ${extra}`;
  container.classList.add('is-answered');
  container.querySelectorAll('button[data-action]').forEach((button) => {
    if (button.dataset.action !== 'ask-tutor') button.disabled = true;
  });
  const status = container.querySelector('.quiz-explain');
  if (status) {
    status.hidden = false;
    status.textContent = message;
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
  const answer = correct >= 0 && targets[correct]
    ? `${answerLabel(container.dataset.answerSource)}: ${targets[correct].textContent.trim()}`
    : 'Đáp án của câu này chưa được xác minh.';
  container.dataset.selectedIdx = String(selected);
  finish(container, answer);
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
  finish(container, message);
  return { kind: 'multi', selected: chosen, isCorrect };
}

function placedOrder(container) {
  return [...container.querySelectorAll('.order-slot')].map((slot) => (slot.dataset.idx === undefined ? null : Number(slot.dataset.idx)));
}

/** The printed sentence with its blanks filled in answer order (just the parts if the blanks don't line up). */
export function assembledSentence(prompt, parts) {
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
  finish(container, message);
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

export const QUIZ_ACTIONS = new Set(['quiz-option', 'quiz-toggle', 'quiz-check', 'order-place', 'order-unplace', 'quiz-reveal']);

/**
 * Applies one click to its question. Returns the grading result when the
 * question has just been answered ({ kind, isCorrect, ... }; isCorrect is null
 * when there is no verified key to grade against), otherwise null.
 */
export function handleQuizAction(action, button) {
  const container = button?.closest?.('.quiz-question');
  if (!container || container.classList.contains('is-answered')) return null;
  const kind = container.dataset.kind || 'choice';
  if (action === 'quiz-option' && kind === 'choice') return { container, ...gradeChoice(container, button) };
  if (action === 'quiz-toggle' && kind === 'multi') toggleMulti(container, button);
  else if (action === 'order-place' && kind === 'order') placeChip(container, button);
  else if (action === 'order-unplace' && kind === 'order') unplaceSlot(container, button);
  else if (action === 'quiz-check' && kind === 'multi') {
    const result = gradeMulti(container);
    return result && { container, ...result };
  }
  else if (action === 'quiz-check' && kind === 'order' && !placedOrder(container).includes(null)) return { container, ...gradeOrder(container) };
  else if (action === 'quiz-reveal' && kind === 'written') {
    finish(container, `${answerLabel(container.dataset.answerSource)}: ${plain(container.dataset.answerText || '')}`);
    return { container, kind: 'written', isCorrect: null };
  }
  return null;
}
