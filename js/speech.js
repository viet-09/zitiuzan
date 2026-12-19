// js/speech.js — pronunciation with the device's own Japanese voice (Web Speech API).
//
// A small 🔊 button sits beside a word or an example sentence (speakButton). It reads the
// text with a ja-JP voice of the device (speechSynthesis), at the learner's listening speed
// (js/learning-prefs.js, the same 0,75× / 1× / 1,25× as the listening tools). It is a
// synthetic voice, not the book's CD, and every button says so in its name and tooltip.
//
//   · No Japanese voice on the device (or no speech synthesis at all): <html> carries
//     data-ja-voice="no" and the buttons are hidden by CSS (css/learning.css); Cài đặt
//     explains it once (js/settings-dialog.js). Until the voices are known the buttons stay
//     hidden too, so none flashes up and then does nothing.
//   · Nothing speaks without a tap, except the explicit "Nghe" drill (js/vocab-drills.js),
//     which plays each word when it appears — the learner chose a listening drill.
//   · A route change, a hidden tab or a new utterance stops the one playing.
// Nothing is stored: speech persists no data, in preview or signed in.

import { readLearningPrefs } from './learning-prefs.js';
import { buildFuriganaMarkup } from './furigana.js';
import { ROUTE_CHANGED_EVENT } from './router.js';

/** The listening speeds the app offers (js/listening-tools.js RATES); anything else reads at 1×. */
const RATES = [0.75, 1, 1.25];
/** How long the device may take to list its voices before we say it has none. */
export const VOICE_WAIT_MS = 3000;
export const SPEAK_LABEL_NOTE = 'giọng đọc máy của thiết bị, không phải CD của sách';
/** v57: the longest part read as one utterance (Chrome stops one after about 15 seconds). */
export const SPEECH_CHUNK_MAX = 80;

/**
 * v57: a text in parts of at most SPEECH_CHUNK_MAX characters, cut after a sentence end (。！？),
 * else after a comma, else anywhere; together they are the text again.
 */
export function speechChunks(text, max = SPEECH_CHUNK_MAX) {
  const parts = [];
  let rest = String(text ?? '');
  while (rest.length > max) {
    const head = rest.slice(0, max);
    const cut = Math.max(...['。', '！', '？', '!', '?'].map((mark) => head.lastIndexOf(mark)));
    const comma = Math.max(head.lastIndexOf('、'), head.lastIndexOf('，'), head.lastIndexOf(' '));
    const at = cut >= max / 3 ? cut + 1 : comma >= max / 3 ? comma + 1 : max;
    parts.push(rest.slice(0, at));
    rest = rest.slice(at);
  }
  if (rest) parts.push(rest);
  return parts;
}

/**
 * v57: how long a text can take to read, in ms, generously (a kana or kanji is well under a
 * quarter second at 1×): past this, an engine that never fired its end is taken as done.
 */
export function spokenDuration(text, rate = 1) {
  return Math.round((String(text ?? '').length * 250) / (Number(rate) || 1)) + 3000;
}

const RUBY = /\{([^{}|]+)\|([^{}|]+)\}/g;

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

/**
 * What is read aloud for a piece of book text: furigana markup as its printed text, the
 * book's notation (〜, ※, ＊, brackets of usage notes, arrows) taken out, one line.
 */
export function spokenText(value) {
  return String(value ?? '')
    .replace(RUBY, '$1')
    .replace(/<\/?[a-z][^>]*>/gi, '')
    .replace(/[〜～~※＊*⇒→]/gu, '')
    .replace(/\s*\n+\s*/g, '。')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * What a book headword is read as: its reading when the book gives one for every kanji of it
 * (神に祈る / かみ いの → かみにいのる, aligned by js/furigana.js), so the device says the
 * word the way the book reads it; else the word as printed. The first line, without the
 * book's notation (〜, brackets of usage notes, alternatives after ／).
 */
export function spokenWord(jp, reading = '') {
  const first = (value) => String(value ?? '').split('\n')[0].split(/[／/]/)[0].trim();
  const word = first(jp).replace(/[(（][^()（）]*[)）]/gu, '').replace(/[〜～~※＊*\s]/gu, '');
  const read = first(reading).replace(/[(（][^()（）]*[)）]/gu, '').replace(/[〜～~]/gu, '');
  if (!word) return '';
  if (!/\p{Script=Han}/u.test(word) || !read) return word;
  const markup = buildFuriganaMarkup(word, read);
  const bare = markup.replace(RUBY, '');
  if (!markup.includes('{') || /\p{Script=Han}/u.test(bare)) return word;
  const spoken = markup.replace(RUBY, '$2');
  return /^[\u3041-\u3096\u30A1-\u30FAー]+$/u.test(spoken) ? spoken : word;
}

/**
 * The device's Japanese voice: a ja-JP voice that works offline first (localService), then
 * any ja-JP, then any voice whose language starts with "ja" (ja, ja_JP on some Androids).
 */
export function pickJapaneseVoice(voices) {
  const list = Array.isArray(voices) ? voices.filter(Boolean) : [];
  const lang = (voice) => String(voice.lang || '').replace('_', '-').toLowerCase();
  // ja, ja-JP, ja_JP, and the three-letter jpn-JPN some Android engines report.
  const japanese = list.filter((voice) => /^(?:ja|jpn)(?:-|$)/.test(lang(voice)));
  if (!japanese.length) return null;
  const rank = (voice) => (/^(?:ja-jp|jpn-jpn)$/.test(lang(voice)) ? 0 : 2) + (voice.localService === false ? 1 : 0) - (voice.default ? 0.5 : 0);
  return [...japanese].sort((a, b) => rank(a) - rank(b))[0];
}

/** The learner's listening speed as a speech rate. */
export function preferredRate(prefs = null) {
  let value;
  try { value = Number((prefs || readLearningPrefs()).listeningRate); } catch { value = 1; }
  return RATES.includes(value) ? value : 1;
}

/**
 * A speech engine over a speechSynthesis-like object (tests pass a fake). Exposes:
 *   status: 'unknown' | 'yes' | 'no'   (no = unsupported or no Japanese voice)
 *   voice(): the chosen voice or null
 *   speak(text, { onStart, onEnd }): Promise<boolean> — true once read to the end, false
 *     when stopped, replaced, failed or impossible
 *   stop(), onChange(listener) → unsubscribe, refresh()
 */
export function createSpeech({
  synth = globalThis.speechSynthesis,
  Utterance = globalThis.SpeechSynthesisUtterance,
  rate = () => preferredRate(),
  setTimer = (fn, ms) => globalThis.setTimeout(fn, ms),
} = {}) {
  const supported = Boolean(synth && typeof synth.speak === 'function' && typeof Utterance === 'function');
  let status = supported ? 'unknown' : 'no';
  let chosen = null;
  let current = null;
  const listeners = new Set();

  const emit = () => { for (const listener of listeners) { try { listener(status, chosen); } catch { /* a listener's own error */ } } };

  const refresh = ({ final = false } = {}) => {
    if (!supported) return status;
    let voices = [];
    try { voices = synth.getVoices() || []; } catch { voices = []; }
    const voice = pickJapaneseVoice([...voices]);
    const next = voice ? 'yes' : voices.length || final ? 'no' : 'unknown';
    if (next !== status || voice !== chosen) {
      // A voice once found stays found while the list is momentarily empty (Chrome refills it).
      if (next === 'unknown' && status === 'yes') return status;
      status = next;
      chosen = voice;
      emit();
    }
    return status;
  };

  const finish = (entry, ended) => {
    if (!entry || entry.done) return;
    entry.done = true;
    if (current === entry) current = null;
    try { entry.onEnd?.(ended); } catch { /* the caller's own error */ }
    entry.resolve(ended);
  };

  const stop = () => {
    const entry = current;
    current = null;
    // v57: cancel only what plays (Safari can drop a speak() that follows a cancel()).
    let busy = Boolean(entry);
    try { busy = busy || Boolean(synth?.speaking || synth?.pending); } catch { /* an engine without the flags */ }
    if (supported && busy) { try { synth.cancel(); } catch { /* nothing playing */ } }
    finish(entry, false);
  };

  /**
   * Reads `text` (v57: in sentence-sized parts queued in one go, so a long sentence is not cut
   * off and every part is started by the tap itself, as iOS asks). `id` names the button: a
   * second tap on the one playing stops it. Past spokenDuration with no end event (some
   * Android engines fire none), the reading counts as done.
   */
  const speak = (text, { onStart = null, onEnd = null, id = '' } = {}) => {
    const spoken = spokenText(text);
    if (!spoken || !supported) return Promise.resolve(false);
    if (id && current && current.id === id) {
      stop();
      return Promise.resolve(false);
    }
    if (status !== 'yes') refresh();
    if (status !== 'yes' || !chosen) return Promise.resolve(false);
    stop();
    return new Promise((resolve) => {
      const speed = rate();
      const entry = { resolve, onEnd, id, done: false, utterances: [] };
      try {
        for (const part of speechChunks(spoken)) {
          const utterance = new Utterance(part);
          utterance.lang = 'ja-JP';
          utterance.voice = chosen;
          utterance.rate = speed;
          entry.utterances.push(utterance);
        }
      } catch {
        finish(entry, false);
        return;
      }
      // The utterances stay referenced by the entry until it ends: Chrome drops the events of
      // an utterance nothing holds on to.
      const [first] = entry.utterances;
      first.onstart = () => { if (!entry.done) { try { onStart?.(); } catch { /* the caller's own error */ } } };
      entry.utterances.at(-1).onend = () => finish(entry, true);
      for (const utterance of entry.utterances) utterance.onerror = () => finish(entry, false);
      current = entry;
      try {
        if (synth.paused) synth.resume?.();
        for (const utterance of entry.utterances) synth.speak(utterance);
      } catch {
        finish(entry, false);
        return;
      }
      setTimer(() => { if (current === entry) finish(entry, true); }, spokenDuration(spoken, speed));
    });
  };

  if (supported) {
    refresh();
    try { synth.addEventListener?.('voiceschanged', () => refresh()); } catch { /* old engines */ }
    // Some engines never fire voiceschanged: look again a few times, then decide.
    for (const ms of [250, 1000]) setTimer(() => refresh(), ms);
    setTimer(() => refresh({ final: true }), VOICE_WAIT_MS);
  }

  return {
    get status() { return status; },
    get supported() { return supported; },
    voice: () => chosen,
    speak,
    stop,
    refresh,
    speaking: () => Boolean(current),
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

// --- the app's one engine ------------------------------------------------------------------

let engine = null;

/** The shared engine (created on first use; marks <html> with data-ja-voice). */
export function getSpeech() {
  if (engine) return engine;
  engine = createSpeech();
  const root = globalThis.document?.documentElement;
  const mark = (status) => { if (root) root.dataset.jaVoice = status === 'yes' ? 'yes' : status === 'no' ? 'no' : 'pending'; };
  mark(engine.status);
  engine.onChange(mark);
  return engine;
}

export const hasJapaneseVoice = () => getSpeech().status === 'yes';

/** Resolves 'yes' or 'no' once the device has said whether it can read Japanese (at most VOICE_WAIT_MS). */
export function voiceKnown() {
  const speech = getSpeech();
  if (speech.status !== 'unknown') return Promise.resolve(speech.status);
  return new Promise((resolve) => {
    const stop = speech.onChange((status) => {
      if (status === 'unknown') return;
      stop();
      resolve(status);
    });
    globalThis.setTimeout?.(() => { stop(); resolve(speech.refresh({ final: true })); }, VOICE_WAIT_MS + 50);
  });
}
export const speechStatus = () => getSpeech().status;
export const stopSpeech = () => engine?.stop();
export const speak = (text, options) => getSpeech().speak(text, options);

/**
 * A 🔊 button for `text` (a word or a sentence, furigana markup allowed). `say` is what is
 * read when it differs from what is shown (a word's reading); `label` names it for screen
 * readers. Hidden by CSS while the device has no Japanese voice.
 */
export function speakButton(text, { say = '', label = '', className = '' } = {}) {
  const spoken = spokenText(say || text);
  if (!spoken) return '';
  const name = spokenText(label || text);
  return `<button type="button" class="speak-btn${className ? ` ${className}` : ''}" data-speak="${escapeHtml(spoken)}" aria-label="Nghe 「${escapeHtml(name)}」 (${SPEAK_LABEL_NOTE})" title="Nghe phát âm · ${SPEAK_LABEL_NOTE}"><span aria-hidden="true">🔊</span></button>`;
}

/** Marks the button that is reading while it reads. */
let buttonIds = 0;

function playFrom(button) {
  const text = button.dataset.speak || '';
  button.dataset.speakId ||= `s${buttonIds += 1}`;
  document.querySelectorAll('.speak-btn.is-speaking').forEach((other) => other.classList.remove('is-speaking'));
  // A second tap on the button that is reading stops it (v57).
  void speak(text, {
    id: button.dataset.speakId,
    onStart: () => button.classList.add('is-speaking'),
    onEnd: () => button.classList.remove('is-speaking'),
  });
}

let wired = false;

/** One listener for every 🔊 button of the app, and the stops (route change, hidden tab). */
export function wireSpeakButtons(doc = globalThis.document) {
  if (wired || !doc) return;
  wired = true;
  getSpeech();
  doc.addEventListener('click', (event) => {
    const button = event.target.closest?.('[data-speak]');
    if (!button || button.disabled) return;
    event.preventDefault();
    playFrom(button);
  });
  globalThis.addEventListener?.(ROUTE_CHANGED_EVENT, () => stopSpeech());
  globalThis.addEventListener?.('pagehide', () => stopSpeech());
  doc.addEventListener('visibilitychange', () => { if (doc.visibilityState === 'hidden') stopSpeech(); });
}

if (globalThis.document && globalThis.window) wireSpeakButtons();
