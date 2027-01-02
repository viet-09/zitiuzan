
import { VOICE_TOPICS } from './config.js';
import { renderFurigana } from './furigana.js';
import { askJSON, askAudio, openSettings, extractFunctionError, lastLinesWithin, MAX_USER_TEXT_CHARS } from './gemini.js';
import {
  getSettings,
  getVoiceTranscript,
  setVoiceTranscript,
  clearVoiceTranscript,
} from './store.js';
import { createLiveSession, isLiveSupported, LIVE_SPEECH_RMS } from './live.js';
import { LEGACY_VOICE_REVIEW_SYSTEM as REVIEW_SYSTEM, VOICE_SCHEMAS, legacyVoiceSystem } from './tutor-prompt.js';
import { getClient, SESSION_EXPIRED_MESSAGE, storedSessionUser } from './supabase.js';
import { isPreview } from './preview-mode.js';
import { escapeHtml as esc } from './html.js';

async function mintLiveAccessToken(model) {
  const sb = await getClient();
  if (!sb) throw new Error('Chưa đăng nhập — vui lòng đăng nhập để dùng luyện nói trực tiếp.');
  const { data, error } = await sb.functions.invoke('mint-live-token', { body: { model } });
  if (error?.context?.status === 401) throw new Error(SESSION_EXPIRED_MESSAGE);
  if (error) throw await extractFunctionError(error);
  if (!data || typeof data.accessToken !== 'string' || !data.accessToken) {
    throw new Error((data && data.error) || 'Máy chủ chưa mở được cuộc gọi.');
  }
  return data.accessToken;
}

export const MAX_LIVE_RECONNECTS = 3;
const MIN_LIVE_RUN_BEFORE_RECONNECT_MS = 20_000;
const RECONNECTABLE_LIVE_CODES = new Set(['server-go-away', 'websocket-closed']);

export function shouldReconnectLive({ error, wasActive, connectedAt, attempts, now = Date.now() }) {
  if (!wasActive || !connectedAt) return false;
  if (attempts >= MAX_LIVE_RECONNECTS) return false;
  if (!RECONNECTABLE_LIVE_CODES.has(error?.code)) return false;
  return now - connectedAt >= MIN_LIVE_RUN_BEFORE_RECONNECT_MS;
}

let liveReconnects = 0;
let liveConnectedAt = 0;

export const MIC_METER_MAX_RMS = 0.15;
export const micMeterPercent = (rms) => { const v = Number(rms); return Number.isFinite(v) && v > 0 ? Math.min(100, v / MIC_METER_MAX_RMS * 100) : 0; };
export const LIVE_RETRY_HINT_TEXT = 'AI chưa phản hồi — có thể chưa nghe rõ. Bạn thử nói lại chậm và rõ hơn bằng tiếng Nhật nhé.';

const { opening: OPENING_SCHEMA, turn: TURN_SCHEMA, review: REVIEW_SCHEMA } = VOICE_SCHEMAS;


let rootEl = null;
let mediaRecorder = null;
let mediaChunks = [];
let activeStream = null;
let liveSession = null;
let mountToken = 0;
let liveInputCaption = '';
let liveOutputCaption = '';
let liveCommittedSequence = 0;
let liveCommittedTurnCount = 0;
let liveObservedTurnCount = 0;
let liveHighestRequestedTurn = 0;
let liveTranscriptSessionId = '';
let liveSeenTranscriptSequences = new Set();
let liveCurrentLearnerTurn = 0;
let liveTextPending = false;
let liveTextTargetTurn = 0;
let liveMicLevel = { rms: 0, threshold: LIVE_SPEECH_RMS, gateOpen: false };
let liveRetryHintShown = false;

const state = {
  view: 'topics', // 'topics' | 'conversation' | 'review'
  topic: null,
  history: [], // [{role:'user'|'model', text}] sent to gemini
  transcript: [], // [{speaker:'learner'|'partner', jp, jpPlain, vi}] for display + review
  pending: false,
  error: '',
  micDenied: false,
  recording: false,
  review: null,
  reviewPending: false,
  reviewError: '',
  transport: 'live', // 'live' | 'fallback'
  liveActive: false,
  liveStatus: '',
  fallbackNotice: '',
};



function stripFurigana(text) {
  return String(text == null ? '' : text).replace(/\{([^|{}]*)\|([^{}]*)\}/g, '$1');
}

function isSignedIn() {
  try { return !isPreview() && Boolean(storedSessionUser()); } catch { return false; }
}

export function voiceErrorText(err, { signedIn = false } = {}) {
  const msg = String(err && err.message ? err.message : err ?? '').trim().replace(/[.。]\s*$/, '') || 'lỗi không xác định';
  if (msg === SESSION_EXPIRED_MESSAGE.replace(/[.。]\s*$/, '')) return `${SESSION_EXPIRED_MESSAGE}`;
  if (/hết lượt|quota/i.test(msg)) return `${msg}. Bạn vẫn có thể học bài và ôn lỗi sai bình thường.`;
  if (!signedIn) return `Đã có lỗi xảy ra: ${msg}. Nếu chưa đăng nhập, hãy đăng nhập rồi thử lại.`;
  return `Đã có lỗi xảy ra: ${msg}. Hãy thử lại; nếu vẫn lỗi, kiểm tra kết nối mạng hoặc thử lại sau ít phút.`;
}

function describeError(err) {
  return voiceErrorText(err, { signedIn: isSignedIn() });
}

function buildSystemPrompt(topic, { spoken = false } = {}) {
  return legacyVoiceSystem(topic, { spoken });
}

function transcriptLines(transcript) {
  return transcript
    .map((t) => `${t.speaker === 'learner' ? 'Học viên' : 'Đối tác'}: ${stripFurigana(t.jpPlain || t.jp || '')}`);
}

export function transcriptForReview(transcript) {
  return lastLinesWithin(transcriptLines(Array.isArray(transcript) ? transcript : []), MAX_USER_TEXT_CHARS);
}

function persistTranscript() {
  const topicId = state.topic?.id || '';
  setVoiceTranscript(state.transcript.map((turn) => ({ ...turn, topicId })));
}

function appendTranscript(turn) {
  if (!turn || !turn.jp) return;
  state.transcript.push(turn);
  persistTranscript();
}

async function stopLive() {
  const session = liveSession;
  liveSession = null;
  state.liveActive = false;
  liveInputCaption = '';
  liveOutputCaption = '';
  liveRetryHintShown = false;
  liveMicLevel = { rms: 0, threshold: LIVE_SPEECH_RMS, gateOpen: false };
  await session?.stop();
}


let cachedVoices = null;
if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
  window.speechSynthesis.addEventListener('voiceschanged', () => {
    cachedVoices = window.speechSynthesis.getVoices();
  });
}

function pickJaVoice() {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
  const voices = window.speechSynthesis.getVoices();
  if (voices && voices.length) cachedVoices = voices;
  const list = cachedVoices || voices || [];
  return list.find((v) => /^ja/i.test(v.lang) || /japan/i.test(v.name || '')) || null;
}

function speak(text) {
  const clean = stripFurigana(text).trim();
  if (!clean || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  try {
    const utter = new SpeechSynthesisUtterance(clean);
    utter.lang = 'ja-JP';
    const voice = pickJaVoice();
    if (voice) utter.voice = voice;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(utter);
  } catch (e) {
  }
}


function pickMimeType() {
  if (typeof MediaRecorder === 'undefined' || !MediaRecorder.isTypeSupported) return '';
  if (MediaRecorder.isTypeSupported('audio/webm')) return 'audio/webm';
  if (MediaRecorder.isTypeSupported('audio/mp4')) return 'audio/mp4';
  return '';
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const idx = result.indexOf(',');
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.onerror = () => reject(reader.error || new Error('Không đọc được dữ liệu ghi âm.'));
    reader.readAsDataURL(blob);
  });
}

function releaseMic() {
  if (typeof window !== 'undefined') window.speechSynthesis?.cancel();
  if (mediaRecorder && mediaRecorder.state !== 'inactive') {
    try {
      mediaRecorder.removeEventListener('stop', onRecordingStop);
      mediaRecorder.stop();
    } catch (e) {
    }
  }
  if (activeStream) {
    activeStream.getTracks().forEach((t) => t.stop());
    activeStream = null;
  }
  mediaRecorder = null;
  mediaChunks = [];
}

async function startRecording() {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    state.micDenied = true;
    state.error = 'Thiết bị/trình duyệt không hỗ trợ ghi âm. Bạn vẫn có thể nhập văn bản bên dưới.';
    renderView();
    return;
  }
  const token = mountToken;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    if (token !== mountToken || state.view !== 'conversation' || activeStream) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    activeStream = stream;
    const mimeType = pickMimeType();
    mediaRecorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
    mediaChunks = [];
    mediaRecorder.addEventListener('dataavailable', (e) => {
      if (e.data && e.data.size > 0) mediaChunks.push(e.data);
    });
    mediaRecorder.addEventListener('stop', onRecordingStop);
    mediaRecorder.start();
    state.recording = true;
    state.micDenied = false;
    state.error = '';
    renderView();
  } catch (err) {
    state.micDenied = true;
    state.recording = false;
    state.error = 'Không thể truy cập microphone (có thể do bị từ chối quyền). Bạn vẫn có thể nhập văn bản để trò chuyện.';
    renderView();
  }
}

function stopRecording() {
  if (mediaRecorder && mediaRecorder.state !== 'inactive') {
    mediaRecorder.stop();
  }
  state.recording = false;
}

function toggleRecording() {
  if (state.pending) return;
  if (state.recording) {
    stopRecording();
  } else {
    startRecording();
  }
}

async function onRecordingStop() {
  const token = mountToken;
  const actualMimeType = (mediaRecorder && mediaRecorder.mimeType) || 'audio/webm';
  const blob = new Blob(mediaChunks, { type: actualMimeType });
  mediaChunks = [];
  if (activeStream) {
    activeStream.getTracks().forEach((t) => t.stop());
    activeStream = null;
  }
  if (!blob.size) {
    renderView();
    return;
  }
  state.pending = true;
  renderView();
  try {
    const audioBase64 = await blobToBase64(blob);
    const promptText =
      'Hãy nghe đoạn ghi âm tiếng Nhật của người học và trả lời JSON với: ' +
      '(1) heard = chép lại chính xác câu tiếng Nhật người học vừa nói (giữ nguyên, không tự sửa lỗi); không nghe rõ tiếng Nhật thì heard/correction để trống "", reply mời nói lại ngắn gọn; ' +
      '(2) reply = câu tiếng Nhật tự nhiên, ngắn gọn để tiếp tục hội thoại; ' +
      '(3) replyFurigana = đúng câu reply nhưng chú thích {漢字|かんじ} cho mỗi từ có kanji; ' +
      '(4) vi = bản dịch tiếng Việt của reply. Chỉ trả JSON đúng schema, không thêm chữ nào khác.';
    const data = await askAudio({
      mode: 'voice.audio',
      context: { topicId: state.topic?.id || '' },
      system: buildSystemPrompt(state.topic),
      history: state.history,
      audioBase64,
      mimeType: actualMimeType,
      promptText,
      schema: TURN_SCHEMA,
    });
    if (token !== mountToken) return;
    applyAudioTurnResult(data);
  } catch (err) {
    if (token !== mountToken) return;
    state.error = describeError(err);
  } finally {
    if (token === mountToken) {
      state.pending = false;
      renderView();
    }
  }
}

function applyAudioTurnResult(data) {
  const heard = (data && data.heard) || '';
  const correction = (data && data.correction) || '';
  const replyFurigana = (data && (data.replyFurigana || data.reply)) || '';
  const replyPlain = (data && data.reply) || stripFurigana(replyFurigana);
  const vi = (data && data.vi) || '';
  if (heard) {
    appendTranscript({ speaker: 'learner', jp: heard, jpPlain: heard, vi: '' });
    state.history.push({ role: 'user', text: heard });
  }
  appendTranscript({ speaker: 'partner', jp: replyFurigana, jpPlain: replyPlain, vi, correction });
  state.history.push({ role: 'model', text: replyPlain });
  speak(correction ? `${correction}。${replyFurigana}` : replyFurigana);
}


function mergeCaption(current, incoming) {
  const next = String(incoming || '');
  if (!next) return current;
  if (!current || next.startsWith(current)) return next;
  if (current.endsWith(next)) return current;
  const overlapLimit = Math.min(current.length, next.length);
  for (let size = overlapLimit; size > 0; size -= 1) {
    if (current.endsWith(next.slice(0, size))) return current + next.slice(size);
  }
  return current + next;
}

const micOver = () => liveMicLevel.gateOpen || liveMicLevel.rms >= liveMicLevel.threshold;
function updateLiveMicMeterDom() {
  const meter = rootEl?.querySelector('#live-mic-meter');
  if (!meter) return;
  const percent = liveMicLevel.rms > 0 ? Math.max(1, Math.ceil(micMeterPercent(liveMicLevel.rms))) : 0;
  meter.querySelector('.live-mic-meter__fill').style.width = `${percent}%`;
  meter.querySelector('.live-mic-meter__tick').style.left = `${micMeterPercent(liveMicLevel.threshold)}%`;
  meter.setAttribute('aria-valuenow', percent);
  meter.setAttribute('aria-valuetext', micOver() ? 'Đã qua ngưỡng bắt tiếng nói' : 'Chưa qua ngưỡng bắt tiếng nói');
  const label = rootEl.querySelector('#live-mic-meter-state');
  if (label) label.textContent = micOver() ? 'Đã qua ngưỡng nói' : 'Chưa qua ngưỡng nói';
}
function updateLiveRetryHintDom() {
  const hint = rootEl?.querySelector('#live-retry-hint');
  if (hint) hint.hidden = !liveRetryHintShown;
}
function noteLiveResponse() {
  if (liveRetryHintShown) { liveRetryHintShown = false; updateLiveRetryHintDom(); }
}
function liveMicMeterMarkup() {
  const percent = Math.round(micMeterPercent(liveMicLevel.rms));
  return `<div class="live-mic-meter-row"><span id="live-mic-meter-label">Mức micro</span>
    <div class="live-mic-meter" id="live-mic-meter" role="meter" aria-labelledby="live-mic-meter-label" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${percent}" aria-valuetext="${micOver() ? 'Đã qua ngưỡng bắt tiếng nói' : 'Chưa qua ngưỡng bắt tiếng nói'}"><span class="live-mic-meter__fill"></span><span class="live-mic-meter__tick" aria-hidden="true"></span></div>
    <span id="live-mic-meter-state">${micOver() ? 'Đã qua ngưỡng nói' : 'Chưa qua ngưỡng nói'}</span></div>
  <p class="live-mic-meter-note">Vạch đứng tự chỉnh theo tiếng ồn quanh bạn — nói to hơn vạch thì AI nghe được.</p>
  <p class="live-retry-hint" id="live-retry-hint" role="status"${liveRetryHintShown ? '' : ' hidden'}>${esc(LIVE_RETRY_HINT_TEXT)}</p>`;
}

function updateLiveCaptionDom() {
  const input = rootEl?.querySelector('#live-input-caption');
  const output = rootEl?.querySelector('#live-output-caption');
  if (input) input.textContent = liveInputCaption;
  if (output) output.textContent = liveOutputCaption;
}

function rebuildHistoryFromTranscript() {
  state.history = state.transcript
    .filter((turn) => turn && (turn.speaker === 'learner' || turn.speaker === 'partner'))
    .map((turn) => ({
      role: turn.speaker === 'partner' ? 'model' : 'user',
      text: stripFurigana(turn.jpPlain || turn.jp || '').trim(),
    }))
    .filter((turn) => turn.text);
}

function liveEntryKey(turn, direction) {
  return `${liveTranscriptSessionId}:${turn}:${direction}`;
}

function allocateLiveLearnerTurn() {
  if (liveCurrentLearnerTurn <= liveObservedTurnCount) {
    liveCurrentLearnerTurn = Math.max(
      liveObservedTurnCount + 1,
      liveHighestRequestedTurn + 1
    );
    liveHighestRequestedTurn = liveCurrentLearnerTurn;
  }
  return liveCurrentLearnerTurn;
}

function upsertLiveTranscript({ direction, text, sequence }) {
  const value = String(text || '');
  const numericSequence = Number(sequence) || 0;
  if (!value || (numericSequence && liveSeenTranscriptSequences.has(numericSequence))) return;
  if (numericSequence) liveSeenTranscriptSequences.add(numericSequence);

  const pendingTurn = liveObservedTurnCount + 1;
  const turnNumber = direction === 'input'
    ? (liveCurrentLearnerTurn || allocateLiveLearnerTurn())
    : liveCurrentLearnerTurn > liveObservedTurnCount
      ? liveCurrentLearnerTurn
      : (liveObservedTurnCount || Math.max(1, liveHighestRequestedTurn));
  const key = liveEntryKey(turnNumber, direction);
  const speaker = direction === 'input' ? 'learner' : 'partner';
  let index = state.transcript.findIndex((turn) => turn.liveKey === key);
  if (index < 0) {
    const entry = {
      speaker,
      jp: value,
      jpPlain: value,
      vi: '',
      liveKey: key,
      liveTurn: turnNumber,
      liveDirection: direction,
      livePending: turnNumber > liveCommittedTurnCount,
    };
    if (direction === 'input') {
      const outputIndex = state.transcript.findIndex(
        (turn) => turn.liveKey === liveEntryKey(turnNumber, 'output')
      );
      if (outputIndex >= 0) state.transcript.splice(outputIndex, 0, entry);
      else state.transcript.push(entry);
    } else {
      state.transcript.push(entry);
    }
    index = state.transcript.findIndex((turn) => turn.liveKey === key);
  } else {
    const merged = mergeCaption(state.transcript[index].jpPlain || '', value);
    state.transcript[index] = { ...state.transcript[index], jp: merged, jpPlain: merged };
  }

  rebuildHistoryFromTranscript();
  persistTranscript();
}

function appendLiveTextInput(text) {
  const turnNumber = allocateLiveLearnerTurn();
  const key = liveEntryKey(turnNumber, 'input');
  const existing = state.transcript.findIndex((turn) => turn.liveKey === key);
  if (existing >= 0) {
    const merged = mergeCaption(state.transcript[existing].jpPlain || '', text);
    state.transcript[existing] = { ...state.transcript[existing], jp: merged, jpPlain: merged };
  } else {
    state.transcript.push({
      speaker: 'learner',
      jp: text,
      jpPlain: text,
      vi: '',
      liveKey: key,
      liveTurn: turnNumber,
      liveDirection: 'input',
      livePending: true,
    });
  }
  rebuildHistoryFromTranscript();
  persistTranscript();
}

function settleLiveTranscript(snapshot) {
  if (!snapshot) return;
  const turnCompleteCount = Number(snapshot.turnCompleteCount) || 0;
  const sequence = Number(snapshot.sequence) || 0;
  if (turnCompleteCount > liveCommittedTurnCount) {
    for (const turn of state.transcript) {
      if (turn.liveKey?.startsWith(`${liveTranscriptSessionId}:`)
          && Number(turn.liveTurn) <= turnCompleteCount) {
        turn.livePending = false;
      }
    }
    liveCommittedTurnCount = turnCompleteCount;
    liveInputCaption = '';
    liveOutputCaption = '';
    rebuildHistoryFromTranscript();
    persistTranscript();
    renderView();
  } else if (sequence > liveCommittedSequence
      && liveCurrentLearnerTurn <= liveCommittedTurnCount) {
    liveInputCaption = '';
    liveOutputCaption = '';
    updateLiveCaptionDom();
  }
  liveCommittedSequence = Math.max(liveCommittedSequence, sequence);
}

/** Why the live call did not open, in words the learner can act on: what broke inside is for the console. */
export function liveFallbackNotice(error) {
  if (!error) return 'Đang dùng chế độ ghi rồi gửi.';
  const said = String(error.message || '');
  // Budget, sign-in and server messages are written for the learner, in Vietnamese.
  const forLearner = error.name !== 'LiveSessionError' && /[^\x00-\x7f]/.test(said) && !/token|Gemini/i.test(said);
  const reason = error.code === 'microphone-unavailable' ? 'Hãy cho phép trang này dùng micro rồi thử lại.' : forLearner ? said : '';
  return `Chưa mở được trò chuyện trực tiếp.${reason ? ` ${reason}` : ''} Đã chuyển sang chế độ ghi rồi gửi.`;
}

let fallbackStarting = false;

async function startFallbackOpening(error = null) {
  if (fallbackStarting || state.view !== 'conversation') return;
  fallbackStarting = true;
  const token = mountToken;
  await stopLive();
  if (token !== mountToken) return;
  state.transport = 'fallback';
  if (error) console.warn('[voice] live call failed:', error?.message || error);
  state.fallbackNotice = liveFallbackNotice(error);
  state.liveStatus = '';
  state.pending = true;
  renderView();
  try {
    const data = await askJSON({
      mode: 'voice.turn',
      context: { topicId: state.topic?.id || '' },
      system: buildSystemPrompt(state.topic),
      history: state.history,
      user: state.history.length
        ? '前の流れから会話を続け、質問を一つしてください。'
        : '会話を始めましょう。',
      schema: OPENING_SCHEMA,
    });
    if (token !== mountToken || state.view !== 'conversation') return;
    const correction = (data && data.correction) || '';
    const replyFurigana = (data && (data.replyFurigana || data.reply)) || '';
    const replyPlain = (data && data.reply) || stripFurigana(replyFurigana);
    const vi = (data && data.vi) || '';
    state.history.push({ role: 'model', text: replyPlain });
    appendTranscript({ speaker: 'partner', jp: replyFurigana, jpPlain: replyPlain, vi, correction });
    speak(correction ? `${correction}。${replyFurigana}` : replyFurigana);
  } catch (fallbackError) {
    if (token === mountToken) state.error = describeError(fallbackError);
  } finally {
    if (token === mountToken) {
      fallbackStarting = false;
      state.pending = false;
      renderView();
    }
  }
}

async function startLiveConversation({ reconnecting = false } = {}) {
  const token = mountToken;
  liveConnectedAt = 0;
  if (!isLiveSupported()) {
    await startFallbackOpening(new Error('Trình duyệt này chưa hỗ trợ.'));
    return;
  }

  const settings = getSettings();
  state.transport = 'live';
  state.liveStatus = reconnecting
    ? 'Cuộc gọi đã hết thời gian — đang mở lại và nói tiếp…'
    : 'Đang kết nối với AI…';
  state.fallbackNotice = '';
  state.pending = true;
  liveCommittedSequence = 0;
  liveCommittedTurnCount = 0;
  liveObservedTurnCount = 0;
  liveHighestRequestedTurn = 1;
  liveTranscriptSessionId = `live-${Date.now()}`;
  liveSeenTranscriptSequences = new Set();
  liveCurrentLearnerTurn = 0;
  liveTextPending = false;
  liveTextTargetTurn = 0;
  liveRetryHintShown = false;
  liveMicLevel = { rms: 0, threshold: LIVE_SPEECH_RMS, gateOpen: false };
  renderView();

  try {
    const accessToken = await mintLiveAccessToken(settings.liveModel);
    if (token !== mountToken) return;

    let thisSession = null;
    const session = createLiveSession({
      accessToken,
      model: settings.liveModel,
      systemInstruction: buildSystemPrompt(state.topic, { spoken: true }),
      callbacks: {
        onInputTranscript: ({ text }) => {
          if (token !== mountToken) return;
          noteLiveResponse();
          liveInputCaption = mergeCaption(liveInputCaption, text);
          updateLiveCaptionDom();
        },
        onOutputTranscript: ({ text }) => {
          if (token !== mountToken) return;
          noteLiveResponse();
          liveOutputCaption = mergeCaption(liveOutputCaption, text);
          updateLiveCaptionDom();
        },
        onModelActivity: () => { if (token === mountToken) noteLiveResponse(); },
        onMicrophoneLevel: (level) => { if (token === mountToken) { liveMicLevel = level; updateLiveMicMeterDom(); } },
        onTranscript: (fragment) => {
          if (token === mountToken) upsertLiveTranscript(fragment);
        },
        onTranscriptSettled: ({ snapshot }) => {
          if (token === mountToken) settleLiveTranscript(snapshot);
        },
        onActivityStart: () => {
          if (token !== mountToken) return;
          allocateLiveLearnerTurn();
          noteLiveResponse();
        },
        onRetryHint: () => {
          if (token !== mountToken) return;
          liveRetryHintShown = true;
          updateLiveRetryHintDom();
        },
        onTurnComplete: ({ transcriptSnapshot } = {}) => {
          if (token !== mountToken) return;
          noteLiveResponse();
          const observed = Number(transcriptSnapshot?.turnCompleteCount) || 0;
          liveObservedTurnCount = Math.max(liveObservedTurnCount, observed);
          liveHighestRequestedTurn = Math.max(liveHighestRequestedTurn, liveObservedTurnCount);
          if (liveTextPending && liveObservedTurnCount >= liveTextTargetTurn) {
            liveTextPending = false;
            liveTextTargetTurn = 0;
            state.pending = false;
            renderView();
          }
        },
        onInterruption: () => {
          if (token === mountToken) {
            state.liveStatus = 'Đã ngắt lời — đang nghe bạn…';
            const status = rootEl?.querySelector('#live-call-status');
            if (status) status.textContent = state.liveStatus;
          }
        },
        onMicrophoneState: ({ active }) => {
          if (token !== mountToken) return;
          state.liveStatus = active ? 'Đang nghe tiếng Nhật · nói rõ để AI bắt, có thể ngắt lời AI' : 'Microphone đã dừng';
          const status = rootEl?.querySelector('#live-call-status');
          if (status) status.textContent = state.liveStatus;
        },
        onFallback: ({ error }) => {
          if (token !== mountToken) return;
          if (thisSession && liveSession === thisSession && shouldReconnectLive({
            error, wasActive: state.liveActive, connectedAt: liveConnectedAt, attempts: liveReconnects,
          })) {
            liveReconnects += 1;
            void reconnectLive(token);
            return;
          }
          void startFallbackOpening(error);
        },
      },
    });
    liveSession = session;
    thisSession = session;

    await session.start();
    if (token !== mountToken || state.view !== 'conversation') {
      await session.stop();
      return;
    }
    state.liveActive = true;
    liveConnectedAt = Date.now();
    state.pending = false;
    state.liveStatus = 'Đang nghe tiếng Nhật · nói rõ để AI bắt, có thể ngắt lời AI';
    renderView();
    if (state.history.length) {
      session.sendClientContent(state.history.map((turn) => ({
        role: turn.role === 'model' ? 'model' : 'user',
        parts: [{ text: turn.text }],
      })));
    } else {
      session.sendText('会話を始めましょう。');
    }
  } catch (error) {
    if (token === mountToken) await startFallbackOpening(error);
  }
}

async function reconnectLive(token) {
  await stopLive();
  if (token !== mountToken || state.view !== 'conversation') return;
  await startLiveConversation({ reconnecting: true });
}


async function startConversation(topicId) {
  const topic = VOICE_TOPICS.find((t) => t.id === topicId) || VOICE_TOPICS[0];
  const token = ++mountToken;
  fallbackStarting = false;
  releaseMic();
  await stopLive();
  if (token !== mountToken) return; // left, or a second tap, while the old session closed
  state.view = 'conversation';
  state.topic = topic;
  state.history = [];
  state.transcript = [];
  clearVoiceTranscript();
  state.error = '';
  state.micDenied = false;
  state.recording = false;
  state.review = null;
  state.reviewError = '';
  state.transport = 'live';
  state.liveActive = false;
  state.liveStatus = '';
  state.fallbackNotice = '';
  liveInputCaption = '';
  liveOutputCaption = '';
  liveCommittedSequence = 0;
  liveCommittedTurnCount = 0;
  liveObservedTurnCount = 0;
  liveHighestRequestedTurn = 0;
  liveTranscriptSessionId = '';
  liveSeenTranscriptSequences = new Set();
  liveCurrentLearnerTurn = 0;
  liveTextPending = false;
  liveTextTargetTurn = 0;
  liveReconnects = 0;
  await startLiveConversation();
}

async function resumeConversation() {
  if (!state.transcript.length) return;
  const topicId = state.transcript.find((turn) => turn.topicId)?.topicId;
  state.topic = VOICE_TOPICS.find((topic) => topic.id === topicId) || state.topic || VOICE_TOPICS[0];
  state.history = state.transcript.map((turn) => ({
    role: turn.speaker === 'partner' ? 'model' : 'user',
    text: stripFurigana(turn.jpPlain || turn.jp || ''),
  })).filter((turn) => turn.text);
  state.view = 'conversation';
  state.error = '';
  state.review = null;
  state.reviewError = '';
  state.transport = 'live';
  state.fallbackNotice = '';
  liveReconnects = 0;
  await startLiveConversation();
}

async function sendTextTurn(rawText) {
  const trimmed = (rawText || '').trim();
  if (!trimmed || state.pending) return;

  if (state.transport === 'live' && liveSession?.ready) {
    appendLiveTextInput(trimmed);
    state.error = '';
    state.pending = true;
    liveTextPending = true;
    liveTextTargetTurn = liveCurrentLearnerTurn;
    try {
      liveSession.sendText(trimmed);
      renderView();
    } catch (error) {
      state.pending = false;
      liveTextPending = false;
      liveTextTargetTurn = 0;
      await startFallbackOpening(error);
    }
    return;
  }

  appendTranscript({ speaker: 'learner', jp: trimmed, jpPlain: trimmed, vi: '' });
  state.error = '';
  state.pending = true;
  renderView();
  const token = mountToken;
  try {
    const data = await askJSON({
      mode: 'voice.turn',
      context: { topicId: state.topic?.id || '' },
      system: buildSystemPrompt(state.topic),
      history: state.history,
      user: trimmed,
      schema: OPENING_SCHEMA,
    });
    if (token !== mountToken) return;
    const correction = (data && data.correction) || '';
    const replyFurigana = (data && (data.replyFurigana || data.reply)) || '';
    const replyPlain = (data && data.reply) || stripFurigana(replyFurigana);
    const vi = (data && data.vi) || '';
    state.history.push({ role: 'user', text: trimmed });
    state.history.push({ role: 'model', text: replyPlain });
    appendTranscript({ speaker: 'partner', jp: replyFurigana, jpPlain: replyPlain, vi, correction });
    speak(correction ? `${correction}。${replyFurigana}` : replyFurigana);
  } catch (err) {
    if (token !== mountToken) return;
    state.error = describeError(err);
  } finally {
    if (token === mountToken) {
      state.pending = false;
      renderView();
    }
  }
}

async function endAndReview() {
  if (state.pending || state.reviewPending) return;
  if (!state.transcript.length) {
    state.error = 'Chưa có nội dung hội thoại nào để đánh giá.';
    renderView();
    return;
  }
  const token = mountToken;
  releaseMic();
  await stopLive();
  if (token !== mountToken) return;
  persistTranscript();
  state.view = 'review';
  state.reviewPending = true;
  state.reviewError = '';
  renderView();
  try {
    const transcriptText = transcriptForReview(state.transcript);
    const data = await askJSON({
      mode: 'voice.review',
      system: REVIEW_SYSTEM,
      history: [],
      user: transcriptText,
      schema: REVIEW_SCHEMA,
    });
    if (token !== mountToken) return;
    state.review = data;
  } catch (err) {
    if (token !== mountToken) return;
    state.reviewError = describeError(err);
  } finally {
    if (token === mountToken) {
      state.reviewPending = false;
      renderView();
    }
  }
}

function goToTopics() {
  mountToken += 1;
  fallbackStarting = false;
  releaseMic();
  void stopLive();
  state.view = 'topics';
  state.error = '';
  state.micDenied = false;
  state.recording = false;
  state.pending = false;
  state.review = null;
  state.reviewError = '';
  state.reviewPending = false;
  renderView();
}


function renderView() {
  if (!rootEl) return;
  if (state.view === 'conversation') {
    renderConversationView();
  } else if (state.view === 'review') {
    renderReviewView();
  } else {
    renderTopicPicker();
  }
}

function bindVoiceSettingsButtons() {
  rootEl.querySelectorAll('[data-voice-settings]').forEach((btn) => {
    btn.addEventListener('click', () => openSettings());
  });
}

function renderTopicPicker() {
  const savedTopic = state.transcript.find((turn) => turn.topicId)?.topicId;
  const savedTopicLabel = VOICE_TOPICS.find((topic) => topic.id === savedTopic)?.label || state.topic?.label || '';
  rootEl.innerHTML = `
    <section class="voice-page">
      <div class="lesson-toolbar">
        <h1 class="section-title" data-route-heading>🎙️ Luyện hội thoại theo chủ đề</h1>
        <button type="button" class="chat-settings-btn" data-voice-settings>⚙ Cài đặt</button>
      </div>
      <p class="vi-sentence">Chọn một chủ đề bên dưới để bắt đầu trò chuyện cùng gia sư AI bằng tiếng Nhật.</p>
      ${state.transcript.length ? `<button type="button" class="voice-resume-btn" id="voice-resume-btn">Tiếp tục hội thoại đã lưu${savedTopicLabel ? ` · ${esc(savedTopicLabel)}` : ''}</button>` : ''}
      <div class="topic-grid">
        ${VOICE_TOPICS.map(
          (t) => `
          <button type="button" class="tab-btn voice-topic-btn" data-topic-id="${esc(t.id)}">
            <span class="voice-topic-label">${esc(t.label)}</span>
            <span class="voice-topic-jp" lang="ja">${esc(t.jp)}</span>
          </button>`
        ).join('')}
      </div>
    </section>
  `;
  rootEl.querySelectorAll('.voice-topic-btn').forEach((btn) => {
    btn.addEventListener('click', () => startConversation(btn.getAttribute('data-topic-id')));
  });
  rootEl.querySelector('#voice-resume-btn')?.addEventListener('click', resumeConversation);
  bindVoiceSettingsButtons();
}

function renderConversationView() {
  const topic = state.topic || VOICE_TOPICS[0];

  const bubbles = state.transcript
    .map((t) => {
      const isLearner = t.speaker === 'learner';
      const jpHtml = renderFurigana(t.jp || '');
      const viHtml = t.vi ? `<div class="vi-sentence">${esc(t.vi)}</div>` : '';
      const spokenText = t.correction ? `${t.correction}。${t.jpPlain || t.jp || ''}` : (t.jpPlain || t.jp || '');
      const ttsBtn = !isLearner
        ? `<button type="button" class="tts-btn" data-speak="${esc(spokenText)}" aria-label="Nghe lại câu tiếng Nhật">🔊</button>`
        : '';
      const correctionHtml = !isLearner && t.correction ? `
        <div class="voice-correction">
          <span class="voice-correction-label">✏️ Nói thế này (lặp lại nhé!)</span>
          <div class="jp-sentence" lang="ja">${renderFurigana(t.correction)}</div>
        </div>` : '';
      return `
        <div class="chat-msg ${isLearner ? 'user' : 'model'}">
          ${correctionHtml}
          <div class="jp-sentence" lang="ja">${jpHtml}${ttsBtn}</div>
          ${viHtml}
        </div>`;
    })
    .join('');

  const typed = rootEl.querySelector('#voice-text-input');
  const draft = typed?.value || '';
  const isTyping = Boolean(typed) && typed === document.activeElement;
  const micLabel = state.recording ? '⏹ Dừng' : '⏺ Nói';
  const disabledAttr = state.pending ? 'disabled' : '';

  rootEl.innerHTML = `
    <section class="voice-page">
      <h1 class="sr-only" data-route-heading>Luyện nói trực tiếp</h1>
      <div class="lesson-toolbar">
        <button type="button" class="tts-btn back-btn" id="voice-back-btn">← Đổi chủ đề</button>
        <span class="lesson-meta">${esc(topic.label)} · <span lang="ja">${esc(topic.jp)}</span></span>
        <button type="button" class="chat-settings-btn" data-voice-settings>⚙ Cài đặt</button>
      </div>
      ${state.transport === 'live' ? `
        <section class="live-call-panel" aria-label="Trạng thái cuộc gọi trực tiếp">
          <span class="live-call-indicator" aria-hidden="true"></span>
          <p id="live-call-status" role="status" aria-live="polite">${esc(state.liveStatus || 'Đang chuẩn bị cuộc gọi…')}</p>
          ${liveMicMeterMarkup()}
          <div class="live-captions" aria-label="Phụ đề trực tiếp">
            <p><strong>Bạn:</strong> <span id="live-input-caption" lang="ja">${esc(liveInputCaption)}</span></p>
            <p><strong>AI:</strong> <span id="live-output-caption" lang="ja">${esc(liveOutputCaption)}</span></p>
          </div>
        </section>` : ''}
      ${state.fallbackNotice ? `<p class="live-fallback-notice" role="status">${esc(state.fallbackNotice)}</p>` : ''}
      <div class="chat-wrap" id="voice-chat-wrap" role="log" aria-live="polite" aria-relevant="additions text">
        ${bubbles || '<p class="vi-sentence">Đang bắt đầu hội thoại...</p>'}
        ${state.pending ? '<div class="chat-msg model chat-loading" role="status"><em>Đang xử lý...</em></div>' : ''}
      </div>
      ${state.error ? `<p class="lesson-error" role="alert">${esc(state.error)}</p>` : ''}
      ${
        state.micDenied && state.transport === 'fallback'
          ? '<p class="voice-note">🎙️ Không dùng được microphone. Bạn vẫn có thể nhập văn bản để trò chuyện bên dưới.</p>'
          : ''
      }
      <div class="chat-input-row">
        ${
          state.micDenied || state.transport === 'live'
            ? ''
            : `<button type="button" class="study-btn record-btn${state.recording ? ' recording' : ''}" id="voice-record-btn" ${disabledAttr}>${micLabel}</button>`
        }
        <label for="voice-text-input" class="sr-only">Nhập câu tiếng Nhật</label>
        <input type="text" id="voice-text-input" lang="ja" maxlength="${MAX_USER_TEXT_CHARS}" placeholder="Hoặc nhập câu tiếng Nhật..." ${disabledAttr}/>
        <button type="button" class="study-btn" id="voice-send-btn" ${disabledAttr}>Gửi</button>
      </div>
      <button type="button" class="study-btn voice-end-btn" id="voice-end-btn">🔚 Kết thúc &amp; Đánh giá</button>
    </section>
  `;
  updateLiveMicMeterDom();

  const backBtn = rootEl.querySelector('#voice-back-btn');
  if (backBtn) backBtn.addEventListener('click', goToTopics);

  const recordBtn = rootEl.querySelector('#voice-record-btn');
  if (recordBtn) recordBtn.addEventListener('click', toggleRecording);

  const sendBtn = rootEl.querySelector('#voice-send-btn');
  const textInput = rootEl.querySelector('#voice-text-input');
  if (textInput) textInput.value = draft;
  if (isTyping) textInput?.focus({ preventScroll: true });
  const submitText = () => {
    if (!textInput || state.pending || state.recording) return;
    const val = textInput.value;
    textInput.value = '';
    sendTextTurn(val);
  };
  if (sendBtn) sendBtn.addEventListener('click', submitText);
  if (textInput) {
    textInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        submitText();
      }
    });
  }

  rootEl.querySelectorAll('[data-speak]').forEach((btn) => {
    btn.addEventListener('click', () => speak(btn.getAttribute('data-speak') || ''));
  });

  const endBtn = rootEl.querySelector('#voice-end-btn');
  if (endBtn) endBtn.addEventListener('click', endAndReview);

  bindVoiceSettingsButtons();

  const wrap = rootEl.querySelector('#voice-chat-wrap');
  if (wrap) wrap.scrollTop = wrap.scrollHeight;
}

function renderReviewView() {
  if (state.reviewPending) {
    rootEl.innerHTML = `
      <section class="voice-page">
        <div class="review-card">
          <p>⏳ Đang phân tích hội thoại của bạn...</p>
        </div>
      </section>
    `;
    return;
  }

  if (state.reviewError) {
    rootEl.innerHTML = `
      <section class="voice-page">
        <div class="review-card">
          <p class="lesson-error">${esc(state.reviewError)}</p>
          <div class="review-actions">
            <button type="button" class="study-btn" id="voice-review-retry">Thử lại</button>
            <button type="button" class="study-btn" id="voice-review-back">← Chọn chủ đề khác</button>
          </div>
        </div>
      </section>
    `;
    const retryBtn = rootEl.querySelector('#voice-review-retry');
    const backBtn = rootEl.querySelector('#voice-review-back');
    if (retryBtn) retryBtn.addEventListener('click', endAndReview);
    if (backBtn) backBtn.addEventListener('click', goToTopics);
    return;
  }

  const r = state.review || {};
  const scoreNum = typeof r.score === 'number' ? r.score : parseFloat(r.score);
  const score = Number.isFinite(scoreNum) ? Math.max(0, Math.min(100, Math.round(scoreNum))) : null;
  const corrections = Array.isArray(r.corrections) ? r.corrections : [];
  const grammarPoints = Array.isArray(r.grammarPointsVi) ? r.grammarPointsVi : [];
  const vocabSuggestions = Array.isArray(r.vocabSuggestions) ? r.vocabSuggestions : [];
  const topicLabel = state.topic ? state.topic.label : '';

  rootEl.innerHTML = `
    <section class="voice-page">
      <div class="review-card">
        <h3>📊 Đánh giá hội thoại${topicLabel ? ` — ${esc(topicLabel)}` : ''}</h3>
        <p class="review-score">
          Điểm: ${score === null ? '—' : esc(String(score))}<span class="review-score-max">/100</span>
        </p>
        <p>${esc(r.overallVi || '')}</p>
        ${
          corrections.length
            ? `<h4>Sửa lỗi</h4>${corrections
                .map(
                  (c) => `
              <div class="example-box">
                <div class="jp-sentence correction-original">${esc(c.original || '')}</div>
                <div class="jp-sentence correction-fixed">${esc(c.corrected || '')}</div>
                <div class="vi-sentence">${esc(c.explainVi || '')}</div>
              </div>`
                )
                .join('')}`
            : ''
        }
        ${
          grammarPoints.length
            ? `<h4>Điểm ngữ pháp cần chú ý</h4>
               <ul class="review-grammar-list">${grammarPoints.map((g) => `<li class="quiz-option">${esc(g)}</li>`).join('')}</ul>`
            : ''
        }
        ${
          vocabSuggestions.length
            ? `<h4>Gợi ý từ vựng</h4>${vocabSuggestions
                .map(
                  (v) => `
              <div class="vocab-item"><strong>${renderFurigana(v.jp || '')}</strong> — <span class="vi-sentence">${esc(v.vi || '')}</span></div>`
                )
                .join('')}`
            : ''
        }
        <p class="review-encouragement">${esc(r.encouragementVi || '')}</p>
        <button type="button" class="study-btn" id="voice-review-back">← Chọn chủ đề khác</button>
      </div>
    </section>
  `;
  const backBtn = rootEl.querySelector('#voice-review-back');
  if (backBtn) backBtn.addEventListener('click', goToTopics);
}


export function renderVoice(root) {
  mountToken += 1;
  fallbackStarting = false;
  rootEl = root;
  releaseMic();
  void stopLive();
  const savedTranscript = getVoiceTranscript();
  state.view = 'topics';
  const savedTopicId = savedTranscript.find((turn) => turn && turn.topicId)?.topicId;
  state.topic = VOICE_TOPICS.find((topic) => topic.id === savedTopicId) || null;
  state.history = [];
  state.transcript = savedTranscript.filter((turn) => turn && (turn.speaker === 'learner' || turn.speaker === 'partner'));
  state.pending = false;
  state.error = '';
  state.micDenied = false;
  state.recording = false;
  state.review = null;
  state.reviewPending = false;
  state.reviewError = '';
  state.transport = 'live';
  state.liveActive = false;
  state.liveStatus = '';
  state.fallbackNotice = '';
  liveInputCaption = '';
  liveOutputCaption = '';
  renderView();

  return {
    cleanup() {
      mountToken += 1;
      releaseMic();
      void stopLive();
      if (rootEl === root) rootEl = null;
    },
  };
}
