// "Luyện từ vựng" (#/vocab[/<mode>[/<lesson|word>]]): 10-item rounds (listen,
// type, meaning, reading, cloze); answers land on the word's recall card.

import { getBookContent, getExampleSentence, getLessons, getProgressMap, getVietnameseExplanation, findLesson } from './store.js';
import { ensureLessonContent } from './book-content.js?v=109';
import { learningState } from './learning-state.js';
import { navigate } from './router.js';
import { renderFurigana } from './furigana.js';
import { loadReadings } from './jp-compare.js';
import { speak, speakButton, stopSpeech, getSpeech, voiceKnown } from './speech.js';
import { MODE_JLPT, MODE_LABEL, VOCAB_MODES, VOCAB_ROUND_SIZE, buildRound, buildVocabIndex, checkTyped, dueVocabReviews, plain, pickPool, reviewInput, reviewsByKey, summarizeRound, } from './vocab-study.js';
import { kanaPreview } from './kanji-study.js';
import { installTutorLinks, tutorLinkMarkup } from './tutor-context.js';
import { escapeHtml } from './html.js';
import { flipGuess, guessToggleMarkup, renderAnswerExplanation } from './answer-explanation.js';
// v59: a wrong answer can be taken to the tutor (as in the kanji and grammar drills), which
// opens over the drill in "gợi ý thay vì đáp án" mode.
installTutorLinks();
const MODE_INFO = Object.freeze({
  listen: { glyph: '聴', text: 'Nghe giọng đọc của thiết bị, chọn nghĩa đúng — luyện tai nhận ra từ.' },
  type: { glyph: '書', text: 'Biết nghĩa, gõ lại từ bằng kana, kanji hoặc romaji.' },
  meaning: { glyph: '意', text: 'Nhìn từ, chọn nghĩa đúng trong 4 nghĩa.' },
  reading: { glyph: '読', text: 'Chọn cách đọc đúng: bẫy trường âm, っ và âm đục như đề JLPT.' },
  cloze: { glyph: '文', text: 'Câu luyện tập của sách bỏ trống một chỗ: chọn từ hợp ngữ cảnh.' },
});
function lessonPlace(lessonId) {
  const found = findLesson(lessonId);
  return found ? `Tuần ${found.week?.week ?? ''} · Ngày ${found.lesson?.day ?? ''}` : '';
}
const meaningText = (word) => word.meaning || word.meaningEn || '';
const meaningMarkup = (word) => (word.meaning ? `<span class="vq-meaning">${escapeHtml(word.meaning)}</span>`
  : word.meaningEn ? `<span class="vq-meaning" lang="en">${escapeHtml(word.meaningEn)}</span>` : '');
/* * The word with its reading over it (the furigana toggle hides it like anywhere else). */
const wordMarkup = (word, className = 'vq-word') => `<span class="${className}" lang="ja">${renderFurigana(word.frame || word.markup || word.jp)}</span>`;
const wordSpeak = (word) => speakButton(word.jp, { say: word.say || word.reading || word.jp, label: word.jp });
// --- loading ---
let cached = { signature: '', index: null };
/* * The vocabulary index, built once the vocabulary book is loaded. */
async function loadVocabIndex() {
  const lead = getLessons()?.categories?.find((entry) => entry.id === 'vocabulary')?.weeks?.[0]?.lessons?.[0]?.id || 'v1d1';
  const status = await ensureLessonContent(lead);
  const loaded = Boolean(getBookContent(lead));
  const signature = `${status}|${loaded}`;
  if (cached.signature !== signature || !cached.index) {
    cached = { signature, index: buildVocabIndex({ lessons: getLessons(), getContent: getBookContent, getVietnamese: getVietnameseExplanation, getExample: (id, i) => getExampleSentence('vocabulary', id, i) }) };
  }
  return { index: cached.index, status };
}
// --- one item ---
function optionsMarkup(item, answer, { japanese = true } = {}) {
  return `<div class="quiz-options vq-options${japanese ? '' : ' vq-options--meaning'}" role="group" aria-label="Chọn một đáp án">
    ${item.options.map((option, position) => {
      const classes = ['quiz-option', 'vq-option'];
      if (answer && position === item.correctIndex) classes.push('is-correct');
      else if (answer && position === answer.selected) classes.push('is-incorrect');
      const text = japanese ? `<span lang="ja">${renderFurigana(option)}</span>` : `<span>${escapeHtml(option)}</span>`;
      return `<button type="button" class="${classes.join(' ')}" data-vq-option="${position}"${answer ? ' disabled' : ''}><span class="vq-option__num" aria-hidden="true">${position + 1}</span>${text}</button>`;
    }).join('')}
  </div>`;
}
function typedMarkup(item, answer, { inputId }) {
  if (answer) return '';
  return `<form class="kq-answer vq-answer" data-vq-form novalidate>
    <label class="kq-label" for="${inputId}">${item.head || item.after ? 'Từ còn thiếu' : 'Từ tiếng Nhật'} <span class="kq-muted">(kana, kanji hoặc romaji)</span></label>
    <div class="kq-answer__row">
      <input id="${inputId}" class="kq-input" data-vq-input type="text" lang="ja" inputmode="text" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="done" aria-describedby="${inputId}-note">
      <button type="submit" class="complete-modal-btn kq-check">Kiểm tra</button>
    </div>
    <p class="kq-preview" id="${inputId}-note" data-vq-preview></p>
    <button type="button" class="study-btn kq-giveup" data-vq-giveup>Không nhớ</button>
  </form>`;
}
function sentenceMarkup(item, answer) {
  const filled = answer
    ? `<span class="vq-blank is-filled${answer.correct ? ' is-right' : ' is-wrong'}">${renderFurigana(item.answerMarkup || item.answer)}</span>`
    : '<span class="vq-blank" aria-label="chỗ trống">（　　　）</span>';
  return `<p class="vq-sentence" lang="ja">${renderFurigana(item.before)}${filled}${renderFurigana(item.after)}</p>`;
}
function promptMarkup(item, answer, { voice }) {
  const word = item.word;
  if (item.mode === 'listen') {
    return `<p class="vq-instruction">Nghe rồi chọn nghĩa đúng <span lang="ja">（${MODE_JLPT.listen}）</span></p>
      <div class="vq-listen">
        <button type="button" class="vq-play" data-vq-play aria-describedby="vq-voice-note"><span class="vq-play__icon" aria-hidden="true">🔊</span><span>${answer ? 'Nghe lại' : 'Nghe từ'}</span></button>
        ${answer ? wordMarkup(word) : '<span class="vq-listen__hidden" aria-hidden="true">？</span>'}
      </div>
      <p class="vq-voice-note" id="vq-voice-note">Giọng đọc máy của thiết bị, không phải CD của sách.${voice ? '' : ' Thiết bị chưa có giọng đọc tiếng Nhật.'}</p>
      ${optionsMarkup(item, answer, { japanese: false })}`;
  }
  if (item.mode === 'meaning') {
    return `<p class="vq-instruction">Từ này nghĩa là gì?</p>
      <div class="vq-prompt">${wordMarkup(word)}${wordSpeak(word)}</div>
      ${optionsMarkup(item, answer, { japanese: false })}`;
  }
  if (item.mode === 'reading') {
    return `<p class="vq-instruction">Chọn cách đọc đúng <span lang="ja">（${MODE_JLPT.reading}）</span></p>
      <div class="vq-prompt"><span class="vq-word vq-word--plain" lang="ja">${escapeHtml(word.jp)}</span>${answer ? wordSpeak(word) : ''}</div>
      ${optionsMarkup(item, answer)}`;
  }
  if (item.mode === 'type') {
    return `<p class="vq-instruction">Gõ từ có nghĩa này <span lang="ja">（${MODE_JLPT.type}）</span></p>
      <div class="vq-prompt vq-prompt--meaning"><span class="vq-target">${escapeHtml(meaningText(word))}</span>
        ${word.meaning && word.meaningEn ? `<span class="vq-hint" lang="en">${escapeHtml(word.meaningEn)}</span>` : ''}</div>
      ${item.head || item.after ? `<p class="vq-phrase" lang="ja">${renderFurigana(item.head)}<span class="vq-blank" aria-label="chỗ trống">${answer ? renderFurigana(item.target) : '（　　　）'}</span>${renderFurigana(item.after || '')}</p>` : ''}
      ${typedMarkup(item, answer, { inputId: item.inputId })}`;
  }
  return `<p class="vq-instruction">Chọn từ hợp với chỗ trống <span lang="ja">（${MODE_JLPT.cloze}${item.source === 'book' ? ' · câu của sách' : ''}）</span></p>
    ${sentenceMarkup(item, answer)}
    ${item.sentenceEn ? `<p class="vq-gloss" lang="en">${escapeHtml(item.sentenceEn)}</p>` : ''}
    ${optionsMarkup(item, answer)}`;
}
/* * The typed answer with each kana marked as right, near or wrong. */
function diffMarkup(result) {
  const chars = (result?.units || []).flatMap((unit) => unit.chars || []);
  if (!chars.length) return '';
  return `<span class="kq-diff" lang="ja">${chars.map((entry) => `<span class="kq-diff__ch is-${escapeHtml(entry.status)}">${escapeHtml(entry.ch)}</span>`).join('')}</span>`;
}
function verdictMarkup(item, answer) {
  const word = item.word;
  if (item.mode === 'type') {
    if (answer.correct) {
      const alt = answer.check?.via && answer.check.via !== plain(item.target) ? ` Cũng đúng: <span lang="ja">${escapeHtml(answer.check.via)}</span>.` : '';
      const homophone = answer.check?.homophone ? ` Bộ gõ chọn chữ khác cùng cách đọc; sách viết <span lang="ja">${escapeHtml(plain(item.target))}</span>.` : '';
      return `<strong>Đúng.</strong>${alt}${homophone}`;
    }
    if (answer.gaveUp) return `<strong>Đáp án:</strong> <span lang="ja">${renderFurigana(item.target)}</span>.`;
    const near = answer.check?.status === 'near';
    return `<strong>${near ? 'Gần đúng' : 'Chưa đúng'}.</strong> Đáp án ${diffMarkup(answer.check) || `<span lang="ja">${renderFurigana(item.target)}</span>`}; bạn gõ <span lang="ja">${escapeHtml(kanaPreview(answer.typed) || answer.typed)}</span>.${near ? ' Để ý âm ngắt (っ) và âm ghép nhỏ (ゃゅょ).' : ''}`;
  }
  if (answer.correct) return '<strong>Đúng.</strong>';
  const right = item.options[item.correctIndex];
  if (item.mode === 'listen' || item.mode === 'meaning') return `<strong>Chưa đúng.</strong> Nghĩa đúng: ${escapeHtml(right)}.`;
  return `<strong>Chưa đúng.</strong> Đáp án: <span lang="ja">${renderFurigana(right)}</span>.`;
}
/* * The vocabulary drill item the learner just missed, as the tutor's focus (js/tutor-context.js). */
export function vocabTutorFocus(item, answer) {
  const word = item?.word || {};
  const typed = item?.mode === 'type';
  const meaning = meaningText(word);
  const prompts = {
    listen: `Nghe từ và chọn nghĩa đúng (từ: ${word.jp || ''})`,
    meaning: `Từ ${word.jp || ''} nghĩa là gì?`,
    reading: `Chọn cách đọc của ${word.jp || ''}`,
    type: `Gõ từ tiếng Nhật có nghĩa "${meaning}"`,
    cloze: `Chọn từ hợp với chỗ trống: ${plain(item?.before || '')}（　）${plain(item?.after || '')}`,
  };
  const options = typed ? [] : (item?.options || []).map((option) => plain(option));
  return {
    key: word.key || '',
    kind: `vocab-${item?.mode || ''}`,
    prompt: prompts[item?.mode] || `${word.jp || ''}（${word.reading || ''}）`,
    options,
    chosen: typed ? (answer?.gaveUp ? '' : answer?.typed || '') : (Number.isInteger(answer?.selected) ? options[answer.selected] || '' : ''),
    answer: typed ? plain(item?.target || word.jp || '') : options[item?.correctIndex] || '',
    gloss: [word.jp && word.reading && word.reading !== word.jp ? `${word.jp}（${word.reading}）` : word.jp, meaning].filter(Boolean).join(': '),
    source: 'book',
    outcome: answer?.correct ? 'correct' : 'wrong',
    lessonId: word.lessonId,
    label: `Từ ${word.jp || ''}`,
  };
}
function feedbackMarkup(item, answer) {
  if (!answer) return '';
  const word = item.word;
  const parts = [`<p class="vq-verdict">${verdictMarkup(item, answer)}</p>`];
  parts.push(`<div class="vq-card"><div class="vq-card__word">${wordMarkup(word, 'vq-card__jp')}${wordSpeak(word)}</div>
    <p class="vq-card__meaning">${meaningMarkup(word)}${word.meaning && word.meaningEn ? ` <span class="vq-hint" lang="en">${escapeHtml(word.meaningEn)}</span>` : ''}</p>
    ${word.note ? `<p class="vq-card__note">${escapeHtml(word.note)}</p>` : ''}</div>`);
  // A wrong pick: what the chosen option means, so the two can be told apart next time.
  if (!answer.correct && Number.isInteger(answer.selected)) {
    const chosen = item.optionWords?.[answer.selected];
    if (chosen && chosen !== word && chosen.jp) parts.push(`<p class="vq-muted">Bạn chọn: <span lang="ja">${renderFurigana(chosen.markup || chosen.jp)}</span> — ${escapeHtml(meaningText(chosen))}</p>`);
  }
  if (item.mode === 'cloze') {
    const sentence = `${item.before}${item.answerMarkup || item.answer}${item.after}`;
    parts.push(`<p class="vq-example"><span lang="ja">${renderFurigana(item.before)}<mark>${renderFurigana(item.answerMarkup || item.answer)}</mark>${renderFurigana(item.after)}</span>${speakButton(sentence, { label: plain(sentence) })}</p>`);
  }
  // Reused example, feedback only (never leaks an answer).
  const reused = word.exampleSentence?.jp
    && !(item.mode === 'cloze' && plain(word.exampleSentence.jp) === plain(`${item.before}${item.answerMarkup || item.answer}${item.after}`))
    ? word.exampleSentence : null;
  if (reused && (reused.vi || !word.example || item.mode === 'cloze')) {
    parts.push(`<p class="vq-example"><span class="vq-example__key">Ví dụ</span> <span lang="ja">${renderFurigana(reused.jp)}</span>${speakButton(reused.jp)}${reused.vi ? `<small>${escapeHtml(reused.vi)}</small>` : ''}</p>`);
  } else if (item.mode !== 'cloze' && word.example) {
    parts.push(`<p class="vq-example"><span class="vq-example__key">Ví dụ</span> <span lang="ja">${renderFurigana(word.example.markup)}</span>${speakButton(word.example.markup)}${word.example.en ? `<small lang="en">${escapeHtml(word.example.en)}</small>` : ''}</p>`);
  }
  const focus = vocabTutorFocus(item, answer);
  parts.push(renderAnswerExplanation({
    isCorrect: Boolean(answer.correct), correctAnswer: focus.answer, chosenAnswer: focus.chosen,
    explanation: meaningText(word), questionId: focus.key, prompt: focus.prompt, options: focus.options,
    gloss: focus.gloss, lessonId: focus.lessonId, categoryId: 'v', kind: focus.kind, source: 'book',
  }));
  const tutor = answer.correct ? '' : tutorLinkMarkup({ focus, origin: 'drill', socratic: true });
  parts.push(`<p class="vq-links"><a class="learn-link" href="#/lesson/${encodeURIComponent(word.lessonId)}">Mở bài ${escapeHtml(lessonPlace(word.lessonId))}</a>${tutor}</p>`);
  return `<div class="quiz-explain vq-feedback ${answer.correct ? 'is-right' : 'is-wrong'}" data-vq-feedback>${parts.join('')}</div>`;
}
/* * * Runs a list of drill items in `host`. Calls onAnswer(item, answer) after each graded * answer (the record is already written) and onFinish(answers) at the end. */
function createRunner(host, { items, heading = '', onAnswer = () => {}, onFinish = () => {}, onExit = null, idPrefix = 'vq', voice = false, autoplay = false }) {
  let position = 0;
  let answer = null;
  let guessed = false;
  let composing = false;
  let composedAt = 0;
  let destroyed = false;
  const answers = [];
  const inputId = `${idPrefix}-input`;
  host.innerHTML = '<div data-vq-view></div><p class="sr-only" role="status" aria-live="polite" data-vq-live></p>';
  const view = host.querySelector('[data-vq-view]');
  const live = host.querySelector('[data-vq-live]');
  // The readings dictionary lets kanji the IME chose count (合う for 会う); it loads once, quietly.
  let readings = null;
  if (items.some((item) => item.mode === 'type')) void loadReadings().then((value) => { readings = value; });
  const record = (item, correct, selectedAnswer) => {
    if (item.word.key) learningState.recordReview(reviewInput(item, { correct, selectedAnswer, guessed, now: new Date() }));
  };
  const play = () => {
    const item = items[position];
    if (!item || destroyed) return;
    const button = host.querySelector('[data-vq-play]');
    void speak(item.word.say || item.word.jp, {
      onStart: () => button?.classList.add('is-speaking'),
      onEnd: () => button?.classList.remove('is-speaking'),
    });
  };
  const focusFirst = () => {
    const target = answer ? host.querySelector('[data-vq-next]')
      : host.querySelector('[data-vq-input]') || host.querySelector('[data-vq-play]') || host.querySelector('[data-vq-option]:not(:disabled)');
    target?.focus({ preventScroll: false });
  };
  const paint = ({ focus = true, play: autoplayNow = false } = {}) => {
    const item = items[position];
    if (!item) return;
    item.inputId = inputId;
    const last = position === items.length - 1;
    const keys = item.mode === 'type' ? 'Enter để kiểm tra.' : item.mode === 'listen' ? 'Phím 1–4 để chọn, R để nghe lại.' : 'Phím 1–4 để chọn.';
    view.innerHTML = `
      <div class="vq-round" data-vq-round>
        <div class="review-session__head vq-head">
          ${onExit ? '<button type="button" class="tts-btn back-btn" data-vq-exit>← Luyện từ vựng</button>' : '<span></span>'}
          <span>Câu ${position + 1}/${items.length}</span>
        </div>
        <progress class="review-session__progress" max="${items.length}" value="${position + (answer ? 1 : 0)}" aria-label="Tiến độ vòng luyện"></progress>
        <p class="eyebrow">${escapeHtml(MODE_LABEL[item.mode] || '')}${lessonPlace(item.word.lessonId) ? ` · ${escapeHtml(lessonPlace(item.word.lessonId))}` : ''}</p>${heading}
        <article class="review-question quiz-question vq-item${answer ? ' is-answered' : ''}" data-vq-mode="${escapeHtml(item.mode)}">
          ${promptMarkup(item, answer, { voice })}
          ${!answer && item.options ? guessToggleMarkup(guessed, 'data-vq-guess') : ''}
          <p class="kq-status vq-status" data-vq-status role="status" aria-live="polite"></p>
          ${feedbackMarkup(item, answer)}
        </article>
        ${answer ? `<button type="button" class="complete-modal-btn review-next vq-next" data-vq-next>${last ? 'Xem kết quả' : 'Câu tiếp theo'}</button>`
    : `<p class="review-hint vq-keys key-hint">${keys} Enter để sang câu tiếp.</p>`}
      </div>`;
    if (focus) focusFirst();
    if (answer) { const l = host.querySelector('.vq-links'); const d = l ? l.getBoundingClientRect().bottom - (window.innerHeight - 200) : 0; if (d > 0) window.scrollBy(0, d); }
    // The listening drill (#/vocab/listen) reads each word as it appears: the learner chose to
    // listen. Anywhere else (the session step) a word is read only when its button is pressed.
    if (autoplay && autoplayNow && item.mode === 'listen' && !answer) play();
  };
  const settle = (item, result) => {
    answer = result;
    answers.push({ item, correct: result.correct });
    onAnswer(item, result);
    paint();
    live.textContent = view.querySelector('[data-vq-feedback] .vq-verdict')?.textContent.replace(/\s+/g, ' ').trim() || '';
  };
  const choose = (selected) => {
    const item = items[position];
    if (!item || answer || !item.options || !item.options[selected]) return;
    const correct = selected === item.correctIndex;
    record(item, correct, plain(item.options[selected]));
    settle(item, { correct, selected });
  };
  const submitTyped = () => {
    const item = items[position];
    const input = host.querySelector('[data-vq-input]');
    if (!item || answer || !input) return;
    const check = checkTyped(item, input.value, { readings });
    const status = host.querySelector('[data-vq-status]');
    if (check.status === 'empty') {
      status.textContent = 'Gõ từ trước đã, hoặc chọn “Không nhớ”.';
      input.focus();
      return;
    }
    if (check.status === 'kanji') {
      status.textContent = `Sách viết từ này bằng kana. Gõ lại bằng kana (không chuyển sang chữ Hán) hoặc romaji.`;
      input.select();
      return;
    }
    const correct = check.status === 'correct';
    record(item, correct, input.value.trim());
    settle(item, { correct, check, typed: input.value.trim() });
  };
  const next = () => {
    stopSpeech();
    if (position >= items.length - 1) {
      onFinish(answers.slice());
      return;
    }
    position += 1;
    answer = null;
    guessed = false;
    live.textContent = '';
    paint({ play: true });
  };
  const onClick = (event) => {
    if (event.target.closest('[data-vq-exit]')) {
      onExit?.();
      return;
    }
    if (event.target.closest('[data-vq-play]')) {
      play();
      return;
    }
    const option = event.target.closest('[data-vq-option]');
    if (option && !answer) {
      choose(Number(option.dataset.vqOption));
      return;
    }
    if (event.target.closest('[data-vq-giveup]') && !answer) {
      const item = items[position];
      record(item, false, 'Không nhớ');
      settle(item, { correct: false, gaveUp: true });
      return;
    }
    const guessBtn = event.target.closest('[data-vq-guess]');
    if (guessBtn && !answer) {
      guessed = flipGuess(guessBtn);
      return;
    }
    if (event.target.closest('[data-vq-next]') && answer) next();
  };
  const onSubmit = (event) => {
    if (!event.target.closest('[data-vq-form]')) return;
    event.preventDefault();
    // Safari reports the Enter that ends an IME composition after compositionend.
    if (composing || Date.now() - composedAt < 60) return;
    submitTyped();
  };
  const onInput = (event) => {
    if (!event.target.matches('[data-vq-input]')) return;
    const preview = host.querySelector('[data-vq-preview]');
    if (preview) {
      const kana = kanaPreview(event.target.value);
      preview.textContent = kana ? `Sẽ chấm: ${kana}` : '';
    }
    const status = host.querySelector('[data-vq-status]');
    if (status?.textContent) status.textContent = '';
  };
  const onKeydown = (event) => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
    if (!host.isConnected || document.querySelector('[role="dialog"][aria-modal="true"]:not([hidden])')) return;
    if (event.target.closest?.('input, textarea, select, [contenteditable="true"]')) return;
    const item = items[position];
    if (!item) return;
    if (!answer && item.options && /^[1-4]$/.test(event.key)) {
      event.preventDefault();
      choose(Number(event.key) - 1);
      return;
    }
    if ((event.key === 'r' || event.key === 'R') && item.mode === 'listen' && !event.repeat) {
      event.preventDefault();
      play();
      return;
    }
    if (event.key !== 'Enter' || event.repeat) return;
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
    focus: focusFirst,
    /* * Starts the round: focus, and the first word read aloud in the listening drill. */
    start() {
      focusFirst();
      if (autoplay && items[0]?.mode === 'listen') play();
    },
    destroy() {
      destroyed = true;
      stopSpeech();
      host.removeEventListener('click', onClick);
      host.removeEventListener('submit', onSubmit);
      host.removeEventListener('input', onInput);
      host.removeEventListener('compositionstart', onCompositionStart);
      host.removeEventListener('compositionend', onCompositionEnd);
      document.removeEventListener('keydown', onKeydown);
    },
  };
}
// --- the route ---
function resultMarkup(summary, mode) {
  const missed = summary.missed.map((item) => `<li>${wordMarkup(item.word, 'vq-missed__jp')}${wordSpeak(item.word)}
    <span class="vq-missed__meaning">${escapeHtml(meaningText(item.word))}</span>
    <span class="vq-missed__links"><a class="learn-link" href="#/vocab/${encodeURIComponent(mode)}/${encodeURIComponent(item.word.id)}">Luyện lại</a>
    <a class="learn-link" href="#/lesson/${encodeURIComponent(item.word.lessonId)}">Mở bài<span class="sr-only"> ${escapeHtml(lessonPlace(item.word.lessonId))}</span></a></span></li>`).join('');
  return `
    <p class="eyebrow">${escapeHtml(MODE_LABEL[mode] || '')} · kết quả</p>
    <h1 class="section-heading" data-route-heading>${summary.correct}/${summary.total} câu đúng</h1>
    <p>${summary.correct === summary.total ? 'Trọn vẹn cả vòng.' : 'Từ sai đã vào lịch ôn và Sổ lỗi sai; chúng sẽ quay lại sớm.'} Kết quả được ghi vào lịch ôn của từng từ.</p>
    ${missed ? `<section class="vq-missed" aria-labelledby="vq-missed-title"><h2 class="subheading" id="vq-missed-title">Từ cần xem lại</h2><ul>${missed}</ul></section>` : ''}
    <div class="review-result__actions">
      <button type="button" class="complete-modal-btn" data-vq-again>Làm vòng mới</button>
      <button type="button" class="study-btn" data-vq-hub>Đổi kiểu luyện</button>
      <button type="button" class="tts-btn back-btn" data-vq-review>Về Ôn tập</button>
    </div>`;
}
/* * Words the learner should look at again: their own mistakes first, newest first. */
function weakWords(index, reviews) {
  const byKey = reviewsByKey(reviews);
  return index.words.filter((word) => word.key && word.jp)
    .map((word) => ({ word, review: byKey.get(word.key) }))
    .filter(({ review }) => review && (review.lastResult === 'wrong' || Number(review.lapses) > 0))
    .sort((a, b) => Number(b.review.lastResult === 'wrong') - Number(a.review.lastResult === 'wrong')
      || (Date.parse(b.review.lastReviewedAt) || 0) - (Date.parse(a.review.lastReviewedAt) || 0))
    .slice(0, 6).map(({ word }) => word);
}
function modesMarkup(target, voice) {
  return VOCAB_MODES.filter((mode) => mode !== 'listen' || voice === 'yes').map((mode) => `<li><a class="vq-mode" href="#/vocab/${mode}${target}" data-vq-mode-start="${mode}">
      <span class="vq-mode__glyph" lang="ja" aria-hidden="true">${MODE_INFO[mode].glyph}</span>
      <span class="vq-mode__text"><small class="vq-mode__jlpt" lang="ja">${MODE_JLPT[mode]}</small><strong>${escapeHtml(MODE_LABEL[mode])}</strong><small>${escapeHtml(MODE_INFO[mode].text)}</small></span>
    </a></li>`).join('');
}
function voiceNote(voice) {
  if (voice === 'yes') return '<p class="vq-voice" data-vq-voice="yes">Nút 🔊 đọc từ và câu ví dụ bằng <strong>giọng đọc máy của thiết bị</strong> (không phải CD của sách), theo tốc độ nghe bạn chọn.</p>';
  if (voice === 'no') return '<p class="vq-voice" data-vq-voice="no">Thiết bị này chưa có giọng đọc tiếng Nhật nên kiểu <strong>Nghe → chọn nghĩa</strong> và nút 🔊 tạm ẩn. Cách thêm giọng đọc có trong Cài đặt.</p>';
  return '<p class="vq-voice" data-vq-voice="pending">Đang kiểm tra giọng đọc tiếng Nhật của thiết bị…</p>';
}
function hubMarkup({ index, reviews, focusWord, lesson, voice }) {
  const due = dueVocabReviews(reviews).length;
  const weak = weakWords(index, reviews);
  const target = focusWord ? `/${encodeURIComponent(focusWord.id)}` : lesson ? `/${encodeURIComponent(lesson)}` : '';
  const count = index.words.filter((word) => word.jp && word.key).length;
  return `
    <header class="review-session__head">
      <button type="button" class="tts-btn back-btn" data-vq-review>← Ôn tập</button>
      <span></span>
    </header>
    <p class="eyebrow"><span lang="ja">語彙</span> · Luyện từ vựng</p>
    <h1 class="section-heading" data-route-heading>Luyện từ vựng</h1>
    <p class="vq-lead">Mỗi vòng ${VOCAB_ROUND_SIZE} câu, làm từ ${count} từ trong các bài Từ vựng của sách: nghe, gõ lại, chọn nghĩa, chọn cách đọc và điền từ vào câu luyện tập của sách. Từ đến hạn ôn và từ bạn hay sai được hỏi trước; mỗi câu trả lời được ghi vào lịch ôn.</p>
    <p class="vq-due" data-vq-due>${due ? `<strong>${due}</strong> từ vựng đến hạn ôn hôm nay.` : 'Hôm nay không có từ vựng nào đến hạn — luyện thêm để nhớ lâu hơn.'}</p>
    ${focusWord ? `<p class="vq-focus">Vòng tới ưu tiên từ ${wordMarkup(focusWord, 'vq-focus__jp')} và các từ cùng bài.</p>` : ''}
    ${lesson ? `<p class="vq-focus">Vòng tới ưu tiên các từ của bài từ vựng ${escapeHtml(lessonPlace(lesson))}.</p>` : ''}
    <div data-vq-voice-slot>${voiceNote(voice)}</div>
    <ul class="vq-modes" data-vq-modes>${modesMarkup(target, voice)}</ul>
    ${weak.length ? `<section class="vq-weak" aria-labelledby="vq-weak-title">
      <h2 class="subheading" id="vq-weak-title">Từ bạn hay sai</h2>
      <ul class="vq-weak__list">${weak.map((word) => `<li class="vq-weak__item">${wordMarkup(word, 'vq-weak__jp')}${wordSpeak(word)}<span class="vq-weak__meaning">${escapeHtml(meaningText(word))}</span>
        <a class="learn-link" href="#/vocab/type/${encodeURIComponent(word.id)}">Luyện<span class="sr-only"> từ ${escapeHtml(word.jp)}</span></a></li>`).join('')}</ul>
    </section>` : ''}`;
}
/* * The #/vocab route. `mode` is '' (the hub) or one of VOCAB_MODES; `param` a lesson or a word id. */
export function renderVocabDrills(root, mode = '', param = '') {
  let disposed = false;
  let runner = null;
  let unsubscribe = null;
  let focusParam = String(param || '');
  try { focusParam = decodeURIComponent(focusParam); } catch { /* keep it as typed */ }
  const activeMode = VOCAB_MODES.includes(mode) ? mode : '';
  root.innerHTML = `<section class="review-session vocab-drills" data-vq-page><p class="eyebrow"><span lang="ja">語彙</span> · Luyện từ vựng</p>
    <h1 class="section-heading" data-route-heading>Luyện từ vựng</h1><p class="vq-muted" role="status">Đang tải dữ liệu từ vựng…</p></section>`;
  const page = () => root.querySelector('[data-vq-page]');
  const focusHeading = () => {
    const heading = root.querySelector('[data-route-heading]');
    heading?.setAttribute('tabindex', '-1');
    heading?.focus({ preventScroll: true });
  };
  const start = async () => {
    const { index } = await loadVocabIndex();
    if (disposed) return;
    if (!index.words.length) {
      page().innerHTML = `<p class="eyebrow"><span lang="ja">語彙</span> · Luyện từ vựng</p><h1 class="section-heading" data-route-heading>Luyện từ vựng</h1>
        <p role="status">Chưa tải được dữ liệu từ vựng (có thể do mất mạng). Mở lại khi có kết nối; sau lần đầu, phần này dùng được cả khi ngoại tuyến.</p>
        <button type="button" class="study-btn" data-vq-review>Về Ôn tập</button>`;
      return;
    }
    const focusWord = index.byId.get(focusParam) || null;
    const lesson = !focusWord && /^v\d+d\d+$/.test(focusParam) && index.lessons.includes(focusParam) ? focusParam : '';
    const reviews = learningState.getReviews();
    const speech = getSpeech();
    if (!activeMode) {
      page().innerHTML = hubMarkup({ index, reviews, focusWord, lesson, voice: speech.status === 'unknown' ? 'pending' : speech.status });
      // The device lists its voices a moment later: the listening drill appears when it can.
      unsubscribe = speech.onChange((status) => {
        if (disposed || runner) return;
        const target = focusWord ? `/${encodeURIComponent(focusWord.id)}` : lesson ? `/${encodeURIComponent(lesson)}` : '';
        const slot = root.querySelector('[data-vq-voice-slot]');
        const modes = root.querySelector('[data-vq-modes]');
        if (slot) slot.innerHTML = voiceNote(status === 'unknown' ? 'pending' : status);
        if (modes) modes.innerHTML = modesMarkup(target, status);
      });
      if (speech.status === 'unknown') void voiceKnown();
      return;
    }
    const voice = activeMode === 'listen' ? (await voiceKnown()) === 'yes' : speech.status === 'yes';
    if (disposed) return;
    if (activeMode === 'listen' && !voice) {
      page().innerHTML = `<p class="eyebrow">${escapeHtml(MODE_LABEL.listen)}</p><h1 class="section-heading" data-route-heading>Thiết bị chưa đọc được tiếng Nhật</h1>
        <p>Kiểu luyện này cần giọng đọc tiếng Nhật của thiết bị (giọng máy, không phải CD của sách). Cách thêm giọng đọc có trong Cài đặt. Trong lúc đó, bạn có thể luyện các kiểu khác.</p>
        <div class="review-result__actions"><a class="complete-modal-btn" href="#/vocab/type${focusParam ? `/${encodeURIComponent(focusParam)}` : ''}">Luyện Nghĩa → gõ từ</a>
        <button type="button" class="study-btn" data-vq-hub>Về Luyện từ vựng</button></div>`;
      return;
    }
    const pool = pickPool(index, { reviews, progress: getProgressMap(), focus: focusWord?.id || '', lesson, mode: activeMode, voice });
    const items = buildRound(index, { mode: activeMode, pool, seed: Date.now(), voice });
    if (!items.length) {
      page().innerHTML = `<p class="eyebrow">${escapeHtml(MODE_LABEL[activeMode])}</p><h1 class="section-heading" data-route-heading>Chưa có câu để luyện</h1>
        <p>${focusWord ? 'Từ này chưa dùng được cho kiểu luyện này.' : 'Chưa có từ dùng được cho kiểu luyện này.'} Thử kiểu luyện khác nhé.</p><button type="button" class="study-btn" data-vq-hub>Về Luyện từ vựng</button>`;
      return;
    }
    const heading = `<h1 class="section-heading sr-only" data-route-heading>${escapeHtml(MODE_LABEL[activeMode])}${focusWord ? ` · ${escapeHtml(focusWord.jp)}` : ''}${lesson ? ` · ${escapeHtml(lessonPlace(lesson))}` : ''}</h1>`;
    runner = createRunner(page(), {
      items, heading, voice, autoplay: activeMode === 'listen',
      onExit: () => navigate('#/vocab'),
      onFinish: (answers) => {
        runner?.destroy();
        runner = null;
        page().innerHTML = resultMarkup(summarizeRound(answers), activeMode);
        focusHeading();
      },
    });
    // After the router has focused the page heading, the first answer control takes focus.
    requestAnimationFrame(() => requestAnimationFrame(() => { if (!disposed) runner?.start(); }));
  };
  const onClick = (event) => {
    if (runner) return undefined;
    const target = event.target;
    // The same address again: the router renders it afresh, with a new round.
    if (target.closest('[data-vq-again]')) return navigate(location.hash);
    if (target.closest('[data-vq-hub]')) return navigate('#/vocab');
    if (target.closest('[data-vq-review]')) return navigate('#/review');
    return undefined;
  };
  root.addEventListener('click', onClick);
  void start();
  return {
    preserveScroll: false,
    cleanup() {
      disposed = true;
      unsubscribe?.();
      runner?.destroy();
      stopSpeech();
      root.removeEventListener('click', onClick);
    },
  };
}

/** The daily session's "Từ vựng" step. Returns { destroy }. */
export function mountVocabStep(host, step, { onAnswer = () => {}, onDone = () => {}, since = '' } = {}) {
  let disposed = false;
  let runner = null;
  host.innerHTML = '<p class="vq-muted" role="status">Đang tải dữ liệu từ vựng…</p>';
  void (async () => {
    const [{ index }] = await Promise.all([loadVocabIndex(), voiceKnown()]);
    if (disposed) return;
    const reviews = learningState.getReviews();
    const answeredSince = Date.parse(since);
    const answered = new Set(Number.isFinite(answeredSince)
      ? reviews.filter((review) => Date.parse(review.lastReviewedAt) >= answeredSince).map((review) => review.key) : []);
    const keys = Array.isArray(step?.keys) ? step.keys : [];
    const pool = keys.filter((key) => !answered.has(key)).map((key) => index.byKey.get(key)).filter(Boolean);
    if (!pool.length && keys.some((key) => answered.has(key))) {
      host.innerHTML = '<p class="vq-step-done" role="status">Bạn đã trả lời các từ của bước này. Sang bước tiếp nhé.</p>';
      onDone();
      return;
    }
    const items = buildRound(index, { mode: 'mixed', pool, size: pool.length, seed: keys.join('|'), voice: getSpeech().status === 'yes' });
    if (!items.length) {
      host.innerHTML = '<p class="vq-muted" role="status">Chưa tải được các từ của bước này (có thể do mất mạng). Bạn có thể sang bước tiếp.</p>';
      onDone();
      return;
    }
    runner = createRunner(host, {
      items, idPrefix: 'vq-step', voice: getSpeech().status === 'yes',
      onAnswer: (item, answer) => onAnswer(answer.correct, item),
      onFinish: (answers) => {
        runner?.destroy();
        runner = null;
        const summary = summarizeRound(answers);
        host.innerHTML = `<p class="vq-step-done" role="status"><strong>${summary.correct}/${summary.total}</strong> câu từ vựng đúng. Câu sai sẽ quay lại trong lịch ôn.</p>`;
        onDone(summary);
      },
    });
    runner.start();
  })();
  return {
    destroy() {
      disposed = true;
      runner?.destroy();
    },
  };
}
