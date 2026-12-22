// js/listening-practice.js — the deeper listening practice under each lesson track (v53),
// opened from three buttons below the practice bar of js/listening-tools.js:
//   · Nghe chép (dictation): one line at a time, the learner listens (with the loop and
//     speed tools, or "Lặp quanh câu này" from the line's estimated place) and types what
//     they hear; js/jp-compare.js scores it against the transcript, kana/kanji-aware, and
//     marks what was misheard, left out or added. Records stay per account on this device
//     (js/dictation.js). A line can be revealed first, but then the attempt is not counted.
//   · Lời thoại: the transcript, all at once or line by line, every word tappable for its
//     reading and a look-up (js/transcript-tools.js), each line with "Nghe khó" → Sổ lỗi sai.
//   · Nhại theo (shadowing): record and compare, on this device only (js/shadowing.js, loaded
//     when first opened).
// It also runs the optional 3-minute "Nghe chép" step of the daily session.

import { HEARD_RIGHT, compareDictation, loadReadings, normalizeInput, scoreLabel } from './jp-compare.js';
import {
  DICTATION_CHANGED_EVENT, dictationStore, estimateBounds, findTrackBlock, loadTrackTimings, pickSessionLines, trackSummary, trackTiming,
} from './dictation.js';
import { notebookStore, NOTEBOOK_CHANGED_EVENT } from './mistake-notebook.js';
import { lineMarkup, markKeyFor, popoverMarkup } from './transcript-tools.js';
import { getBookContent, findLesson } from './store.js';
import { ensureLessonContent } from './book-content.js?v=78';
import { renderFurigana } from './furigana.js';
import { getCurrentRoute, ROUTE_CHANGED_EVENT } from './router.js';
import { renderAudioTrack } from './quiz-items.js';
import { hydrateLessonAudio } from './lesson-audio.js';
import { setLoop } from './listening-tools.js';
import { openQuickSearch } from './learning-features.js';
import { lessonAudioUrl } from './audio-source.js';
import { audioCacheStatus, cachedAudioObjectUrl, deleteCachedAudio, downloadAudio, formatAudioBytes } from './audio-cache.js';
import { escapeHtml } from './html.js';

const MODES = Object.freeze([
  ['dictation', '✎', 'Nghe chép'],
  ['transcript', '文', 'Lời thoại'],
  ['shadow', '声', 'Nhại theo'],
]);
const panels = new Set();
let uid = 0;
let globalsBound = false;

/** Brings `element` into view, clear of the sticky lesson bar and the phone's bottom bar (css/ux.css scroll margins). */
function reveal(element, block = 'nearest') {
  if (!element?.scrollIntoView) return;
  const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  element.scrollIntoView({ block, behavior: reduce ? 'auto' : 'smooth' });
}

/** notebookStore.listeningState() for a notebook already read: 'active', 'learned' or ''. */
const listeningStateIn = (notebook, key) => {
  const entry = notebook?.items?.[key];
  if (!entry) return '';
  return entry.c ? 'learned' : 'active';
};

function scoreTone(score) {
  if (score >= HEARD_RIGHT) return 'good';
  if (score >= 70) return 'near';
  return 'low';
}

// --- the diff ---

/** One checked dictation as marked-up text: misheard red, missed underlined, near amber, extras struck. */
export function diffMarkup(result) {
  const extra = (text) => (text ? `<del class="lp-extra" title="Bạn viết thừa">${escapeHtml(text)}</del>` : '');
  const charMarks = (chars) => chars.map((entry) => (entry.status === 'ok'
    ? escapeHtml(entry.ch)
    : `<mark class="lp-c is-${entry.status}"${entry.typed ? ` title="Bạn viết: ${escapeHtml(entry.typed)}"` : ''}>${escapeHtml(entry.ch)}</mark>`)).join('');
  const body = result.units.map((unit) => {
    if (unit.skip) return escapeHtml(unit.surface);
    const before = extra(unit.extraBefore);
    if (unit.status === 'ok') return before + (unit.ruby ? renderFurigana(`{${unit.surface}|${unit.reading}}`) : escapeHtml(unit.surface));
    if (unit.ruby) return `${before}<span class="lp-u is-${unit.status}"><ruby>${escapeHtml(unit.surface)}<rt>${charMarks(unit.chars)}</rt></ruby></span>`;
    const entry = unit.chars[0] || { status: unit.status, typed: '' };
    return `${before}<mark class="lp-c is-${entry.status}"${entry.typed ? ` title="Bạn viết: ${escapeHtml(entry.typed)}"` : ''}>${escapeHtml(unit.surface)}</mark>`;
  }).join('');
  return body + extra(result.extraAfter);
}

const ISSUE_TEXT = { missed: 'bỏ sót', wrong: 'nghe nhầm', near: 'gần đúng', extra: 'viết thừa' };

function issuesMarkup(issues) {
  if (!issues.length) return '';
  const shown = issues.slice(0, 6);
  return `<ul class="lp-issues" aria-label="Chỗ cần nghe lại">${shown.map((issue) => `
    <li class="is-${issue.kind}"><span class="lp-issues__kind">${ISSUE_TEXT[issue.kind] || 'nghe nhầm'}</span>
      ${issue.expected ? `<span lang="ja" class="lp-issues__want">${escapeHtml(issue.expected)}</span>` : ''}
      ${issue.typed ? `<span class="lp-issues__arrow">bạn viết</span> <span lang="ja" class="lp-issues__got">${escapeHtml(issue.typed)}</span>` : ''}</li>`).join('')}
    ${issues.length > shown.length ? `<li class="lp-issues__more">và ${issues.length - shown.length} chỗ khác</li>` : ''}</ul>`;
}

// --- dictation ---

/**
 * The dictation view for `lines` of one track. `audio` is the track's player. In a session
 * (`session: true`) the line picker is a simple counter and nothing else is offered.
 */
export function mountDictation(host, { audio, lessonId, track, lines, announce = () => {}, session = false }) {
  const id = `lp-d-${(uid += 1)}`;
  let index = 0;
  const drafts = {};
  const results = {};
  const revealed = {};
  const counted = {};

  const records = () => trackSummary(dictationStore.read(), lessonId, track, lines.length);
  const markKey = (line) => markKeyFor(lessonId, track, line);
  // One summary per paint: every line's label and dot reads it.
  let painting = null;
  const bestOf = (line) => (painting || records()).lines[line.id]?.[0];

  const optionLabel = (line, position) => {
    const best = bestOf(line);
    return `${position + 1}${line.speaker ? ` · ${line.speaker}` : ''}${best != null ? ` · ${best}%` : ''}`;
  };

  const resultMarkup = (line) => {
    const result = results[line.id];
    if (revealed[line.id] && !result) {
      return `<div class="lp-reveal"><p class="lp-reveal__label">Câu ${index + 1}</p><p class="lp-reveal__text" lang="ja">${renderFurigana(line.text)}</p>
        <p class="lp-note">Đã xem câu này: lần chép sau vẫn được chấm nhưng không tính vào kết quả.</p></div>`;
    }
    if (!result) return '';
    const best = bestOf(line);
    const state = notebookStore.listeningState(markKey(line));
    const note = state === 'active'
      ? '<p class="lp-note">Câu này đang trong Sổ lỗi sai: chép đúng từ 90% trở lên 3 lần liên tiếp để chuyển sang “Đã thuộc”.</p>'
      : '';
    return `
      <div class="lp-result__head">
        <strong class="lp-score lp-score--${scoreTone(result.score)}">${result.score}<small>%</small></strong>
        <p><span class="lp-result__label">${scoreLabel(result.score)}</span>
          <span class="lp-result__meta">${counted[line.id] ? (best != null ? `Tốt nhất ${best}%` : '') : 'Không tính (đã xem câu)'}</span></p>
      </div>
      <p class="lp-diff" lang="ja">${diffMarkup(result)}</p>
      ${result.issues.length ? `${issuesMarkup(result.issues)}<p class="lp-legend"><mark class="lp-c is-wrong">đỏ</mark> nghe nhầm · <mark class="lp-c is-missed">gạch dưới</mark> bỏ sót · <mark class="lp-c is-near">vàng</mark> gần đúng · <del class="lp-extra">gạch ngang</del> viết thừa</p>` : ''}
      ${note}
      <div class="lp-actions">
        <button type="button" class="study-btn" data-lp-retry>Chép lại</button>
        ${index < lines.length - 1 ? '<button type="button" class="complete-modal-btn" data-lp-next-line>Câu tiếp <span aria-hidden="true">›</span></button>' : ''}
        ${markButton(state)}
      </div>`;
  };

  const markButton = (state) => (state === 'active'
    ? '<button type="button" class="lp-flag is-on" data-lp-mark aria-pressed="true"><span aria-hidden="true">⚑</span> Nghe khó · bỏ đánh dấu</button>'
    : '<button type="button" class="lp-flag" data-lp-mark aria-pressed="false"><span aria-hidden="true">⚑</span> Câu này nghe khó</button>');

  const dots = () => lines.map((line, position) => {
    const best = bestOf(line);
    const tone = best == null ? '' : ` is-${scoreTone(best)}`;
    return `<li class="lp-dot${tone}${position === index ? ' is-current' : ''}"></li>`;
  }).join('');

  const paint = ({ focus = '', show = '' } = {}) => {
    painting = records();
    try {
      paintNow({ focus, show });
    } finally {
      painting = null;
    }
  };
  const paintNow = ({ focus = '', show = '' } = {}) => {
    const line = lines[index];
    if (!line) {
      host.innerHTML = '<p class="lp-note">Phần này chưa có lời thoại để chép.</p>';
      return;
    }
    const draft = drafts[line.id] ?? '';
    host.innerHTML = `
      <div class="lp-dict" data-lp-view="dictation">
        <div class="lp-dict__head">
          ${session
            ? `<p class="lp-dict__count">Câu ${index + 1}/${lines.length}${line.speaker ? ` · <span lang="ja">${escapeHtml(line.speaker)}</span>` : ''}</p>`
            : `<label class="lp-field"><span>Câu</span><select data-lp-line aria-label="Chọn câu để chép">${lines.map((entry, position) => `<option value="${position}"${position === index ? ' selected' : ''}>${escapeHtml(optionLabel(entry, position))}</option>`).join('')}</select><span class="lp-field__total">/ ${lines.length}</span></label>`}
          <div class="lp-dict__nav">
            <button type="button" class="listen-btn" data-lp-prev aria-label="Câu trước"${index === 0 ? ' disabled' : ''}><span aria-hidden="true">‹</span></button>
            <button type="button" class="listen-btn" data-lp-next aria-label="Câu sau"${index >= lines.length - 1 ? ' disabled' : ''}><span aria-hidden="true">›</span></button>
          </div>
        </div>
        <ol class="lp-dots" aria-hidden="true">${dots()}</ol>
        <div class="lp-dict__listen">
          <button type="button" class="listen-btn" data-lp-loop-line><span aria-hidden="true">⟲</span> Lặp quanh câu này</button>
          <button type="button" class="listen-btn" data-lp-play-line><span aria-hidden="true">▶</span> Nghe từ câu này</button>
        </div>
        <p class="lp-hint lp-hint--small">Vị trí câu là ước lượng theo lời thoại và các quãng nghỉ của audio; chỉnh bằng ±3s hoặc đặt A–B (phím L).</p>
        <label class="lp-dict__label" for="${id}-input">Gõ những gì bạn nghe được${line.speaker ? ` <span class="lp-speaker" lang="ja">(${escapeHtml(line.speaker)})</span>` : ''}</label>
        <textarea id="${id}-input" class="lp-dict__input" lang="ja" rows="2" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="done" aria-describedby="${id}-hint" data-lp-input>${escapeHtml(draft)}</textarea>
        <p class="lp-hint" id="${id}-hint">Gõ kana hay kanji đều được, chấm theo cách đọc; dấu câu và khoảng trắng không tính. Chưa có bộ gõ tiếng Nhật thì gõ romaji (kyou → きょう). Enter để chấm.</p>
        <div class="lp-actions">
          <button type="button" class="complete-modal-btn" data-lp-check>Chấm</button>
          <button type="button" class="study-btn" data-lp-reveal${revealed[line.id] ? ' disabled' : ''}>Xem câu này</button>
        </div>
        <div class="lp-result" data-lp-result>${resultMarkup(line)}</div>
      </div>`;
    const target = focus ? host.querySelector(focus) : null;
    // A checked line: the score and the marked line come into view from their top (on a
    // phone the focused button below them used to scroll the score away), focus goes on.
    const shown = show ? host.querySelector(show) : null;
    target?.focus({ preventScroll: Boolean(shown) });
    if (shown) reveal(shown, 'start');
  };

  const go = (next, focus = '[data-lp-input]') => {
    const line = lines[index];
    const input = host.querySelector('[data-lp-input]');
    if (line && input) drafts[line.id] = input.value;
    index = Math.max(0, Math.min(lines.length - 1, next));
    paint({ focus });
    announce(`Câu ${index + 1} trên ${lines.length}.`);
  };

  let checking = false;
  const check = async () => {
    const line = lines[index];
    const input = host.querySelector('[data-lp-input]');
    if (!line || !input) return;
    drafts[line.id] = input.value;
    if (!normalizeInput(input.value).length) {
      announce('Hãy gõ những gì bạn nghe được rồi bấm Chấm.');
      input.focus();
      return;
    }
    // The book's kanji readings (kanji typed for kana) load with the first check; offline,
    // the line is scored without them. Nothing is scored if the learner moved on meanwhile.
    if (checking) return;
    checking = true;
    try { await loadReadings(); } finally { checking = false; }
    if (lines[index] !== line || !host.isConnected) return;
    const result = compareDictation(line.text, drafts[line.id]);
    results[line.id] = result;
    counted[line.id] = !revealed[line.id];
    if (counted[line.id]) {
      dictationStore.record({ lessonId, track, line: line.id, score: result.score });
      notebookStore.listeningResult(markKey(line), result.score >= HEARD_RIGHT);
    }
    paint({ focus: '[data-lp-result] [data-lp-next-line], [data-lp-result] [data-lp-retry]', show: '[data-lp-result] .lp-result__head' });
    const count = result.issues.length;
    announce(`${result.score} phần trăm, ${scoreLabel(result.score)}${count ? `, ${count} chỗ cần nghe lại` : ''}.`);
  };

  const listen = (loop) => {
    const bounds = estimateBounds(lines[index], audio?.duration, { timing: trackTiming(track) });
    if (!audio || !bounds) {
      announce('Audio chưa tải xong. Bấm phát một lần rồi thử lại.');
      return;
    }
    if (loop) setLoop(audio, bounds, { play: true });
    else {
      setLoop(audio, null, { say: false });
      audio.currentTime = bounds.a;
      void audio.play?.()?.catch?.(() => {});
    }
  };

  const onClick = (event) => {
    const target = event.target;
    if (target.closest('[data-lp-check]')) return check();
    if (target.closest('[data-lp-prev]')) return go(index - 1, '[data-lp-prev]:not(:disabled), [data-lp-input]');
    if (target.closest('[data-lp-next]')) return go(index + 1, '[data-lp-next]:not(:disabled), [data-lp-input]');
    if (target.closest('[data-lp-next-line]')) return go(index + 1);
    if (target.closest('[data-lp-retry]')) {
      delete results[lines[index].id];
      drafts[lines[index].id] = '';
      return paint({ focus: '[data-lp-input]' });
    }
    if (target.closest('[data-lp-reveal]')) {
      revealed[lines[index].id] = true;
      paint({ focus: '[data-lp-input]' });
      return announce('Đã hiện câu. Lần chép sau không tính vào kết quả.');
    }
    if (target.closest('[data-lp-loop-line]')) return listen(true);
    if (target.closest('[data-lp-play-line]')) return listen(false);
    if (target.closest('[data-lp-mark]')) {
      const line = lines[index];
      const key = markKey(line);
      if (notebookStore.listeningState(key) === 'active') {
        notebookStore.unmarkListening(key);
        announce('Đã bỏ đánh dấu. Câu chuyển sang “Đã thuộc” trong Sổ lỗi sai.');
      } else {
        notebookStore.markListening(key, line.text);
        announce('Đã ghi câu này vào Sổ lỗi sai (Nghe hiểu).');
      }
      return paint({ focus: '[data-lp-mark]' });
    }
    return undefined;
  };
  const onChange = (event) => {
    if (event.target.matches('[data-lp-line]')) go(Number(event.target.value), '[data-lp-line]');
  };
  const onKeyDown = (event) => {
    if (!event.target.matches('[data-lp-input]')) return;
    // Enter checks; while an IME is composing, Enter belongs to the IME.
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.keyCode !== 229) {
      event.preventDefault();
      check();
    }
  };
  const onInput = (event) => {
    if (event.target.matches('[data-lp-input]') && lines[index]) drafts[lines[index].id] = event.target.value;
  };
  host.addEventListener('click', onClick);
  host.addEventListener('change', onChange);
  host.addEventListener('keydown', onKeyDown);
  host.addEventListener('input', onInput);
  paint();
  return {
    show(lineId) {
      const position = lines.findIndex((line) => line.id === lineId);
      if (position >= 0) go(position);
    },
    refresh: () => paint(),
    results: () => ({ ...results }),
    destroy() {
      host.removeEventListener('click', onClick);
      host.removeEventListener('change', onChange);
      host.removeEventListener('keydown', onKeyDown);
      host.removeEventListener('input', onInput);
    },
  };
}

// --- transcript ---

export function mountTranscript(host, { audio, lessonId, track, lines, announce = () => {}, onDictate = () => {} }) {
  let mode = 'all';
  let shown = 1;
  let popover = null;
  const name = `lp-tr-${(uid += 1)}`;

  const lineItem = (line, position, bests, notebook) => {
    const hidden = mode === 'step' && position >= shown;
    const state = listeningStateIn(notebook, markKeyFor(lessonId, track, line));
    const best = bests[line.id]?.[0];
    return `
      <li class="lp-line${hidden ? ' is-hidden' : ''}${state === 'active' ? ' is-marked' : ''}" data-lp-line-id="${escapeHtml(line.id)}">
        <span class="lp-line__num" aria-hidden="true">${position + 1}</span>
        <div class="lp-line__body">
          ${line.speaker ? `<span class="lp-line__who" lang="ja">${escapeHtml(line.speaker)}</span>` : ''}
          ${hidden
            ? `<button type="button" class="lp-line__cover" data-lp-show="${position}">Câu ${position + 1} · bấm để hiện</button>`
            : `<p class="lp-line__text" lang="ja">${lineMarkup(line.text)}</p>`}
        </div>
        <div class="lp-line__tools">
          ${best != null ? `<span class="lp-chip lp-chip--${scoreTone(best)}" title="Kết quả chép tốt nhất">${best}%</span>` : ''}
          <button type="button" class="lp-icon" data-lp-seek="${escapeHtml(line.id)}" aria-label="Nghe từ câu ${position + 1} (ước lượng)" title="Nghe từ câu này (ước lượng)"><span aria-hidden="true">▶</span></button>
          <button type="button" class="lp-icon" data-lp-dictate="${escapeHtml(line.id)}" aria-label="Chép câu ${position + 1}" title="Chép câu này"><span aria-hidden="true">✎</span></button>
          <button type="button" class="lp-flag${state === 'active' ? ' is-on' : ''}" data-lp-flag="${escapeHtml(line.id)}" aria-pressed="${state === 'active'}" aria-label="Câu ${position + 1} nghe khó"><span aria-hidden="true">⚑</span><span class="lp-flag__text"> Nghe khó</span></button>
          <button type="button" class="lp-flag" data-lp-mine="${escapeHtml(line.id)}" aria-label="Lưu câu ${position + 1} để ôn lại"><span aria-hidden="true">＋</span><span class="lp-flag__text"> Lưu câu</span></button>
        </div>
      </li>`;
  };

  const paint = ({ focus = '' } = {}) => {
    closePopover({ restore: false });
    host.innerHTML = `
      <div class="lp-tr" data-lp-view="transcript">
        <div class="lp-tr__head">
          <fieldset class="nb-segment lp-tr__mode">
            <legend class="sr-only">Cách hiện lời thoại</legend>
            ${[['all', 'Hiện tất cả'], ['step', 'Hiện từng câu']].map(([value, label]) => `
              <label class="nb-segment__option"><input type="radio" name="${name}" value="${value}" data-lp-tr-mode${mode === value ? ' checked' : ''}><span>${label}</span></label>`).join('')}
          </fieldset>
          ${mode === 'step' && shown < lines.length ? '<button type="button" class="study-btn" data-lp-tr-more>Hiện câu tiếp</button>' : ''}
        </div>
        <ol class="lp-lines">${(() => {
          // Read once for the whole list (the notebook holds up to 3,000 entries).
          const bests = trackSummary(dictationStore.read(), lessonId, track).lines;
          const notebook = notebookStore.read();
          return lines.map((line, position) => lineItem(line, position, bests, notebook)).join('');
        })()}</ol>
        <p class="lp-hint">Bấm một từ để xem cách đọc và tra nghĩa. <span aria-hidden="true">⚑</span> “Nghe khó” ghi câu vào Sổ lỗi sai; chép đúng câu đó 3 lần liên tiếp để gỡ.</p>
      </div>`;
    if (focus) host.querySelector(focus)?.focus({ preventScroll: true });
  };

  function closePopover({ restore = true } = {}) {
    if (!popover) return;
    const { element, trigger } = popover;
    popover = null;
    element.remove();
    trigger?.setAttribute('aria-expanded', 'false');
    if (restore && trigger?.isConnected) trigger.focus({ preventScroll: true });
  }

  const openPopover = (button) => {
    const same = popover?.trigger === button;
    closePopover({ restore: false });
    if (same) return;
    const wrap = document.createElement('div');
    wrap.innerHTML = popoverMarkup({
      word: button.dataset.lpWord, reading: button.dataset.lpReading, explain: getCurrentRoute().name === 'lesson', id: `${name}-pop`,
    });
    const element = wrap.firstElementChild;
    button.closest('.lp-line__body').append(element);
    button.setAttribute('aria-expanded', 'true');
    popover = { element, trigger: button };
    element.querySelector('[data-lp-lookup]')?.focus({ preventScroll: true });
    // Opened near the bottom of a phone screen it sat under the bottom bar, unseen.
    reveal(element);
  };

  const onClick = (event) => {
    const target = event.target;
    const word = target.closest('[data-lp-word]');
    if (word) return openPopover(word);
    if (target.closest('[data-lp-pop-close]')) return closePopover();
    const lookup = target.closest('[data-lp-lookup]');
    if (lookup) {
      const trigger = popover?.trigger;
      closePopover({ restore: false });
      void openQuickSearch({ trigger, query: lookup.dataset.lpLookup });
      return undefined;
    }
    // The lesson page opens its own word popup for this one; this popover steps aside.
    if (target.closest('[data-lp-pop] [data-action="explain-word"]')) {
      queueMicrotask(() => closePopover({ restore: false }));
      return undefined;
    }
    if (popover && !target.closest('[data-lp-pop]')) closePopover({ restore: false });
    const show = target.closest('[data-lp-show]');
    if (show) {
      shown = Math.max(shown, Number(show.dataset.lpShow) + 1);
      return paint({ focus: `[data-lp-line-id="${CSS.escape(lines[shown - 1].id)}"] .lp-line__text .lp-word, [data-lp-tr-more]` });
    }
    if (target.closest('[data-lp-tr-more]')) {
      shown = Math.min(lines.length, shown + 1);
      announce(`Đã hiện câu ${shown}.`);
      return paint({ focus: '[data-lp-tr-more]' });
    }
    const seek = target.closest('[data-lp-seek]');
    if (seek) {
      const bounds = estimateBounds(lines.find((line) => line.id === seek.dataset.lpSeek), audio?.duration, { timing: trackTiming(track) });
      if (!bounds) return announce('Audio chưa tải xong. Bấm phát một lần rồi thử lại.');
      setLoop(audio, null, { say: false });
      audio.currentTime = bounds.a;
      void audio.play?.()?.catch?.(() => {});
      return undefined;
    }
    const dictate = target.closest('[data-lp-dictate]');
    if (dictate) return onDictate(dictate.dataset.lpDictate);
    const mine = target.closest('[data-lp-mine], [data-lp-mine-word]');
    if (mine) {
      const lineId = mine.dataset.lpMine || popover?.trigger?.closest('[data-lp-line-id]')?.dataset.lpLineId;
      const line = lines.find((entry) => entry.id === lineId);
      if (!line) return undefined;
      const word = mine.hasAttribute('data-lp-mine-word') ? popover?.trigger : null;
      const bounds = estimateBounds(line, audio?.duration, { timing: trackTiming(track) });
      void import('./sentence-mining.js').then(({ minedStore, minedMessage }) => {
        const { status } = minedStore.add({
          kind: word ? 'word' : 'sentence', text: line.text, word: word?.dataset.lpWord || '',
          reading: word?.dataset.lpReading || '', lessonId, categoryId: 'listening', track,
          lineId: line.id, bounds: bounds ? [bounds.a, bounds.b] : null,
        });
        announce(minedMessage(status));
        if (!word && (status === 'added' || status === 'duplicate')) mine.querySelector('.lp-flag__text').textContent = ' Đã lưu ✓';
      }).catch(() => announce('Không mở được kho câu đã lưu. Kiểm tra mạng rồi thử lại.'));
      return undefined;
    }
    const flag = target.closest('[data-lp-flag]');
    if (flag) {
      const line = lines.find((entry) => entry.id === flag.dataset.lpFlag);
      const key = markKeyFor(lessonId, track, line);
      if (notebookStore.listeningState(key) === 'active') {
        notebookStore.unmarkListening(key);
        announce('Đã bỏ đánh dấu câu này.');
      } else {
        notebookStore.markListening(key, line.text);
        announce('Đã ghi câu này vào Sổ lỗi sai (Nghe hiểu).');
      }
      return paint({ focus: `[data-lp-flag="${CSS.escape(line.id)}"]` });
    }
    return undefined;
  };
  const onChange = (event) => {
    if (!event.target.matches('[data-lp-tr-mode]')) return;
    mode = event.target.value;
    shown = mode === 'step' ? 1 : lines.length;
    paint({ focus: `[data-lp-tr-mode][value="${mode}"]` });
  };
  const onKeyDown = (event) => {
    if (event.key === 'Escape' && popover) {
      event.preventDefault();
      event.stopPropagation();
      closePopover();
    }
  };
  host.addEventListener('click', onClick);
  host.addEventListener('change', onChange);
  host.addEventListener('keydown', onKeyDown);
  paint();
  return {
    refresh: () => paint(),
    destroy() {
      closePopover({ restore: false });
      host.removeEventListener('click', onClick);
      host.removeEventListener('change', onChange);
      host.removeEventListener('keydown', onKeyDown);
    },
  };
}

// --- the panel under a lesson track ---

function bindGlobals() {
  if (globalsBound || typeof window === 'undefined') return;
  globalsBound = true;
  // A panel that left the page (another route, a re-render) lets go of the microphone.
  window.addEventListener(ROUTE_CHANGED_EVENT, () => {
    for (const panel of [...panels]) if (!panel.element.isConnected) panel.destroy();
  });
  // Another view (or another tab, through sync) changed a mark or a score: repaint lists.
  const repaint = () => {
    for (const panel of [...panels]) {
      if (!panel.element.isConnected) panel.destroy();
      else panel.refreshPassive();
    }
  };
  window.addEventListener(NOTEBOOK_CHANGED_EVENT, repaint);
  window.addEventListener(DICTATION_CHANGED_EVENT, repaint);
}

function offlineNote(audio) {
  return navigator.onLine === false
    ? 'Đang ngoại tuyến nên audio chưa tải được. Lời thoại và Nghe chép vẫn dùng được; có mạng lại thì nghe tiếp.'
    : audio.error ? 'Không tải được audio của track này. Lời thoại vẫn xem được.' : '';
}

/** Adds the practice panel under a lesson track (once per <audio>). */
export function attachPractice(audio) {
  if (!(audio instanceof HTMLMediaElement) || audio.dataset.lpAttached !== undefined) return null;
  const figure = audio.closest('figure, .lesson-audio-track');
  const route = getCurrentRoute();
  const lessonId = route.name === 'lesson' ? route.params[0] : '';
  const track = audio.dataset.lessonAudioKey || '';
  if (!figure || !lessonId || !track) return null;
  audio.dataset.lpAttached = '';
  // Where each line sits in the track, from its measured pauses (a small file, once).
  void loadTrackTimings();
  const found = findTrackBlock(lessonId, getBookContent(lessonId), track);
  const lines = found?.lines || [];
  const label = found?.block.track?.label || track;
  const n = (uid += 1);
  const modes = MODES.filter(([mode]) => mode === 'shadow' || lines.length);
  const element = document.createElement('section');
  element.className = 'lp';
  element.dataset.lp = '';
  element.setAttribute('aria-label', `Luyện nghe sâu · ${label}`);
  element.innerHTML = `
    <div class="lp__bar">
      <span class="lp__eyebrow">Luyện nghe sâu</span>
      <div class="lp__modes">${modes.map(([mode, icon, text]) => `
        <button type="button" class="lp-mode" data-lp-mode="${mode}" aria-expanded="false" aria-controls="lp-${n}-panel"><span aria-hidden="true" lang="ja">${icon}</span> ${text}</button>`).join('')}</div>
    </div>
    <p class="lp-offline" data-lp-offline hidden></p>
    <div class="lp-audio-cache" data-lp-audio-cache>
      <span>Audio CD của sách</span>
      <button type="button" class="study-btn" data-lp-audio-download>Tải audio bài này để nghe ngoại tuyến</button>
      <span role="status" data-lp-audio-status>Chưa tải ngoại tuyến. Nên dùng Wi-Fi nếu file lớn.</span>
    </div>
    <div class="lp__panel" id="lp-${n}-panel" data-lp-panel hidden></div>
    <p class="sr-only" aria-live="polite" data-lp-live></p>`;
  figure.after(element);
  const host = element.querySelector('[data-lp-panel]');
  const live = element.querySelector('[data-lp-live]');
  const announce = (text) => {
    live.textContent = '';
    requestAnimationFrame(() => { live.textContent = text; });
  };
  let open = '';
  let view = null;
  let pendingLine = '';

  const paintOffline = () => {
    const note = element.querySelector('[data-lp-offline]');
    const text = offlineNote(audio);
    note.textContent = text;
    note.hidden = !text;
  };

  const audioUrl = lessonAudioUrl(track);
  let cachedObjectUrl = '';
  const paintAudioCache = async () => {
    const statusEl = element.querySelector('[data-lp-audio-status]');
    const button = element.querySelector('[data-lp-audio-download]');
    if (!statusEl || !button || !audioUrl) return;
    try {
      const status = await audioCacheStatus(audioUrl);
      if (!element.isConnected) return;
      if (status.state === 'cached') {
        button.textContent = 'Xóa bản audio đã tải';
        button.dataset.cached = '1';
        statusEl.textContent = `Đã tải ngoại tuyến${status.bytes ? ` · ${formatAudioBytes(status.bytes)}` : ''}.`;
        if (!cachedObjectUrl) {
          cachedObjectUrl = await cachedAudioObjectUrl(audioUrl);
          if (cachedObjectUrl && audio.paused) audio.src = cachedObjectUrl;
        }
      } else if (status.state === 'unsupported') {
        button.disabled = true;
        statusEl.textContent = 'Trình duyệt này không hỗ trợ tải audio ngoại tuyến.';
      } else {
        button.textContent = 'Tải audio bài này để nghe ngoại tuyến';
        delete button.dataset.cached;
        statusEl.textContent = 'Chưa tải ngoại tuyến. Nên dùng Wi-Fi nếu file lớn.';
      }
    } catch {
      statusEl.textContent = 'Chưa kiểm tra được bản tải ngoại tuyến.';
    }
  };
  element.querySelector('[data-lp-audio-download]')?.addEventListener('click', async (event) => {
    const button = event.currentTarget;
    const statusEl = element.querySelector('[data-lp-audio-status]');
    button.disabled = true;
    try {
      if (button.dataset.cached) {
        await deleteCachedAudio(audioUrl);
        if (cachedObjectUrl) URL.revokeObjectURL(cachedObjectUrl);
        cachedObjectUrl = '';
        audio.src = audioUrl;
        statusEl.textContent = 'Đã xóa bản tải ngoại tuyến.';
      } else {
        statusEl.textContent = 'Đang tải audio…';
        const saved = await downloadAudio(audioUrl);
        statusEl.textContent = `Đã tải ngoại tuyến${saved.bytes ? ` · ${formatAudioBytes(saved.bytes)}` : ''}.`;
      }
    } catch (error) {
      statusEl.textContent = error?.message || 'Chưa tải được audio.';
    } finally {
      button.disabled = false;
      void paintAudioCache();
    }
  });
  void paintAudioCache();

  let showing = 0;
  const show = async (mode) => {
    const token = (showing += 1);
    view?.destroy();
    view = null;
    open = open === mode && !pendingLine ? '' : mode;
    element.querySelectorAll('[data-lp-mode]').forEach((button) => {
      const on = button.dataset.lpMode === open;
      button.setAttribute('aria-expanded', String(on));
      button.classList.toggle('is-open', on);
    });
    host.hidden = !open;
    element.classList.toggle('is-open', Boolean(open));
    if (!open) {
      host.innerHTML = '';
      return;
    }
    const context = { audio, lessonId, track, lines, announce };
    if (open === 'dictation') {
      view = mountDictation(host, context);
      if (pendingLine) view.show(pendingLine);
      pendingLine = '';
    } else if (open === 'transcript') {
      view = mountTranscript(host, { ...context, onDictate: (lineId) => { pendingLine = lineId; void show('dictation'); } });
    } else {
      host.innerHTML = '<p class="lp-note" role="status">Đang mở công cụ ghi âm…</p>';
      try {
        const module = await import('./shadowing.js');
        // Closed, switched or opened again while it loaded: only the newest opening mounts.
        if (token !== showing || open !== 'shadow' || !element.isConnected) return;
        view = module.mountShadowing(host, { audio, track, lines, announce });
      } catch {
        host.innerHTML = '<p class="lp-note" role="alert">Không mở được công cụ ghi âm. Kiểm tra mạng rồi thử lại.</p>';
      }
    }
  };

  const onClick = (event) => {
    const button = event.target.closest('[data-lp-mode]');
    if (button && element.contains(button)) void show(button.dataset.lpMode);
  };
  element.addEventListener('click', onClick);
  const onNetwork = () => paintOffline();
  audio.addEventListener('error', onNetwork);
  window.addEventListener('online', onNetwork);
  window.addEventListener('offline', onNetwork);
  paintOffline();

  const panel = {
    element,
    refreshPassive() {
      // A dictation in progress keeps its typing; the other views repaint.
      if (open === 'transcript') view?.refresh?.();
    },
    destroy() {
      panels.delete(panel);
      view?.destroy();
      view = null;
      element.removeEventListener('click', onClick);
      if (cachedObjectUrl) URL.revokeObjectURL(cachedObjectUrl);
      audio.removeEventListener('error', onNetwork);
      window.removeEventListener('online', onNetwork);
      window.removeEventListener('offline', onNetwork);
    },
  };
  panels.add(panel);
  bindGlobals();
  return panel;
}

// --- the session step ---

/**
 * The "Nghe chép" step of the daily session: three lines of a listening lesson the learner
 * finished, with its track and the practice bar. `day` keeps the choice the same all day.
 * Returns { destroy }.
 */
export function mountDictationStep(host, step, { day = '' } = {}) {
  let view = null;
  let destroyed = false;
  host.innerHTML = '<p class="review-hint" role="status">Đang chuẩn bị bài nghe chép…</p>';
  void loadTrackTimings();
  void ensureLessonContent(step.lessonId).catch(() => 'failed').then((status) => {
    if (destroyed || !host.isConnected) return;
    const content = getBookContent(step.lessonId);
    const picked = content ? pickSessionLines(step.lessonId, content, dictationStore.read(), { day }) : null;
    if (!picked) {
      host.innerHTML = `<p role="${status === 'loaded' ? 'status' : 'alert'}">${status === 'loaded' ? 'Bài này chưa có lời thoại để chép.' : 'Không tải được bài nghe. Kiểm tra mạng rồi thử lại, hoặc bỏ qua bước này.'}</p>`;
      return;
    }
    const lesson = findLesson(step.lessonId)?.lesson;
    const track = picked.block.track;
    host.innerHTML = `
      <p class="review-hint">Nghe track, chép lại ${picked.lines.length} câu. Dùng ±3s, tốc độ 0,75× và “Lặp quanh câu này” khi cần.</p>
      <p class="lp-step__lesson" lang="ja">${renderFurigana(lesson?.title || step.lessonId)}</p>
      <div class="lp-step__track">${renderAudioTrack(track, picked.block.label)}</div>
      <div class="lp-step__dict" data-lp-step-dict></div>
      <p class="sr-only" aria-live="polite" data-lp-live></p>`;
    hydrateLessonAudio(host);
    const audio = host.querySelector('audio');
    const live = host.querySelector('[data-lp-live]');
    view = mountDictation(host.querySelector('[data-lp-step-dict]'), {
      audio, lessonId: step.lessonId, track: track.src, lines: picked.lines, session: true,
      announce: (text) => { live.textContent = text; },
    });
    // The step just began: put the learner where they type, unless they already moved on.
    if (!document.activeElement || document.activeElement === document.body) host.querySelector('[data-lp-input]')?.focus({ preventScroll: true });
  });
  return {
    destroy() {
      destroyed = true;
      view?.destroy();
    },
  };
}

