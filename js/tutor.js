// js/tutor.js
// AI text tutor chat: renders inside #app, persists conversation via store.js,
// drives Gemini through gemini.js, and renders Japanese via furigana.js.

import { TUTOR_SYSTEM_PROMPT } from './config.js';
import {
  getLessons, getProgressMap,
  getTutorHistory,
  setTutorHistory,
  clearTutorHistory,
  getTutorContext,
  setTutorContext,
  getTutorMemory,
  setTutorMemory,
} from './store.js';
import { renderFurigana } from './furigana.js';
import { storedSessionUser } from './supabase.js';
import { isPreview } from './preview-mode.js';
import { STORAGE_OWNER_KEY } from './account-storage.js';
import { askText, lastLinesWithin, MAX_USER_TEXT_CHARS, openSettings, trimHistory } from './gemini.js';
import { learningState } from './learning-state.js';
import { examHistoryStore } from './exam-history.js';
import { buildWeaknessProfile, formatWeaknessContext, calculateReadiness, examGuidance } from './learning-engine.js';
import { buildTutorSystemPrompt, firstTutorRequest, normalizeTutorReply } from './tutor-prompt.js';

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

const CLEAR_LABEL = '<span aria-hidden="true">🗑️ </span>Xóa hội thoại';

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
let lessonContext = null;
let weaknessProfile = null;
let mountToken = 0;

function systemPrompt() {
  // The learner's display name is deliberately not an input — see buildTutorSystemPrompt.
  const exam = examGuidance(calculateReadiness({
    lessons: getLessons(), progress: getProgressMap(), reviews: learningState.getReviews(), examHistory: examHistoryStore.get(),
  }));
  return buildTutorSystemPrompt({
    base: TUTOR_SYSTEM_PROMPT,
    memory: getTutorMemory().trim(),
    lessonContext,
    weaknessContext: [formatWeaknessContext(weaknessProfile),
      exam && `Khi người học muốn gợi ý luyện tập: ${exam} Không coi câu bỏ trống là lỗi. Không suy ra năng lực nghe từ văn bản. Ưu tiên câu hỏi hiện tại của người học.`,
    ].filter(Boolean).join('\n'),
  });
}

// Best-effort, silent background summary of the learner's habits/style so future
// sessions (and other lesson-seeded chats) can pick up where this one left off.
// Never blocks the visible conversation and never surfaces its own errors.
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
    const summary = await askText({
      system: 'Bạn là trợ lý tổng hợp hồ sơ học viên. Chỉ trả về một đoạn ghi chú ngắn (dưới 500 ký tự), tiếng Việt, không chào hỏi, không lặp lại hội thoại — mô tả thói quen học, lỗi thường lặp lại, chủ đề quan tâm, và cách trò chuyện học viên có vẻ thích. Nếu có ghi chú cũ, hãy cập nhật/hợp nhất thay vì viết lại từ đầu.',
      history: [],
      user: `${head}${transcript}`,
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
  history = getTutorHistory();
  lessonContext = getTutorContext();
  const reviews = learningState.getReviews();
  weaknessProfile = buildWeaknessProfile(reviews, {
    lessonId: lessonContext?.lessonId || '',
    limit: 5,
  });
  if (!weaknessProfile.total && lessonContext?.lessonId) {
    weaknessProfile = buildWeaknessProfile(reviews, { limit: 5 });
  }

  root.innerHTML = shellTemplate();
  bindShellEvents();
  paintMessages();

  if (history.length === 0) {
    fetchFirstChallenge(token);
  } else {
    scrollToBottom();
  }

  return {
    cleanup() {
      if (mountToken === token) mountToken += 1;
      if (typeof window !== 'undefined') window.speechSynthesis?.cancel();
    },
  };
}

// ---------------------------------------------------------------------------
// Shell (rendered once per renderTutor call)
// ---------------------------------------------------------------------------

function shellTemplate() {
  return `
    <div class="chat-wrap">
      <h1 class="sr-only" data-route-heading>Gia sư AI</h1>
      ${lessonContext ? `<aside class="tutor-context-banner" aria-label="Ngữ cảnh bài học"><strong>Đang học:</strong> <span lang="ja">${renderFurigana(lessonContext.title || '')}</span><button type="button" id="tutor-context-clear" aria-label="Bỏ ngữ cảnh bài học">×</button></aside>` : ''}
      ${weaknessProfile?.total ? `<aside class="tutor-weakness-banner" aria-label="Điểm yếu đang ưu tiên"><strong>${weaknessProfile.due || weaknessProfile.total} điểm yếu ưu tiên</strong><span>Gia sư sẽ dùng đúng các lỗi đã ghi, không hỏi ngẫu nhiên.</span></aside>` : ''}
      <div class="chat-toolbar">
        ${lessonContext ? '' : '<a href="#/voice" class="chat-settings-btn">Luyện nói</a>'}
        <button type="button" id="tutor-clear-btn" class="chat-clear-btn">${CLEAR_LABEL}</button>
        <button type="button" id="tutor-settings-btn" class="chat-settings-btn">
          ⚙ Cài đặt
        </button>
      </div>
      <div class="chat-messages" id="tutor-messages" role="log" aria-live="polite" aria-relevant="additions text"></div>
      <form class="chat-input-row" id="tutor-form">
        <label for="tutor-input" class="sr-only">Câu trả lời hoặc câu hỏi cho gia sư</label>
        <input
          type="text"
          id="tutor-input"
          placeholder="Nhập câu trả lời của bạn..."
          autocomplete="off"
          autocapitalize="off"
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

function bindShellEvents() {
  const form = rootEl.querySelector('#tutor-form');
  const clearBtn = rootEl.querySelector('#tutor-clear-btn');
  const settingsBtn = rootEl.querySelector('#tutor-settings-btn');
  const contextClearBtn = rootEl.querySelector('#tutor-context-clear');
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
        return;
      }
      clearArmed = false;
      clearBtn.innerHTML = CLEAR_LABEL;
      clearBtn.classList.remove('is-armed');
      clearTutorHistory();
      history = [];
      errorText = null;
      paintMessages();
      fetchFirstChallenge(mountToken);
    });
    // Anything else done meanwhile takes the question back.
    clearBtn.addEventListener('blur', () => {
      if (!clearArmed) return;
      clearArmed = false;
      clearBtn.innerHTML = CLEAR_LABEL;
      clearBtn.classList.remove('is-armed');
    });
  }

  contextClearBtn?.addEventListener('click', () => {
    setTutorContext(null);
    lessonContext = null;
    weaknessProfile = buildWeaknessProfile(learningState.getReviews(), { limit: 5 });
    rootEl.innerHTML = shellTemplate();
    bindShellEvents();
    paintMessages();
  });

  if (settingsBtn) {
    settingsBtn.addEventListener('click', () => {
      openSettings();
    });
  }

  // Delegated click handler for per-message TTS buttons and retry buttons
  // (survives innerHTML repaints of #tutor-messages because the container
  // element itself is never replaced).
  if (messagesEl) {
    messagesEl.addEventListener('click', (evt) => {
      const retryBtn = evt.target.closest('[data-action="tutor-retry"]');
      if (retryBtn && messagesEl.contains(retryBtn)) {
        // Find the last user message to re-send. If there are no turns yet,
        // it was the opening challenge that failed — re-fetch that instead.
        const lastUser = [...history].reverse().find((m) => m && m.role === 'user');
        if (lastUser && typeof lastUser.text === 'string') {
          // Drop the trailing user turn from history before re-sending, so
          // handleSend does not duplicate it in the transcript.
          history = history.slice(0, history.lastIndexOf(lastUser));
          setTutorHistory(history);
          void handleSend(lastUser.text);
        } else {
          void fetchFirstChallenge(mountToken);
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

// ---------------------------------------------------------------------------
// Message flow
// ---------------------------------------------------------------------------

async function fetchFirstChallenge(token = mountToken) {
  isLoading = true;
  errorText = null;
  paintMessages();
  setFormDisabled(true);

  try {
    const prompt = firstTutorRequest({ lessonContext, hasWeakness: Boolean(weaknessProfile?.total) });
    const reply = await askText({ system: systemPrompt(), history: [], user: prompt });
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

async function handleSend(rawText) {
  const text = String(rawText || '').trim();
  if (!text || isLoading) return;

  const priorHistory = history.slice();
  history = [...priorHistory, { role: 'user', text }];
  setTutorHistory(history);
  errorText = null;
  isLoading = true;
  paintMessages();
  setFormDisabled(true);
  scrollToBottom();

  const token = mountToken;
  try {
    // The proxy only ever reads the last 40 turns.
    const reply = await askText({ system: systemPrompt(), history: trimHistory(priorHistory), user: text });
    if (token !== mountToken) return;
    history = [...history, { role: 'model', text: normalizeTutorReply(reply) }];
    setTutorHistory(history);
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
  if (reason === 'unavailable') return 'Máy chủ AI đang bận. Hãy thử lại sau ít phút.';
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

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

function paintMessages() {
  const container = rootEl && rootEl.querySelector('#tutor-messages');
  if (!container) return;

  const parts = history.map((msg, idx) => renderMessage(msg, idx));
  if (isLoading) parts.push(loadingBubble());
  if (errorText) parts.push(errorBubble(errorText));

  container.innerHTML = parts.join('') || emptyState();
}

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
  // The learner's own message is still the last turn in `history`, so a retry
  // re-sends exactly what they typed instead of making them retype it. The
  // button is the difference between a dead end and one click.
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
  return `
    <div class="chat-empty">
      Chưa có tin nhắn nào.
    </div>
  `;
}

function scrollToBottom() {
  const container = rootEl && rootEl.querySelector('#tutor-messages');
  if (container) container.scrollTop = container.scrollHeight;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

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
