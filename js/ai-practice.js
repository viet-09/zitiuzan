// AI-written practice questions the learner kept (v58): listed in the Sổ lỗi
// sai as AI, synced since v99, never in the SRS schedule or the book's count.

import { announceStudyStateChange } from './account-storage.js';
import { renderFurigana } from './furigana.js';
import { escapeHtml } from './html.js';
import { renderAnswerExplanation } from './answer-explanation.js';

export const AI_PRACTICE_STORAGE_KEY = 'n2_ai_practice_v1';
export const AI_PRACTICE_MAX = 60;
// v105 deletion ledger (read by study-state-adapters).
export const AI_PRACTICE_SYNC_KEY = 'n2_ai_practice_sync_v1';


function read(storage) {
  try {
    const list = JSON.parse(storage?.getItem(AI_PRACTICE_STORAGE_KEY) || '[]');
    return Array.isArray(list) ? list.filter((item) => item && typeof item.prompt === 'string' && Array.isArray(item.options)) : [];
  } catch {
    return [];
  }
}

function write(storage, list) {
  try { storage?.setItem(AI_PRACTICE_STORAGE_KEY, JSON.stringify(list.slice(0, AI_PRACTICE_MAX))); } catch { /* storage full or blocked */ }
}

const sameQuestion = (a, b) => a.prompt === b.prompt && a.options.join('\u0000') === b.options.join('\u0000');

/** The device's store; `storage` is injectable for tests. */
export function createAiPracticeStore(storage = globalThis.localStorage) {
  return {
    list: () => read(storage),
    /** Adds a checked question (newest first); a question already kept is not added twice. */
    add(item, { lessonId = '', about = '', now = Date.now() } = {}) {
      if (!item || typeof item.prompt !== 'string' || !Array.isArray(item.options) || !Number.isInteger(item.answerIndex)
        || String(item.explanationVi || '').trim().length < 40) return null;
      const list = read(storage);
      const existing = list.find((entry) => sameQuestion(entry, item));
      if (existing) return existing;
      const entry = {
        id: `aip-${now.toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
        prompt: item.prompt.slice(0, 400),
        options: item.options.slice(0, 4).map((option) => String(option).slice(0, 120)),
        answerIndex: item.answerIndex,
        explanationVi: String(item.explanationVi || '').slice(0, 400),
        lessonId: /^[kvgrl][1-9]\d?d[1-9]\d?$/.test(lessonId) ? lessonId : '',
        about: String(about || '').slice(0, 120),
        addedAt: new Date(now).toISOString(),
        source: 'ai',
      };
      write(storage, [entry, ...list]);
      announceStudyStateChange({ key: 'aiPractice' });
      return entry;
    },
    remove(id, now = Date.now()) {
      const list = read(storage);
      const next = list.filter((entry) => entry.id !== id);
      if (next.length === list.length) return;
      write(storage, next);
      try {
        const ledger = JSON.parse(storage?.getItem(AI_PRACTICE_SYNC_KEY) || 'null') || {};
        ledger.deleted = Object.fromEntries(Object.entries({ ...(ledger.deleted || {}), [id]: now })
          .sort((a, b) => b[1] - a[1]).slice(0, 500));
        storage?.setItem(AI_PRACTICE_SYNC_KEY, JSON.stringify(ledger));
      } catch { /* deletion still holds here */ }
      announceStudyStateChange({ key: 'aiPractice' });
    },
  };
}

export const aiPracticeStore = createAiPracticeStore();

/** This page view's answers, by question id (not stored: answering again is the point). */
const answers = new Map();

function itemMarkup(entry) {
  const answered = answers.get(entry.id);
  const done = answered !== undefined;
  const options = entry.options.map((option, index) => {
    const classes = ['quiz-option'];
    if (done && index === entry.answerIndex) classes.push('is-correct');
    else if (done && index === answered) classes.push('is-incorrect');
    return `<button type="button" class="${classes.join(' ')}" data-aip-option="${escapeHtml(entry.id)}:${index}"${done ? ' disabled' : ''} lang="ja">${renderFurigana(option)}</button>`;
  }).join('');
  const feedback = done ? `<div class="quiz-explain ${answered === entry.answerIndex ? 'is-right' : 'is-wrong'}" role="status">
      <p><strong>${answered === entry.answerIndex ? 'Đúng.' : 'Chưa đúng.'}</strong> Đáp án: <span lang="ja">${renderFurigana(entry.options[entry.answerIndex])}</span></p>
      ${renderAnswerExplanation({
        isCorrect: answered === entry.answerIndex, correctAnswer: entry.options[entry.answerIndex],
        chosenAnswer: entry.options[answered], explanation: entry.explanationVi,
        questionId: `ai:${entry.id}`.slice(0, 100), prompt: entry.prompt, options: entry.options, source: 'ai',
        manualAi: !String(entry.explanationVi || '').trim(),
      })}
    </div>` : '';
  return `<li class="nb-item nb-ai-item" data-aip-item="${escapeHtml(entry.id)}">
    <p class="nb-item__prompt" lang="ja">${renderFurigana(entry.prompt)}</p>
    <div class="quiz-options" role="group" aria-label="Chọn một đáp án">${options}</div>
    ${feedback}
    <div class="nb-item__meta">
      <span class="nb-badge nb-badge--ai">AI tạo</span>
      ${entry.about ? `<span>Luyện giống: <span lang="ja">${escapeHtml(entry.about)}</span></span>` : ''}
      <button type="button" class="learn-link" data-aip-remove="${escapeHtml(entry.id)}">Xóa câu này</button>
    </div>
  </li>`;
}

/** The notebook's "Câu luyện do AI tạo" section, or '' when none was kept. */
export function aiPracticeSection(list = aiPracticeStore.list()) {
  if (!list.length) return '';
  return `<section class="nb-ai-practice" data-aip-section aria-labelledby="nb-ai-practice-title">
    <h2 class="subheading" id="nb-ai-practice-title">Câu luyện do AI tạo <span class="tutor-practice__badge">AI tạo</span></h2>
    <p class="nb-ai-practice__note">Gia sư AI viết các câu này theo lỗi sai của bạn. Chúng đồng bộ theo tài khoản của bạn giữa các máy, nhưng không vào lịch ôn và không phải câu của sách — nếu thấy câu nào sai, cứ xóa đi.</p>
    <ol class="nb-list">${list.map(itemMarkup).join('')}</ol>
  </section>`;
}

/**
 * Handles a click inside the section; returns true when it was one of its buttons.
 * Repaints the section in place.
 */
export function handleAiPracticeClick(target, root) {
  const option = target?.closest?.('[data-aip-option]');
  const remove = target?.closest?.('[data-aip-remove]');
  if (!option && !remove) return false;
  if (option) {
    const [id, index] = option.dataset.aipOption.split(':');
    if (!answers.has(id)) answers.set(id, Number(index));
  } else {
    aiPracticeStore.remove(remove.dataset.aipRemove);
    answers.delete(remove.dataset.aipRemove);
  }
  const section = root?.querySelector?.('[data-aip-section]');
  if (section) {
    const markup = aiPracticeSection();
    if (markup) section.outerHTML = markup;
    else section.remove();
  }
  return true;
}
