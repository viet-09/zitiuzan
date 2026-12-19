// js/gemini.js
// Gemini client + a settings modal for editing the model choice.
// The raw API key never reaches this file (or the browser) at all — every
// call is proxied through the `gemini-proxy` Supabase Edge Function, which
// holds GEMINI_API_KEY as a server-side secret and forwards the request.
// This means AI features (tutor chat, tap-kanji gloss, voice review) now
// require the user to be signed in — there is no anonymous/free-for-all key.

import { getSettings, setSettings } from './store.js';
import { getClient, SESSION_EXPIRED_MESSAGE } from './supabase.js';
import { activateModalDialog } from './modal-dialog.js';

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

/** The proxy forwards only the last 40 turns to Gemini; sending more is
 *  bytes on the wire (and a growing body) for nothing. */
export const MAX_HISTORY_TURNS = 40;

/** gemini-proxy forwards at most this many characters of `user` (and of each turn). */
export const MAX_USER_TEXT_CHARS = 4000;

/**
 * The newest whole lines that fit in `max` characters, joined by newlines.
 * For a long transcript sent as `user`, whose tail the proxy would cut off.
 */
export function lastLinesWithin(lines, max = MAX_USER_TEXT_CHARS) {
  const kept = [];
  let size = 0;
  for (let i = (Array.isArray(lines) ? lines.length : 0) - 1; i >= 0; i -= 1) {
    const line = String(lines[i] ?? '');
    const next = size + line.length + (kept.length ? 1 : 0);
    if (next > max) break;
    kept.unshift(line);
    size = next;
  }
  // Even the newest line alone is too long: keep its end.
  if (!kept.length && lines?.length) return String(lines.at(-1) ?? '').slice(-max);
  return kept.join('\n');
}

/** At most the last MAX_HISTORY_TURNS turns of a conversation. */
export function trimHistory(history, max = MAX_HISTORY_TURNS) {
  return Array.isArray(history) ? history.slice(-max) : [];
}

/** Shown for a 429 that carries no message of the server's own. */
export const RATE_LIMIT_MESSAGE = 'Bạn đang gửi yêu cầu quá nhanh. Hãy chờ một chút rồi thử lại.';
/** Shown when every model the proxy tried failed (502). */
export const UPSTREAM_FAILED_MESSAGE = 'Trợ lý AI tạm thời chưa trả lời được. Vui lòng thử lại.';
/** Shown for a 503 that carries no message of the server's own. */
export const UNAVAILABLE_MESSAGE = 'Máy chủ AI đang tạm bận. Vui lòng thử lại sau ít phút.';

/**
 * A readable Vietnamese Error for a failed gemini-proxy call, carrying the
 * HTTP `status` and the server's `reason` ('user' | 'global' | 'unavailable')
 * when it gave one, so callers can tell "your daily budget is spent" from
 * "everyone's is" from "the budget could not be checked" — the server's own
 * message says which, and is passed on verbatim.
 */
export class GeminiProxyError extends Error {
  constructor(message, { status = 0, reason = '', body = null } = {}) {
    super(message);
    this.name = 'GeminiProxyError';
    this.status = status;
    this.reason = reason;
    /** The server's JSON body, when it sent one (protocol, budget). */
    this.body = body;
  }
}

/** Best-effort extraction of the `{error, reason}` JSON body a non-2xx
 *  gemini-proxy response attaches to `error.context` (a Response). */
export async function extractFunctionError(error) {
  const status = Number(error?.context?.status) || 0;
  if (status === 401) return new GeminiProxyError(SESSION_EXPIRED_MESSAGE, { status });
  let body = null;
  try {
    const ctx = error && error.context;
    if (ctx && typeof ctx.clone === 'function' && typeof ctx.json === 'function') {
      body = await ctx.clone().json();
    }
  } catch {
    // fall through to the generic message below
  }
  const reason = typeof body?.reason === 'string' ? body.reason : '';
  const serverMessage = typeof body?.error === 'string' && body.error ? body.error : '';
  // The budget refusals (reason user/global/unavailable) always come with a
  // Vietnamese message meant for the learner, and so does the proxy's 429 when
  // every Gemini key is out of quota. Other 429/503s (the per-isolate burst
  // brake, an upstream outage) speak English or nothing.
  const forLearner = /[^\x00-\x7f]/.test(serverMessage);
  let message = serverMessage;
  if (!reason && status === 429 && !forLearner) message = RATE_LIMIT_MESSAGE;
  else if (!reason && status === 503 && !forLearner) message = UNAVAILABLE_MESSAGE;
  else if (!reason && status === 502 && (!message || /^Gemini request failed$/i.test(message))) message = UPSTREAM_FAILED_MESSAGE;
  if (!message) message = (error && error.message) || 'Gemini request failed';
  return new GeminiProxyError(message, { status, reason, body: body && typeof body === 'object' ? body : null });
}

// Client-side timeout for an individual chat or voice turn.
//
// The server has its own fallback chain (gemini-proxy -> _shared/gemini-models.js)
// which tries up to 4 models. A slow/thinking model can take 15-20s, and walking
// 2-3 fallback models when earlier ones 429 takes ~30-40s total server-side.
// We set a 60s client ceiling so legitimate server completions are not cut
// short, while still guarding the learner against an indefinitely hung socket.
export const CLIENT_TIMEOUT_MS = 60_000;

export const TIMEOUT_MESSAGE = 'Trợ lý AI phản hồi quá lâu. Vui lòng bấm thử lại hoặc kiểm tra kết nối.';

/**
 * Whether a failure from `functions.invoke` was a timeout or caller abort
 * rather than an HTTP/relay error.
 *
 * `invoke()` does not throw when the fetch fails — it *resolves* with a
 * `FunctionsFetchError` in `{ error }`. That error's own `message` is the
 * fixed string "Failed to send a request to the Edge Function" and its `name`
 * is 'FunctionsFetchError', so neither ever mentions a timeout. The original
 * fetch rejection — an `AbortError`, which is what both the `timeout` option
 * and a caller-supplied `AbortSignal` produce — is nested in `.context`.
 * Checking that is the only way to tell "the server is slow" apart from
 * "the server said no".
 *
 * @param {unknown} error a value from `{ error }` or a rejection
 * @returns {boolean}
 */
export function isInvokeTimeout(error) {
  // A FunctionsHttpError carries a Response in `.context`, which has no `name`
  // or `message`, so treating it as the cause is harmless and correctly
  // reports "not a timeout". A plain object context (e.g. `{requestId}`) is
  // likewise inert.
  const cause = (error && typeof error === 'object' && error.context) || error;
  if (cause?.name === 'AbortError' || cause?.name === 'TimeoutError') return true;
  // Bare DOMException/Error rejections from other fetch wrappers.
  return /\btimed?\s*out\b|\baborted\b/i.test(String(cause?.message || ''));
}

// ---------------------------------------------------------------------------
// v58: the server builds every prompt (gemini-proxy, mode + structured context).
//
// A request names a `mode` and sends `context` (ids, the item asked about,
// preferences). Until this browser has seen the server answer with
// `protocol: 2`, it also sends the v57 fields (`system`, `schema`), so the web
// app can be deployed before the functions: a v57 server forwards those, a v58
// server ignores them. Once seen, the marker is kept for a week.
// ---------------------------------------------------------------------------

export const AI_PROTOCOL = 2;
const PROTOCOL_KEY = 'n2_ai_protocol_v1';
const PROTOCOL_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** 'new' once a v58 server answered, 'old' once a v57 one did (this tab only), else 'unknown'. */
let serverProtocol = 'unknown';

function readProtocolMarker() {
  try {
    const stored = JSON.parse(globalThis.localStorage?.getItem(PROTOCOL_KEY) || 'null');
    return stored?.v === AI_PROTOCOL && Date.now() - Number(stored.at) < PROTOCOL_TTL_MS;
  } catch {
    return false;
  }
}

/** What this browser knows about the AI server: 'new' | 'old' | 'unknown'. */
export function aiServerProtocol() {
  if (serverProtocol === 'unknown' && readProtocolMarker()) serverProtocol = 'new';
  return serverProtocol;
}

function noteProtocol(body, { failure = false } = {}) {
  if (body && typeof body === 'object' && Number(body.protocol) === AI_PROTOCOL) {
    serverProtocol = 'new';
    try { globalThis.localStorage?.setItem(PROTOCOL_KEY, JSON.stringify({ v: AI_PROTOCOL, at: Date.now() })); } catch { /* private mode */ }
  } else if (!failure && body && typeof body === 'object' && serverProtocol !== 'new') {
    // v59: only an answer says the server is old. An error body without a protocol can come
    // from the platform in front of a new server (an expired session, a gateway limit, a cold
    // start), and took "Tạo 3 câu luyện" away for the rest of the tab.
    serverProtocol = 'old';
  }
}

/** Test hook. */
export function resetAiProtocol() {
  serverProtocol = 'unknown';
  try { globalThis.localStorage?.removeItem(PROTOCOL_KEY); } catch { /* ignore */ }
}

// ── Remaining AI uses today ─────────────────────────────────────────────────

/** Dispatched on window with { detail: { used, limit, remaining } } whenever the server reports it. */
export const AI_BUDGET_EVENT = 'n2:ai-budget';
let lastBudget = null;

function noteBudget(budget) {
  if (!budget || typeof budget !== 'object') return;
  const limit = Math.trunc(Number(budget.limit));
  const remaining = Math.trunc(Number(budget.remaining));
  if (!(limit > 0) || !(remaining >= 0)) return;
  lastBudget = { used: Math.max(0, limit - remaining), limit, remaining: Math.min(remaining, limit) };
  try { globalThis.dispatchEvent?.(new CustomEvent(AI_BUDGET_EVENT, { detail: lastBudget })); } catch { /* no window */ }
}

/** The last remaining-uses figure the server reported in this tab, or null. */
export function lastAiBudget() {
  return lastBudget;
}

/** The calm line under the tutor: "Còn 18 lượt hỏi AI hôm nay". */
export function aiBudgetLabel(budget) {
  if (!budget || !(Number(budget.limit) > 0)) return '';
  const remaining = Math.max(0, Math.trunc(Number(budget.remaining) || 0));
  return remaining ? `Còn ${remaining} lượt hỏi AI hôm nay` : 'Hôm nay đã dùng hết lượt hỏi AI — ngày mai dùng tiếp được.';
}

/**
 * The body sent for a mode request: mode and context always; the v57 fields only
 * while the server's protocol is not known to be the new one.
 */
export function proxyBody({ mode, context = {}, history, user, legacy = null, audio = null }, protocol = aiServerProtocol()) {
  const body = { mode, context: context || {} };
  if (Array.isArray(history) && history.length) body.history = trimHistory(history);
  if (user !== undefined && user !== null && user !== '') body.user = String(user);
  if (audio) body.audio = audio;
  if (protocol !== 'new' && legacy) {
    if (legacy.system) body.system = legacy.system;
    if (legacy.schema) body.schema = legacy.schema;
    if (legacy.user && !body.user) body.user = String(legacy.user);
  }
  return body;
}

/**
 * Call the gemini-proxy Edge Function. Returns { text, cached, budget }.
 * Throws a readable Vietnamese Error on any failure (not signed in, rate
 * limited, network, timeout, or an empty/blocked Gemini response).
 */
async function callGeminiProxy(body, { signal, allowEmpty = false } = {}) {
  const sb = await getClient();
  if (!sb) {
    throw new Error('Chưa đăng nhập. Vui lòng đăng nhập để dùng trợ lý AI.');
  }

  let data;
  let error;
  try {
    ({ data, error } = await sb.functions.invoke('gemini-proxy', {
      body,
      // supabase-js aborts the request itself after this many milliseconds and
      // surfaces a FunctionsFetchError, so a hung upstream cannot keep the
      // learner's chat spinning through the server's whole model chain.
      timeout: CLIENT_TIMEOUT_MS,
      ...(signal ? { signal } : {}),
    }));
  } catch (networkErr) {
    // `invoke()` resolves {data, error} rather than rejecting, so this branch
    // only fires on a hard throw from a future/patched build.
    if (isInvokeTimeout(networkErr)) throw new Error(TIMEOUT_MESSAGE);
    throw new Error(`Không thể kết nối tới máy chủ AI: ${networkErr && networkErr.message ? networkErr.message : networkErr}`);
  }

  if (error) {
    if (isInvokeTimeout(error)) throw new Error(TIMEOUT_MESSAGE);
    const failure = await extractFunctionError(error);
    noteProtocol(failure.body, { failure: true });
    noteBudget(failure.body?.budget);
    throw failure;
  }
  noteProtocol(data);
  noteBudget(data?.budget);
  if (allowEmpty) return { text: '', cached: false, budget: data?.budget || null, data };
  if (!data || typeof data.text !== 'string' || !data.text) {
    throw new Error((data && data.error) || 'Gemini trả về nội dung trống.');
  }
  return { text: data.text, cached: data.cached === true, budget: data.budget || null };
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Ask the AI in one of the server's modes (see supabase/functions/_shared/tutor-modes.js).
 * `legacy` ({ system, schema, user }) only reaches a server not updated yet.
 * @returns {Promise<{ text: string, cached: boolean, budget: object|null }>}
 */
export async function askAI({ mode, context = {}, history = [], user, legacy = null, audio = null, signal } = {}) {
  return callGeminiProxy(proxyBody({ mode, context, history, user, legacy, audio }), { signal });
}

/**
 * Plain-text answer in `mode`.
 * @param {{mode:string, context?:object, system?:string, history?:Array<{role:string,text:string}>, user?:string, signal?:AbortSignal}} args
 *   `system` is the v57 prompt, sent only to a server not updated yet.
 * @returns {Promise<string>}
 */
export async function askText({ mode = 'tutor.chat', context = {}, system, history = [], user, signal }) {
  const { text } = await askAI({ mode, context, history, user: String(user || ''), legacy: system ? { system } : null, signal });
  return text;
}

/**
 * JSON answer in `mode`; the response text is JSON.parse'd. The schema is the
 * server's own; `schema` (with `system`) only reaches a server not updated yet.
 * @returns {Promise<object>}
 */
export async function askJSON({ mode, context = {}, system, history = [], user, schema, signal }) {
  const { text } = await askAI({ mode, context, history, user: String(user || ''), legacy: system ? { system, schema } : null, signal });
  try {
    return JSON.parse(text);
  } catch (parseErr) {
    throw new Error(`Gemini trả về JSON không hợp lệ: ${parseErr.message}`);
  }
}

/**
 * Ask about a recorded audio clip (base64, no `data:` prefix) in `mode`.
 * If `schema` is given, the response is parsed as JSON; otherwise the raw
 * text is returned.
 * @returns {Promise<object|string>}
 */
export async function askAudio({ mode = 'voice.audio', context = {}, system, history = [], audioBase64, mimeType, promptText, schema, signal }) {
  if (!audioBase64) {
    throw new Error('Thiếu dữ liệu âm thanh để gửi tới Gemini.');
  }

  const { text } = await askAI({
    mode,
    context,
    history,
    user: promptText ? String(promptText) : undefined,
    legacy: system ? { system, schema } : null,
    audio: { base64: audioBase64, mimeType: mimeType || 'audio/webm' },
    signal,
  });

  if (schema) {
    try {
      return JSON.parse(text);
    } catch (parseErr) {
      throw new Error(`Gemini trả về JSON không hợp lệ: ${parseErr.message}`);
    }
  }

  return text;
}

/**
 * The learner's remaining AI uses today, asked of the server without spending
 * one (mode 'status'). Null when unknown — signed out, offline, or a server
 * that does not report it yet. Never throws.
 */
export async function fetchAiBudget({ signal } = {}) {
  try {
    const { budget } = await callGeminiProxy({ mode: 'status', context: {} }, { signal, allowEmpty: true });
    return budget ? lastAiBudget() : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Settings modal — live voice model choice only. Chat and voice-turn text
// always run on the fast model server-side (see gemini-proxy's CHAT_MODEL);
// only the live-conversation model is still a real choice, since both
// options there are already speed-tuned for real-time audio. No API key
// field: the key lives only in `supabase secrets` on the server (see
// supabase/functions/gemini-proxy).
// ---------------------------------------------------------------------------

const MODAL_ID = 'gemini-settings-overlay';
let activeSettingsDialog = null;

const LIVE_MODEL_SUGGESTIONS = [
  'gemini-3.1-flash-live-preview',
  'gemini-2.5-flash-native-audio-latest',
];

function closeExistingSettingsModal() {
  if (activeSettingsDialog) {
    activeSettingsDialog.close();
    return;
  }
  const existing = document.getElementById(MODAL_ID);
  if (existing) existing.remove();
}

/**
 * Build and show a modal (reusing the `.modal-overlay`/`.modal-card` look)
 * to edit the Gemini `liveModel` setting. Saves via `store.setSettings` and
 * closes on backdrop click, Escape, or the close button.
 */
export function openSettings() {
  closeExistingSettingsModal();

  const current = getSettings();
  const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;

  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay settings-modal active';
  overlay.id = MODAL_ID;

  const card = document.createElement('section');
  card.className = 'modal-card';
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-modal', 'true');
  card.setAttribute('aria-labelledby', 'gemini-settings-title');

  // Header ------------------------------------------------------------
  const header = document.createElement('div');
  header.className = 'modal-header';

  const title = document.createElement('h2');
  title.id = 'gemini-settings-title';
  title.textContent = '⚙ Cài đặt AI';

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'modal-close';
  closeBtn.setAttribute('aria-label', 'Đóng');
  closeBtn.innerHTML = '&times;';

  header.appendChild(title);
  header.appendChild(closeBtn);

  // Body ----------------------------------------------------------------
  const body = document.createElement('div');
  body.className = 'modal-body';

  const help = document.createElement('p');
  help.className = 'settings-help';
  help.textContent = 'Trợ lý AI (gia sư, luyện nói, giải nghĩa hán tự) chạy qua máy chủ nên bạn cần đăng nhập để dùng. Chat và luyện nói luôn dùng model nhanh nhất để trả lời tức thì; hết lượt trong ngày, máy chủ tự chuyển sang model khác. Ở đây bạn chỉ chọn model cho hội thoại trực tiếp (Live).';

  const liveLabel = document.createElement('label');
  liveLabel.setAttribute('for', 'gemini-settings-live-model');
  liveLabel.textContent = 'Live model';

  const liveInput = document.createElement('input');
  liveInput.type = 'text';
  liveInput.id = 'gemini-settings-live-model';
  liveInput.setAttribute('list', 'gemini-settings-live-model-options');
  liveInput.autocomplete = 'off';
  liveInput.spellcheck = false;
  liveInput.placeholder = LIVE_MODEL_SUGGESTIONS[0];
  liveInput.value = current.liveModel || '';

  const liveDatalist = document.createElement('datalist');
  liveDatalist.id = 'gemini-settings-live-model-options';
  LIVE_MODEL_SUGGESTIONS.forEach((model) => {
    const option = document.createElement('option');
    option.value = model;
    liveDatalist.appendChild(option);
  });

  body.appendChild(help);
  body.appendChild(liveLabel);
  body.appendChild(liveInput);
  body.appendChild(liveDatalist);

  // Footer ----------------------------------------------------------------
  const footer = document.createElement('div');
  footer.className = 'modal-footer';

  const status = document.createElement('span');
  status.className = 'settings-status';

  const saveBtn = document.createElement('button');
  saveBtn.type = 'button';
  saveBtn.className = 'complete-modal-btn';
  saveBtn.textContent = 'Lưu';

  footer.appendChild(status);
  footer.appendChild(saveBtn);

  card.appendChild(header);
  card.appendChild(body);
  card.appendChild(footer);
  overlay.appendChild(card);
  document.body.appendChild(overlay);

  let modalDialog = null;

  function close() {
    overlay.removeEventListener('click', onOverlayClick);
    modalDialog?.release();
    overlay.remove();
    activeSettingsDialog = null;
  }

  function onOverlayClick(e) {
    if (e.target === overlay) close();
  }

  overlay.addEventListener('click', onOverlayClick);
  closeBtn.addEventListener('click', close);

  saveBtn.addEventListener('click', () => {
    const nextLiveModel = liveInput.value.trim() || current.liveModel;
    setSettings({ liveModel: nextLiveModel });
    status.textContent = 'Đã lưu!';
    status.classList.add('ok');
    setTimeout(close, 600);
  });

  modalDialog = activateModalDialog(overlay, { trigger, initialFocus: liveInput, onEscape: close });
  activeSettingsDialog = { close };
}
