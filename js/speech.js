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
  const japanese = list.filter((voice) => /^ja(?:-|$)/.test(lang(voice)));
  if (!japanese.length) return null;
  const rank = (voice) => (lang(voice) === 'ja-jp' ? 0 : 2) + (voice.localService === false ? 1 : 0) - (voice.default ? 0.5 : 0);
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
    if (supported) { try { synth.cancel(); } catch { /* nothing playing */ } }
    finish(entry, false);
  };

  const speak = (text, { onStart = null, onEnd = null } = {}) => {
    const spoken = spokenText(text);
    if (!spoken || !supported) return Promise.resolve(false);
    if (status !== 'yes') refresh();
    if (status !== 'yes' || !chosen) return Promise.resolve(false);
    stop();
    return new Promise((resolve) => {
      const entry = { resolve, onEnd, done: false };
      let utterance;
      try {
        utterance = new Utterance(spoken);
        utterance.lang = 'ja-JP';
        utterance.voice = chosen;
        utterance.rate = rate();
      } catch {
        finish(entry, false);
        return;
      }
      utterance.onstart = () => { try { onStart?.(); } catch { /* the caller's own error */ } };
      utterance.onend = () => finish(entry, true);
      utterance.onerror = () => finish(entry, false);
      current = entry;
      try {
        if (synth.paused) synth.resume?.();
        synth.speak(utterance);
      } catch {
        finish(entry, false);
      }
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
function playFrom(button) {
  const text = button.dataset.speak || '';
  document.querySelectorAll('.speak-btn.is-speaking').forEach((other) => other.classList.remove('is-speaking'));
  void speak(text, {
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
