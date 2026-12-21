// js/quick-search.js — "Tra cứu nhanh": one dialog that finds any kanji, word or grammar
// pattern of the book by what the learner remembers of it (the word, its reading in kana
// or romaji, its âm Hán Việt, its Vietnamese or English meaning) and opens its lesson
// scrolled to that item — or, for a kanji, its detail sheet (js/kanji-detail.js), which
// links on to the lesson. Also the keyboard shortcut sheet ("?").
// Loaded on first use by js/learning-features.js. The book data for kanji, vocabulary and
// grammar loads when the dialog first opens (about 1.3 MB, cached for offline use by the
// service worker once fetched); reading and listening are never needed here.

import { findLesson, getBookContent, getKanjiWordVietnamese, getLessons, getVietnameseExplanation } from './store.js';
import { ensureLessonContent } from './book-content.js?v=66';
import { hanVietOf, loadHanViet, formatHanViet } from './kanji-hanviet.js';
import { formatKanjiReading, splitKanjiReadings } from './kanji-readings.js';
import { renderFurigana } from './furigana.js';
import { activateModalDialog } from './modal-dialog.js';
import { navigate } from './router.js';
import { buildItemIndex, searchItems } from './search-index.js';
import { readLearningPrefs, updateLearningPrefs } from './learning-prefs.js';
import { speakButton, spokenWord } from './speech.js';
import { learningState } from './learning-state.js';
import { dueCutoff } from './learning-engine.js';

const CATEGORIES = Object.freeze([
  { id: 'kanji', label: 'Hán tự' },
  { id: 'vocabulary', label: 'Từ vựng' },
  { id: 'grammar', label: 'Ngữ pháp' },
]);
const TYPE_LABEL = Object.freeze({ kanji: 'Hán tự', word: 'Từ vựng', grammar: 'Ngữ pháp' });
const FILTERS = Object.freeze([['', 'Tất cả'], ['kanji', 'Hán tự'], ['word', 'Từ vựng'], ['grammar', 'Ngữ pháp']]);
const EXAMPLES = Object.freeze(['喫茶店', 'kissaten', 'tiết kiệm', 'ものなら', 'cấm']);
const RECENT_LIMIT = 6;
const RESULT_LIMIT = 40;

let index = null;
let failedCategories = [];
let loading = null;
let open = null;

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

/** First lesson of each category, whose load brings in the whole category file. */
function categoryLeads() {
  const lessons = getLessons();
  return CATEGORIES.map(({ id, label }) => {
    const category = lessons?.categories?.find((item) => item.id === id);
    return { id, label, lessonId: category?.weeks?.[0]?.lessons?.[0]?.id || '' };
  }).filter((entry) => entry.lessonId);
}

/** Loads the three categories (once), then builds the index. Resolves with the categories that failed. */
function ensureIndex() {
  if (index && !failedCategories.length) return Promise.resolve(failedCategories);
  loading ||= (async () => {
    const leads = categoryLeads();
    const [statuses] = await Promise.all([
      Promise.all(leads.map((lead) => ensureLessonContent(lead.lessonId).catch(() => 'failed'))),
      loadHanViet().catch(() => null),
    ]);
    failedCategories = leads.filter((lead, position) => statuses[position] !== 'loaded').map((lead) => lead.label);
    index = buildItemIndex({
      lessons: getLessons(),
      getContent: getBookContent,
      getVietnamese: getVietnameseExplanation,
      getKanjiWordVietnamese,
      hanViet: (char) => formatHanViet(hanVietOf(char)),
    });
    return failedCategories;
  })().finally(() => { loading = null; });
  return loading;
}

const OPENERS = '[(（「【『';
const CLOSERS = '])）」】』';

/** Splits on line breaks and slashes that are not inside brackets or quotes. */
function topLevelParts(value) {
  const parts = [];
  let depth = 0;
  let current = '';
  for (const ch of String(value ?? '')) {
    if (OPENERS.includes(ch)) depth += 1;
    else if (CLOSERS.includes(ch)) depth = Math.max(0, depth - 1);
    if (!depth && (ch === '\n' || ch === '/' || ch === '／')) {
      parts.push(current);
      current = '';
    } else current += ch;
  }
  parts.push(current);
  return parts.map((part) => part.replace(/\s+/g, ' ').trim());
}

/**
 * The book prints some words with their example on the next line ("学者\n言語学者") or
 * with alternatives side by side ("同僚 / 仕事仲間"). The first form is the headword;
 * the rest follow on a quieter line. A lone particle line ("を") stays with its word.
 * The reading is split the same way when it lines up with the forms, else kept whole.
 */
export function splitHeadword(jp, reading = '') {
  const forms = topLevelParts(jp);
  const readings = topLevelParts(reading);
  const groups = [];
  forms.forEach((form, position) => {
    if (!form) return;
    if (groups.length && /^[\u3041-\u309F]{1,2}$/.test(form)) groups[groups.length - 1].push(position);
    else groups.push([position]);
  });
  const join = (list, group) => group.map((position) => list[position] || '').join('');
  const aligned = readings.length === forms.length && forms.length > 1;
  return {
    head: groups.length ? join(forms, groups[0]) : '',
    reading: aligned ? join(readings, groups[0]) : String(reading ?? '').replace(/\s+/g, ' ').trim(),
    rest: groups.slice(1).map((group) => join(forms, group)),
  };
}

function lessonPlace(item) {
  const found = findLesson(item.lessonId);
  const category = CATEGORIES.find((entry) => entry.id === item.categoryId)?.label || '';
  return `${category} · Tuần ${found?.week?.week ?? item.week} · Ngày ${found?.lesson?.day ?? item.day}`;
}

function readingMarkup(item) {
  if (item.type === 'kanji') {
    const chips = [['音', item.on], ['訓', item.kun]].map(([label, value]) => {
      const readings = splitKanjiReadings(value).map(formatKanjiReading);
      return readings.length ? `<span class="learn-result__kana"><span class="learn-result__kana-label">${label}</span> ${escapeHtml(readings.join('、'))}</span>` : '';
    }).join('');
    return chips + (item.hanviet ? `<span class="learn-result__hanviet" lang="vi">${escapeHtml(item.hanviet)}</span>` : '');
  }
  if (item.type === 'grammar') return item.connection ? `<span class="learn-result__kana">${renderFurigana(item.connection.split('\n')[0])}</span>` : '';
  const { head, reading } = splitHeadword(item.jp, item.reading);
  const plainJp = head.replace(/\{([^{}|]+)\|[^{}]+\}/g, '$1');
  return reading && reading !== plainJp ? `<span class="learn-result__kana">${escapeHtml(reading)}</span>` : '';
}

function learningContext(item) {
  try {
    const reviews = learningState.getReviews().filter((review) => review.lessonId === item.lessonId);
    const due = reviews.filter((review) => Date.parse(review.dueAt) <= dueCutoff(new Date())).length;
    const wrong = reviews.filter((review) => (Number(review.lapses) || 0) > 0 || review.lastResult === 'wrong').length;
    const parts = [];
    if (due) parts.push(`${due} mục đến hạn trong bài`);
    if (wrong) parts.push(`${wrong} mục từng sai trong bài`);
    return parts.length ? `<span class="learn-result__context">${escapeHtml(parts.join(' · '))}</span>` : '';
  } catch { return ''; }
}

function resultMarkup(item, position, selected) {
  const meaning = item.meaning || (item.meaningEn ? `EN · ${item.meaningEn}` : '');
  const split = item.type === 'word' ? splitHeadword(item.jp, item.reading) : null;
  const headword = item.type === 'grammar'
    ? renderFurigana(item.jp).replace(/&lt;s&gt;/g, '<s>').replace(/&lt;\/s&gt;/g, '</s>')
    : escapeHtml(split ? split.head : item.jp);
  const alternatives = split?.rest.length ? `<span class="learn-result__alt" lang="ja"><span class="sr-only" lang="vi">Cũng ghi: </span>${split.rest.map(escapeHtml).join('<span aria-hidden="true"> · </span>')}</span>` : '';
  return `
    <li class="learn-result" role="option" id="learn-result-${position}" data-result="${position}" aria-selected="${selected}" data-type="${item.type}">
      <span class="learn-result__head">
        <span class="learn-result__jp" lang="ja">${headword}</span>
        <span class="learn-result__type">${TYPE_LABEL[item.type]}</span>
      </span>
      <span class="learn-result__reading" lang="ja">${readingMarkup(item)}</span>
      ${alternatives}
      ${meaning ? `<span class="learn-result__meaning"${item.meaning ? '' : ' lang="en"'}>${escapeHtml(meaning)}</span>` : ''}
      ${learningContext(item)}
      <span class="learn-result__where">${item.type === 'kanji' ? '<span class="learn-result__detail">Chi tiết chữ</span> · ' : ''}${escapeHtml(lessonPlace(item))}${item.alsoIn.length ? ` · và ${item.alsoIn.length} bài khác` : ''}</span>
    </li>`;
}

function dialogMarkup() {
  return `
    <div class="modal-overlay active learn-search-overlay" data-learn-search-dialog>
      <section class="learn-search" role="dialog" aria-modal="true" aria-labelledby="learn-search-title">
        <header class="learn-search__head">
          <h2 id="learn-search-title" class="learn-search__title"><span lang="ja">検索</span> · Tra cứu nhanh</h2>
          <button type="button" class="modal-close" data-learn-search-close aria-label="Đóng tra cứu">×</button>
        </header>
        <div class="learn-search__field">
          <span class="learn-search__icon" aria-hidden="true">⌕</span>
          <input type="search" class="learn-search__input" data-learn-search-input role="combobox" aria-expanded="true"
            aria-controls="learn-search-list" aria-autocomplete="list" aria-describedby="learn-search-status"
            aria-label="Tìm kanji, từ vựng hoặc ngữ pháp" placeholder="Chữ Nhật, romaji, âm Hán Việt hoặc nghĩa…"
            autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="go">
        </div>
        <fieldset class="learn-search__filters">
          <legend class="sr-only">Lọc theo loại</legend>
          ${FILTERS.map(([value, label]) => `<label class="learn-filter"><input type="radio" name="learn-search-type" value="${value}" data-learn-search-type${value ? '' : ' checked'}><span>${label}</span></label>`).join('')}
        </fieldset>
        <p class="learn-search__status" id="learn-search-status" role="status" aria-live="polite" data-learn-search-status></p>
        <div class="learn-search__body" data-learn-search-body>
          <ul class="learn-search__list" id="learn-search-list" role="listbox" aria-label="Kết quả tra cứu" data-learn-search-list></ul>
        </div>
        <footer class="learn-search__foot">
          <span class="learn-search__speak" data-learn-speak></span>
          <a class="learn-link learn-search__drill" href="#/grammar" data-learn-drill hidden></a>
          <span class="learn-search__keys" aria-hidden="true"><kbd>↑</kbd><kbd>↓</kbd> chọn <kbd>Enter</kbd> mở <kbd>Esc</kbd> đóng</span>
          <button type="button" class="learn-link" data-learn-shortcuts>Phím tắt <kbd aria-hidden="true">?</kbd></button>
        </footer>
      </section>
    </div>`;
}

function recentItems() {
  const ids = Array.isArray(readLearningPrefs().recentSearch) ? readLearningPrefs().recentSearch : [];
  if (!index) return [];
  const byId = new Map(index.map((item) => [item.id, item]));
  return ids.map((id) => byId.get(id)).filter(Boolean).map((item) => ({ ...item, alsoIn: [] }));
}

function rememberItem(item) {
  const ids = Array.isArray(readLearningPrefs().recentSearch) ? readLearningPrefs().recentSearch : [];
  updateLearningPrefs({ recentSearch: [item.id, ...ids.filter((id) => id !== item.id)].slice(0, RECENT_LIMIT) });
}

/** Opens the search dialog (or focuses it if it is already open). */
export function openQuickSearch({ trigger = null, query = '' } = {}) {
  if (open) {
    open.input.focus();
    return open;
  }
  const host = document.createElement('div');
  host.innerHTML = dialogMarkup();
  const overlay = host.firstElementChild;
  document.body.append(overlay);
  const input = overlay.querySelector('[data-learn-search-input]');
  const list = overlay.querySelector('[data-learn-search-list]');
  const status = overlay.querySelector('[data-learn-search-status]');
  let results = [];
  let selected = 0;
  let type = '';
  let timer = 0;
  let mode = 'empty';

  const close = ({ restoreFocus = true } = {}) => {
    if (!open) return;
    clearTimeout(timer);
    open = null;
    dialog.release({ restoreFocus });
    overlay.remove();
  };
  const dialog = activateModalDialog(overlay, { trigger, initialFocus: input, onEscape: () => close() });

  const select = (position, { scroll = true } = {}) => {
    if (!results.length) {
      input.setAttribute('aria-activedescendant', '');
      return;
    }
    selected = (position + results.length) % results.length;
    list.querySelectorAll('[role="option"]').forEach((option) => {
      const isSelected = Number(option.dataset.result) === selected;
      option.setAttribute('aria-selected', String(isSelected));
      if (isSelected && scroll) option.scrollIntoView({ block: 'nearest' });
    });
    input.setAttribute('aria-activedescendant', `learn-result-${selected}`);
    syncDrill();
  };

  // v55: a grammar pattern can be drilled straight from here (js/grammar-drills.js).
  // v56: a word of a vocabulary lesson too (js/vocab-drills.js), and any word can be heard (🔊).
  const drill = overlay.querySelector('[data-learn-drill]');
  const speakSlot = overlay.querySelector('[data-learn-speak]');
  const syncDrill = () => {
    const item = results[selected];
    const word = item?.type === 'word' ? String(item.jp || '').split('\n')[0].split(/[／/]/)[0].trim() : '';
    speakSlot.innerHTML = word ? speakButton(word, { say: spokenWord(item.jp, item.reading), label: word, className: 'learn-search__speak-btn' }) : '';
    const grammar = item?.type === 'grammar' && Number.isInteger(item.target?.index);
    const vocab = item?.type === 'word' && item.target?.kind === 'vocab' && Number.isInteger(item.target?.index);
    drill.hidden = !grammar && !vocab;
    if (grammar) {
      drill.href = `#/grammar/cloze/${encodeURIComponent(`${item.lessonId}:${item.target.index}`)}`;
      drill.innerHTML = `Luyện mẫu <span lang="ja">${renderFurigana(String(item.jp).split('\n')[0]).replace(/&lt;\/?s&gt;/g, '')}</span> <span aria-hidden="true">→</span>`;
    } else if (vocab) {
      drill.href = `#/vocab/type/${encodeURIComponent(`${item.lessonId}:${item.target.index}`)}`;
      drill.innerHTML = `Luyện từ <span lang="ja">${escapeHtml(word || item.jp)}</span> <span aria-hidden="true">→</span>`;
    }
  };

  const paintEmpty = () => {
    const recent = recentItems();
    results = recent;
    mode = 'empty';
    const examples = `<div class="learn-search__examples"><p class="learn-search__hint">Thử gõ:</p>${EXAMPLES.map((example) => `<button type="button" class="learn-chip" data-learn-example="${escapeHtml(example)}"${/[a-zà-ỹ]/i.test(example) ? '' : ' lang="ja"'}>${escapeHtml(example)}</button>`).join('')}</div>`;
    list.innerHTML = recent.map((item, position) => resultMarkup(item, position, position === 0)).join('');
    list.hidden = !recent.length;
    list.setAttribute('aria-label', 'Đã mở gần đây');
    overlay.querySelector('.learn-search__examples')?.remove();
    overlay.querySelector('.learn-search__recent-title')?.remove();
    if (recent.length) list.insertAdjacentHTML('beforebegin', '<p class="learn-search__recent-title">Đã mở gần đây</p>');
    list.insertAdjacentHTML('afterend', examples);
    selected = 0;
    input.setAttribute('aria-activedescendant', recent.length ? 'learn-result-0' : '');
    syncDrill();
  };

  const run = () => {
    const query = input.value.trim();
    overlay.querySelector('.learn-search__examples')?.remove();
    overlay.querySelector('.learn-search__recent-title')?.remove();
    if (!query) {
      status.textContent = index ? '' : 'Đang tải dữ liệu sách…';
      paintEmpty();
      return;
    }
    if (!index) {
      status.textContent = 'Đang tải dữ liệu sách…';
      list.innerHTML = '';
      return;
    }
    mode = 'results';
    results = searchItems(index, query, { type, limit: RESULT_LIMIT });
    list.hidden = !results.length;
    list.setAttribute('aria-label', 'Kết quả tra cứu');
    list.innerHTML = results.map((item, position) => resultMarkup(item, position, position === 0)).join('');
    const partial = failedCategories.length ? ` Chưa tải được phần ${failedCategories.join(', ')} (có thể do mất mạng) nên kết quả có thể thiếu.` : '';
    status.textContent = results.length
      ? `${results.length >= RESULT_LIMIT ? `${RESULT_LIMIT}+` : results.length} kết quả.${partial}`
      : `Không tìm thấy “${query}”. Thử cách viết khác: chữ Nhật, romaji hoặc nghĩa tiếng Việt.${partial}`;
    selected = 0;
    input.setAttribute('aria-activedescendant', results.length ? 'learn-result-0' : '');
    list.scrollTop = 0;
    syncDrill();
  };

  const choose = (position) => {
    const item = results[position];
    if (!item) return;
    rememberItem(item);
    close({ restoreFocus: false });
    // v54: a kanji opens its detail sheet (readings, words, the learner's own state), which
    // links on to the lesson; focus goes back to what opened the search when it closes.
    if (item.type === 'kanji') {
      void import('./kanji-detail.js').then((module) => module.openKanjiDetail({ char: item.jp, trigger }))
        .catch(() => openItem(item));
      return;
    }
    openItem(item);
  };

  input.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(run, 90);
  });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      select(selected + (event.key === 'ArrowDown' ? 1 : -1));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      clearTimeout(timer);
      if (mode === 'results' || !input.value.trim()) {
        if (input.value.trim() && !results.length) run();
        choose(selected);
      }
    } else if (event.key === 'Home' && event.ctrlKey) {
      select(0);
    }
  });
  overlay.addEventListener('change', (event) => {
    if (!event.target.matches('[data-learn-search-type]')) return;
    type = event.target.value;
    run();
    input.focus();
  });
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay || event.target.closest('[data-learn-search-close]')) {
      close();
      return;
    }
    // The shortcut sheet opens in its place (js/learning-features.js handles the click).
    if (event.target.closest('[data-learn-shortcuts]')) {
      close({ restoreFocus: false });
      return;
    }
    const example = event.target.closest('[data-learn-example]');
    if (example) {
      input.value = example.dataset.learnExample;
      run();
      input.focus();
      return;
    }
    if (event.target.closest('[data-learn-drill]')) {
      const item = results[selected];
      if (item) rememberItem(item);
      close({ restoreFocus: false });
      return;
    }
    const option = event.target.closest('[data-result]');
    if (option) choose(Number(option.dataset.result));
  });

  open = { overlay, input, close };
  input.value = query;
  run();
  ensureIndex().then(() => {
    if (open?.overlay !== overlay) return;
    run();
  }, () => {
    if (open?.overlay === overlay) status.textContent = 'Không tải được dữ liệu sách. Kiểm tra kết nối rồi mở lại.';
  });
  return open;
}

// --- opening an item ---------------------------------------------------------------

/** Where an item sits in the rendered lesson. */
export function itemSelector(target) {
  if (target.kind === 'kanji') return { selector: '.kanji-grid > .kanji-item', index: target.index };
  if (target.kind === 'kanji-word') return { selector: '.kanji-grid > .kanji-item', index: target.index, sub: '.kanji-word-list > li', subIndex: target.sub };
  if (target.kind === 'vocab') return { selector: '.vocab-list > .vocab-item', index: target.index };
  return { selector: '.grammar-point', index: target.index };
}

function findItemElement(lessonRoot, target) {
  const { selector, index: position, sub, subIndex } = itemSelector(target);
  const element = lessonRoot.querySelectorAll(selector)[position];
  return sub ? element?.querySelectorAll(sub)[subIndex] || element : element;
}

let pendingHighlight = 0;

/** Opens the item's lesson and brings the item into view, marked for a moment. */
export function openItem(item) {
  const hash = `#/lesson/${encodeURIComponent(item.lessonId)}`;
  const token = ++pendingHighlight;
  navigate(hash);
  const started = Date.now();
  const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  // The lesson renders after its module loads; the router then scrolls to the top and
  // focuses the heading. Wait for both, then move to the item.
  const attempt = () => {
    if (token !== pendingHighlight || location.hash !== hash) return;
    const page = document.querySelector('#app .lesson-page');
    const element = page && document.getElementById('app').getAttribute('aria-busy') !== 'true' ? findItemElement(page, item.target) : null;
    if (!element) {
      if (Date.now() - started < 10_000) setTimeout(attempt, 120);
      return;
    }
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (token !== pendingHighlight) return;
      element.classList.remove('is-search-hit');
      void element.offsetWidth;
      element.classList.add('is-search-hit');
      if (!element.hasAttribute('tabindex')) element.setAttribute('tabindex', '-1');
      element.scrollIntoView({ block: 'center', behavior: reduceMotion ? 'auto' : 'smooth' });
      element.focus({ preventScroll: true });
      setTimeout(() => element.classList.remove('is-search-hit'), 2600);
    }));
  };
  setTimeout(attempt, 60);
}

// --- shortcut sheet -------------------------------------------------------------------

const SHORTCUTS = Object.freeze([
  ['Mọi nơi', [
    [['Ctrl', 'K'], 'Tra cứu nhanh kanji, từ vựng, ngữ pháp (⌘ K trên Mac)'],
    [['/'], 'Tra cứu nhanh'],
    [['?'], 'Mở bảng phím tắt này'],
  ]],
  ['Câu hỏi', [
    [['1', '…', '9'], 'Chọn đáp án theo số (trong bài: câu đang thấy trên màn hình)'],
    [['Enter'], 'Kiểm tra câu chọn nhiều / sắp xếp, hoặc sang câu tiếp theo'],
    [['←', '↑', '→', '↓'], 'Di chuyển giữa các đáp án'],
  ]],
  ['Nghe hiểu', [
    [['Space'], 'Phát / tạm dừng audio'],
    [['←', '→'], 'Lùi / tới 3 giây'],
    [['L'], 'Đặt điểm A, điểm B, rồi bỏ lặp'],
    [[',', '.'], 'Chậm hơn / nhanh hơn (0,75× · 1× · 1,25×)'],
  ]],
]);

export function openShortcutHelp({ trigger = null } = {}) {
  if (document.querySelector('[data-learn-shortcuts-dialog]')) return;
  const mac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || '');
  const host = document.createElement('div');
  host.innerHTML = `
    <div class="modal-overlay active learn-keys-overlay" data-learn-shortcuts-dialog>
      <section class="modal-card learn-keys" role="dialog" aria-modal="true" aria-labelledby="learn-keys-title">
        <header class="modal-header">
          <h2 id="learn-keys-title"><span lang="ja">ショートカット</span> · Phím tắt</h2>
          <button type="button" class="modal-close" data-learn-keys-close aria-label="Đóng bảng phím tắt">×</button>
        </header>
        <div class="modal-body learn-keys__body" role="region" aria-label="Danh sách phím tắt" tabindex="0">
          ${SHORTCUTS.map(([title, rows]) => `
            <section class="learn-keys__group">
              <h3 class="learn-keys__heading">${title}</h3>
              <dl class="learn-keys__list">
                ${rows.map(([keys, text]) => `<div><dt>${keys.map((key) => (key === '…' ? '<span aria-hidden="true">…</span>' : `<kbd>${escapeHtml(mac && key === 'Ctrl' ? '⌘' : key)}</kbd>`)).join(' ')}</dt><dd>${escapeHtml(text)}</dd></div>`).join('')}
              </dl>
            </section>`).join('')}
          <p class="learn-keys__note">Phím tắt không chạy khi bạn đang gõ chữ trong một ô nhập.</p>
        </div>
      </section>
    </div>`;
  const overlay = host.firstElementChild;
  document.body.append(overlay);
  let dialog = null;
  const close = () => {
    dialog?.release();
    overlay.remove();
  };
  dialog = activateModalDialog(overlay, { trigger, onEscape: close });
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay || event.target.closest('[data-learn-keys-close]')) close();
  });
}
