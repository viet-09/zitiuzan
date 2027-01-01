// js/kanji-detail.js — "Chi tiết chữ": one sheet for any kanji of the book. Its on and kun
// readings, âm Hán Việt, gloss and stroke order; the learner's own state (how well the
// recall card holds, when it is due, recent mistakes); the kanji it is easily confused
// with; every word of the book that uses it, each one tap from its lesson; and the
// lessons it appears in. Opened from the quick search, a kanji card in a lesson, the
// mistake notebook and the kanji drills. Reads only: nothing here writes a record.

import { findLesson } from './store.js';
import { activateModalDialog } from './modal-dialog.js';
import { navigate } from './router.js';
import { learningState } from './learning-state.js';
import { formatHanViet } from './kanji-hanviet.js';
import { formatKanjiReading, splitKanjiReadings } from './kanji-readings.js';
import { CONFUSION_REASON, kanjiLearnerState } from './kanji-study.js';
import { loadConfusables, loadKanjiIndex } from './kanji-data.js';
import { loadStrokes } from './kanji-strokes.js';
import { speakButton } from './speech.js';
import { installTutorLinks, tutorLinkMarkup } from './tutor-context.js';
import { escapeHtml } from './html.js';

// v58: outside a lesson the sheet offers the tutor itself, which opens over it.
installTutorLinks();

const WORDS_SHOWN = 8;
const CATEGORY = Object.freeze({ kanji: 'Hán tự', vocabulary: 'Từ vựng', grammar: 'Ngữ pháp', reading: 'Đọc hiểu', listening: 'Nghe hiểu' });

const VOCABULARY_NOTE = Object.freeze({
  pending: 'Đang tìm thêm trong sách Từ vựng…',
  failed: 'Chưa tải được sách Từ vựng (có thể do mất mạng), nên danh sách có thể thiếu.',
});

let open = null;


function lessonPlace(lessonId, { category = true } = {}) {
  const found = findLesson(lessonId);
  if (!found) return lessonId;
  const unit = found.category?.id === 'listening' ? 'Chương' : 'Tuần';
  return `${category ? `${CATEGORY[found.category?.id] || ''} · ` : ''}${unit} ${found.week?.week ?? ''} · Ngày ${found.lesson?.day ?? ''}`;
}

const dateLabel = (iso) => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '' : `${date.getDate()}/${date.getMonth() + 1}`;
};

/** "12 ngày", "1,5 ngày", "6 giờ" — how long the memory holds, said plainly. */
export function stabilityLabel(days) {
  const value = Number(days);
  if (!Number.isFinite(value) || value <= 0) return '';
  if (value < 1) return `${Math.max(1, Math.round(value * 24))} giờ`;
  if (value < 10) return `${String(Math.round(value * 10) / 10).replace('.', ',')} ngày`;
  if (value < 60) return `${Math.round(value)} ngày`;
  return `${Math.round(value / 30)} tháng`;
}

function readingRow(label, value, className) {
  const readings = splitKanjiReadings(value).map(formatKanjiReading);
  if (!readings.length) return '';
  return `<div class="kd-fact ${className}"><dt>${label}</dt><dd lang="ja">${readings.map((reading) => `<span>${escapeHtml(reading)}</span>`).join('<span class="kanji-reading-dot" aria-hidden="true"></span>')}</dd></div>`;
}

function stateMarkup(entry, state) {
  if (!entry) return '';
  if (!state.practised) {
    return `<section class="kd-section kd-state" aria-labelledby="kd-state-title">
      <h3 class="kd-section__title" id="kd-state-title">Việc học của bạn</h3>
      <p class="kd-muted">Bạn chưa ôn chữ này. Đọc bài ${escapeHtml(lessonPlace(entry.lessonId, { category: false }))} rồi ôn Thẻ nhớ, hoặc luyện ngay bên dưới.</p>
    </section>`;
  }
  const card = state.card;
  const facts = [];
  if (card?.stability) facts.push(`<div class="kd-stat"><dt>Độ nhớ bền</dt><dd>${escapeHtml(stabilityLabel(card.stability))}</dd></div>`);
  if (card && card.recall !== null) facts.push(`<div class="kd-stat"><dt>Khả năng còn nhớ</dt><dd>${card.recall}%</dd></div>`);
  if (card) facts.push(`<div class="kd-stat"><dt>Ôn lại</dt><dd>${card.due ? 'Hôm nay' : escapeHtml(dateLabel(card.dueAt) || '—')}</dd></div>`);
  const wordsDue = state.words.filter((row) => row.state.due).length;
  facts.push(`<div class="kd-stat"><dt>Từ đã ôn</dt><dd>${state.words.length}</dd></div>`);
  if (wordsDue) facts.push(`<div class="kd-stat"><dt>Từ đến hạn</dt><dd>${wordsDue}</dd></div>`);
  const mistakes = state.mistakes.map(({ word, state: wordState }) => `
    <li><span lang="ja">${escapeHtml(word.jp)}</span> <span class="kd-muted" lang="ja">${escapeHtml(word.reading)}</span>
      ${wordState.selectedAnswer && wordState.lastResult === 'wrong' && !/^(Đã nhớ|Chưa nhớ|Dễ)$/.test(wordState.selectedAnswer)
    ? `<span class="kd-chosen">· lần gần nhất bạn trả lời <span lang="ja">${escapeHtml(wordState.selectedAnswer)}</span></span>` : ''}
      <span class="kd-muted">· quên ${wordState.lapses || 1} lần</span></li>`).join('');
  return `<section class="kd-section kd-state" aria-labelledby="kd-state-title">
    <h3 class="kd-section__title" id="kd-state-title">Việc học của bạn</h3>
    <dl class="kd-stats">${facts.join('')}</dl>
    ${card?.lapses ? `<p class="kd-muted">Thẻ chữ này đã quên ${card.lapses} lần.</p>` : ''}
    ${mistakes ? `<p class="kd-subtitle">Lỗi gần đây</p><ul class="kd-mistakes">${mistakes}</ul>` : ''}
    ${state.confused.length ? `<p class="kd-muted">Bạn từng nhầm với <span lang="ja">${state.confused.map(escapeHtml).join('、')}</span>.</p>` : ''}
  </section>`;
}

function confusablesMarkup(entry, pairs, index) {
  if (!entry) return '';
  const list = (pairs || []).slice(0, 5);
  if (!list.length) return '';
  return `<section class="kd-section" aria-labelledby="kd-confuse-title">
    <div class="kd-section__head"><h3 class="kd-section__title" id="kd-confuse-title">Dễ nhầm với</h3>
      <button type="button" class="learn-link" data-kd-drill="confusable">Luyện chữ dễ nhầm <span aria-hidden="true">→</span></button></div>
    <ul class="kd-confusables">
      ${list.map((pair) => {
        const other = index.kanji.get(pair.char);
        const hv = formatHanViet(other?.hanviet);
        const reasons = pair.reasons.map((reason) => CONFUSION_REASON[reason]).join(', ');
        return `<li><button type="button" class="kd-confusable" data-kd-open="${escapeHtml(pair.char)}" aria-label="Xem chữ ${escapeHtml(pair.char)}${hv ? ` (${escapeHtml(hv)})` : ''}: ${escapeHtml(reasons)}">
          <span class="kd-confusable__char" lang="ja">${escapeHtml(pair.char)}</span>
          <span class="kd-confusable__text">${hv ? `<strong>${escapeHtml(hv)}</strong>` : ''}<small>${escapeHtml(reasons)}</small></span>
        </button></li>`;
      }).join('')}
    </ul>
  </section>`;
}

function wordsMarkup(entry, char, { expanded, vocabularyStatus }) {
  if (!entry) return '';
  const words = entry.words;
  const shown = expanded ? words : words.slice(0, WORDS_SHOWN);
  const pending = VOCABULARY_NOTE[vocabularyStatus] ? `<p class="kd-muted" data-kd-vocab-status>${VOCABULARY_NOTE[vocabularyStatus]}</p>` : '';
  return `<section class="kd-section" aria-labelledby="kd-words-title">
    <h3 class="kd-section__title" id="kd-words-title">Từ trong sách có chữ <span lang="ja">${escapeHtml(char)}</span> <span class="kd-count">${words.length}</span></h3>
    ${words.length ? `<ul class="kd-words">
      ${shown.map((word, position) => `<li class="kd-word">
        <span class="kd-word__jp" lang="ja">${escapeHtml(word.jp)}</span>
        <span class="kd-word__reading" lang="ja">${escapeHtml(word.reading)}</span>
        ${speakButton(word.jp, { say: word.reading, label: word.jp, className: 'kd-word__speak' })}
        ${word.meaning || word.meaningEn ? `<span class="kd-word__meaning"${word.meaning ? '' : ' lang="en"'}>${escapeHtml(word.meaning || word.meaningEn)}</span>` : ''}
        <button type="button" class="learn-link kd-word__lesson" data-kd-word="${position}">${escapeHtml(lessonPlace(word.lessonId))}<span class="sr-only">: mở bài ở từ ${escapeHtml(word.jp)}</span></button>
      </li>`).join('')}
    </ul>` : '<p class="kd-muted">Sách không có từ nào khác dùng chữ này.</p>'}
    ${!expanded && words.length > WORDS_SHOWN ? `<button type="button" class="study-btn kd-more" data-kd-more>Xem cả ${words.length} từ</button>` : ''}
    ${pending}
  </section>`;
}

function lessonsMarkup(entry) {
  if (!entry?.lessons.length) return '';
  return `<section class="kd-section" aria-labelledby="kd-lessons-title">
    <h3 class="kd-section__title" id="kd-lessons-title">Có trong ${entry.lessons.length} bài</h3>
    <ul class="kd-lessons">${entry.lessons.map((lessonId) => `<li><button type="button" class="learn-chip" data-kd-lesson="${escapeHtml(lessonId)}">${escapeHtml(lessonPlace(lessonId))}${lessonId === entry.lessonId ? ' · bài của chữ' : ''}</button></li>`).join('')}</ul>
  </section>`;
}

function bodyMarkup(char, { entry, index, state, pairs, expanded, vocabularyStatus, canExplain, back }) {
  const hv = formatHanViet(entry?.hanviet);
  const facts = entry ? `
    <dl class="kd-facts">
      ${hv ? `<div class="kd-fact kd-fact--hv"><dt>Hán Việt</dt><dd>${escapeHtml(hv)}</dd></div>` : ''}
      ${readingRow('音 On', entry.on, 'kd-fact--on')}
      ${readingRow('訓 Kun', entry.kun, 'kd-fact--kun')}
      ${entry.strokes ? `<div class="kd-fact"><dt>Số nét</dt><dd>${entry.strokes}</dd></div>` : ''}
    </dl>
    ${entry.meaning ? `<p class="kd-meaning">${escapeHtml(entry.meaning)}</p>` : ''}
    ${entry.note ? `<p class="kd-note">${escapeHtml(entry.note)}</p>` : ''}` : `<p class="kd-muted">Chữ này không có bài riêng trong sách. Các từ dùng nó vẫn được liệt kê bên dưới nếu có.</p>`;
  return `
    ${back ? `<button type="button" class="learn-link kd-back" data-kd-back>← Quay lại chữ <span lang="ja">${escapeHtml(back)}</span></button>` : ''}
    <div class="kd-hero">
      <figure class="kd-glyph" data-kd-glyph>
        <span class="kd-glyph__font" lang="ja" aria-hidden="true">${escapeHtml(char)}</span>
        <figcaption class="sr-only">Chữ ${escapeHtml(char)}</figcaption>
      </figure>
      <div class="kd-hero__text">${facts}</div>
    </div>
    <div class="kd-actions">
      ${entry ? `<button type="button" class="complete-modal-btn" data-kd-lesson="${escapeHtml(entry.lessonId)}" data-kd-own>Mở bài ${escapeHtml(lessonPlace(entry.lessonId, { category: false }))}</button>` : ''}
      <button type="button" class="study-btn" data-kd-write>✎ Luyện viết</button>
      <button type="button" class="study-btn" data-kd-animate hidden>Xem thứ tự nét</button>
      ${entry ? '<button type="button" class="study-btn" data-kd-drill="reading">Luyện đọc từ</button>' : ''}
      ${canExplain ? '<button type="button" class="study-btn" data-kd-explain>Hỏi AI về chữ này</button>' : tutorLinkMarkup({
        focus: {
          key: `kanji:${char}`, kind: 'kanji', prompt: `Chữ ${char}${entry ? ` (On: ${entry.on || '—'}; Kun: ${entry.kun || '—'})` : ''}`,
          gloss: [hv && `Hán Việt ${hv}`, entry?.meaning].filter(Boolean).join(': '), source: 'book', lessonId: entry?.lessonId, label: `Chữ ${char}`,
        },
        lessonId: entry?.lessonId || '', origin: 'kanji',
      }, 'Hỏi gia sư về chữ này', 'study-btn')}
    </div>
    ${stateMarkup(entry, state)}
    ${confusablesMarkup(entry, pairs, index)}
    ${wordsMarkup(entry || { words: [] }, char, { expanded, vocabularyStatus })}
    ${lessonsMarkup(entry)}
    <p class="kd-credit" data-kd-credit>Nét chữ và độ giống hình: KanjiVG, © Ulrich Apel, CC BY-SA 3.0. Cách đọc, nghĩa và từ: sách 日本語総まとめ N2.</p>`;
}

/** The kanji's strokes as an SVG, each stroke numbered at its start, ready to animate. */
function strokeSvg(paths, viewBox) {
  const numbers = paths.map((d, position) => {
    const match = /^[Mm]\s*(-?[\d.]+)[ ,]+(-?[\d.]+)/.exec(d);
    if (!match) return '';
    const x = Math.max(4, Math.min(viewBox - 4, Number(match[1]) - 4));
    const y = Math.max(8, Math.min(viewBox - 2, Number(match[2]) - 2));
    return `<text x="${x}" y="${y}" class="kd-stroke-number">${position + 1}</text>`;
  }).join('');
  return `<svg class="kd-strokes" viewBox="0 0 ${viewBox} ${viewBox}" role="img" aria-label="Thứ tự ${paths.length} nét">
    ${paths.map((d, position) => `<path d="${escapeHtml(d)}" data-stroke="${position}"/>`).join('')}
    <g aria-hidden="true">${numbers}</g>
  </svg>`;
}

/**
 * Opens the sheet for one kanji (or moves an open sheet to it).
 * `onExplain` (optional) adds "Hỏi AI về chữ này"; the lesson page passes its explainer.
 */
export function openKanjiDetail({ char = '', trigger = null, onExplain = null } = {}) {
  const kanji = [...String(char || '').trim()].find((ch) => /\p{Script=Han}/u.test(ch));
  if (!kanji || typeof document === 'undefined') return null;
  if (open) {
    open.show(kanji, { push: true });
    return open;
  }
  const titleId = `kd-title-${Date.now()}`;
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay active kanji-detail-overlay';
  overlay.innerHTML = `
    <section class="modal-card kanji-detail" role="dialog" aria-modal="true" aria-labelledby="${titleId}">
      <header class="modal-header">
        <div>
          <p class="profile-modal__eyebrow" data-kd-eyebrow>HÁN TỰ</p>
          <h2 id="${titleId}" data-kd-title>Chữ <span lang="ja"></span></h2>
        </div>
        <button type="button" class="modal-close" data-kd-close aria-label="Đóng chi tiết chữ">×</button>
      </header>
      <div class="modal-body kanji-detail__body" data-kd-body tabindex="-1"></div>
    </section>`;
  document.body.append(overlay);
  const body = overlay.querySelector('[data-kd-body]');
  const title = overlay.querySelector('[data-kd-title]');
  const eyebrow = overlay.querySelector('[data-kd-eyebrow]');
  let closed = false;
  let current = '';
  let expanded = false;
  let vocabularyStatus = 'pending';
  let index = null;
  let pairs = new Map();
  let token = 0;
  let animation = 0;
  const history = [];

  const close = ({ restoreFocus = true } = {}) => {
    if (closed) return;
    closed = true;
    window.removeEventListener('hashchange', leave);
    cancelAnimationFrame(animation);
    dialog.release({ restoreFocus });
    overlay.remove();
    if (open?.overlay === overlay) open = null;
  };
  // The sheet belongs to the page it opened over: leaving that page (Back too) closes it.
  const leave = () => close({ restoreFocus: false });
  window.addEventListener('hashchange', leave);
  const dialog = activateModalDialog(overlay, { trigger, initialFocus: overlay.querySelector('[data-kd-close]'), onEscape: () => close() });

  const paintStrokes = async (char, mine) => {
    const data = await loadStrokes();
    if (closed || mine !== token) return;
    const paths = data?.strokes?.[char];
    const glyph = body.querySelector('[data-kd-glyph]');
    if (!glyph || !Array.isArray(paths) || !paths.length) return;
    glyph.insertAdjacentHTML('afterbegin', strokeSvg(paths, Number(data.viewBox) || 109));
    glyph.classList.add('has-strokes');
    body.querySelector('[data-kd-animate]')?.removeAttribute('hidden');
    body.querySelector('[data-kd-credit]')?.removeAttribute('hidden');
  };

  const animateStrokes = () => {
    const svg = body.querySelector('.kd-strokes');
    if (!svg) return;
    cancelAnimationFrame(animation);
    const paths = [...svg.querySelectorAll('path')];
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      // No motion: the numbered strokes already show the order.
      svg.classList.add('is-numbered');
      return;
    }
    svg.classList.add('is-animating');
    const lengths = paths.map((path) => {
      const length = path.getTotalLength?.() || 100;
      path.style.strokeDasharray = `${length}`;
      path.style.strokeDashoffset = `${length}`;
      return length;
    });
    const perStroke = 420;
    const started = performance.now();
    const frame = (now) => {
      const elapsed = now - started;
      paths.forEach((path, position) => {
        const progress = Math.min(1, Math.max(0, (elapsed - position * perStroke) / perStroke));
        path.style.strokeDashoffset = `${lengths[position] * (1 - progress)}`;
      });
      if (elapsed < paths.length * perStroke && !closed) animation = requestAnimationFrame(frame);
      else {
        svg.classList.remove('is-animating');
        paths.forEach((path) => { path.style.strokeDasharray = ''; path.style.strokeDashoffset = ''; });
      }
    };
    animation = requestAnimationFrame(frame);
  };

  const paint = ({ focus = false } = {}) => {
    const entry = index?.kanji.get(current) || null;
    const reviews = learningState.getReviews();
    const state = index ? kanjiLearnerState(current, index, reviews) : { practised: false, words: [], mistakes: [], confused: [] };
    const hv = formatHanViet(entry?.hanviet);
    title.innerHTML = `Chữ <span lang="ja">${escapeHtml(current)}</span>${hv ? ` · ${escapeHtml(hv)}` : ''}`;
    eyebrow.textContent = entry ? `HÁN TỰ · ${lessonPlace(entry.lessonId, { category: false }).toUpperCase()}` : 'HÁN TỰ';
    if (!index) {
      body.innerHTML = `<div class="kd-hero"><figure class="kd-glyph"><span class="kd-glyph__font" lang="ja" aria-hidden="true">${escapeHtml(current)}</span></figure>
        <p class="kd-muted" role="status">Đang tải dữ liệu Hán tự…</p></div>`;
      return;
    }
    // Words outside the entry (a kanji the book never teaches) still come from the index.
    const fallback = entry ? null : { words: index.words.filter((word) => word.jp.includes(current)), lessons: [] };
    body.innerHTML = bodyMarkup(current, {
      entry, index, state, pairs: pairs.get(current), expanded, vocabularyStatus,
      canExplain: typeof onExplain === 'function' && history.length === 0,
      back: history.at(-1) || '',
    });
    if (fallback) {
      const wordsSection = body.querySelector('#kd-words-title')?.closest('.kd-section');
      if (wordsSection) wordsSection.outerHTML = wordsMarkup(fallback, current, { expanded, vocabularyStatus });
    }
    const mine = ++token;
    void paintStrokes(current, mine);
    if (focus) body.focus({ preventScroll: true });
  };

  const load = async () => {
    const first = await loadKanjiIndex();
    if (closed) return;
    index = first.index;
    pairs = await loadConfusables(index, learningState.getReviews());
    if (closed) return;
    if (first.kanji !== 'loaded' && !index.kanji.size) {
      body.innerHTML = '<p class="kd-muted" role="status">Không tải được dữ liệu Hán tự. Kiểm tra kết nối rồi mở lại.</p>';
      return;
    }
    paint();
    // The vocabulary book adds the words that use the kanji outside the kanji lessons.
    const full = await loadKanjiIndex({ vocabulary: true });
    if (closed) return;
    vocabularyStatus = full.vocabulary === 'loaded' ? 'loaded' : 'failed';
    const before = index.kanji.get(current)?.words.length ?? -1;
    if (full.index !== index) {
      index = full.index;
      pairs = await loadConfusables(index, learningState.getReviews());
      if (closed) return;
    }
    // Nothing new for this kanji: only the "still looking" note goes, nothing moves.
    if ((index.kanji.get(current)?.words.length ?? -1) === before && index.kanji.has(current)) {
      const note = body.querySelector('[data-kd-vocab-status]');
      if (vocabularyStatus === 'loaded') note?.remove();
      else if (note) note.textContent = VOCABULARY_NOTE.failed;
      return;
    }
    repaintKeepingFocus();
  };

  /** Repaints without dropping keyboard focus to the page: the same control gets it back. */
  const repaintKeepingFocus = () => {
    const active = document.activeElement;
    const attribute = active && body.contains(active)
      ? [...active.attributes].find((attr) => attr.name.startsWith('data-kd-')) : null;
    const selector = attribute ? `[${attribute.name}${attribute.value ? `="${CSS.escape(attribute.value)}"` : ''}]` : '';
    const scroll = body.scrollTop;
    paint();
    body.scrollTop = scroll;
    if (selector) (body.querySelector(selector) || body).focus({ preventScroll: true });
    else if (active && body.contains(active)) body.focus({ preventScroll: true });
  };

  const show = (char, { push = false } = {}) => {
    if (push && current && char !== current) history.push(current);
    current = char;
    expanded = false;
    paint({ focus: push });
  };

  const goLesson = (lessonId, target = null) => {
    close({ restoreFocus: false });
    if (target) void import('./quick-search.js').then((module) => module.openItem({ lessonId, target }));
    else navigate(`#/lesson/${encodeURIComponent(lessonId)}`);
  };

  overlay.addEventListener('click', (event) => {
    if (event.target === overlay || event.target.closest('[data-kd-close]')) return close();
    const entry = index?.kanji.get(current);
    const other = event.target.closest('[data-kd-open]');
    if (other) return show(other.dataset.kdOpen, { push: true });
    if (event.target.closest('[data-kd-back]')) {
      current = history.pop() || current;
      expanded = false;
      return paint({ focus: true });
    }
    if (event.target.closest('[data-kd-more]')) {
      expanded = true;
      paint();
      body.querySelector(`[data-kd-word="${WORDS_SHOWN}"]`)?.focus();
      return undefined;
    }
    const wordButton = event.target.closest('[data-kd-word]');
    if (wordButton) {
      const list = entry ? entry.words : (index?.words || []).filter((word) => word.jp.includes(current));
      const word = list[Number(wordButton.dataset.kdWord)];
      if (word) goLesson(word.lessonId, word.target);
      return undefined;
    }
    const lessonButton = event.target.closest('[data-kd-lesson]');
    if (lessonButton) {
      const own = lessonButton.hasAttribute('data-kd-own') || lessonButton.dataset.kdLesson === entry?.lessonId;
      return goLesson(lessonButton.dataset.kdLesson, own && entry ? { kind: 'kanji', index: entry.index } : null);
    }
    if (event.target.closest('[data-kd-write]')) {
      const char = current;
      close({ restoreFocus: false });
      void import('./kanji-writing.js?v=107').then((module) => module.openKanjiWritingPad({ character: char, trigger }));
      return undefined;
    }
    if (event.target.closest('[data-kd-animate]')) return animateStrokes();
    const drill = event.target.closest('[data-kd-drill]');
    if (drill) {
      close({ restoreFocus: false });
      navigate(`#/kanji/${drill.dataset.kdDrill}/${encodeURIComponent(current)}`);
      return undefined;
    }
    if (event.target.closest('[data-kd-explain]')) {
      close({ restoreFocus: false });
      onExplain?.();
    }
    return undefined;
  });

  open = { overlay, close, show };
  current = kanji;
  paint();
  void load();
  return open;
}
