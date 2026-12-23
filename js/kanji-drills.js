// js/kanji-drills.js — "Luyện Hán tự" (#/kanji): short rounds over the words of the book.
//   #/kanji                       the four drills, what is due, the kanji most often mixed up
//   #/kanji/<mode>[/<kanji>]      a 10-item round; with a kanji, its words come first
// Modes (js/kanji-study.js): reading (type the reading, kana or romaji), reading-pick,
// meaning (meaning → word) and confusable (the right kanji for a word). Every answer goes
// to the word's own recall card, so it reaches the FSRS schedule, the Sổ lỗi sai and the
// cloud like any recall card; the kanji detail sheet is one tap away from every answer.
// Also the 3-minute "Hán tự" step of the daily session (mountKanjiStep).

import { getProgressMap, findLesson } from './store.js';
import { learningState } from './learning-state.js';
import { ifStillHere, navigate } from './router.js';
import { formatHanViet } from './kanji-hanviet.js';
import { splitKanjiReadings } from './kanji-readings.js';
import {
  CONFUSION_REASON, DRILL_LABEL, DRILL_MODES, KANJI_ROUND_SIZE, buildRound, checkReading, dueKanjiWordReviews, kanaPreview,
  learnerConfusions, noteStepAnswer, otherReadings, pickPool, reviewInput, stepLedgerKeys, summarizeRound,
} from './kanji-study.js';
import { loadConfusables, loadKanjiIndex } from './kanji-data.js';
import { installTutorLinks, tutorLinkMarkup } from './tutor-context.js';
import { escapeHtml } from './html.js';
import { renderAnswerExplanation } from './answer-explanation.js';

// v58: a wrong answer can be taken to the tutor, which opens in "gợi ý thay vì đáp án" mode.
installTutorLinks();

/** The kanji drill item the learner just missed, as the tutor's focus (js/tutor-context.js). */
export function kanjiTutorFocus(item, answer) {
  const word = item.word || {};
  const typed = item.mode === 'reading';
  const prompts = {
    reading: `Cách đọc của ${word.jp}`,
    choice: `Chọn cách đọc của ${word.jp}`,
    meaning: `Từ nào có nghĩa "${word.meaning || word.meaningEn || ''}"?`,
    confusable: `Chọn chữ đúng cho từ ${word.reading}${word.meaning ? ` (${word.meaning})` : ''}`,
  };
  return {
    key: `kanji:${item.mode}:${word.jp || ''}`.slice(0, 100),
    kind: `kanji-${item.mode}`,
    prompt: prompts[item.mode] || `${word.jp}（${word.reading}）`,
    options: typed ? [] : item.options,
    chosen: typed ? (answer?.gaveUp ? '' : answer?.typed) : (answer?.selected >= 0 ? item.options[answer.selected] : ''),
    answer: typed ? word.reading : item.options?.[item.correctIndex],
    gloss: [word.jp && word.reading ? `${word.jp}（${word.reading}）` : '', word.meaning || word.meaningEn].filter(Boolean).join(': '),
    source: 'book',
    outcome: answer?.correct ? 'correct' : 'wrong',
    lessonId: word.lessonId,
    label: `Từ ${word.jp || ''}`,
  };
}

const MODE_INFO = Object.freeze({
  reading: { glyph: '読', text: 'Nhìn từ, gõ cách đọc bằng kana hoặc romaji.' },
  'reading-pick': { glyph: '音', text: 'Nhìn từ, chọn cách đọc đúng trong 4 cách.' },
  confusable: { glyph: '似', text: 'Biết cách đọc và nghĩa, chọn đúng chữ Hán giữa các chữ giống nhau.' },
  meaning: { glyph: '意', text: 'Biết nghĩa, chọn đúng từ trong 4 từ.' },
});


function lessonPlace(lessonId) {
  const found = findLesson(lessonId);
  return found ? `Tuần ${found.week?.week ?? ''} · Ngày ${found.lesson?.day ?? ''}` : '';
}

/**
 * What tells a kanji apart by sound: its âm Hán Việt, or for the few book kanji without one
 * (延, 経, 込…) its first on-reading, so a look-alike is never shown with a blank beside it.
 */
function soundOf(entry) {
  return formatHanViet(entry?.hanviet) || splitKanjiReadings(entry?.on)[0] || '';
}

const kanjiOf = (text) => [...new Set([...String(text ?? '')].filter((ch) => /\p{Script=Han}/u.test(ch)))];

function kanjiButtons(index, text, label = 'Xem chữ') {
  const chars = kanjiOf(text);
  if (!chars.length) return '';
  return `<p class="kq-kanji"><span class="kq-kanji__label">${label}</span>${chars.map((char) => {
    const hv = soundOf(index?.kanji.get(char));
    return `<button type="button" class="kq-kanji__btn" data-kq-kanji="${escapeHtml(char)}" aria-label="Chi tiết chữ ${escapeHtml(char)}${hv ? ` (${escapeHtml(hv)})` : ''}"><span lang="ja">${escapeHtml(char)}</span>${hv ? `<small>${escapeHtml(hv)}</small>` : ''}</button>`;
  }).join('')}</p>`;
}

const meaningText = (word) => word.meaning || word.meaningEn || '';

/** The typed reading with each kana marked as heard right, near or wrong. */
function diffMarkup(result) {
  const chars = (result.units || []).flatMap((unit) => unit.chars || []);
  if (!chars.length) return '';
  return `<span class="kq-diff" lang="ja">${chars.map((entry) => `<span class="kq-diff__ch is-${escapeHtml(entry.status)}">${escapeHtml(entry.ch)}</span>`).join('')}</span>`;
}

function promptMarkup(item) {
  const word = item.word;
  const meaning = meaningText(word);
  if (item.mode === 'reading' || item.mode === 'reading-pick') {
    return `<p class="kq-instruction">${item.mode === 'reading' ? 'Gõ cách đọc của từ' : 'Chọn cách đọc của từ'}</p>
      <div class="kq-prompt"><span class="kq-word" lang="ja">${escapeHtml(word.jp)}</span>${meaning ? `<span class="kq-hint"${word.meaning ? '' : ' lang="en"'}>${escapeHtml(meaning)}</span>` : ''}</div>`;
  }
  if (item.mode === 'confusable') {
    return `<p class="kq-instruction">Chọn cách viết đúng của từ</p>
      <div class="kq-prompt"><span class="kq-word kq-word--kana" lang="ja">${escapeHtml(word.reading)}</span>${meaning ? `<span class="kq-hint"${word.meaning ? '' : ' lang="en"'}>${escapeHtml(meaning)}</span>` : ''}</div>`;
  }
  return `<p class="kq-instruction">Từ nào có nghĩa</p>
    <div class="kq-prompt"><span class="kq-meaning"${word.meaning ? '' : ' lang="en"'}>${escapeHtml(meaning)}</span>${word.meaning && word.meaningEn ? `<span class="kq-hint" lang="en">${escapeHtml(word.meaningEn)}</span>` : ''}</div>`;
}

function optionsMarkup(item, answer) {
  return `<div class="quiz-options kq-options" role="group" aria-label="Chọn một đáp án">
    ${item.options.map((option, position) => {
      const classes = ['quiz-option', 'kq-option'];
      if (answer && position === item.correctIndex) classes.push('is-correct');
      else if (answer && position === answer.selected) classes.push('is-incorrect');
      const reading = item.mode === 'meaning' && answer ? `<small class="kq-option__reading">${escapeHtml(item.readings[position])}</small>` : '';
      return `<button type="button" class="${classes.join(' ')}" data-kq-option="${position}" lang="ja"${answer ? ' disabled' : ''}><span>${escapeHtml(option)}</span>${reading}</button>`;
    }).join('')}
  </div>`;
}

function typedMarkup(item, answer, { inputId }) {
  if (answer) return '';
  return `<form class="kq-answer" data-kq-form novalidate>
    <label class="kq-label" for="${inputId}">Cách đọc <span class="kq-muted">(kana hoặc romaji)</span></label>
    <div class="kq-answer__row">
      <input id="${inputId}" class="kq-input" data-kq-input type="text" lang="ja" inputmode="text" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="done" aria-describedby="${inputId}-note">
      <button type="submit" class="complete-modal-btn kq-check">Kiểm tra</button>
    </div>
    <p class="kq-preview" id="${inputId}-note" data-kq-preview></p>
    <button type="button" class="learn-link kq-giveup" data-kq-giveup>Không nhớ, xem đáp án</button>
  </form>`;
}

function feedbackMarkup(item, answer, index) {
  if (!answer) return '';
  const word = item.word;
  const meaning = [word.meaning, word.meaningEn && word.meaning ? `EN · ${word.meaningEn}` : word.meaningEn].filter(Boolean).join(' · ');
  let verdict;
  if (answer.correct && answer.check?.via) verdict = `<strong>Đúng.</strong> <span lang="ja">${escapeHtml(word.jp)}</span> đọc là <span lang="ja">${escapeHtml(answer.check.via)}</span>, cũng đọc là <span lang="ja">${escapeHtml(word.reading)}</span>.`;
  else if (answer.correct) verdict = `<strong>Đúng.</strong> <span lang="ja">${escapeHtml(word.jp)}</span> đọc là <span lang="ja">${escapeHtml(word.reading)}</span>.`;
  else if (item.mode === 'reading' && answer.gaveUp) verdict = `<strong>Đáp án:</strong> <span lang="ja">${escapeHtml(word.jp)}</span> đọc là <span lang="ja">${escapeHtml(word.reading)}</span>.`;
  else if (item.mode === 'reading') {
    // The reading, with the kana the learner missed or got wrong marked, then what they typed.
    verdict = `<strong>${answer.check?.status === 'near' ? 'Gần đúng' : 'Chưa đúng'}.</strong> Đọc là ${diffMarkup(answer.check) || `<span lang="ja">${escapeHtml(word.reading)}</span>`}; bạn gõ <span lang="ja">${escapeHtml(kanaPreview(answer.typed) || answer.typed)}</span>.${answer.check?.status === 'near' ? ' Để ý âm ngắt (っ) và âm ghép nhỏ (ゃゅょ).' : ''}`;
  } else verdict = `<strong>Chưa đúng.</strong> Đáp án: <span lang="ja">${escapeHtml(item.options[item.correctIndex])}</span>${item.mode === 'meaning' || item.mode === 'confusable' ? ` (<span lang="ja">${escapeHtml(word.reading)}</span>)` : ''}.`;
  const swaps = item.mode === 'confusable' ? `<ul class="kq-swaps">${item.swaps.map((pair) => {
    const own = index?.kanji.get(item.focus);
    const other = index?.kanji.get(pair.char);
    return `<li><span lang="ja">${escapeHtml(item.focus)}</span> ${escapeHtml(soundOf(own))} ≠ <span lang="ja">${escapeHtml(pair.char)}</span> ${escapeHtml(soundOf(other))} <span class="kq-muted">· ${escapeHtml(pair.reasons.map((reason) => CONFUSION_REASON[reason]).join(', '))}</span></li>`;
  }).join('')}</ul>` : '';
  const chosen = item.mode === 'confusable' && !answer.correct ? kanjiOf(item.options[answer.selected]).filter((char) => !word.jp.includes(char)).join('') : '';
  return `<div class="quiz-explain kq-feedback ${answer.correct ? 'is-right' : 'is-wrong'}" data-kq-feedback>
    <p>${verdict}</p>
    ${meaning ? `<p class="kq-muted">${escapeHtml(meaning)}</p>` : ''}
    ${swaps}
    ${kanjiButtons(index, word.jp + chosen)}
    ${(() => { const focus = kanjiTutorFocus(item, answer); return renderAnswerExplanation({
      isCorrect: Boolean(answer.correct), correctAnswer: focus.answer, chosenAnswer: focus.chosen,
      explanation: meaning, questionId: focus.key, prompt: focus.prompt, options: focus.options,
      gloss: focus.gloss, lessonId: focus.lessonId, categoryId: 'k', kind: focus.kind, source: 'book',
    }); })()}
    ${answer.correct ? '' : `<p class="kq-tutor">${tutorLinkMarkup({ focus: kanjiTutorFocus(item, answer), origin: 'drill', socratic: true })}</p>`}
  </div>`;
}

/**
 * Runs a list of drill items in `host`. Calls onAnswer(item, answer) after each graded
 * answer (the record is already written) and onFinish(answers) at the end.
 */
function createRunner(host, { items, index, heading = '', onAnswer = () => {}, onFinish = () => {}, onExit = null, idPrefix = 'kq' }) {
  let position = 0;
  let answer = null;
  const answers = [];
  let composing = false;
  let composedAt = 0;
  const inputId = `${idPrefix}-input`;
  // Each item repaints the whole view, so the verdict is spoken from a region that stays.
  host.innerHTML = '<div data-kq-view></div><p class="sr-only" role="status" aria-live="polite" data-kq-live></p>';
  const view = host.querySelector('[data-kq-view]');
  const live = host.querySelector('[data-kq-live]');

  const record = (item, correct, selectedAnswer) => {
    if (item.word.key) learningState.recordReview(reviewInput(item, { correct, selectedAnswer, now: new Date() }));
  };

  const paint = ({ focus = true } = {}) => {
    const item = items[position];
    if (!item) return;
    const last = position === items.length - 1;
    view.innerHTML = `
      <div class="kq-round" data-kq-round>
        <div class="review-session__head kq-head">
          ${onExit ? '<button type="button" class="tts-btn back-btn" data-kq-exit>← Luyện Hán tự</button>' : '<span></span>'}
          <span>Câu ${position + 1}/${items.length}</span>
        </div>
        <progress class="review-session__progress" max="${items.length}" value="${position + (answer ? 1 : 0)}" aria-label="Tiến độ vòng luyện"></progress>
        ${heading ? `<p class="eyebrow">${escapeHtml(DRILL_LABEL[item.mode] || '')}${lessonPlace(item.word.lessonId) ? ` · ${escapeHtml(lessonPlace(item.word.lessonId))}` : ''}</p>${heading}` : `<p class="eyebrow">${escapeHtml(DRILL_LABEL[item.mode] || '')}</p>`}
        <article class="review-question quiz-question kq-item${answer ? ' is-answered' : ''}" data-kq-mode="${escapeHtml(item.mode)}">
          ${promptMarkup(item)}
          ${item.options ? optionsMarkup(item, answer) : typedMarkup(item, answer, { inputId })}
          <p class="kq-status" data-kq-status role="status" aria-live="polite"></p>
          ${feedbackMarkup(item, answer, index)}
        </article>
        ${answer ? `<button type="button" class="complete-modal-btn review-next kq-next" data-kq-next>${last ? 'Xem kết quả' : 'Câu tiếp theo'}</button>`
    : `<p class="review-hint kq-keys key-hint">${item.options ? 'Phím 1–4 để chọn.' : 'Enter để kiểm tra.'} Enter để sang câu tiếp.</p>`}
      </div>`;
    if (!focus) return;
    const target = answer ? host.querySelector('[data-kq-next]') : host.querySelector('[data-kq-input]') || host.querySelector('[data-kq-option]');
    target?.focus({ preventScroll: false });
  };

  const settle = (item, result) => {
    answer = result;
    answers.push({ item, correct: result.correct });
    onAnswer(item, result);
    paint();
    live.textContent = view.querySelector('[data-kq-feedback] p')?.textContent.replace(/\s+/g, ' ').trim() || '';
  };

  const submitTyped = () => {
    const item = items[position];
    const input = host.querySelector('[data-kq-input]');
    if (!item || answer || !input) return;
    const check = checkReading(item.word.reading, input.value, { others: otherReadings(index, item.word) });
    const status = host.querySelector('[data-kq-status]');
    if (check.status === 'empty') {
      status.textContent = 'Gõ cách đọc trước đã, hoặc chọn “Không nhớ”.';
      input.focus();
      return;
    }
    if (check.status === 'kanji') {
      // The IME converted the kana; nothing is graded, the learner just types it again.
      status.textContent = 'Bộ gõ vừa đổi sang chữ Hán. Gõ cách đọc bằng kana (không chuyển đổi) hoặc romaji.';
      input.select();
      return;
    }
    if (check.status === 'other') {
      // A real reading of the same written word, with another meaning: not a mistake to record.
      const meaning = meaningText(item.word);
      status.textContent = `${check.other.reading} là cách đọc của ${item.word.jp} khi nghĩa là “${check.other.meaning}”.${meaning ? ` Ở đây từ nghĩa là “${meaning}”` : ' Ở đây là từ khác'} — gõ cách đọc của nghĩa này.`;
      input.select();
      return;
    }
    const correct = check.status === 'correct';
    record(item, correct, input.value.trim());
    settle(item, { correct, check, typed: input.value.trim() });
  };

  const onClick = (event) => {
    const kanji = event.target.closest('[data-kq-kanji]');
    if (kanji) {
      void import('./kanji-detail.js').then(ifStillHere((module) => module.openKanjiDetail({ char: kanji.dataset.kqKanji, trigger: kanji })));
      return;
    }
    if (event.target.closest('[data-kq-exit]')) {
      onExit?.();
      return;
    }
    const option = event.target.closest('[data-kq-option]');
    if (option && !answer) {
      const item = items[position];
      const selected = Number(option.dataset.kqOption);
      const correct = selected === item.correctIndex;
      record(item, correct, item.options[selected]);
      settle(item, { correct, selected });
      return;
    }
    if (event.target.closest('[data-kq-giveup]') && !answer) {
      const item = items[position];
      record(item, false, 'Không nhớ');
      settle(item, { correct: false, gaveUp: true });
      return;
    }
    if (event.target.closest('[data-kq-next]') && answer) next();
  };

  const next = () => {
    if (position >= items.length - 1) {
      onFinish(answers.slice());
      return;
    }
    position += 1;
    answer = null;
    live.textContent = '';
    paint();
  };

  const onSubmit = (event) => {
    if (!event.target.closest('[data-kq-form]')) return;
    event.preventDefault();
    // Safari reports the Enter that ends an IME composition after compositionend.
    if (composing || Date.now() - composedAt < 60) return;
    submitTyped();
  };
  const onInput = (event) => {
    if (!event.target.matches('[data-kq-input]')) return;
    const preview = host.querySelector('[data-kq-preview]');
    if (preview) {
      const kana = kanaPreview(event.target.value);
      preview.textContent = kana ? `Sẽ chấm: ${kana}` : '';
    }
    const status = host.querySelector('[data-kq-status]');
    if (status && status.textContent) status.textContent = '';
  };
  const onKeydown = (event) => {
    if (event.key !== 'Enter' || event.isComposing || event.repeat) return;
    if (answer && !event.target.closest('button, a, input, textarea, select')) {
      event.preventDefault();
      next();
    }
  };
  const onCompositionStart = () => { composing = true; };
  const onCompositionEnd = () => { composing = false; composedAt = Date.now(); };

  host.addEventListener('click', onClick);
  host.addEventListener('submit', onSubmit);
  host.addEventListener('input', onInput);
  host.addEventListener('compositionstart', onCompositionStart);
  host.addEventListener('compositionend', onCompositionEnd);
  document.addEventListener('keydown', onKeydown);
  paint({ focus: false });
  return {
    focus: () => (host.querySelector('[data-kq-input]') || host.querySelector('[data-kq-option]:not(:disabled)') || host.querySelector('[data-kq-next]'))?.focus(),
    destroy() {
      host.removeEventListener('click', onClick);
      host.removeEventListener('submit', onSubmit);
      host.removeEventListener('input', onInput);
      host.removeEventListener('compositionstart', onCompositionStart);
      host.removeEventListener('compositionend', onCompositionEnd);
      document.removeEventListener('keydown', onKeydown);
    },
  };
}

function resultMarkup(summary, mode, index) {
  const missed = summary.missed.map((item) => `<li><span lang="ja">${escapeHtml(item.word.jp)}</span> <span class="kq-muted" lang="ja">${escapeHtml(item.word.reading)}</span>${meaningText(item.word) ? ` · ${escapeHtml(meaningText(item.word))}` : ''}${kanjiButtons(index, item.word.jp, '')}</li>`).join('');
  return `
    <p class="eyebrow">${escapeHtml(DRILL_LABEL[mode] || '')} · kết quả</p>
    <h1 class="section-heading" data-route-heading>${summary.correct}/${summary.total} câu đúng</h1>
    <p>${summary.correct === summary.total ? 'Trọn vẹn cả vòng.' : 'Câu sai đã vào lịch ôn và Sổ lỗi sai; chúng sẽ quay lại sớm.'} Kết quả được ghi vào lịch ôn của từng từ.</p>
    ${missed ? `<section class="kq-missed" aria-labelledby="kq-missed-title"><h2 class="subheading" id="kq-missed-title">Cần xem lại</h2><ul>${missed}</ul></section>` : ''}
    <div class="review-result__actions">
      <button type="button" class="complete-modal-btn" data-kq-again>Làm vòng mới</button>
      <button type="button" class="study-btn" data-kq-hub>Đổi kiểu luyện</button>
      <button type="button" class="tts-btn back-btn" data-kq-review>Về Ôn tập</button>
    </div>`;
}

function hubMarkup({ index, reviews, pairs, focus, lesson = '' }) {
  const due = dueKanjiWordReviews(reviews).length;
  const mine = learnerConfusions(reviews).filter((pair) => index.kanji.has(pair.right) && index.kanji.has(pair.chosen));
  const seen = new Set();
  const confused = [];
  for (const pair of mine) {
    const id = [pair.right, pair.chosen].sort().join('');
    if (seen.has(id)) continue;
    seen.add(id);
    confused.push([pair.right, pair.chosen]);
  }
  // Without mistakes of their own yet: the strongest look-alike pairs of the lessons studied.
  const progress = getProgressMap();
  const answeredLessons = new Set(reviews.map((review) => review.lessonId));
  const studiedChars = [...index.kanji.values()].filter((entry) => progress[entry.lessonId] || answeredLessons.has(entry.lessonId));
  const suggestions = [];
  if (confused.length < 4) {
    const candidates = (studiedChars.length ? studiedChars : [...index.kanji.values()].slice(0, 40))
      .map((entry) => [entry.char, (pairs.get(entry.char) || [])[0]])
      .filter(([, pair]) => pair && pair.reasons.includes('shape'))
      .sort((a, b) => b[1].score - a[1].score);
    for (const [char, pair] of candidates) {
      const id = [char, pair.char].sort().join('');
      if (seen.has(id)) continue;
      seen.add(id);
      suggestions.push([char, pair.char]);
      if (confused.length + suggestions.length >= 6) break;
    }
  }
  const pairButton = ([a, b], tone) => `<li class="kq-pair kq-pair--${tone}">${[a, b].map((char) => {
    const hv = soundOf(index.kanji.get(char));
    return `<button type="button" class="kq-kanji__btn" data-kq-kanji="${escapeHtml(char)}" aria-label="Chi tiết chữ ${escapeHtml(char)}${hv ? ` (${escapeHtml(hv)})` : ''}"><span lang="ja">${escapeHtml(char)}</span>${hv ? `<small>${escapeHtml(hv)}</small>` : ''}</button>`;
  }).join('<span class="kq-pair__vs" aria-hidden="true">/</span>')}</li>`;
  const focusEntry = focus ? index.kanji.get(focus) : null;
  return `
    <header class="review-session__head">
      <button type="button" class="tts-btn back-btn" data-kq-review>← Ôn tập</button>
      <span></span>
    </header>
    <p class="eyebrow"><span lang="ja">漢字</span> · Luyện Hán tự</p>
    <h1 class="section-heading" data-route-heading>Luyện Hán tự</h1>
    <p class="kq-lead">Mỗi vòng ${KANJI_ROUND_SIZE} câu, lấy từ chính các từ trong sách: từ đến hạn ôn và từ bạn hay sai trước. Mỗi câu trả lời được ghi vào lịch ôn như một thẻ nhớ.</p>
    <p class="kq-due" data-kq-due>${due ? `<strong>${due}</strong> từ Hán tự đến hạn ôn hôm nay.` : 'Hôm nay không có từ Hán tự nào đến hạn — luyện thêm để nhớ lâu hơn.'}</p>
    ${lesson ? `<p class="kq-focus">Vòng tới ưu tiên các từ của bài Hán tự ${escapeHtml(lessonPlace(lesson))}.</p>` : ''}
    ${focusEntry ? `<p class="kq-focus">Vòng tới ưu tiên chữ <button type="button" class="kq-kanji__btn" data-kq-kanji="${escapeHtml(focus)}"><span lang="ja">${escapeHtml(focus)}</span></button> và các chữ giống nó.</p>` : ''}
    <ul class="kq-modes">
      ${DRILL_MODES.map((mode) => `<li><button type="button" class="kq-mode" data-kq-mode-start="${mode}">
        <span class="kq-mode__glyph" lang="ja" aria-hidden="true">${MODE_INFO[mode].glyph}</span>
        <span class="kq-mode__text"><strong>${escapeHtml(DRILL_LABEL[mode])}</strong><small>${escapeHtml(MODE_INFO[mode].text)}</small></span>
      </button></li>`).join('')}
    </ul>
    ${confused.length || suggestions.length ? `<section class="kq-pairs" aria-labelledby="kq-pairs-title">
      <h2 class="subheading" id="kq-pairs-title">${confused.length ? 'Chữ bạn từng nhầm' : studiedChars.length ? 'Cặp chữ dễ nhầm trong bài đã học' : 'Cặp chữ dễ nhầm ở những bài đầu'}</h2>
      <ul class="kq-pair-list">${confused.slice(0, 6).map((pair) => pairButton(pair, 'mine')).join('')}${suggestions.map((pair) => pairButton(pair, 'book')).join('')}</ul>
      <p class="kq-muted">Chạm vào một chữ để xem cách đọc, nghĩa và các từ dùng nó.</p>
      <p class="kanji-credit">Độ giống hình: KanjiVG, © Ulrich Apel, CC BY-SA 3.0.</p>
    </section>` : ''}`;
}

/** The #/kanji route. `mode` is '' (the hub) or one of DRILL_MODES; `focus` an optional kanji. */
export function renderKanjiDrills(root, mode = '', focusParam = '') {
  let disposed = false;
  let runner = null;
  let param = String(focusParam || '');
  try { param = decodeURIComponent(param); } catch { /* keep it as typed */ }
  // The second part is a kanji (from its detail sheet) or a kanji lesson (from its end card).
  const lesson = /^k\d+d\d+$/.test(param) && findLesson(param) ? param : '';
  const focus = lesson ? '' : [...param].find((ch) => /\p{Script=Han}/u.test(ch)) || '';
  const activeMode = DRILL_MODES.includes(mode) ? mode : '';
  root.innerHTML = `<section class="review-session kanji-drills" data-kq-page><p class="eyebrow"><span lang="ja">漢字</span> · Luyện Hán tự</p>
    <h1 class="section-heading" data-route-heading>Luyện Hán tự</h1><p class="kq-muted" role="status">Đang tải dữ liệu Hán tự…</p></section>`;
  const page = () => root.querySelector('[data-kq-page]');

  const focusHeading = () => {
    const heading = root.querySelector('[data-route-heading]');
    heading?.setAttribute('tabindex', '-1');
    heading?.focus({ preventScroll: true });
  };

  const start = async () => {
    const { index, kanji } = await loadKanjiIndex();
    if (disposed) return;
    if (kanji !== 'loaded' && !index.kanji.size) {
      page().innerHTML = `<p class="eyebrow"><span lang="ja">漢字</span> · Luyện Hán tự</p><h1 class="section-heading" data-route-heading>Luyện Hán tự</h1>
        <p role="status">Chưa tải được dữ liệu Hán tự (có thể do mất mạng). Mở lại khi có kết nối; sau lần đầu, phần này dùng được cả khi ngoại tuyến.</p>
        <button type="button" class="study-btn" data-kq-review>Về Ôn tập</button>`;
      return;
    }
    const reviews = learningState.getReviews();
    const pairs = await loadConfusables(index, reviews);
    if (disposed) return;
    if (!activeMode) {
      page().innerHTML = hubMarkup({ index, reviews, pairs, focus, lesson });
      return;
    }
    const pool = pickPool(index, { reviews, progress: getProgressMap(), focus, lesson, confusables: pairs });
    const items = buildRound(index, { mode: activeMode, pool, confusables: pairs, seed: Date.now() });
    if (!items.length) {
      page().innerHTML = `<p class="eyebrow">${escapeHtml(DRILL_LABEL[activeMode])}</p><h1 class="section-heading" data-route-heading>Chưa có câu để luyện</h1>
        <p>Học một bài Hán tự trước, rồi quay lại đây.</p><button type="button" class="study-btn" data-kq-hub>Về Luyện Hán tự</button>`;
      return;
    }
    const heading = `<h1 class="section-heading sr-only" data-route-heading>${escapeHtml(DRILL_LABEL[activeMode])}${focus ? ` · chữ ${escapeHtml(focus)}` : ''}${lesson ? ` · ${escapeHtml(lessonPlace(lesson))}` : ''}</h1>`;
    runner = createRunner(page(), {
      items, index, heading,
      onExit: () => navigate('#/kanji'),
      onFinish: (answers) => {
        runner?.destroy();
        runner = null;
        page().innerHTML = resultMarkup(summarizeRound(answers), activeMode, index);
        focusHeading();
      },
    });
    // After the router has focused the page heading (one frame after the render), the
    // first answer control takes focus: the input or option is labelled, the heading is not needed.
    requestAnimationFrame(() => requestAnimationFrame(() => { if (!disposed) runner?.focus(); }));
  };

  const onClick = (event) => {
    if (runner) return;
    const target = event.target;
    const kanji = target.closest('[data-kq-kanji]');
    if (kanji) {
      void import('./kanji-detail.js').then(ifStillHere((module) => module.openKanjiDetail({ char: kanji.dataset.kqKanji, trigger: kanji })));
      return;
    }
    const startMode = target.closest('[data-kq-mode-start]')?.dataset.kqModeStart;
    if (startMode) return navigate(`#/kanji/${startMode}${focus || lesson ? `/${encodeURIComponent(focus || lesson)}` : ''}`);
    // The same address again: the router renders it afresh, with a new round.
    if (target.closest('[data-kq-again]')) return navigate(location.hash);
    if (target.closest('[data-kq-hub]')) return navigate('#/kanji');
    if (target.closest('[data-kq-review]')) return navigate('#/review');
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
 * The daily session's "Hán tự" step: the due word cards it names (step.keys), asked as a
 * mixed round in `host`. onAnswer(correct, item) feeds the session's results; onDone()
 * runs once every item is answered. Returns { destroy }.
 */
export function mountKanjiStep(host, step, { onAnswer = () => {}, onDone = () => {}, since = '' } = {}) {
  let disposed = false;
  let runner = null;
  host.innerHTML = '<p class="kq-muted" role="status">Đang tải dữ liệu Hán tự…</p>';
  void (async () => {
    const { index } = await loadKanjiIndex();
    if (disposed) return;
    const byKey = new Map(index.words.filter((word) => word.key).map((word) => [word.key, word]));
    const reviews = learningState.getReviews();
    const answeredSince = Date.parse(since);
    const answered = new Set(Number.isFinite(answeredSince)
      ? reviews.filter((review) => Date.parse(review.lastReviewedAt) >= answeredSince).map((review) => review.key) : []);
    // The words this step already counted, whatever became of their records.
    for (const key of since ? stepLedgerKeys(globalThis.localStorage, since) : []) answered.add(key);
    const pool = (Array.isArray(step?.keys) ? step.keys : []).filter((key) => !answered.has(key)).map((key) => byKey.get(key)).filter(Boolean);
    if (!pool.length && answered.size && step?.keys?.some((key) => answered.has(key))) {
      host.innerHTML = '<p class="kq-step-done" role="status">Bạn đã trả lời các từ của bước này. Sang bước tiếp nhé.</p>';
      onDone();
      return;
    }
    const pairs = await loadConfusables(index, reviews);
    if (disposed) return;
    const items = buildRound(index, { mode: 'mixed', pool, confusables: pairs, size: pool.length, seed: `${step?.keys?.join('|')}` });
    if (!items.length) {
      host.innerHTML = '<p class="kq-muted" role="status">Chưa tải được các từ của bước này (có thể do mất mạng). Bạn có thể sang bước tiếp.</p>';
      onDone();
      return;
    }
    runner = createRunner(host, {
      items, index, idPrefix: 'kq-step',
      onAnswer: (item, answer) => {
        if (!since || noteStepAnswer(globalThis.localStorage, since, item.word.key)) onAnswer(answer.correct, item);
      },
      onFinish: (answers) => {
        runner?.destroy();
        runner = null;
        const summary = summarizeRound(answers);
        host.innerHTML = `<p class="kq-step-done" role="status"><strong>${summary.correct}/${summary.total}</strong> câu Hán tự đúng. Câu sai sẽ quay lại trong lịch ôn.</p>`;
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
