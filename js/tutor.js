// js/tutor.js AI text tutor chat: renders inside #app (or a sheet, js/tutor-context.js), persists the conversation
// via store.js, and renders Japanese via furigana.js.
//
// v58: the tutor never writes its own prompt. Each turn names a mode and sends the structured context built by
// js/tutor-context.js (the item asked about, the lesson, recent mistakes, the learner's note, preferences);
// gemini-proxy builds the prompt. The learner sees what was sent ("Gia sư đang xem: …") and can remove any part of
// it.
import { TUTOR_SYSTEM_PROMPT } from './config.js';
import { getLessons, getProgressMap, getTutorHistory, setTutorHistory, clearTutorHistory, getTutorContext, setTutorContext, getTutorMemory, setTutorMemory, } from './store.js';
import { renderFurigana } from './furigana.js';
import { storedSessionUser } from './supabase.js';
import { isPreview } from './preview-mode.js';
import { STORAGE_OWNER_KEY } from './account-storage.js';
import { AI_BUDGET_EVENT, aiBudgetLabel, aiServerProtocol, askAI, fetchAiBudget, lastAiBudget, lastLinesWithin, MAX_USER_TEXT_CHARS, openSettings, trimHistory, } from './gemini.js';
import { learningState } from './learning-state.js';
import { examHistoryStore } from './exam-history.js';
import { buildWeaknessProfile, formatWeaknessContext, calculateReadiness, examGuidance } from './learning-engine.js';
import { LEGACY_MEMORY_SYSTEM, buildTutorSystemPrompt, firstTutorRequest, normalizeTutorReply } from './tutor-prompt.js';
import { PRACTICE_ROUNDS, buildRequestContext, contextParts, contextSummary, readStoredContext, readTutorPrefs, validatePracticeItems, withoutPart, writeTutorPrefs, } from './tutor-context.js';
import { aiPracticeStore } from './ai-practice.js';
import { escapeHtml } from './html.js';
// How many new chat turns (user+model) pass between background memory refreshes.
const MEMORY_REFRESH_EVERY = 6;
let memoryRefreshInFlight = false;
/**
 * True after every MEMORY_REFRESH_EVERY / 2 learner messages. Counted in
 * learner turns, not in messages: a chat opens with the tutor's challenge, so
 * its length is always odd and "every 6 messages" by length never came round.
 */
export function shouldRefreshTutorMemory(chat) {
  const learnerTurns = (Array.isArray(chat) ? chat : []).filter((message) => message?.role === 'user').length;
  const every = MEMORY_REFRESH_EVERY / 2;
  return learnerTurns >= every && learnerTurns % every === 0;
}
const CLEAR_LABEL = '<span aria-hidden="true">🗑️ </span><span class="chat-btn-label">Xóa hội thoại</span>';
/**
 * The first press of "Xóa hội thoại" on a chat the learner has written in only asks again
 * (the chat cannot be brought back); a chat with nothing of theirs clears at once.
 * Returns the label for the armed button, or '' when it should clear now.
 */
export function clearConfirmLabel(chat, armed) {
  const learnerTurns = (Array.isArray(chat) ? chat : []).filter((message) => message?.role === 'user').length;
  if (armed || !learnerTurns) return '';
  return `Bấm lần nữa để xóa ${learnerTurns} câu đã hỏi`;
}
// Module state — one tutor view is mounted at a time.
let rootEl = null;
let history = [];
let isLoading = false;
let errorText = null;
let errorReason = '';
let storedContext = null;
let weaknessProfile = null;
let prefs = readTutorPrefs();
let mountToken = 0;
let budget = null;
let budgetListener = null;
/** The "Tạo 3 câu luyện tương tự" panel: idle | loading | ready | error. */
let practice = { status: 'idle', items: [], answers: {}, added: {}, error: '' };
// v59: which set of practice questions this conversation asked for ("Tạo 3 câu khác" asks
// for the next one; the server caches each set separately, so the next press gets new ones).
let practiceRound = 0;
/** The structured context of the next request (what the chip shows, minus what was removed). */
function requestContext(detail = 'short') {
  return buildRequestContext(storedContext, {
    weakness: weaknessProfile?.top || [],
    memory: getTutorMemory().trim(),
    prefs,
    detail,
  });
}
/**
 * The v57 lesson context, for a server not updated yet (js/gemini.js sends it only then):
 * what the learner removed from the chip is left out here too.
 */
function legacyLessonContext() {
  if (!storedContext) return null;
  const removed = new Set(storedContext.removed);
  const focus = removed.has('focus') ? null : storedContext.focus;
  if (removed.has('lesson') && !focus) return null;
  const lesson = removed.has('lesson') ? {} : { category: storedContext.category, title: storedContext.title, content: storedContext.content };
  return {
    ...lesson,
    ...(focus ? { focusedQuestion: {
      prompt: focus.prompt, options: focus.options, selectedAnswer: focus.chosen, correctAnswer: focus.answer,
      source: focus.source === 'book' || focus.source === 'exam' ? 'book-key' : 'unverified',
    } } : {}),
  };
}
/** The v57 system prompt, sent only while the server's protocol is unknown. */
function legacySystemPrompt() {
  if (aiServerProtocol() === 'new') return '';
  // The learner's display name is deliberately not an input — see buildTutorSystemPrompt.
  const exam = examGuidance(calculateReadiness({
    lessons: getLessons(), progress: getProgressMap(), reviews: learningState.getReviews(), examHistory: examHistoryStore.get(),
  }));
  const removed = new Set(storedContext?.removed || []);
  return buildTutorSystemPrompt({
    base: TUTOR_SYSTEM_PROMPT,
    memory: removed.has('memory') ? '' : getTutorMemory().trim(),
    lessonContext: legacyLessonContext(),
    weaknessContext: removed.has('mistakes') ? '' : [formatWeaknessContext(weaknessProfile),
      exam && `Khi người học muốn gợi ý luyện tập: ${exam} Không coi câu bỏ trống là lỗi. Không suy ra năng lực nghe từ văn bản. Ưu tiên câu hỏi hiện tại của người học.`,
    ].filter(Boolean).join('\n'),
  });
}
// Best-effort, silent background summary of the learner's habits/style so future sessions (and other lesson-seeded
// chats) can pick up where this one left off. Never blocks the visible conversation and never surfaces its own
// errors.
async function maybeRefreshMemory() {
  if (memoryRefreshInFlight || !shouldRefreshTutorMemory(history)) return;
  memoryRefreshInFlight = true;
  // The note belongs to the account that had this conversation: one that signed out meanwhile
  // must not hand it to the next learner, and an empty answer must not wipe the old note.
  const owner = readOwner();
  try {
    const priorMemory = getTutorMemory().trim();
    const recent = history.slice(-MEMORY_REFRESH_EVERY * 2);
    const head = `Ghi chú cũ (nếu có): ${priorMemory || '(chưa có)'}\n\nĐoạn hội thoại gần đây:\n`;
    // The proxy reads only the first MAX_USER_TEXT_CHARS: keep the newest turns that fit.
    const transcript = lastLinesWithin(
      recent.map((m) => `${m.role === 'user' ? 'Học viên' : 'Gia sư'}: ${m.text}`),
      MAX_USER_TEXT_CHARS - head.length,
    );
    const { text: summary } = await askAI({
      mode: 'tutor.memory',
      user: `${head}${transcript}`,
      legacy: { system: LEGACY_MEMORY_SYSTEM },
    });
    if (String(summary || '').trim() && readOwner() === owner) setTutorMemory(summary);
  } catch {
    // Silent — this is a nice-to-have, never worth surfacing an error for.
  } finally {
    memoryRefreshInFlight = false;
  }
}
/**
 * Render the tutor chat UI into `root`.
 * @param {HTMLElement} root
 */
export function renderTutor(root) {
  const token = ++mountToken;
  rootEl = root;
  isLoading = false;
  errorText = null;
  practice = { status: 'idle', items: [], answers: {}, added: {}, error: '' };
  practiceRound = 0;
  history = getTutorHistory();
  storedContext = readStoredContext(getTutorContext());
  prefs = readTutorPrefs();
  // A drill sends its learner to the tutor for a hint, not the answer.
  if (storedContext?.socratic && history.length === 0) prefs = { ...prefs, socratic: true };
  refreshWeakness();
  budget = lastAiBudget();
  root.innerHTML = shellTemplate();
  bindShellEvents();
  paintMessages();
  paintBudget();
  if (typeof window !== 'undefined') {
    if (budgetListener) window.removeEventListener(AI_BUDGET_EVENT, budgetListener);
    budgetListener = (event) => {
      if (token !== mountToken) return;
      budget = event.detail;
      paintBudget();
    };
    window.addEventListener(AI_BUDGET_EVENT, budgetListener);
  }
  if (isSignedIn()) void fetchAiBudget(); // another tab or a new day may have changed it
  // v108: opening the tutor never calls the AI on its own. Only an explicit "Hỏi gia sư…" tap (askFirst, consumed
  // here) or the learner's own message starts a turn; an empty chat otherwise waits with an ask button.
  if (history.length === 0 && storedContext?.askFirst) {
    const raw = getTutorContext() || {};
    setTutorContext({ ...raw, askFirst: false });
    storedContext = { ...storedContext, askFirst: false };
    fetchFirstChallenge(token);
  } else if (history.length > 0) scrollToBottom();
  return {
    cleanup() {
      if (mountToken === token) mountToken += 1;
      if (budgetListener && typeof window !== 'undefined') window.removeEventListener(AI_BUDGET_EVENT, budgetListener);
      budgetListener = null;
      if (typeof window !== 'undefined') window.speechSynthesis?.cancel();
    },
  };
}
function refreshWeakness() {
  const reviews = learningState.getReviews();
  const lessonId = storedContext?.removed.includes('lesson') ? '' : storedContext?.lessonId || '';
  weaknessProfile = buildWeaknessProfile(reviews, { lessonId, limit: 5 });
  if (!weaknessProfile.total && lessonId) weaknessProfile = buildWeaknessProfile(reviews, { limit: 5 });
}
// ---
// Shell (rendered once per renderTutor call)
// ---
/** "Gia sư đang xem: …" — what the next request carries, each part removable. */
function contextChipMarkup() {
  const parts = contextParts(requestContext(), storedContext);
  if (!parts.length) {
    return '<p class="tutor-context-chip tutor-context-chip--empty" data-tutor-context>Gia sư chưa xem dữ liệu học nào của bạn.</p>';
  }
  return `
    <details class="tutor-context-chip" data-tutor-context>
      <summary><span class="tutor-context-chip__eyebrow">Gia sư đang xem:</span> <span class="tutor-context-chip__summary" lang="ja">${escapeHtml(contextSummary(parts))}</span></summary>
      <ul class="tutor-context-chip__list">
        ${parts.map((item) => `<li><span><strong>${escapeHtml(item.label)}</strong> <span lang="ja">${escapeHtml(item.detail)}</span></span>
          <button type="button" class="learn-link" data-tutor-remove="${item.part}" aria-label="Bỏ ${escapeHtml(item.label.toLowerCase())} khỏi những gì gia sư xem">Bỏ</button></li>`).join('')}
      </ul>
      <p class="tutor-context-chip__note">Chỉ những mục này được gửi kèm câu hỏi của bạn. Bỏ mục nào thì từ câu sau gia sư không còn thấy mục đó.</p>
    </details>`;
}
function prefsMarkup() {
  const hasFocus = Boolean(requestContext().focus);
  return `
    <div class="tutor-prefs" data-tutor-prefs>
      <label class="tutor-prefs__lang">
        <select data-tutor-lang aria-label="Giải thích bằng">
          <option value="vi"${prefs.lang === 'vi' ? ' selected' : ''}>Tiếng Việt</option>
          <option value="ja"${prefs.lang === 'ja' ? ' selected' : ''} lang="ja">やさしい日本語</option>
        </select>
      </label>
      ${hasFocus ? `<label class="tutor-prefs__hint"><input type="checkbox" data-tutor-socratic${prefs.socratic ? ' checked' : ''}> Gợi ý thay vì đáp án</label>` : ''}
    </div>`;
}
function shellTemplate() {
  // With a question open the hint switch needs the row of its own; otherwise one row holds every control.
  const hasFocus = Boolean(requestContext().focus);
  return `
    <div class="chat-wrap">
      <h1 class="sr-only" data-route-heading>Gia sư AI</h1>
      ${contextChipMarkup()}
      <div class="chat-toolbar">
        ${storedContext?.lessonId || storedContext?.focus ? '' : '<a href="#/voice" class="chat-settings-btn">Luyện nói</a>'}
        ${hasFocus ? '' : prefsMarkup()}
        <button type="button" id="tutor-clear-btn" class="chat-clear-btn" title="Xóa hội thoại">${CLEAR_LABEL}</button>
        <button type="button" id="tutor-settings-btn" class="chat-settings-btn" title="Cài đặt"><span aria-hidden="true">⚙ </span><span class="chat-btn-label">Cài đặt</span></button>
      </div>
      ${hasFocus ? prefsMarkup() : ''}
      <div class="chat-messages" id="tutor-messages" role="log" aria-live="polite" aria-relevant="additions text"></div>
      <p class="tutor-budget" data-tutor-budget hidden></p>
      <form class="chat-input-row" id="tutor-form">
        <label for="tutor-input" class="sr-only">Câu trả lời hoặc câu hỏi cho gia sư</label>
        <input
          type="text"
          id="tutor-input"
          placeholder="Nhập câu trả lời của bạn..."
          autocomplete="off"
          autocapitalize="off"
          maxlength="${MAX_USER_TEXT_CHARS}"
        />
        <button
          type="submit"
          id="tutor-send-btn"
          class="chat-send-btn"
        >
          Gửi
        </button>
      </form>
    </div>
  `;
}
function repaintShell() {
  rootEl.innerHTML = shellTemplate();
  bindShellEvents();
  paintMessages();
  paintBudget();
}
function paintBudget() {
  const line = rootEl?.querySelector('[data-tutor-budget]');
  if (!line) return;
  const label = aiBudgetLabel(budget);
  line.hidden = !label;
  line.textContent = label;
  line.classList.toggle('is-low', Boolean(budget) && budget.remaining <= 10);
}
function bindShellEvents() {
  const form = rootEl.querySelector('#tutor-form');
  const clearBtn = rootEl.querySelector('#tutor-clear-btn');
  const settingsBtn = rootEl.querySelector('#tutor-settings-btn');
  const messagesEl = rootEl.querySelector('#tutor-messages');
  if (form) {
    form.addEventListener('submit', (evt) => {
      evt.preventDefault();
      const input = rootEl.querySelector('#tutor-input');
      if (!input) return;
      const text = input.value;
      input.value = '';
      handleSend(text);
    });
  }
  if (clearBtn) {
    let clearArmed = false;
    clearBtn.addEventListener('click', () => {
      if (isLoading) return;
      const ask = clearConfirmLabel(history, clearArmed);
      if (ask) {
        clearArmed = true;
        clearBtn.textContent = ask;
        clearBtn.classList.add('is-armed');
        clearBtn.focus(); // Safari leaves a tapped button unfocused, and then no blur takes the question back.
        return;
      }
      clearArmed = false;
      clearBtn.innerHTML = CLEAR_LABEL;
      clearBtn.classList.remove('is-armed');
      clearTutorHistory();
      history = [];
      errorText = null;
      practice = { status: 'idle', items: [], answers: {}, added: {}, error: '' };
      practiceRound = 0;
      paintMessages();
    });
    // Anything else done meanwhile takes the question back.
    clearBtn.addEventListener('blur', () => {
      if (!clearArmed) return;
      clearArmed = false;
      clearBtn.innerHTML = CLEAR_LABEL;
      clearBtn.classList.remove('is-armed');
    });
  }
  // Removing a part of the context: kept removed for this conversation, and the chip says so.
  rootEl.querySelector('[data-tutor-context]')?.addEventListener('click', (evt) => {
    const remove = evt.target.closest('[data-tutor-remove]');
    if (!remove) return;
    const part = remove.dataset.tutorRemove;
    const raw = getTutorContext() || {};
    setTutorContext(withoutPart(raw, part));
    storedContext = readStoredContext(getTutorContext());
    if (!storedContext) storedContext = readStoredContext({ removed: [part] });
    if (part === 'lesson' || part === 'mistakes') refreshWeakness();
    if (part === 'focus') prefs = { ...prefs, socratic: readTutorPrefs().socratic };
    repaintShell();
    const chip = rootEl.querySelector('[data-tutor-context]');
    if (chip instanceof HTMLDetailsElement) chip.open = true;
    chip?.querySelector('summary')?.focus?.();
  });
  rootEl.querySelector('[data-tutor-lang]')?.addEventListener('change', (evt) => {
    prefs = writeTutorPrefs({ ...readTutorPrefs(), lang: evt.target.value });
    prefs = { ...prefs, socratic: rootEl.querySelector('[data-tutor-socratic]')?.checked ?? prefs.socratic };
  });
  rootEl.querySelector('[data-tutor-socratic]')?.addEventListener('change', (evt) => {
    // Only the learner's own choice is kept for next time; a drill's hint mode is not.
    prefs = { ...prefs, socratic: evt.target.checked };
    writeTutorPrefs({ ...readTutorPrefs(), socratic: evt.target.checked });
  });
  if (settingsBtn) {
    settingsBtn.addEventListener('click', () => {
      openSettings();
    });
  }
  // Delegated click handler for per-message TTS buttons, retry, "Giải thích thêm" and the practice panel (survives
  // innerHTML repaints of #tutor-messages because the container element itself is never replaced).
  if (messagesEl) {
    messagesEl.addEventListener('click', (evt) => {
      const retryBtn = evt.target.closest('[data-action="tutor-retry"]');
      if (retryBtn && messagesEl.contains(retryBtn)) {
        // Find the last user message to re-send. If there are no turns yet, the
        // learner's own "ask first" tap failed — re-fetch that instead.
        const lastUser = [...history].reverse().find((m) => m && m.role === 'user');
        if (lastUser && typeof lastUser.text === 'string') {
          // Drop the trailing user turn from history before re-sending, so
          // handleSend does not duplicate it in the transcript.
          history = history.slice(0, history.lastIndexOf(lastUser));
          setTutorHistory(history);
          void handleSend(lastUser.text, { detail: lastUser.detail === 'long' ? 'long' : 'short' });
        } else {
          void fetchFirstChallenge(mountToken);
        }
        return;
      }
      if (evt.target.closest('[data-tutor-ask-first]')) {
        void fetchFirstChallenge(mountToken);
        return;
      }
      if (evt.target.closest('[data-tutor-more]')) {
        void handleSend(EXPLAIN_MORE, { detail: 'long' });
        return;
      }
      if (evt.target.closest('[data-tutor-practice-gen]')) {
        void generatePractice();
        return;
      }
      const option = evt.target.closest('[data-practice-option]');
      if (option) {
        const [itemIndex, optionIndex] = option.dataset.practiceOption.split(':').map(Number);
        if (practice.answers[itemIndex] === undefined) {
          practice.answers[itemIndex] = optionIndex;
          paintMessages({ keepScroll: true });
          rootEl.querySelector(`[data-practice-item="${itemIndex}"] .tutor-practice__feedback`)?.focus();
        }
        return;
      }
      const add = evt.target.closest('[data-practice-add]');
      if (add) {
        const itemIndex = Number(add.dataset.practiceAdd);
        const item = practice.items[itemIndex];
        if (item && !practice.added[itemIndex]) {
          aiPracticeStore.add(item, { lessonId: storedContext?.lessonId || storedContext?.focus?.lessonId || '', about: practiceTopic() });
          practice.added[itemIndex] = true;
          paintMessages({ keepScroll: true });
        }
        return;
      }
      const btn = evt.target.closest('.tts-btn');
      if (!btn || !messagesEl.contains(btn)) return;
      const idx = Number(btn.getAttribute('data-tts-idx'));
      const msg = history[idx];
      if (msg && typeof msg.text === 'string') speak(msg.text);
    });
  }
}
// ---
// Message flow
// ---
/** What "Giải thích thêm" sends as the learner's turn. */
const EXPLAIN_MORE = 'Giải thích thêm';
/** What the practice questions are about, for the notebook's list. */
function practiceTopic() {
  const context = requestContext();
  return plainLine(storedContext?.focus?.label || context.focus?.prompt || context.lessonTitle || '');
}
async function fetchFirstChallenge(token = mountToken) {
  isLoading = true;
  errorText = null;
  paintMessages();
  setFormDisabled(true);
  try {
    const full = requestContext();
    // A question the learner got wrong opens on its explanation: built from the item alone, which the server may
    // share with others who ask — so nothing personal (memory, other mistakes) is even sent with it.
    const mode = full.focus ? 'tutor.explain' : 'tutor.chat';
    const { memory, mistakes, ...itemOnly } = full;
    const context = mode === 'tutor.explain' ? itemOnly : full;
    const system = legacySystemPrompt();
    const { text: reply } = await askAI({
      mode,
      context,
      legacy: system ? { system, user: firstTutorRequest({ lessonContext: legacyLessonContext(), hasWeakness: Boolean(weaknessProfile?.total) }) } : null,
    });
    if (token !== mountToken) return;
    history = [{ role: 'model', text: normalizeTutorReply(reply) }];
    setTutorHistory(history);
    isLoading = false;
  } catch (err) {
    if (token !== mountToken) return;
    isLoading = false;
    errorText = messageFromError(err);
  }
  setFormDisabled(false);
  paintMessages();
  scrollToBottom();
}
async function handleSend(rawText, { detail = 'short' } = {}) {
  const text = String(rawText || '').trim();
  if (!text || isLoading) return;
  const priorHistory = history.slice();
  history = [...priorHistory, { role: 'user', text, ...(detail === 'long' ? { detail } : {}) }];
  setTutorHistory(history);
  const asked = JSON.stringify(history);
  errorText = null;
  isLoading = true;
  paintMessages();
  setFormDisabled(true);
  scrollToBottom();
  const token = mountToken;
  try {
    // The proxy only ever reads the last 40 turns.
    const system = legacySystemPrompt();
    const { text: reply } = await askAI({
      mode: 'tutor.chat',
      context: requestContext(detail),
      history: trimHistory(priorHistory.map(({ role, text: turn }) => ({ role, text: turn }))),
      user: text,
      legacy: system ? { system } : null,
    });
    // Left meanwhile, the answer still belongs to the conversation, unless that one was
    // cleared, went on, or gave way to another account's.
    const isOpen = token === mountToken;
    const answered = [...JSON.parse(asked), { role: 'model', text: normalizeTutorReply(reply) }];
    if (JSON.stringify(isOpen ? history : getTutorHistory()) === asked) setTutorHistory(answered);
    if (JSON.stringify(history) === asked) history = answered;
    if (!isOpen) {
      if (!isLoading) paintMessages(); // the tutor may be open again
      return;
    }
    isLoading = false;
    maybeRefreshMemory();
  } catch (err) {
    if (token !== mountToken) return;
    isLoading = false;
    errorText = messageFromError(err);
  }
  setFormDisabled(false);
  paintMessages();
  scrollToBottom();
}
/** Can the tutor write practice like what it is looking at? */
function canGeneratePractice() {
  const context = requestContext();
  return Boolean(context.focus || context.lessonId);
}
async function generatePractice() {
  if (practice.status === 'loading') return;
  if (aiServerProtocol() === 'old') {
    practice = { status: 'error', items: [], answers: {}, added: {}, error: 'Máy chủ AI chưa được cập nhật nên chưa tạo được câu luyện. Bạn vẫn hỏi gia sư bình thường được.' };
    paintMessages({ keepScroll: true });
    return;
  }
  const token = mountToken;
  if (practice.status === 'ready') practiceRound = (practiceRound + 1) % PRACTICE_ROUNDS;
  practice = { status: 'loading', items: [], answers: {}, added: {}, error: '' };
  paintMessages();
  scrollToBottom();
  try {
    const context = requestContext();
    const { text } = await askAI({
      mode: 'tutor.practice',
      // Shared practice: the item without the learner's own answer.
      context: { level: context.level, lang: context.lang, round: practiceRound, ...(context.focus ? { focus: { ...context.focus, chosen: '' } } : {}), ...(context.lessonId ? { lessonId: context.lessonId, lessonTitle: context.lessonTitle } : {}) },
    });
    if (token !== mountToken) return;
    let parsed = null;
    try { parsed = JSON.parse(text); } catch { parsed = null; }
    const items = validatePracticeItems(parsed);
    practice = items.length
      ? { status: 'ready', items, answers: {}, added: {}, error: '' }
      : { status: 'error', items: [], answers: {}, added: {}, error: 'AI chưa tạo được câu luyện hợp lệ cho câu này. Hãy thử lại sau.' };
  } catch (err) {
    if (token !== mountToken) return;
    practice = { status: 'error', items: [], answers: {}, added: {}, error: messageFromError(err) };
  }
  paintMessages({ keepScroll: true });
  // v59: the new questions start at the top of the conversation's view; focusing the title
  // alone scrolled just far enough to show that one line at the bottom of a phone's screen.
  const landing = rootEl?.querySelector('[data-tutor-practice] h2, [data-tutor-practice] [role="alert"]');
  landing?.focus?.({ preventScroll: true });
  const panel = landing?.closest?.('[data-tutor-practice]');
  const list = rootEl?.querySelector('#tutor-messages');
  if (panel && list) list.scrollTop += panel.getBoundingClientRect().top - list.getBoundingClientRect().top - 8;
}
function messageFromError(err) {
  // The proxy's own Vietnamese message (daily budget, shared budget, budget
  // check unavailable) is shown as is; `reason` picks the advice under it.
  errorReason = String(err?.reason || (err?.status === 429 ? 'rate' : err?.status === 503 ? 'unavailable' : err?.status === 401 ? 'session' : ''));
  const raw = err && err.message ? String(err.message) : 'Đã có lỗi không xác định.';
  return raw;
}
function readOwner() {
  try { return globalThis.localStorage?.getItem(STORAGE_OWNER_KEY) || ''; } catch { return ''; }
}
/** Signed in on this device: a stored session, outside preview. */
function isSignedIn() {
  try { return !isPreview() && Boolean(storedSessionUser()); } catch { return false; }
}
/**
 * The advice under an error bubble, by the server's refusal reason. A learner who is
 * signed in is never told to sign in; only a session that ended asks them to sign in again.
 */
export function tutorErrorHint(message, reason = '', { signedIn = false } = {}) {
  const text = String(message || '');
  if (reason === 'user' || reason === 'global' || /hết lượt|quota/i.test(text)) {
    return 'Hôm nay đã hết lượt dùng AI. Bạn vẫn có thể học bài và ôn lỗi sai bình thường — phần gia sư sẽ hoạt động lại sau khi hạn ngạch được làm mới.';
  }
  // v59: the server's own message usually says it is busy already; the hint then adds what to do, not the same words again.
  if (reason === 'unavailable') return /bận/i.test(text) ? 'Câu bạn hỏi vẫn còn đây: vài phút nữa bấm Thử lại.' : 'Máy chủ AI đang bận. Hãy thử lại sau ít phút.';
  if (reason === 'rate') return 'Chờ vài giây rồi bấm Thử lại.';
  if (reason === 'session') return 'Câu bạn gửi vẫn còn đây: đăng nhập lại xong, bấm Thử lại.';
  if (!signedIn) return 'Nếu chưa đăng nhập, hãy đăng nhập rồi thử lại — trợ lý AI cần tài khoản để hoạt động.';
  if (/trống|empty/i.test(text)) return 'AI chưa trả lời được câu này. Bấm Thử lại, hoặc hỏi lại theo cách khác.';
  return 'Bấm Thử lại. Nếu vẫn lỗi, kiểm tra kết nối mạng hoặc thử lại sau ít phút.';
}
function setFormDisabled(disabled) {
  if (!rootEl) return;
  const input = rootEl.querySelector('#tutor-input');
  const sendBtn = rootEl.querySelector('#tutor-send-btn');
  const clearBtn = rootEl.querySelector('#tutor-clear-btn');
  if (input) input.disabled = disabled;
  if (sendBtn) sendBtn.disabled = disabled;
  if (clearBtn) clearBtn.disabled = disabled;
  if (!disabled && input) input.focus();
}
// ---
// Rendering
// ---
function paintMessages({ keepScroll = false } = {}) {
  const container = rootEl && rootEl.querySelector('#tutor-messages');
  if (!container) return;
  const scrollTop = container.scrollTop;
  const parts = history.map((msg, idx) => renderMessage(msg, idx));
  if (isLoading) parts.push(loadingBubble());
  if (errorText) parts.push(errorBubble(errorText));
  if (!isLoading && !errorText && history.at(-1)?.role === 'model') parts.push(replyActions());
  if (practice.status !== 'idle') parts.push(practicePanel());
  container.innerHTML = parts.join('') || emptyState();
  if (keepScroll) container.scrollTop = scrollTop;
}
/** Under the newest reply: ask for more, or for practice like it. */
function replyActions() {
  const lastAsk = [...history].reverse().find((msg) => msg.role === 'user');
  const alreadyLong = lastAsk?.detail === 'long' && history.at(-2) === lastAsk;
  const more = alreadyLong ? '' : `<button type="button" class="study-btn tutor-action" data-tutor-more>${EXPLAIN_MORE}</button>`;
  const make = canGeneratePractice() && practice.status !== 'loading'
    ? `<button type="button" class="study-btn tutor-action" data-tutor-practice-gen>${practice.status === 'ready' ? 'Tạo 3 câu khác' : 'Tạo 3 câu luyện tương tự'}</button>` : '';
  return more || make ? `<div class="tutor-actions" role="group" aria-label="Việc tiếp theo với câu trả lời này">${more}${make}</div>` : '';
}
/** The generated questions: answer each in place, then keep it in the notebook if wanted. */
function practicePanel() {
  if (practice.status === 'loading') {
    return '<section class="tutor-practice" data-tutor-practice aria-busy="true"><p role="status">Đang tạo 3 câu luyện và kiểm tra từng câu…</p></section>';
  }
  if (practice.status === 'error') {
    return `<section class="tutor-practice" data-tutor-practice><p role="alert" tabindex="-1">${escapeHtml(practice.error)}</p></section>`;
  }
  const items = practice.items.map((item, itemIndex) => {
    const answered = practice.answers[itemIndex];
    const done = answered !== undefined;
    const right = done && answered === item.answerIndex;
    const options = item.options.map((option, optionIndex) => {
      const classes = ['quiz-option'];
      if (done && optionIndex === item.answerIndex) classes.push('is-correct');
      else if (done && optionIndex === answered) classes.push('is-incorrect');
      return `<button type="button" class="${classes.join(' ')}" data-practice-option="${itemIndex}:${optionIndex}"${done ? ' disabled' : ''} lang="ja">${renderFurigana(option)}</button>`;
    }).join('');
    const feedback = done ? `<div class="tutor-practice__feedback quiz-explain ${right ? 'is-right' : 'is-wrong'}" tabindex="-1">
        <p><strong>${right ? 'Đúng.' : 'Chưa đúng.'}</strong> Đáp án: <span lang="ja">${renderFurigana(item.options[item.answerIndex])}</span></p>
        ${item.explanationVi ? `<p>${renderFurigana(item.explanationVi)}</p>` : ''}
      </div>` : '';
    const add = practice.added[itemIndex]
      ? '<p class="tutor-practice__added" role="status">Đã thêm vào Sổ lỗi sai (mục "Câu luyện do AI tạo", đồng bộ theo tài khoản).</p>'
      : `<button type="button" class="learn-link" data-practice-add="${itemIndex}">Thêm vào Sổ lỗi sai</button>`;
    return `<li class="tutor-practice__item" data-practice-item="${itemIndex}">
      <p class="tutor-practice__prompt" lang="ja">${renderFurigana(item.prompt)}</p>
      <div class="quiz-options" role="group" aria-label="Chọn một đáp án">${options}</div>
      ${feedback}${add}
    </li>`;
  }).join('');
  return `<section class="tutor-practice" data-tutor-practice aria-labelledby="tutor-practice-title">
    <h2 id="tutor-practice-title" class="tutor-practice__title" tabindex="-1">3 câu luyện tương tự <span class="tutor-practice__badge">AI tạo</span></h2>
    <p class="tutor-practice__note">Câu do AI viết và đã được kiểm tra cấu trúc (mỗi câu một đáp án đúng, không trùng lựa chọn), nhưng không phải câu của sách. Nếu thấy câu nào sai, cứ bỏ qua.</p>
    <ol class="tutor-practice__list">${items}</ol>
  </section>`;
}
const plainLine = (text) => String(text ?? '').replace(/\{([^{}|]+)\|[^{}]*\}/g, '$1').split('\n')[0].slice(0, 120);
function renderMessage(msg, idx) {
  const isUser = msg.role === 'user';
  const roleClass = isUser ? 'user' : 'model';
  const bodyHtml = isUser
    ? escapeHtml(msg.text).replace(/\r\n|\r|\n/g, '<br>')
    : renderFurigana(msg.text);
  const ttsBtn = isUser
    ? ''
    : `<button type="button" class="tts-btn" data-tts-idx="${idx}" aria-label="Phát âm">🔊</button>`;
  return `
    <div class="chat-msg ${roleClass}">
      <div class="chat-msg-row">
        <div class="chat-msg-bubble">${bodyHtml}</div>
        ${ttsBtn}
      </div>
    </div>
  `;
}
function loadingBubble() {
  return `
    <div class="chat-msg model chat-loading" role="status">
      <div class="chat-msg-bubble">
        Đang soạn câu trả lời…
      </div>
    </div>
  `;
}
function errorBubble(message) {
  // The learner's own message is still the last turn in `history`, so a retry re-sends exactly what they typed
  // instead of making them retype it. The button is the difference between a dead end and one click.
  const retryHint = tutorErrorHint(message, errorReason, { signedIn: isSignedIn() });
  return `
    <div class="chat-msg model chat-error" role="alert">
      <div class="chat-msg-bubble">
        ⚠️ Rất tiếc, đã có lỗi xảy ra: ${escapeHtml(message)}<br>
        ${escapeHtml(retryHint)}
        <div class="chat-error-actions">
          <button type="button" class="study-btn" data-action="tutor-retry">Thử lại</button>
        </div>
      </div>
    </div>
  `;
}
function emptyState() {
  const focus = Boolean(requestContext().focus);
  return `
    <div class="chat-empty">
      <p>${focus ? 'Gia sư đang xem câu bạn chọn. Bấm nút dưới đây khi muốn nghe giải thích, hoặc tự hỏi theo cách của bạn.' : 'Hỏi gia sư bất cứ điều gì về bài học, hoặc nhờ gia sư gợi ý hôm nay nên học gì. Gia sư chỉ trả lời khi bạn hỏi.'}</p>
      <button type="button" class="study-btn tutor-action" data-tutor-ask-first>${focus ? 'Hỏi gia sư giải thích câu này' : 'Nhờ gia sư gợi ý hôm nay học gì'}</button>
    </div>
  `;
}
function scrollToBottom() {
  const container = rootEl && rootEl.querySelector('#tutor-messages');
  if (container) container.scrollTop = container.scrollHeight;
}
// ---
// Helpers
// ---
/** Strip {base|reading} furigana markup down to the base text for TTS. */
function stripFuriganaMarkup(text) {
  return String(text).replace(/\{([^{}|]+)\|([^{}|]+)\}/g, '$1');
}
/** Speak Japanese text aloud using SpeechSynthesis (ja-JP), preferring a ja voice. */
function speak(text) {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  const plain = stripFuriganaMarkup(text);
  if (!plain.trim()) return;
  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(plain);
    utter.lang = 'ja-JP';
    const voices = window.speechSynthesis.getVoices();
    const jaVoice = voices.find((v) => v && v.lang && v.lang.toLowerCase().startsWith('ja'));
    if (jaVoice) utter.voice = jaVoice;
    window.speechSynthesis.speak(utter);
  } catch (err) {
    // Speech synthesis unsupported/blocked — silently ignore.
  }
}
