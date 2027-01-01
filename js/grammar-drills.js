// js/grammar-drills.js — "Luyện ngữ pháp" (#/grammar): short rounds built from the book's
// grammar patterns and their example sentences, the way the JLPT 文法 section asks.
//   #/grammar                          the three drills, what is due, patterns easily confused
//   #/grammar/<mode>[/<lesson|pattern>] a 10-item round; a lesson (g3d2) or a pattern
//                                       (g3d2:1) puts its own items first
// Modes (js/grammar-study.js): cloze (文の文法1, the right pattern for the blank), order
// (並べ替え ★: which chunk lands on ★, or the whole order) and connect (接続, the form that
// goes before a pattern). Every answer goes to the pattern's own recall card, so it reaches
// the FSRS schedule, the Sổ lỗi sai and the cloud like any recall card; a "so sánh" card
// sets a pattern beside the ones it is mixed up with.
// Also the 3-minute "Ngữ pháp" step of the daily session (mountGrammarStep).

import { getBookContent, getLessons, getProgressMap, getVietnameseExplanation, findLesson } from './store.js';
import { ensureLessonContent } from './book-content.js?v=105';
import { learningState } from './learning-state.js';
import { navigate } from './router.js';
import { renderFurigana } from './furigana.js';
import { installTutorLinks, tutorLinkMarkup } from './tutor-context.js';
import {
  GRAMMAR_MODES, GRAMMAR_ROUND_SIZE, MODE_JLPT, MODE_LABEL, TAG_LABEL, buildGrammarIndex, buildRound, checkOrder,
  clozeBlanks, comparePairs, dueGrammarReviews, pickPool, plain, reviewInput, reviewsByKey, summarizeRound,
} from './grammar-study.js';
import { escapeHtml } from './html.js';
import { renderAnswerExplanation } from './answer-explanation.js';

const MODE_INFO = Object.freeze({
  cloze: { glyph: '文', text: 'Câu ví dụ của sách bỏ trống một chỗ: chọn mẫu ngữ pháp đúng giữa các mẫu dễ nhầm.' },
  order: { glyph: '★', text: 'Xếp 4 mảnh thành câu đúng, hoặc chọn mảnh nằm ở ô ★ như đề JLPT.' },
  connect: { glyph: '接', text: 'Trước mẫu ngữ pháp là thể nào: Vる, Vた, Vます, Nの…' },
});


/** The book's grammar notation: furigana, struck-out parts (A<s>い</s>), "}" as an arrow. */
function notation(value) {
  return renderFurigana(value)
    .replace(/&lt;s&gt;/g, '<s>')
    .replace(/&lt;\/s&gt;/g, '</s>')
    .replace(/(^|<br>|\s)\}\s*/g, '$1<span class="grammar-join" aria-hidden="true">→</span> ');
}

function lessonPlace(lessonId) {
  const found = findLesson(lessonId);
  return found ? `Tuần ${found.week?.week ?? ''} · Ngày ${found.lesson?.day ?? ''}` : '';
}

const ja = (markup, className = '') => `<span lang="ja"${className ? ` class="${className}"` : ''}>${renderFurigana(markup)}</span>`;
const tagMarkup = (tag) => {
  const label = TAG_LABEL[tag] || { jp: tag, vi: '' };
  return `<span class="gq-tag"><span lang="ja">${escapeHtml(label.jp)}</span>${label.vi ? `<small>${escapeHtml(label.vi)}</small>` : ''}</span>`;
};

// --- loading ---

let cached = { signature: '', index: null, pairs: null };

/** The grammar index (and its so-sánh pairs), built once the grammar book is loaded. */
export async function loadGrammarIndex() {
  const lead = getLessons()?.categories?.find((entry) => entry.id === 'grammar')?.weeks?.[0]?.lessons?.[0]?.id || 'g1d1';
  const status = await ensureLessonContent(lead);
  const loaded = Boolean(getBookContent(lead));
  const signature = `${status}|${loaded}`;
  if (cached.signature !== signature || !cached.index) {
    const index = buildGrammarIndex({ lessons: getLessons(), getContent: getBookContent, getVietnamese: getVietnameseExplanation });
    cached = { signature, index, pairs: comparePairs(index) };
  }
  return { index: cached.index, pairs: cached.pairs, status };
}

// --- shared pieces ---

/** One example of a pattern with the pattern marked, and its English. */
function exampleMarkup(pattern, { prefer = null } = {}) {
  const entries = clozeBlanks(pattern);
  const entry = (prefer && entries.find((candidate) => candidate.example === prefer)) || entries[0];
  if (entry) {
    const { blank, example } = entry;
    return `<p class="gq-example"><span lang="ja">${renderFurigana(blank.before)}<mark>${renderFurigana(blank.answer)}</mark>${renderFurigana(blank.after)}</span>${example.en ? `<small lang="en">${escapeHtml(example.en)}</small>` : ''}</p>`;
  }
  const example = pattern.examples.find((candidate) => candidate.lines === 1) || pattern.examples[0];
  return example ? `<p class="gq-example">${ja(example.jp)}${example.en ? `<small lang="en">${escapeHtml(example.en)}</small>` : ''}</p>` : '';
}

function meaningLine(pattern) {
  const vi = pattern.meaningVi || '';
  return vi ? `<span class="gq-meaning">${escapeHtml(vi)}</span>` : pattern.meaningEn ? `<span class="gq-meaning" lang="en">${escapeHtml(pattern.meaningEn)}</span>` : '';
}

/** The "so sánh" card: two patterns side by side, one example each. */
export function compareMarkup(a, b, { reason = '', shared = '' } = {}) {
  const side = (pattern) => `
    <div class="gq-compare__side">
      <p class="gq-compare__label" lang="ja">${renderFurigana(pattern.label)}</p>
      <p class="gq-compare__meaning">${meaningLine(pattern)}</p>
      ${pattern.connection ? `<p class="gq-compare__connection"><span class="gq-compare__key">Cách nối</span> <span lang="ja">${notation(pattern.connection.split('\n').slice(0, 3).join('\n'))}</span></p>` : ''}
      ${exampleMarkup(pattern)}
      <p class="gq-compare__where">${escapeHtml(lessonPlace(pattern.lessonId))}</p>
    </div>`;
  const note = reason === 'same'
    ? 'Hai mẫu gần nghĩa: trong nhiều câu thay được cho nhau, nên đề thi không đặt chúng làm đáp án nhiễu của nhau. Chú ý sắc thái và cách nối.'
    : shared ? `Cùng có “<span lang="ja">${escapeHtml(shared)}</span>” nhưng nghĩa và cách nối khác nhau.` : '';
  return `<section class="gq-compare" aria-label="So sánh ${escapeHtml(plain(a.label))} và ${escapeHtml(plain(b.label))}">
    <p class="gq-compare__title">So sánh</p>
    ${note ? `<p class="gq-compare__note">${note}</p>` : ''}
    <div class="gq-compare__grid">${side(a)}${side(b)}</div>
  </section>`;
}

/** The pattern the learner should set beside `pattern` after an answer: the one they picked, else its closest pair. */
function comparePartner(item, answer, index, pairs) {
  if (item.mode === 'cloze' && !answer.correct) {
    const key = item.optionKeys?.[answer.selected];
    const chosen = key && index.byKey.get(key);
    if (chosen && chosen.key !== item.pattern.key) {
      const relation = (pairs.get(item.pattern.key) || []).find((entry) => entry.key === chosen.key);
      return { pattern: chosen, reason: relation?.reason || '', shared: relation?.shared || '' };
    }
  }
  const pair = (pairs.get(item.pattern.key) || [])[0];
  const partner = pair && index.byKey.get(pair.key);
  return partner ? { pattern: partner, reason: pair.reason, shared: pair.shared } : null;
}

// --- one item ---

function sentenceWithBlank(item, answer) {
  const blank = answer
    ? `<span class="gq-blank is-filled${answer.correct ? ' is-right' : ' is-wrong'}">${renderFurigana(item.answerMarkup)}</span>`
    : '<span class="gq-blank" aria-label="chỗ trống">（　　　）</span>';
  return `<p class="gq-sentence" lang="ja">${renderFurigana(item.before)}${blank}${renderFurigana(item.after)}</p>`;
}

function orderFrame(item, state, answer) {
  const slots = [0, 1, 2, 3].map((slot) => {
    const star = slot === item.star;
    let content = '';
    let classes = 'gq-slot';
    if (answer) {
      // The learner's own order, each slot marked; for ★ the book's order, ★ marked.
      const chunk = item.ask === 'full' ? item.chunks[answer.placed[slot]] : item.chunks[slot];
      const right = item.ask === 'full' ? answer.check?.slots?.[slot] : star ? answer.correct : null;
      content = renderFurigana(chunk.markup);
      classes += ` is-filled${right === true ? ' is-right' : right === false ? ' is-wrong' : ''}`;
    } else if (item.ask === 'full' && state.placed[slot] !== undefined) {
      content = renderFurigana(item.chunks[state.placed[slot]].markup);
      classes += ' is-filled';
    }
    if (star) classes += ' is-star';
    const label = `Ô ${slot + 1}${star ? ' (★)' : ''}`;
    if (!answer && item.ask === 'full' && state.placed[slot] !== undefined) {
      return `<button type="button" class="${classes}" data-gq-unplace="${slot}" aria-label="${label}: ${escapeHtml(item.chunks[state.placed[slot]].plain)}, bấm để gỡ">${star ? '<span class="gq-star" aria-hidden="true">★</span>' : ''}<span lang="ja">${content}</span></button>`;
    }
    const said = answer ? `: ${escapeHtml(plain(item.ask === 'full' ? item.chunks[answer.placed[slot]].markup : item.chunks[slot].markup))}` : ', trống';
    return `<span class="${classes}" role="img" aria-label="${label}${said}">${star ? '<span class="gq-star" aria-hidden="true">★</span>' : ''}${content ? `<span lang="ja">${content}</span>` : '<span class="gq-slot__line" aria-hidden="true"></span>'}</span>`;
  }).join('');
  return `<p class="gq-frame"><span lang="ja">${renderFurigana(item.prefix)}</span>${slots}<span lang="ja">${renderFurigana(item.suffix)}</span></p>`;
}

function chunkButtons(item, state, answer) {
  return `<div class="gq-chunks" role="group" aria-label="${item.ask === 'full' ? 'Các mảnh câu, chọn lần lượt theo thứ tự' : 'Mảnh nào nằm ở ô ★'}">
    ${item.shown.map((chunkIndex, position) => {
      const used = item.ask === 'full' && state.placed.includes(chunkIndex);
      const classes = ['quiz-option', 'gq-chunk'];
      if (answer && item.ask === 'star') {
        if (chunkIndex === item.star) classes.push('is-correct');
        else if (chunkIndex === answer.selectedChunk) classes.push('is-incorrect');
      }
      if (used) classes.push('is-used');
      return `<button type="button" class="${classes.join(' ')}" data-gq-chunk="${chunkIndex}"${answer || used ? ' disabled' : ''}><span class="gq-chunk__num" aria-hidden="true">${position + 1}</span><span lang="ja">${renderFurigana(item.chunks[chunkIndex].markup)}</span></button>`;
    }).join('')}
  </div>`;
}

function promptMarkup(item, state, answer) {
  const pattern = item.pattern;
  if (item.mode === 'cloze') {
    return `<p class="gq-instruction">Chọn mẫu đúng cho chỗ trống <span lang="ja">（${MODE_JLPT.cloze}）</span></p>
      ${sentenceWithBlank(item, answer)}
      ${item.example?.en ? `<p class="gq-gloss"><span class="gq-gloss__key">Nghĩa câu</span> <span lang="en">${escapeHtml(item.example.en)}</span></p>` : ''}
      <div class="quiz-options gq-options" role="group" aria-label="Chọn một đáp án">
        ${item.options.map((option, position) => {
          const classes = ['quiz-option', 'gq-option'];
          if (answer && position === item.correctIndex) classes.push('is-correct');
          else if (answer && position === answer.selected) classes.push('is-incorrect');
          return `<button type="button" class="${classes.join(' ')}" data-gq-option="${position}" lang="ja"${answer ? ' disabled' : ''}><span class="gq-option__num" aria-hidden="true">${position + 1}</span>${escapeHtml(option)}</button>`;
        }).join('')}
      </div>`;
  }
  if (item.mode === 'order') {
    const instruction = item.ask === 'full'
      ? 'Xếp 4 mảnh thành câu đúng: chọn lần lượt từ ô 1 đến ô 4'
      : 'Xếp câu trong đầu, rồi chọn mảnh nằm ở ô ★';
    const controls = item.ask === 'full' && !answer
      ? `<div class="gq-order-actions"><button type="button" class="study-btn" data-gq-undo${state.placed.length ? '' : ' disabled'}>Gỡ mảnh cuối</button>
          <button type="button" class="complete-modal-btn" data-gq-check${state.placed.length === 4 ? '' : ' disabled'}>Kiểm tra</button></div>` : '';
    return `<p class="gq-instruction">${instruction} <span lang="ja">（${MODE_JLPT.order}${item.source === 'book' ? ' · câu của sách' : ''}）</span></p>
      ${orderFrame(item, state, answer)}
      ${chunkButtons(item, state, answer)}
      ${controls}`;
  }
  return `<p class="gq-instruction">Trước mẫu này là thể nào? <span lang="ja">（${MODE_JLPT.connect}）</span></p>
    <p class="gq-connect" lang="ja"><span class="gq-connect__blank" aria-label="chỗ trống">＿＿</span><span class="gq-connect__plus" aria-hidden="true">＋</span><span class="gq-connect__tail">${renderFurigana(pattern.tail)}</span></p>
    <p class="gq-gloss">${meaningLine(pattern)}</p>
    <div class="quiz-options gq-options gq-options--tags" role="group" aria-label="Chọn một đáp án">
      ${item.options.map((tag, position) => {
        const classes = ['quiz-option', 'gq-option'];
        if (answer && position === item.correctIndex) classes.push('is-correct');
        else if (answer && position === answer.selected) classes.push('is-incorrect');
        return `<button type="button" class="${classes.join(' ')}" data-gq-option="${position}"${answer ? ' disabled' : ''}><span class="gq-option__num" aria-hidden="true">${position + 1}</span>${tagMarkup(tag)}</button>`;
      }).join('')}
    </div>`;
}

function verdictText(item, answer) {
  const pattern = item.pattern;
  if (item.mode === 'cloze') {
    // The whole sentence again, beside the explanation: on a phone the question has scrolled away.
    const sentence = `<span lang="ja" class="gq-verdict__sentence">${renderFurigana(item.before)}<mark>${renderFurigana(item.answerMarkup)}</mark>${renderFurigana(item.after)}</span>`;
    if (answer.correct) return `<strong>Đúng.</strong> ${sentence}`;
    return `<strong>Chưa đúng.</strong> Đáp án: <span lang="ja">${escapeHtml(item.options[item.correctIndex])}</span> (${ja(pattern.label)}). Câu đúng: ${sentence}`;
  }
  if (item.mode === 'order') {
    const sentence = `<span lang="ja">${renderFurigana(item.prefix)}<mark>${item.chunks.map((chunk) => renderFurigana(chunk.markup)).join('')}</mark>${renderFurigana(item.suffix)}</span>`;
    if (item.ask === 'full') {
      return answer.correct ? `<strong>Đúng cả câu.</strong> ${sentence}`
        : `<strong>Chưa đúng</strong> (${answer.check.slotsRight}/4 ô đúng${answer.check.starRight ? ', ô ★ đúng' : ''}). Câu đúng: ${sentence}`;
    }
    return `${answer.correct ? '<strong>Đúng.</strong>' : `<strong>Chưa đúng.</strong> Ô ★ là <span lang="ja">${renderFurigana(item.chunks[item.star].markup)}</span>.`} Câu đúng: ${sentence}`;
  }
  const right = TAG_LABEL[item.answer]?.jp || item.answer;
  return answer.correct ? `<strong>Đúng.</strong> <span lang="ja">${escapeHtml(right)} ＋ ${escapeHtml(plain(pattern.tail))}</span>`
    : `<strong>Chưa đúng.</strong> Đáp án: <span lang="ja">${escapeHtml(right)}</span>.`;
}

// v58: a wrong answer can be taken to the tutor, which opens in "gợi ý thay vì đáp án" mode.
installTutorLinks();

/** The drill item the learner just missed, as the tutor's focus (js/tutor-context.js). */
export function grammarTutorFocus(item, answer) {
  const pattern = item.pattern || {};
  const tag = (value) => TAG_LABEL[value]?.jp || String(value ?? '');
  let prompt = '';
  let options = [];
  let chosen = '';
  let right = '';
  if (item.mode === 'cloze') {
    prompt = `${item.before}（　）${item.after}`;
    options = item.options;
    chosen = answer?.selected >= 0 ? item.options[answer.selected] : '';
    right = item.options[item.correctIndex];
  } else if (item.mode === 'order') {
    prompt = `Sắp xếp thành câu: ${item.prefix}［${item.chunks.map((chunk) => chunk.markup).join(' / ')}］${item.suffix}`;
    right = `${item.prefix}${item.chunks.map((chunk) => chunk.markup).join('')}${item.suffix}`;
  } else {
    prompt = `Trước mẫu ${pattern.label || ''} là thể nào? ＿＿＋${pattern.tail || ''}`;
    options = (item.options || []).map(tag);
    chosen = answer?.selected >= 0 ? tag(item.options[answer.selected]) : '';
    right = tag(item.answer);
  }
  return {
    key: `grammar:${item.mode}:${pattern.key || pattern.label || ''}`.slice(0, 100),
    kind: `grammar-${item.mode}`,
    prompt, options, chosen, answer: right, source: 'book', outcome: answer?.correct ? 'correct' : 'wrong',
    gloss: [pattern.label, pattern.meaningVi || pattern.meaningEn].filter(Boolean).join(': '),
    explanation: pattern.connection ? `Cách nối trong sách: ${pattern.connection}` : '',
    lessonId: pattern.lessonId,
    label: `Mẫu ${pattern.label || ''}`,
  };
}

function feedbackMarkup(item, answer, { index, pairs, compareOpen }) {
  if (!answer) return '';
  const pattern = item.pattern;
  const parts = [`<p class="gq-verdict">${verdictText(item, answer)}</p>`];
  if (item.mode === 'order' && item.example?.en) parts.push(`<p class="gq-muted" lang="en">${escapeHtml(item.example.en)}</p>`);
  parts.push(`<p class="gq-pattern"><span class="gq-pattern__label" lang="ja">${renderFurigana(pattern.label)}</span> ${meaningLine(pattern)}</p>`);
  if (item.example?.paraphrase) parts.push(`<p class="gq-muted"><span class="gq-gloss__key">Sách giải thích</span> <span lang="ja">＝${renderFurigana(item.example.paraphraseMarkup)}</span></p>`);
  if (item.mode === 'cloze' && !answer.correct) {
    const chosen = index.byKey.get(item.optionKeys[answer.selected]);
    if (chosen) parts.push(`<p class="gq-muted">Bạn chọn <span lang="ja">${escapeHtml(item.options[answer.selected])}</span> (${ja(chosen.label)}): ${meaningLine(chosen)}</p>`);
  }
  if (item.mode === 'connect') {
    const allowed = item.allowed.map(tagMarkup).join('');
    parts.push(`<div class="gq-rule"><p><span class="gq-gloss__key">Sách ghi</span> <span lang="ja">${notation(pattern.connection)}</span></p>${allowed ? `<p class="gq-rule__tags"><span class="gq-gloss__key">Nối được với</span> ${allowed}</p>` : ''}</div>`);
    parts.push(exampleMarkup(pattern));
  }
  const partner = comparePartner(item, answer, index, pairs);
  if (partner) {
    parts.push(`<p class="gq-compare-toggle"><button type="button" class="learn-link gq-compare-btn" data-gq-compare aria-expanded="${compareOpen}" aria-controls="gq-compare-panel">So sánh với <span lang="ja">${escapeHtml(plain(partner.pattern.label))}</span></button>
      <a class="learn-link" href="#/lesson/${encodeURIComponent(pattern.lessonId)}">Mở bài ${escapeHtml(lessonPlace(pattern.lessonId))}</a></p>
      <div id="gq-compare-panel"${compareOpen ? '' : ' hidden'}>${compareOpen ? compareMarkup(pattern, partner.pattern, partner) : ''}</div>`);
  } else {
    parts.push(`<p class="gq-compare-toggle"><a class="learn-link" href="#/lesson/${encodeURIComponent(pattern.lessonId)}">Mở bài ${escapeHtml(lessonPlace(pattern.lessonId))}</a></p>`);
  }
  const focus = grammarTutorFocus(item, answer);
  parts.push(renderAnswerExplanation({
    isCorrect: Boolean(answer.correct), correctAnswer: focus.answer, chosenAnswer: focus.chosen,
    explanation: focus.explanation, questionId: focus.key, prompt: focus.prompt, options: focus.options,
    gloss: focus.gloss, lessonId: focus.lessonId, categoryId: 'g', source: 'book',
  }));
  if (!answer.correct) parts.push(`<p class="gq-tutor">${tutorLinkMarkup({ focus, origin: 'drill', socratic: true }, 'Hỏi gia sư về lỗi này')}</p>`);
  return `<div class="quiz-explain gq-feedback ${answer.correct ? 'is-right' : 'is-wrong'}" data-gq-feedback>${parts.join('')}</div>`;
}

/**
 * Runs a list of drill items in `host`. Calls onAnswer(item, answer) after each graded answer
 * (the record is already written) and onFinish(answers) at the end.
 */
function createRunner(host, { items, index, pairs, heading = '', onAnswer = () => {}, onFinish = () => {}, onExit = null }) {
  let position = 0;
  let answer = null;
  let compareOpen = false;
  let state = { placed: [] };
  const answers = [];
  host.innerHTML = '<div data-gq-view></div><p class="sr-only" role="status" aria-live="polite" data-gq-live></p>';
  const view = host.querySelector('[data-gq-view]');
  const live = host.querySelector('[data-gq-live]');

  const record = (item, correct, selectedAnswer) => {
    if (item.pattern.recall?.key) learningState.recordReview(reviewInput(item, { correct, selectedAnswer, now: new Date() }));
  };

  const focusFirst = () => {
    const target = answer ? host.querySelector('[data-gq-next]')
      : host.querySelector('[data-gq-option]:not(:disabled), [data-gq-chunk]:not(:disabled), [data-gq-check]:not(:disabled)');
    if (answer) host.querySelector('[data-gq-feedback]')?.scrollIntoView({ block: 'start' });
    target?.focus({ preventScroll: Boolean(answer) });
  };

  const paint = ({ focus = true, keep = null } = {}) => {
    const item = items[position];
    if (!item) return;
    const last = position === items.length - 1;
    const keys = item.mode === 'order' && item.ask === 'full'
      ? 'Phím 1–4 đặt mảnh, Backspace gỡ mảnh cuối, Enter để kiểm tra.'
      : 'Phím 1–4 để chọn.';
    view.innerHTML = `
      <div class="gq-round" data-gq-round>
        <div class="review-session__head gq-head">
          ${onExit ? '<button type="button" class="tts-btn back-btn" data-gq-exit>← Luyện ngữ pháp</button>' : '<span></span>'}
          <span>Câu ${position + 1}/${items.length}</span>
        </div>
        <progress class="review-session__progress" max="${items.length}" value="${position + (answer ? 1 : 0)}" aria-label="Tiến độ vòng luyện"></progress>
        <p class="eyebrow">${escapeHtml(MODE_LABEL[item.mode] || '')} · ${escapeHtml(lessonPlace(item.pattern.lessonId))}</p>${heading}
        <article class="review-question quiz-question gq-item${answer ? ' is-answered' : ''}" data-gq-mode="${escapeHtml(item.mode)}"${item.mode === 'order' ? ` data-gq-ask="${item.ask}"` : ''}>
          ${promptMarkup(item, state, answer)}
          ${feedbackMarkup(item, answer, { index, pairs, compareOpen })}
        </article>
        ${answer ? `<button type="button" class="complete-modal-btn review-next gq-next" data-gq-next>${last ? 'Xem kết quả' : 'Câu tiếp theo'}</button>`
    : `<p class="review-hint gq-keys">${keys}<span class="key-hint"> Enter để sang câu tiếp.</span></p>`}
      </div>`;
    if (keep) {
      host.querySelector(keep)?.focus({ preventScroll: true });
      return;
    }
    if (focus) focusFirst();
  };

  const settle = (item, result) => {
    answer = result;
    compareOpen = false;
    answers.push({ item, correct: result.correct });
    onAnswer(item, result);
    paint();
    live.textContent = view.querySelector('[data-gq-feedback] .gq-verdict')?.textContent.replace(/\s+/g, ' ').trim() || '';
  };

  const choose = (selected) => {
    const item = items[position];
    if (!item || answer) return;
    if (item.mode === 'order') {
      if (item.ask === 'star') {
        const chunkIndex = item.shown[selected];
        if (chunkIndex === undefined) return;
        const correct = item.chunks[chunkIndex].plain === item.chunks[item.star].plain;
        record(item, correct, item.chunks[chunkIndex].plain);
        settle(item, { correct, selectedChunk: chunkIndex });
        return;
      }
      const chunkIndex = item.shown[selected];
      if (chunkIndex === undefined || state.placed.includes(chunkIndex) || state.placed.length >= 4) return;
      state.placed.push(chunkIndex);
      live.textContent = `Ô ${state.placed.length}: ${item.chunks[chunkIndex].plain}`;
      paint({ keep: state.placed.length === 4 ? '[data-gq-check]' : `[data-gq-chunk]:not(:disabled)` });
      return;
    }
    if (!item.options[selected]) return;
    const correct = selected === item.correctIndex;
    const shown = item.mode === 'connect' ? (TAG_LABEL[item.options[selected]]?.jp || item.options[selected]) : item.options[selected];
    record(item, correct, shown);
    settle(item, { correct, selected });
  };

  const checkPlaced = () => {
    const item = items[position];
    if (!item || answer || item.mode !== 'order' || item.ask !== 'full' || state.placed.length !== 4) return;
    const check = checkOrder(item, state.placed);
    record(item, check.correct, state.placed.map((i) => item.chunks[i].plain).join(' / '));
    settle(item, { correct: check.correct, check, placed: [...state.placed] });
  };

  const undo = () => {
    const item = items[position];
    if (!item || answer || !state.placed.length) return;
    const removed = state.placed.pop();
    live.textContent = `Đã gỡ ${item.chunks[removed].plain}`;
    paint({ keep: '[data-gq-chunk]:not(:disabled)' });
  };

  const next = () => {
    if (position >= items.length - 1) {
      onFinish(answers.slice());
      return;
    }
    position += 1;
    answer = null;
    state = { placed: [] };
    live.textContent = '';
    paint();
  };

  const onClick = (event) => {
    if (event.target.closest('[data-gq-exit]')) {
      onExit?.();
      return;
    }
    const option = event.target.closest('[data-gq-option]');
    if (option && !answer) return choose(Number(option.dataset.gqOption));
    const chunk = event.target.closest('[data-gq-chunk]');
    if (chunk && !answer) {
      const item = items[position];
      return choose(item.shown.indexOf(Number(chunk.dataset.gqChunk)));
    }
    const unplace = event.target.closest('[data-gq-unplace]');
    if (unplace && !answer) {
      state.placed.splice(Number(unplace.dataset.gqUnplace), 1);
      paint({ keep: '[data-gq-chunk]:not(:disabled)' });
      return undefined;
    }
    if (event.target.closest('[data-gq-undo]')) return undo();
    if (event.target.closest('[data-gq-check]')) return checkPlaced();
    if (event.target.closest('[data-gq-compare]') && answer) {
      compareOpen = !compareOpen;
      paint({ keep: '[data-gq-compare]' });
      return undefined;
    }
    if (event.target.closest('[data-gq-next]') && answer) next();
    return undefined;
  };

  const onKeydown = (event) => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
    if (!host.isConnected || document.querySelector('[role="dialog"][aria-modal="true"]:not([hidden])')) return;
    const typing = event.target.closest?.('input, textarea, select, [contenteditable="true"]');
    if (typing) return;
    const item = items[position];
    if (!item) return;
    if (!answer && /^[1-4]$/.test(event.key)) {
      event.preventDefault();
      choose(Number(event.key) - 1);
      return;
    }
    if (!answer && event.key === 'Backspace' && item.mode === 'order' && item.ask === 'full') {
      event.preventDefault();
      undo();
      return;
    }
    if (event.key !== 'Enter' || event.repeat) return;
    if (!answer && item.mode === 'order' && item.ask === 'full' && state.placed.length === 4 && !event.target.closest('button, a')) {
      event.preventDefault();
      checkPlaced();
      return;
    }
    if (answer && !event.target.closest('button, a, input, textarea, select')) {
      event.preventDefault();
      next();
    }
  };

  host.addEventListener('click', onClick);
  document.addEventListener('keydown', onKeydown);
  paint({ focus: false });
  return {
    focus: focusFirst,
    destroy() {
      host.removeEventListener('click', onClick);
      document.removeEventListener('keydown', onKeydown);
    },
  };
}

// --- the route ---

function resultMarkup(summary, mode) {
  const missed = summary.missed.map((item) => `<li><span class="gq-pattern__label" lang="ja">${renderFurigana(item.pattern.label)}</span> ${meaningLine(item.pattern)}
    <a class="learn-link" href="#/grammar/${encodeURIComponent(mode)}/${encodeURIComponent(item.pattern.key)}">Luyện lại mẫu này</a></li>`).join('');
  return `
    <p class="eyebrow">${escapeHtml(MODE_LABEL[mode] || '')} · kết quả</p>
    <h1 class="section-heading" data-route-heading>${summary.correct}/${summary.total} câu đúng</h1>
    <p>${summary.correct === summary.total ? 'Trọn vẹn cả vòng.' : 'Câu sai đã vào lịch ôn và Sổ lỗi sai; chúng sẽ quay lại sớm.'} Kết quả được ghi vào lịch ôn của từng mẫu ngữ pháp.</p>
    ${missed ? `<section class="gq-missed" aria-labelledby="gq-missed-title"><h2 class="subheading" id="gq-missed-title">Cần xem lại</h2><ul>${missed}</ul></section>` : ''}
    <div class="review-result__actions">
      <button type="button" class="complete-modal-btn" data-gq-again>Làm vòng mới</button>
      <button type="button" class="study-btn" data-gq-hub>Đổi kiểu luyện</button>
      <button type="button" class="tts-btn back-btn" data-gq-review>Về Ôn tập</button>
    </div>`;
}

/** Pairs worth comparing for this learner: their own mistakes first, then the lessons they studied. */
function hubPairs(index, pairs, reviews) {
  const byKey = reviewsByKey(reviews);
  const progress = getProgressMap();
  const weak = index.patterns.filter((pattern) => {
    const review = pattern.recall && byKey.get(pattern.recall.key);
    return review && (review.lastResult === 'wrong' || Number(review.lapses) > 0);
  });
  const studied = index.patterns.filter((pattern) => progress[pattern.lessonId] || (pattern.recall && byKey.has(pattern.recall.key)));
  const first = index.patterns.filter((pattern) => index.lessons.slice(0, 3).includes(pattern.lessonId));
  const seen = new Set();
  const list = [];
  // Their own mistakes first, then what they studied, then the book's first lessons.
  for (const base of [weak, studied, first]) {
    for (const pattern of base) {
      if (list.length >= 6) break;
      const pair = (pairs.get(pattern.key) || []).find((entry) => !seen.has([pattern.key, entry.key].sort().join('|')) && index.byKey.get(entry.key));
      if (!pair) continue;
      seen.add([pattern.key, pair.key].sort().join('|'));
      list.push({ a: pattern, b: index.byKey.get(pair.key), reason: pair.reason, shared: pair.shared, mine: weak.includes(pattern) });
    }
    if (list.length >= 3) break;
  }
  return list;
}

function hubMarkup({ index, pairs, reviews, focusPattern, lesson }) {
  const due = dueGrammarReviews(reviews).length;
  const compare = hubPairs(index, pairs, reviews);
  const target = focusPattern ? `/${encodeURIComponent(focusPattern.key)}` : lesson ? `/${encodeURIComponent(lesson)}` : '';
  return `
    <header class="review-session__head">
      <button type="button" class="tts-btn back-btn" data-gq-review>← Ôn tập</button>
      <span></span>
    </header>
    <p class="eyebrow"><span lang="ja">文法</span> · Luyện ngữ pháp</p>
    <h1 class="section-heading" data-route-heading>Luyện ngữ pháp</h1>
    <p class="gq-lead">Mỗi vòng ${GRAMMAR_ROUND_SIZE} câu, làm từ chính các mẫu và câu ví dụ trong sách, theo ba dạng của phần <span lang="ja">文法</span> đề JLPT. Mẫu đến hạn ôn và mẫu bạn hay sai được hỏi trước; mỗi câu trả lời được ghi vào lịch ôn.</p>
    <p class="gq-due" data-gq-due>${due ? `<strong>${due}</strong> mẫu ngữ pháp đến hạn ôn hôm nay.` : 'Hôm nay không có mẫu ngữ pháp nào đến hạn — luyện thêm để nhớ lâu hơn.'}</p>
    ${focusPattern ? `<p class="gq-focus">Vòng tới ưu tiên mẫu <span class="gq-pattern__label" lang="ja">${renderFurigana(focusPattern.label)}</span> và các mẫu dễ nhầm với nó.</p>` : ''}
    ${lesson ? `<p class="gq-focus">Vòng tới ưu tiên các mẫu của bài ngữ pháp ${escapeHtml(lessonPlace(lesson))}.</p>` : ''}
    <ul class="gq-modes">
      ${GRAMMAR_MODES.map((mode) => `<li><a class="gq-mode" href="#/grammar/${mode}${target}" data-gq-mode-start="${mode}">
        <span class="gq-mode__glyph" lang="ja" aria-hidden="true">${MODE_INFO[mode].glyph}</span>
        <span class="gq-mode__text"><small class="gq-mode__jlpt" lang="ja">${MODE_JLPT[mode]}</small><strong>${escapeHtml(MODE_LABEL[mode])}</strong><small>${escapeHtml(MODE_INFO[mode].text)}</small></span>
      </a></li>`).join('')}
    </ul>
    ${compare.length ? `<section class="gq-pairs" aria-labelledby="gq-pairs-title">
      <h2 class="subheading" id="gq-pairs-title">${compare.some((entry) => entry.mine) ? 'Mẫu bạn từng nhầm' : 'Cặp mẫu dễ nhầm'}</h2>
      <ul class="gq-pair-list">${compare.map((entry, i) => `<li><button type="button" class="gq-pair${entry.mine ? ' gq-pair--mine' : ''}" data-gq-pair="${i}" aria-expanded="false" aria-controls="gq-pair-panel">
        <span lang="ja">${escapeHtml(plain(entry.a.label))}</span><span class="gq-pair__vs" aria-hidden="true">↔</span><span lang="ja">${escapeHtml(plain(entry.b.label))}</span></button></li>`).join('')}</ul>
      <div id="gq-pair-panel" class="gq-pair-panel" hidden></div>
    </section>` : ''}`;
}

/** The #/grammar route. `mode` is '' (the hub) or one of GRAMMAR_MODES; `param` a lesson or pattern key. */
export function renderGrammarDrills(root, mode = '', param = '') {
  let disposed = false;
  let runner = null;
  let focusParam = String(param || '');
  try { focusParam = decodeURIComponent(focusParam); } catch { /* keep it as typed */ }
  const activeMode = GRAMMAR_MODES.includes(mode) ? mode : '';
  let hubPairsList = [];
  root.innerHTML = `<section class="review-session grammar-drills" data-gq-page><p class="eyebrow"><span lang="ja">文法</span> · Luyện ngữ pháp</p>
    <h1 class="section-heading" data-route-heading>Luyện ngữ pháp</h1><p class="gq-muted" role="status">Đang tải dữ liệu ngữ pháp…</p></section>`;
  const page = () => root.querySelector('[data-gq-page]');
  const focusHeading = () => {
    const heading = root.querySelector('[data-route-heading]');
    heading?.setAttribute('tabindex', '-1');
    heading?.focus({ preventScroll: true });
  };

  const start = async () => {
    const { index, pairs } = await loadGrammarIndex();
    if (disposed) return;
    if (!index.patterns.length) {
      page().innerHTML = `<p class="eyebrow"><span lang="ja">文法</span> · Luyện ngữ pháp</p><h1 class="section-heading" data-route-heading>Luyện ngữ pháp</h1>
        <p role="status">Chưa tải được dữ liệu ngữ pháp (có thể do mất mạng). Mở lại khi có kết nối; sau lần đầu, phần này dùng được cả khi ngoại tuyến.</p>
        <button type="button" class="study-btn" data-gq-review>Về Ôn tập</button>`;
      return;
    }
    const focusPattern = index.byKey.get(focusParam) || null;
    const lesson = !focusPattern && /^g\d+d\d+$/.test(focusParam) && index.lessons.includes(focusParam) ? focusParam : '';
    const reviews = learningState.getReviews();
    if (!activeMode) {
      page().innerHTML = hubMarkup({ index, pairs, reviews, focusPattern, lesson });
      hubPairsList = hubPairs(index, pairs, reviews);
      return;
    }
    const pool = pickPool(index, { reviews, progress: getProgressMap(), focus: focusPattern?.key || '', lesson });
    const items = buildRound(index, { mode: activeMode, pool, seed: Date.now() });
    if (!items.length) {
      page().innerHTML = `<p class="eyebrow">${escapeHtml(MODE_LABEL[activeMode])}</p><h1 class="section-heading" data-route-heading>Chưa có câu để luyện</h1>
        <p>Mẫu này chưa có câu ví dụ dùng được cho kiểu luyện này. Thử kiểu luyện khác nhé.</p><button type="button" class="study-btn" data-gq-hub>Về Luyện ngữ pháp</button>`;
      return;
    }
    const heading = `<h1 class="section-heading sr-only" data-route-heading>${escapeHtml(MODE_LABEL[activeMode])}${focusPattern ? ` · ${escapeHtml(plain(focusPattern.label))}` : ''}${lesson ? ` · ${escapeHtml(lessonPlace(lesson))}` : ''}</h1>`;
    runner = createRunner(page(), {
      items, index, pairs, heading,
      onExit: () => navigate('#/grammar'),
      onFinish: (answers) => {
        runner?.destroy();
        runner = null;
        page().innerHTML = resultMarkup(summarizeRound(answers), activeMode);
        focusHeading();
      },
    });
    requestAnimationFrame(() => requestAnimationFrame(() => { if (!disposed) runner?.focus(); }));
  };

  const onClick = async (event) => {
    if (runner) return;
    const target = event.target;
    const pair = target.closest('[data-gq-pair]');
    if (pair) {
      const panel = root.querySelector('#gq-pair-panel');
      const entry = hubPairsList[Number(pair.dataset.gqPair)];
      if (!panel || !entry) return;
      const open = pair.getAttribute('aria-expanded') === 'true';
      root.querySelectorAll('[data-gq-pair]').forEach((button) => button.setAttribute('aria-expanded', 'false'));
      if (open) {
        panel.hidden = true;
        panel.innerHTML = '';
        return;
      }
      pair.setAttribute('aria-expanded', 'true');
      panel.innerHTML = `${compareMarkup(entry.a, entry.b, entry)}
        <p class="gq-pair-panel__actions"><a class="study-btn" href="#/grammar/cloze/${encodeURIComponent(entry.a.key)}">Luyện cặp này</a></p>`;
      panel.hidden = false;
      return;
    }
    // The same address again: the router renders it afresh, with a new round.
    if (target.closest('[data-gq-again]')) return navigate(location.hash);
    if (target.closest('[data-gq-hub]')) return navigate('#/grammar');
    if (target.closest('[data-gq-review]')) return navigate('#/review');
    return undefined;
  };
  root.addEventListener('click', onClick);
  void start();
  return {
    preserveScroll: false,
    cleanup() {
      disposed = true;
      runner?.destroy();
      root.removeEventListener('click', onClick);
    },
  };
}

/**
 * The daily session's "Ngữ pháp" step: the due grammar cards it names (step.keys), asked as
 * a mixed round in `host` (a blank, an ordering, a connection, in turn). onAnswer(correct,
 * item) feeds the session's results; onDone() runs once every item is answered.
 */
export function mountGrammarStep(host, step, { onAnswer = () => {}, onDone = () => {}, since = '' } = {}) {
  let disposed = false;
  let runner = null;
  host.innerHTML = '<p class="gq-muted" role="status">Đang tải dữ liệu ngữ pháp…</p>';
  void (async () => {
    const { index, pairs } = await loadGrammarIndex();
    if (disposed) return;
    const byRecall = new Map();
    for (const pattern of index.patterns) if (pattern.recall && !byRecall.has(pattern.recall.key)) byRecall.set(pattern.recall.key, pattern);
    const reviews = learningState.getReviews();
    const answeredSince = Date.parse(since);
    const answered = new Set(Number.isFinite(answeredSince)
      ? reviews.filter((review) => Date.parse(review.lastReviewedAt) >= answeredSince).map((review) => review.key) : []);
    const keys = Array.isArray(step?.keys) ? step.keys : [];
    const pool = keys.filter((key) => !answered.has(key)).map((key) => byRecall.get(key)).filter(Boolean);
    if (!pool.length && keys.some((key) => answered.has(key))) {
      host.innerHTML = '<p class="gq-step-done" role="status">Bạn đã trả lời các mẫu của bước này. Sang bước tiếp nhé.</p>';
      onDone();
      return;
    }
    const items = buildRound(index, { mode: 'mixed', pool, size: pool.length, seed: keys.join('|') });
    if (!items.length) {
      host.innerHTML = '<p class="gq-muted" role="status">Chưa tải được các mẫu của bước này (có thể do mất mạng). Bạn có thể sang bước tiếp.</p>';
      onDone();
      return;
    }
    runner = createRunner(host, {
      items, index, pairs,
      onAnswer: (item, answer) => onAnswer(answer.correct, item),
      onFinish: (answers) => {
        runner?.destroy();
        runner = null;
        const summary = summarizeRound(answers);
        host.innerHTML = `<p class="gq-step-done" role="status"><strong>${summary.correct}/${summary.total}</strong> câu ngữ pháp đúng. Câu sai sẽ quay lại trong lịch ôn.</p>`;
        onDone(summary);
      },
    });
    runner.focus();
  })();
  return {
    destroy() {
      disposed = true;
      runner?.destroy();
    },
  };
}
