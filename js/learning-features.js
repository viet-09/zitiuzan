// js/learning-features.js — the always-on side of the study tools, started once from
// js/app.js. It stays small: every tool's code loads the first time it is needed.
//   · Sổ lỗi sai: every recorded answer, wherever it was given, is fed to the notebook
//     (js/mistake-notebook.js), so a wrong answer is filed and three right ones in a row
//     move it to "Đã thuộc".
//   · Listening: each listening track that appears gets the practice bar
//     (js/listening-tools.js).
//   · Quick search: Ctrl/⌘ K, "/" or the masthead button (js/quick-search.js).
//   · Kanji detail: any [data-kanji-detail="字"] button opens that kanji's sheet
//     (js/kanji-detail.js), e.g. from the Sổ lỗi sai.
//   · Network: a quiet "Ngoại tuyến" mark in the masthead while the device is offline
//     (lessons already opened keep working; progress syncs when the connection is back).
//   · Keyboard: "?" lists the shortcuts; on a lesson page 1–9 answer the question in view
//     and Enter checks it or moves on to the next one.

import { REVIEW_RECORDED_EVENT } from './learning-state.js';
import { ROUTE_CHANGED_EVENT, ifStillHere } from './router.js';
import { notebookStore } from './mistake-notebook.js';

let installed = false;
let listening = null;
let searchModule = null;

const loadListening = () => (listening ||= import('./listening-tools.js').catch((error) => {
  listening = null;
  throw error;
}));
const loadSearch = () => (searchModule ||= import('./quick-search.js').catch((error) => {
  searchModule = null;
  throw error;
}));

export function openQuickSearch(options = {}) {
  return loadSearch().then((module) => module.openQuickSearch(options)).catch((error) => {
    console.warn('[search] could not open:', error?.message || error);
  });
}

export function openShortcutHelp(options = {}) {
  return loadSearch().then((module) => module.openShortcutHelp(options)).catch((error) => {
    console.warn('[shortcuts] could not open:', error?.message || error);
  });
}

const route = () => document.documentElement.dataset.route || 'dashboard';

function isTyping(target) {
  return Boolean(target?.closest?.('input, textarea, select, [contenteditable=""], [contenteditable="true"]'));
}

function dialogOpen() {
  // An open dialog of any kind (settings, a word popup, the sign-in gate) keeps its keys.
  return Boolean(document.querySelector('.modal-overlay.active, .auth-modal, [aria-modal="true"]:not([hidden]), [role="dialog"][aria-modal="true"]'));
}

// --- answer keys on lesson pages ---

const isShown = (element) => !element.closest('[hidden]') && element.getClientRects().length > 0;

/** The question number keys act on: the one holding focus, else the first unanswered one in view. */
export function currentQuestion(doc = document) {
  const focused = doc.activeElement?.closest?.('.lesson-page .quiz-question:not(.is-answered)');
  if (focused && isShown(focused)) return focused;
  const top = 64;
  const bottom = window.innerHeight || doc.documentElement.clientHeight;
  return [...doc.querySelectorAll('#app .lesson-page .quiz-question:not(.is-answered)')]
    .find((question) => {
      if (!isShown(question)) return false;
      const rect = question.getBoundingClientRect();
      return rect.bottom > top && rect.top < bottom - 40;
    }) || null;
}

function answerButtons(question) {
  const prices = [...question.querySelectorAll('.price-tag')].filter(isShown);
  return prices.length ? prices : [...question.querySelectorAll('.quiz-option')].filter((button) => !button.closest('[hidden]'));
}

function focusQuestion(question) {
  question.scrollIntoView({ block: 'center', behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  const target = answerButtons(question).find((button) => !button.disabled)
    || question.querySelector('button:not(:disabled)');
  target?.focus({ preventScroll: true });
}

function handleLessonKey(event) {
  if (route() !== 'lesson') return false;
  const key = event.key;
  if (/^[1-9]$/.test(key)) {
    const question = currentQuestion();
    if (!question) return false;
    const button = answerButtons(question)[Number(key) - 1];
    if (!button) return false;
    event.preventDefault();
    if (!button.disabled) button.click();
    // An answered question loses its focused button; keep focus on it so Enter moves on.
    if (question.classList.contains('is-answered')) {
      if (!question.hasAttribute('tabindex')) question.setAttribute('tabindex', '-1');
      question.focus({ preventScroll: true });
    } else if (!question.contains(document.activeElement)) {
      button.focus({ preventScroll: true });
    }
    return true;
  }
  if (key === 'Enter') {
    const target = event.target;
    if (target?.closest?.('button, a, summary, [role="radio"], [role="option"]') && !target.matches('.quiz-question')) return false;
    const holder = target?.closest?.('.lesson-page .quiz-question') || null;
    const current = holder || currentQuestion();
    const check = current?.querySelector('[data-action="quiz-check"]:not(:disabled)');
    if (check && !current.classList.contains('is-answered')) {
      event.preventDefault();
      check.click();
      current.setAttribute('tabindex', '-1');
      current.focus({ preventScroll: true });
      return true;
    }
    const all = [...document.querySelectorAll('#app .lesson-page .quiz-question')].filter(isShown);
    const from = holder ? all.indexOf(holder) : -1;
    const next = all.slice(from + 1).find((question) => !question.classList.contains('is-answered'));
    if (!next || !holder) return false;
    event.preventDefault();
    focusQuestion(next);
    return true;
  }
  return false;
}

function onKeyDown(event) {
  if (event.defaultPrevented) return;
  const key = event.key;
  const typing = isTyping(event.target);
  if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && key.toLowerCase() === 'k') {
    if (dialogOpen()) return;
    event.preventDefault();
    void openQuickSearch({ trigger: document.activeElement });
    return;
  }
  if (event.ctrlKey || event.metaKey || event.altKey || typing || dialogOpen()) return;
  if (key === '/') {
    event.preventDefault();
    void openQuickSearch({ trigger: document.activeElement });
    return;
  }
  if (key === '?') {
    event.preventDefault();
    void openShortcutHelp({ trigger: document.activeElement });
    return;
  }
  if (event.repeat) {
    if (key === 'Enter' && route() === 'lesson') event.preventDefault();
    return;
  }
  handleLessonKey(event);
}

// --- listening bars ---

function enhanceListening(root) {
  if (!root?.querySelector?.('audio[data-lesson-audio-key]:not([data-listen-enhanced])')) return;
  void loadListening().then((module) => module.enhanceAll(root)).catch((error) => {
    console.warn('[listening] tools unavailable:', error?.message || error);
  });
}

function watchApp() {
  const app = document.getElementById('app');
  if (!app || typeof MutationObserver !== 'function') return;
  let queued = false;
  const observer = new MutationObserver(() => {
    if (queued) return;
    queued = true;
    queueMicrotask(() => {
      queued = false;
      enhanceListening(app);
      addLessonShortcutButton(app);
      if (app.querySelector('[data-answer-explanation-ai][data-state="loading"], [data-near-miss-hint]:not([data-state])')) {
        void import('./answer-explanation.js').then((module) => module.hydrateAnswerExplanations(app)).catch(() => {});
      }
    });
  });
  observer.observe(app, { childList: true, subtree: true });
  enhanceListening(app);
}

/** A "?" in the lesson's local navigation, for keyboards (hidden on touch screens by CSS). */
function addLessonShortcutButton(app) {
  const nav = app.querySelector('.lesson-local-nav');
  if (!nav || nav.querySelector('[data-learn-shortcuts]') || !nav.querySelector('.quiz-question, [data-lesson-practice-link]')) return;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'learn-keys-btn';
  button.dataset.learnShortcuts = '';
  button.setAttribute('aria-label', 'Phím tắt khi học');
  button.title = 'Phím tắt (?)';
  button.innerHTML = '<span aria-hidden="true">⌨</span>';
  const progress = nav.querySelector('.lesson-local-progress');
  if (progress) progress.before(button);
  else nav.append(button);
}

// --- notebook ---

function onReviewRecorded(event) {
  const review = event.detail?.review;
  if (!review) return;
  const cleared = notebookStore.record(review);
  // In the notebook's own drill the page says it; elsewhere a quiet note does.
  if (cleared && route() !== 'mistakes') showLearnedToast();
}

function showLearnedToast() {
  document.querySelector('.learn-toast')?.remove();
  const toast = document.createElement('div');
  toast.className = 'learn-toast';
  toast.setAttribute('role', 'status');
  toast.innerHTML = `<span class="learn-toast__mark" lang="ja" aria-hidden="true">覚</span>
    <span><strong>Đã thuộc một lỗi sai</strong> Đúng 3 lần liên tiếp — câu này rời Sổ lỗi sai.</span>
    <a class="learn-toast__link" href="#/mistakes">Xem sổ</a>`;
  document.body.append(toast);
  setTimeout(() => toast.remove(), 6000);
}

// --- network ---

/** Show or clear the masthead's offline mark; `announce` says it out loud on a change. */
export function paintNetworkStatus({ online = navigator.onLine !== false, announce = false } = {}) {
  const bar = document.querySelector('.masthead-bar');
  document.documentElement.toggleAttribute('data-offline', !online);
  let mark = document.querySelector('[data-network-status]');
  if (!bar) return;
  clearTimeout(paintNetworkStatus.timer);
  if (!mark) {
    mark = document.createElement('span');
    mark.className = 'network-status';
    mark.dataset.networkStatus = '';
    mark.setAttribute('role', 'status');
    bar.insertBefore(mark, bar.querySelector('.masthead-date'));
  }
  if (!online) {
    document.documentElement.setAttribute('data-network-mark', '');
    mark.hidden = false;
    mark.innerHTML = '<span class="network-status__dot" aria-hidden="true"></span>Ngoại tuyến<span class="sr-only">: bài đã mở vẫn học được, tiến độ sẽ đồng bộ khi có mạng.</span>';
    mark.title = 'Bài đã mở vẫn học được; tiến độ sẽ đồng bộ khi có mạng.';
  } else if (announce) {
    // Back online: say so briefly, then step aside.
    document.documentElement.setAttribute('data-network-mark', '');
    mark.hidden = false;
    mark.classList.add('is-back');
    mark.innerHTML = '<span class="network-status__dot" aria-hidden="true"></span>Đã có mạng<span class="sr-only">, đang đồng bộ tiến độ.</span>';
    mark.removeAttribute('title');
    paintNetworkStatus.timer = setTimeout(() => { document.documentElement.removeAttribute('data-network-mark'); mark.hidden = true; mark.classList.remove('is-back'); mark.textContent = ''; }, 3000);
    return;
  } else {
    document.documentElement.removeAttribute('data-network-mark');
    mark.hidden = true;
    mark.textContent = '';
  }
  mark.classList.remove('is-back');
}

export function installLearningFeatures() {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  window.addEventListener(REVIEW_RECORDED_EVENT, onReviewRecorded);
  document.addEventListener('keydown', onKeyDown);
  document.addEventListener('click', (event) => {
    const search = event.target.closest?.('[data-learn-search]');
    if (search) {
      event.preventDefault();
      void openQuickSearch({ trigger: search });
      return;
    }
    const help = event.target.closest?.('[data-learn-shortcuts]');
    if (help) {
      event.preventDefault();
      void openShortcutHelp({ trigger: help });
      return;
    }
    const kanji = event.target.closest?.('[data-kanji-detail]');
    if (kanji) {
      event.preventDefault();
      void import('./kanji-detail.js').then(ifStillHere((module) => module.openKanjiDetail({ char: kanji.dataset.kanjiDetail, trigger: kanji })))
        .catch((error) => console.warn('[kanji] could not open:', error?.message || error));
    }
  });
  window.addEventListener('offline', () => paintNetworkStatus({ online: false, announce: true }));
  window.addEventListener('online', () => paintNetworkStatus({ online: true, announce: true }));
  if (navigator.onLine === false) paintNetworkStatus({ online: false });
  window.addEventListener(ROUTE_CHANGED_EVENT, () => {
    listening?.then((module) => module.resetListening()).catch(() => {});
  });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', watchApp, { once: true });
  else watchApp();
}
