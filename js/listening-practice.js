// js/listening-practice.js — the deeper listening practice under each lesson track (v53),
// opened from three buttons below the practice bar of js/listening-tools.js:
//   · Nghe chép (dictation): the whole dialogue in one textarea, one typed line per
//     speaker turn (v93); js/jp-compare.js scores each turn and the weighted total,
//     kana/kanji-aware. Revealing the dialogue first makes the attempt uncounted.
//   · Lời thoại: the transcript, all at once or line by line, every word tappable for its
//     reading and what the book says (js/word-lookup.js), each line with "Nghe khó" → Sổ lỗi sai.
//   · Nhại theo (shadowing): record and compare, on this device only (js/shadowing.js, loaded
//     when first opened).
// It also runs the optional 3-minute "Nghe chép" step of the daily session.

import { HEARD_RIGHT, compareDialogue, loadReadings, normalizeInput, scoreLabel } from './jp-compare.js';
import {
  DICTATION_CHANGED_EVENT, dictationStore, estimateBounds, findTrackBlock, loadTrackTimings, pickSessionDialogue, trackSummary, trackTiming, transcriptBounds,
} from './dictation.js';
import { minedMessage, minedStore } from './mined-store.js';
import { notebookStore, NOTEBOOK_CHANGED_EVENT } from './mistake-notebook.js';
import { lineMarkup, markKeyFor } from './transcript-tools.js';
import { wordPopover } from './word-lookup.js';
import { getBookContent, findLesson } from './store.js';
import { ensureLessonContent } from './book-content.js?v=114';
import { renderFurigana } from './furigana.js';
import { getCurrentRoute, ROUTE_CHANGED_EVENT } from './router.js';
import { renderAudioTrack } from './quiz-items.js';
import { hydrateLessonAudio } from './lesson-audio.js';
import { setLoop } from './listening-tools.js';
import { openQuickSearch } from './learning-features.js';
import { lessonAudioUrl } from './audio-source.js';
import { audioCacheStatus, cachedAudioObjectUrl, deleteCachedAudio, downloadAudio, downloadAudioSet, formatAudioBytes } from './audio-cache.js';
import { escapeHtml } from './html.js';

const MODES = Object.freeze([
  ['dictation', '✎', 'Nghe chép'],
  ['transcript', '文', 'Lời thoại'],
  ['shadow', '声', 'Nhại theo'],
]);
const panels = new Set();
let uid = 0;
let globalsBound = false;

function reveal(element, block = 'nearest') {
  if (!element?.scrollIntoView) return;
  const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  element.scrollIntoView({ block, behavior: reduce ? 'auto' : 'smooth' });
}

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

const dictationState = new Map();

export function mountDictation(host, { audio, lessonId, track, lines, turns = lines, announce = () => {}, session = false }) {
  const id = `lp-d-${(uid += 1)}`;
  const stateKey = `${lessonId}|${track}|${turns[0]?.id || ''}-${turns.at(-1)?.id || ''}`;
  const state = dictationState.get(stateKey) || { draft: '', result: null, revealed: false, countedFingerprint: '', highlight: '' };
  dictationState.set(stateKey, state);
  const records = () => trackSummary(dictationStore.read(), lessonId, track, turns.length);
  const markKey = (line) => markKeyFor(lessonId, track, line);
  const speakerLabel = (turn) => turn.speaker || 'Dẫn';
  const enteredCount = (value) => {
    const rows = String(value || '').split(/\r\n|\r|\n/);
    while (rows.length && !rows[rows.length - 1].trim()) rows.pop();
    return rows.length;
  };
  const countText = (value) => {
    const entered = enteredCount(value);
    const note = entered < turns.length ? ` · còn thiếu ${turns.length - entered} dòng` : entered > turns.length ? ` · thừa ${entered - turns.length} dòng` : ' · đủ số lượt';
    return `Đã nhập ${entered}/${turns.length} dòng${note}`;
  };

  const turnResultMarkup = (entry, position) => {
    const { turn, result } = entry;
    const best = records().lines[turn.id]?.[0];
    const marked = notebookStore.listeningState(markKey(turn)) === 'active';
    return `<li class="lp-turn-result" data-lp-turn-result="${escapeHtml(turn.id)}">
      <p class="lp-turn-result__head"><strong>Lượt ${position + 1} · <span lang="ja">${escapeHtml(speakerLabel(turn))}</span></strong>
        <span class="lp-chip lp-chip--${scoreTone(result.score)}">${result.score}%</span>
        <span>${Math.round(entry.correct * 10) / 10}/${entry.length} âm đúng</span>
        ${best != null ? `<span class="lp-turn-result__best">Tốt nhất ${best}%</span>` : ''}
        <button type="button" class="lp-icon" data-lp-play-turn="${escapeHtml(turn.id)}" aria-label="Nghe lại lượt ${position + 1}"><span aria-hidden="true">▶</span></button>
        <button type="button" class="lp-flag${marked ? ' is-on' : ''}" data-lp-mark-turn="${escapeHtml(turn.id)}" aria-pressed="${marked}"><span aria-hidden="true">⚑</span><span class="lp-flag__text"> Nghe khó</span></button>
      </p>
      <p class="lp-diff" lang="ja">${diffMarkup(result)}</p>
      ${result.score < HEARD_RIGHT ? issuesMarkup(result.issues.slice(0, 4)) : ''}
    </li>`;
  };

  const resultMarkup = () => {
    if (state.revealed && !state.result) {
      return `<div class="lp-reveal"><p class="lp-reveal__label">Cả đoạn hội thoại</p>
        <ol class="lp-reveal__turns">${turns.map((turn, position) => `<li><span class="lp-line__who" lang="ja">${escapeHtml(speakerLabel(turn))}</span> <span lang="ja">${renderFurigana(turn.text)}</span><span class="sr-only"> (lượt ${position + 1})</span></li>`).join('')}</ol>
        <p class="lp-note">Đã xem cả đoạn: lần chép sau vẫn được chấm nhưng không tính vào kết quả.</p></div>`;
    }
    const result = state.result;
    if (!result) return '';
    const best = records().best;
    const mismatch = result.enteredRows !== result.totalTurns
      ? `<p class="lp-note">Bạn nhập ${result.enteredRows} dòng có chữ cho ${result.totalTurns} lượt${result.missingTurns.length ? `; lượt ${result.missingTurns.map((i) => i + 1).join(', ')} chưa có dòng` : ''}${result.extraRows ? `; thừa ${result.extraRows} dòng` : ''}. Mỗi lần xuống dòng là một lượt đổi vai.</p>` : '';
    return `
      <div class="lp-result__head">
        <strong class="lp-score lp-score--${scoreTone(result.score)}">${result.score}<small>%</small></strong>
        <p><span class="lp-result__label">${scoreLabel(result.score)}</span>
          <span class="lp-result__meta">Đúng ${Math.round(result.correct * 10) / 10}/${result.length} âm · ${result.heardRight}/${result.totalTurns} lượt đạt từ 90%${state.counted ? (best ? ` · Tốt nhất cả đoạn ${best}%` : '') : ' · Không tính (đã xem đoạn)'}</span></p>
      </div>
      ${mismatch}
      <p class="lp-legend"><mark class="lp-c is-wrong">đỏ</mark> nghe nhầm · <mark class="lp-c is-missed">gạch dưới</mark> bỏ sót · <mark class="lp-c is-near">vàng</mark> gần đúng · <del class="lp-extra">gạch ngang</del> viết thừa</p>
      <ol class="lp-turn-results">${result.turns.map(turnResultMarkup).join('')}</ol>
      <div class="lp-actions"><button type="button" class="study-btn" data-lp-retry>Chép lại</button></div>`;
  };

  const paint = ({ focus = '', show = '' } = {}) => {
    if (!turns.length) {
      host.innerHTML = '<p class="lp-note">Phần này chưa có lời thoại để chép.</p>';
      return;
    }
    const best = records().best;
    host.innerHTML = `
      <div class="lp-dict" data-lp-view="dictation">
        <p class="lp-dict__count">${session ? 'Chép cả đoạn hội thoại' : 'Nghe chép cả đoạn'} · ${turns.length} lượt${best ? ` · Tốt nhất ${best}%` : ''}</p>
        <p class="lp-turn-guide" aria-label="Thứ tự lượt nói">${turns.map((turn, position) => `<span class="lp-turn-guide__item${state.highlight === turn.id ? ' is-highlight' : ''}" data-lp-guide="${escapeHtml(turn.id)}">${position + 1} <span lang="ja">${escapeHtml(speakerLabel(turn))}</span></span>`).join('<span aria-hidden="true"> → </span>')}</p>
        <div class="lp-dict__listen">
          <button type="button" class="listen-btn" data-lp-loop-line><span aria-hidden="true">⟲</span> Lặp cả đoạn</button>
          <button type="button" class="listen-btn" data-lp-play-line><span aria-hidden="true">▶</span> Nghe từ đầu đoạn</button>
        </div>
        <label class="lp-dict__label" for="${id}-input">Chép cả đoạn hội thoại — mỗi dòng một lượt đổi vai</label>
        <textarea id="${id}-input" class="lp-dict__input" lang="ja" rows="${Math.min(14, Math.max(4, turns.length))}" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" aria-describedby="${id}-hint ${id}-count" data-lp-input placeholder="Lượt 1…&#10;Lượt 2…">${escapeHtml(state.draft)}</textarea>
        <p class="lp-hint" id="${id}-hint">Xuống dòng khi đổi người nói; lượt chưa nghe được để trống dòng đó. Gõ kana/kanji/romaji đều được, chấm theo cách đọc. Ctrl/⌘+Enter để chấm.</p>
        <p class="lp-hint" id="${id}-count" data-lp-line-count role="status">${countText(state.draft)}</p>
        <div class="lp-actions">
          <button type="button" class="complete-modal-btn" data-lp-check>Chấm cả đoạn</button>
          <button type="button" class="study-btn" data-lp-reveal${state.revealed ? ' disabled' : ''}>Xem đoạn</button>
        </div>
        <div class="lp-result" data-lp-result>${resultMarkup()}</div>
      </div>`;
    const target = focus ? host.querySelector(focus) : null;
    const shown = show ? host.querySelector(show) : null;
    target?.focus({ preventScroll: Boolean(shown) });
    if (shown) reveal(shown, 'start');
  };

  let checking = false;
  const check = async () => {
    const input = host.querySelector('[data-lp-input]');
    if (!input || checking) return;
    state.draft = input.value;
    if (!normalizeInput(input.value).length) {
      announce('Hãy chép mỗi lượt một dòng rồi bấm Chấm cả đoạn.');
      input.focus();
      return;
    }
    checking = true;
    try { await loadReadings(); } finally { checking = false; }
    if (!host.isConnected) return;
    const result = compareDialogue(turns, state.draft);
    state.result = result;
    const fingerprint = state.draft;
    state.counted = !state.revealed && state.countedFingerprint !== fingerprint;
    if (state.counted) {
      state.countedFingerprint = fingerprint;
      dictationStore.recordDialogue({
        lessonId, track, score: result.score,
        turns: result.turns.map((entry) => ({ id: entry.turn.id, score: entry.result.score })),
      });
      for (const entry of result.turns) {
        const heard = entry.result.score >= HEARD_RIGHT;
        notebookStore.listeningResult(markKey(entry.turn), heard);
        for (const part of entry.turn.parts || []) {
          if (part.id !== entry.turn.id && notebookStore.listeningState(markKey(part)) === 'active') {
            notebookStore.listeningResult(markKey(part), heard);
          }
        }
      }
    }
    paint({ focus: '[data-lp-result] [data-lp-retry]', show: '[data-lp-result] .lp-result__head' });
    announce(`Cả đoạn ${result.score} phần trăm, đúng ${Math.round(result.correct * 10) / 10} trên ${result.length} âm, ${result.heardRight} trên ${result.totalTurns} lượt đạt từ 90 phần trăm.`);
  };

  const listen = (loop, turn = null) => {
    const span = turn || { at: turns[0]?.at, parts: turns.flatMap((entry) => entry.parts), start: turns[0]?.start ?? 0, end: turns.at(-1)?.end ?? 1 };
    const bounds = estimateBounds(span, audio?.duration, { timing: trackTiming(track) });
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
    if (target.closest('[data-lp-retry]')) {
      state.result = null;
      return paint({ focus: '[data-lp-input]' });
    }
    if (target.closest('[data-lp-reveal]')) {
      state.revealed = true;
      state.result = null;
      paint({ focus: '[data-lp-input]' });
      return announce('Đã hiện cả đoạn; lần chép sau không tính.');
    }
    if (target.closest('[data-lp-loop-line]')) return listen(true);
    if (target.closest('[data-lp-play-line]')) return listen(false);
    const playTurn = target.closest('[data-lp-play-turn]');
    if (playTurn) return listen(false, turns.find((turn) => turn.id === playTurn.dataset.lpPlayTurn));
    const markTurn = target.closest('[data-lp-mark-turn]');
    if (markTurn) {
      const turn = turns.find((entry) => entry.id === markTurn.dataset.lpMarkTurn);
      if (!turn) return undefined;
      const key = markKey(turn);
      if (notebookStore.listeningState(key) === 'active') {
        notebookStore.unmarkListening(key);
        announce('Đã bỏ đánh dấu lượt này.');
      } else {
        notebookStore.markListening(key, turn.text);
        announce('Đã ghi lượt này vào Sổ lỗi sai (Nghe hiểu).');
      }
      return paint({ focus: `[data-lp-mark-turn="${CSS.escape(turn.id)}"]` });
    }
    return undefined;
  };
  const onKeyDown = (event) => {
    if (!event.target.matches('[data-lp-input]')) return;
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.isComposing && event.keyCode !== 229) {
      event.preventDefault();
      check();
    }
  };
  const onInput = (event) => {
    if (!event.target.matches('[data-lp-input]')) return;
    state.draft = event.target.value;
    const count = host.querySelector('[data-lp-line-count]');
    if (count) count.textContent = countText(state.draft);
  };
  host.addEventListener('click', onClick);
  host.addEventListener('keydown', onKeyDown);
  host.addEventListener('input', onInput);
  paint();
  return {
    show(turnId) {
      const position = turns.findIndex((turn) => turn.id === turnId);
      if (position < 0) return;
      state.highlight = turnId;
      paint({ focus: '[data-lp-input]' });
      announce(`Lượt ${position + 1}: ${speakerLabel(turns[position])}. Mỗi lượt một dòng.`);
    },
    refresh: () => paint(),
    results: () => state.result,
    destroy() {
      host.removeEventListener('click', onClick);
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
        <p class="lp-hint" data-lp-current role="status"></p>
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
    const { text } = lines.find((line) => line.id === button.closest('[data-lp-line-id]').dataset.lpLineId);
    const element = wordPopover({
      markup: text, position: [...button.closest('.lp-line__text').querySelectorAll('ruby')].indexOf(button.querySelector('ruby')),
      word: button.dataset.lpWord, reading: button.dataset.lpReading, sentence: text, explain: getCurrentRoute().name === 'lesson', id: `${name}-pop`,
    });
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
      const word = mine.hasAttribute('data-lp-mine-word') ? mine.dataset : null;
      const bounds = estimateBounds(line, audio?.duration, { timing: trackTiming(track) });
      const { status } = minedStore.add({
        kind: word ? 'word' : 'sentence', text: line.text, word: word?.word, reading: word?.reading, meaning: word?.meaning,
        lessonId, categoryId: 'listening', track,
        lineId: line.id, bounds: bounds ? [bounds.a, bounds.b] : null,
      });
      announce(minedMessage(status));
      if (!word && (status === 'added' || status === 'duplicate')) mine.querySelector('.lp-flag__text').textContent = ' Đã lưu ✓';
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
  const confidenceLabel = { medium: 'vừa', low: 'thấp' };
  const highlight = () => {
    const bounds = transcriptBounds(lines, audio?.duration, { timing: trackTiming(track) });
    const at = Number(audio?.currentTime) || 0;
    const index = bounds.findIndex((bound) => at >= bound.a && at < bound.b);
    host.querySelectorAll('.lp-line.is-current').forEach((el) => { el.classList.remove('is-current'); el.removeAttribute('aria-current'); });
    const status = host.querySelector('[data-lp-current]');
    if (index < 0) { if (status) status.textContent = ''; return; }
    const el = host.querySelector(`[data-lp-line-id="${CSS.escape(bounds[index].id)}"]`);
    el?.classList.add('is-current');
    el?.setAttribute('aria-current', 'true');
    const guess = confidenceLabel[bounds[index].confidence];
    if (status) status.textContent = guess ? `Đang nghe gần câu ${index + 1} (ước lượng · độ tin cậy ${guess}).` : `Đang nghe câu ${index + 1}.`;
  };
  host.addEventListener('click', onClick);
  host.addEventListener('change', onChange);
  host.addEventListener('keydown', onKeyDown);
  audio?.addEventListener?.('timeupdate', highlight);
  audio?.addEventListener?.('loadedmetadata', highlight);
  paint();
  highlight();
  return {
    refresh: () => { paint(); highlight(); },
    destroy() {
      closePopover({ restore: false });
      host.removeEventListener('click', onClick);
      host.removeEventListener('change', onChange);
      host.removeEventListener('keydown', onKeyDown);
      audio?.removeEventListener?.('timeupdate', highlight);
      audio?.removeEventListener?.('loadedmetadata', highlight);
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

export function attachAudioSetController(root = document) {
  const box = root.querySelector?.('[data-lesson-audio-all]:not([data-bound])');
  if (!box) return null;
  box.dataset.bound = '';
  const button = box.querySelector('[data-lesson-audio-all-btn]');
  const status = box.querySelector('[data-lesson-audio-all-status]');
  // Drawn disabled: this file loads after the lesson, and a tap before it did nothing.
  button.disabled = false;
  button.addEventListener('click', async () => {
    let keys = [];
    try { keys = JSON.parse(box.dataset.tracks || '[]'); } catch { keys = []; }
    const urls = keys.map((key) => lessonAudioUrl(key)).filter(Boolean);
    button.disabled = true;
    try {
      const result = await downloadAudioSet(urls, {
        onProgress: (done, total) => { status.textContent = `Đang tải cả bài nghe: ${done}/${total} track…`; },
      });
      status.textContent = result.failed
        ? `Đã có ${result.cached + result.downloaded}/${result.total} track ngoại tuyến; ${result.failed} track chưa tải được, bấm lại để thử tiếp.`
        : `Đã tải cả bài nghe ngoại tuyến (${result.total} track${result.bytes ? ` · ${formatAudioBytes(result.bytes)}` : ''}).`;
    } catch {
      status.textContent = 'Chưa tải được cả bài nghe. Kiểm tra mạng rồi bấm lại.';
    } finally {
      button.disabled = false;
      for (const panel of panels) void panel.refreshAudio();
    }
  });
  return box;
}

export function attachPractice(audio) {
  if (!(audio instanceof HTMLMediaElement) || audio.dataset.lpAttached !== undefined) return null;
  const figure = audio.closest('figure, .lesson-audio-track');
  const route = getCurrentRoute();
  const lessonId = route.name === 'lesson' ? route.params[0] : '';
  const track = audio.dataset.lessonAudioKey || '';
  if (!figure || !lessonId || !track) return null;
  audio.dataset.lpAttached = '';
  attachAudioSetController();
  // Where each line sits in the track (a small file, once).
  void loadTrackTimings();
  const found = findTrackBlock(lessonId, getBookContent(lessonId), track);
  const lines = found?.lines || [];
  const turns = found?.turns || [];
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
      <span>Audio CD của sách · ${escapeHtml(label)}</span>
      <button type="button" class="study-btn" data-lp-audio-download>Tải audio bài này để nghe ngoại tuyến</button>
      <span role="status" data-lp-audio-status>Chưa tải ngoại tuyến. Nên dùng Wi-Fi nếu file lớn.</span>
    </div>
    <div class="lp__panel" id="lp-${n}-panel" data-lp-panel hidden></div>
    <p class="sr-only" aria-live="polite" data-lp-live></p>`;
  figure.after(element);
  const host = element.querySelector('[data-lp-panel]');
  const live = element.querySelector('[data-lp-live]');
  // The lesson's own download box keeps the single tracks behind one line, in lesson order.
  const audioRow = element.querySelector('[data-lp-audio-cache]');
  const audioButton = audioRow.querySelector('[data-lp-audio-download]');
  const audioStatus = audioRow.querySelector('[data-lp-audio-status]');
  document.querySelector(`[data-lesson-audio-slot="${CSS.escape(track)}"]`)?.replaceChildren(audioRow);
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
    if (!audioUrl) return;
    try {
      const status = await audioCacheStatus(audioUrl);
      if (!element.isConnected) return;
      if (status.state === 'cached') {
        audioButton.textContent = 'Xóa bản audio đã tải';
        audioButton.dataset.cached = '1';
        audioStatus.textContent = `Đã tải ngoại tuyến${status.bytes ? ` · ${formatAudioBytes(status.bytes)}` : ''}.`;
        if (!cachedObjectUrl) {
          cachedObjectUrl = await cachedAudioObjectUrl(audioUrl);
          if (cachedObjectUrl && audio.paused) audio.src = cachedObjectUrl;
        }
      } else if (status.state === 'unsupported') {
        audioButton.disabled = true;
        audioStatus.textContent = 'Trình duyệt này không hỗ trợ tải audio ngoại tuyến.';
      } else {
        audioButton.textContent = 'Tải audio bài này để nghe ngoại tuyến';
        delete audioButton.dataset.cached;
        audioStatus.textContent = 'Chưa tải ngoại tuyến. Nên dùng Wi-Fi nếu file lớn.';
      }
    } catch {
      audioStatus.textContent = 'Chưa kiểm tra được bản tải ngoại tuyến.';
    }
  };
  audioButton.addEventListener('click', async () => {
    audioButton.disabled = true;
    try {
      if (audioButton.dataset.cached) {
        await deleteCachedAudio(audioUrl);
        if (cachedObjectUrl) URL.revokeObjectURL(cachedObjectUrl);
        cachedObjectUrl = '';
        audio.src = audioUrl;
      } else {
        audioStatus.textContent = 'Đang tải audio…';
        await downloadAudio(audioUrl);
      }
      await paintAudioCache();
    } catch (error) {
      audioStatus.textContent = error?.message || 'Chưa tải được audio.';
    } finally {
      audioButton.disabled = false;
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
    const context = { audio, lessonId, track, lines: turns, turns, announce };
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
    refreshAudio: paintAudioCache,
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

export function mountDictationStep(host, step, { day = '' } = {}) {
  let view = null;
  let destroyed = false;
  host.innerHTML = '<p class="review-hint" role="status">Đang chuẩn bị bài nghe chép…</p>';
  void loadTrackTimings();
  void ensureLessonContent(step.lessonId).catch(() => 'failed').then((status) => {
    if (destroyed || !host.isConnected) return;
    const content = getBookContent(step.lessonId);
    const picked = content ? pickSessionDialogue(step.lessonId, content, dictationStore.read(), { day }) : null;
    if (!picked) {
      host.innerHTML = `<p role="${status === 'loaded' ? 'status' : 'alert'}">${status === 'loaded' ? 'Bài này chưa có lời thoại để chép.' : 'Không tải được bài nghe. Kiểm tra mạng rồi thử lại, hoặc bỏ qua bước này.'}</p>`;
      return;
    }
    const lesson = findLesson(step.lessonId)?.lesson;
    const track = picked.block.track;
    host.innerHTML = `
      <p class="review-hint">Nghe track, chép cả đoạn hội thoại ${picked.turns.length} lượt — mỗi dòng một lượt đổi vai. Dùng ±3s, tốc độ 0,75× và “Lặp cả đoạn” khi cần.</p>
      <p class="lp-step__lesson" lang="ja">${renderFurigana(lesson?.title || step.lessonId)}</p>
      <div class="lp-step__track">${renderAudioTrack(track, picked.block.label)}</div>
      <div class="lp-step__dict" data-lp-step-dict></div>
      <p class="sr-only" aria-live="polite" data-lp-live></p>`;
    hydrateLessonAudio(host);
    const audio = host.querySelector('audio');
    const live = host.querySelector('[data-lp-live]');
    view = mountDictation(host.querySelector('[data-lp-step-dict]'), {
      audio, lessonId: step.lessonId, track: track.src, lines: picked.turns, turns: picked.turns, session: true,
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

