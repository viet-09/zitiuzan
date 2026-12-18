// js/listening-tools.js — a practice bar under every listening track (lesson pages and
// the daily session): playback speed, a 3-second rewind and skip, an A–B loop for one
// sentence, and "Dừng để nhắc lại": after each pass of the loop the audio waits as long
// as the sentence lasted, so the learner can say it back (shadowing) before it repeats.
// Keyboard: Space play/pause, ←/→ 3 seconds, L sets A, B, then clears the loop, , and .
// change the speed. The transcripts carry no timings, so loops are set by ear.
// Loaded on demand by js/learning-features.js the first time a track is on screen.

import { readLearningPrefs, updateLearningPrefs } from './learning-prefs.js';

export const RATES = Object.freeze([0.75, 1, 1.25]);
export const SKIP_SECONDS = 3;
/** A loop shorter than this is a slip of the finger, not a sentence. */
export const MIN_LOOP_SECONDS = 0.6;
const GAP_MIN = 2;
const GAP_MAX = 12;

export function normalizeRate(value) {
  const rate = Number(value);
  return RATES.includes(rate) ? rate : 1;
}

/** One step slower (-1) or faster (+1) along RATES, stopping at the ends. */
export function stepRate(rate, direction) {
  const index = RATES.indexOf(normalizeRate(rate));
  return RATES[Math.min(RATES.length - 1, Math.max(0, index + Math.sign(direction)))];
}

/** "1:05"; minutes are not padded, hours appear only when needed. */
export function formatClock(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const rest = String(total % 60).padStart(2, '0');
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}` : `${minutes}:${rest}`;
}

/**
 * The loop after one press of "A–B" at `time`: nothing → A set → A and B set → nothing.
 * A B before A swaps the two; a B too close to A is ignored (the press does nothing).
 */
export function nextLoop(loop, time) {
  const at = Math.max(0, Number(time) || 0);
  if (!loop || loop.a == null) return { a: at, b: null };
  if (loop.b == null) {
    if (Math.abs(at - loop.a) < MIN_LOOP_SECONDS) return loop;
    return at > loop.a ? { a: loop.a, b: at } : { a: at, b: loop.a };
  }
  return null;
}

/** True when playback at `time` has reached the end of a complete loop. */
export function loopEnded(loop, time) {
  return Boolean(loop && loop.b != null && Number(time) >= loop.b - 0.03);
}

/** How long "Dừng để nhắc lại" waits after a pass: as long as the sentence, within 2–12 s. */
export function shadowGap(loop) {
  if (!loop || loop.b == null) return 0;
  return Math.round(Math.min(GAP_MAX, Math.max(GAP_MIN, loop.b - loop.a)));
}

// --- DOM ---------------------------------------------------------------------

const states = new WeakMap();
let uid = 0;
let activeAudio = null;
let keysBound = false;

const preferredRate = () => normalizeRate(readLearningPrefs().listeningRate);

function loopLabel(loop) {
  if (!loop) return 'Đặt điểm A';
  if (loop.b == null) return 'Đặt điểm B';
  return 'Bỏ lặp';
}

function loopSummary(loop, state) {
  if (!loop) return '';
  if (state.countdown > 0) return `Đến lượt bạn nhắc lại · ${state.countdown} giây`;
  if (loop.b == null) return `Điểm A: ${formatClock(loop.a)} · phát tới cuối câu rồi bấm lần nữa để đặt điểm B`;
  return `Đang lặp ${formatClock(loop.a)} – ${formatClock(loop.b)}`;
}

function toolsMarkup(id, rate) {
  return `
    <div class="listen-tools" role="group" aria-label="Công cụ luyện nghe" data-listen-tools>
      <div class="listen-tools__row">
        <button type="button" class="listen-btn" data-listen="back" aria-label="Lùi ${SKIP_SECONDS} giây" title="Lùi ${SKIP_SECONDS} giây (←)"><span aria-hidden="true">↺</span> ${SKIP_SECONDS}s</button>
        <button type="button" class="listen-btn" data-listen="forward" aria-label="Tới ${SKIP_SECONDS} giây" title="Tới ${SKIP_SECONDS} giây (→)">${SKIP_SECONDS}s <span aria-hidden="true">↻</span></button>
        <fieldset class="listen-speed">
          <legend class="sr-only">Tốc độ phát</legend>
          ${RATES.map((value) => `
            <label class="listen-speed__option"><input type="radio" name="listen-rate-${id}" value="${value}" data-listen-rate${value === rate ? ' checked' : ''}><span>${String(value).replace('.', ',')}×</span></label>`).join('')}
        </fieldset>
        <button type="button" class="listen-btn listen-btn--loop" data-listen="loop" aria-pressed="false" title="Lặp một đoạn (L)"><span aria-hidden="true">⟲</span> <span data-listen-loop-label>${loopLabel(null)}</span></button>
      </div>
      <div class="listen-tools__loop" data-listen-loop-row hidden>
        <p class="listen-tools__status" data-listen-status></p>
        <label class="listen-shadow"><input type="checkbox" data-listen-shadow> <span>Dừng để nhắc lại</span></label>
      </div>
      <p class="sr-only" aria-live="polite" data-listen-live></p>
    </div>`;
}

function stateOf(audio) {
  let state = states.get(audio);
  if (!state) {
    state = { loop: null, shadow: false, countdown: 0, timer: 0, frame: 0 };
    states.set(audio, state);
  }
  return state;
}

function toolsOf(audio) {
  return audio.closest('figure, .lesson-audio-track')?.querySelector('[data-listen-tools]') || null;
}

function announce(audio, text) {
  const live = toolsOf(audio)?.querySelector('[data-listen-live]');
  if (live) live.textContent = text;
}

function paint(audio) {
  const tools = toolsOf(audio);
  if (!tools) return;
  const state = stateOf(audio);
  const button = tools.querySelector('[data-listen="loop"]');
  button.setAttribute('aria-pressed', String(Boolean(state.loop)));
  button.classList.toggle('is-active', Boolean(state.loop));
  tools.querySelector('[data-listen-loop-label]').textContent = loopLabel(state.loop);
  const row = tools.querySelector('[data-listen-loop-row]');
  row.hidden = !state.loop;
  row.classList.toggle('is-waiting', state.countdown > 0);
  tools.querySelector('[data-listen-status]').textContent = loopSummary(state.loop, state);
  tools.querySelector('[data-listen-shadow]').checked = state.shadow;
  const shadow = tools.querySelector('.listen-shadow');
  shadow.hidden = !(state.loop && state.loop.b != null);
}

function cancelWait(audio) {
  const state = stateOf(audio);
  if (state.timer) clearInterval(state.timer);
  state.timer = 0;
  state.countdown = 0;
}

function setRate(audio, rate, { remember = true } = {}) {
  const value = normalizeRate(rate);
  audio.defaultPlaybackRate = value;
  audio.playbackRate = value;
  const input = toolsOf(audio)?.querySelector(`[data-listen-rate][value="${value}"]`);
  if (input) input.checked = true;
  if (remember) updateLearningPrefs({ listeningRate: value });
  return value;
}

function seekBy(audio, seconds) {
  const duration = Number.isFinite(audio.duration) ? audio.duration : Infinity;
  audio.currentTime = Math.min(duration, Math.max(0, (audio.currentTime || 0) + seconds));
}

function pressLoop(audio) {
  const state = stateOf(audio);
  cancelWait(audio);
  const before = state.loop;
  state.loop = nextLoop(state.loop, audio.currentTime || 0);
  if (state.loop === before && before) announce(audio, 'Điểm B phải cách điểm A ít nhất một giây.');
  else if (!state.loop) announce(audio, 'Đã bỏ lặp.');
  else if (state.loop.b == null) announce(audio, `Đã đặt điểm A ở ${formatClock(state.loop.a)}.`);
  else {
    announce(audio, `Đang lặp ${formatClock(state.loop.a)} đến ${formatClock(state.loop.b)}.`);
    audio.currentTime = state.loop.a;
    if (audio.paused) void audio.play?.()?.catch?.(() => {});
  }
  paint(audio);
  watch(audio);
}

/** Called on every frame while a loop plays, so the jump back lands on the sentence's end, not up to 250 ms late. */
function watch(audio) {
  const state = stateOf(audio);
  if (state.frame) cancelAnimationFrame(state.frame);
  state.frame = 0;
  if (!state.loop || state.loop.b == null || audio.paused) return;
  const tick = () => {
    state.frame = 0;
    if (!audio.isConnected || audio.paused || !state.loop) return;
    if (loopEnded(state.loop, audio.currentTime)) restartLoop(audio);
    else state.frame = requestAnimationFrame(tick);
  };
  state.frame = requestAnimationFrame(tick);
}

function restartLoop(audio) {
  const state = stateOf(audio);
  if (!state.loop || state.loop.b == null) return;
  if (!state.shadow) {
    audio.currentTime = state.loop.a;
    watch(audio);
    return;
  }
  audio.pause();
  audio.currentTime = state.loop.a;
  state.countdown = shadowGap(state.loop);
  paint(audio);
  state.timer = setInterval(() => {
    state.countdown -= 1;
    if (!audio.isConnected) return cancelWait(audio);
    if (state.countdown <= 0) {
      cancelWait(audio);
      paint(audio);
      void audio.play?.()?.catch?.(() => {});
      return undefined;
    }
    paint(audio);
    return undefined;
  }, 1000);
}

function onToolClick(event) {
  const button = event.target.closest('[data-listen]');
  if (!button) return;
  const audio = button.closest('figure, .lesson-audio-track')?.querySelector('audio');
  if (!audio) return;
  activeAudio = audio;
  const action = button.dataset.listen;
  if (action === 'back') seekBy(audio, -SKIP_SECONDS);
  else if (action === 'forward') seekBy(audio, SKIP_SECONDS);
  else if (action === 'loop') pressLoop(audio);
}

function onToolChange(event) {
  const audio = event.target.closest('figure, .lesson-audio-track')?.querySelector('audio');
  if (!audio) return;
  activeAudio = audio;
  if (event.target.matches('[data-listen-rate]')) {
    const rate = setRate(audio, event.target.value);
    // Every track on the page follows, so the next one plays at the chosen speed too.
    document.querySelectorAll('audio[data-listen-enhanced]').forEach((other) => { if (other !== audio) setRate(other, rate, { remember: false }); });
    announce(audio, `Tốc độ ${String(rate).replace('.', ',')} lần.`);
  } else if (event.target.matches('[data-listen-shadow]')) {
    stateOf(audio).shadow = event.target.checked;
    if (!event.target.checked) cancelWait(audio);
    paint(audio);
  }
}

/** Adds the practice bar under one `<audio>`; safe to call again on the same element. */
export function enhanceAudio(audio) {
  if (!(audio instanceof HTMLMediaElement) || audio.dataset.listenEnhanced !== undefined) return false;
  audio.dataset.listenEnhanced = '';
  const holder = audio.closest('figure, .lesson-audio-track') || audio.parentElement;
  if (!holder) return false;
  uid += 1;
  holder.insertAdjacentHTML('beforeend', toolsMarkup(uid, preferredRate()));
  const tools = holder.querySelector('[data-listen-tools]');
  tools.addEventListener('click', onToolClick);
  tools.addEventListener('change', onToolChange);
  setRate(audio, preferredRate(), { remember: false });
  audio.addEventListener('loadedmetadata', () => setRate(audio, preferredRate(), { remember: false }));
  audio.addEventListener('play', () => {
    activeAudio = audio;
    cancelWait(audio);
    paint(audio);
    // One track at a time: starting another stops the one still playing.
    document.querySelectorAll('audio[data-listen-enhanced]').forEach((other) => { if (other !== audio && !other.paused) other.pause(); });
    watch(audio);
  });
  // A pause during "Dừng để nhắc lại" is the wait itself; pressing play ends it early.
  audio.addEventListener('pause', () => paint(audio));
  audio.addEventListener('timeupdate', () => {
    const state = stateOf(audio);
    if (!audio.paused && loopEnded(state.loop, audio.currentTime) && !state.frame) restartLoop(audio);
  });
  bindKeys();
  return true;
}

export function enhanceAll(root = document) {
  let count = 0;
  root.querySelectorAll?.('audio[data-lesson-audio-key]:not([data-listen-enhanced])').forEach((audio) => { if (enhanceAudio(audio)) count += 1; });
  return count;
}

// --- keyboard ------------------------------------------------------------------

const KEY_ROUTES = new Set(['lesson', 'session']);

function inViewport(element) {
  const rect = element.getBoundingClientRect();
  return rect.bottom > 0 && rect.top < (window.innerHeight || 0) && rect.width > 0;
}

/** The track keys act on: the one last used, else on a listening page the first one in view. */
export function keyTarget() {
  if (activeAudio?.isConnected) return activeAudio;
  if (!document.querySelector('#app .listening-section, #app .review-question .lesson-audio-track')) return null;
  return [...document.querySelectorAll('#app audio[data-listen-enhanced]')].find(inViewport) || null;
}

function isTyping(target) {
  return Boolean(target?.closest?.('input, textarea, select, [contenteditable=""], [contenteditable="true"]'));
}

export function handleListeningKey(event) {
  if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return false;
  if (!KEY_ROUTES.has(document.documentElement.dataset.route)) return false;
  const target = event.target;
  if (isTyping(target) || target?.closest?.('[role="dialog"], audio')
    || document.querySelector('.modal-overlay.active, .auth-modal, [aria-modal="true"]')) return false;
  const key = event.key;
  const isArrow = key === 'ArrowLeft' || key === 'ArrowRight';
  if (!(key === ' ' || isArrow || /^[lL,.<>]$/.test(key))) return false;
  // Arrows move between radio choices and scroll wide tables; Space presses the focused control.
  if (isArrow && target?.closest?.('[role="radiogroup"], .passage-table-wrap, .listen-speed')) return false;
  if (key === ' ' && target?.closest?.('button, a, summary, label')) return false;
  const audio = keyTarget();
  if (!audio) return false;
  activeAudio = audio;
  event.preventDefault();
  if (key === ' ') {
    if (audio.paused) void audio.play?.()?.catch?.(() => {});
    else audio.pause();
  } else if (key === 'ArrowLeft') seekBy(audio, -SKIP_SECONDS);
  else if (key === 'ArrowRight') seekBy(audio, SKIP_SECONDS);
  else if (key === 'l' || key === 'L') pressLoop(audio);
  else {
    const rate = setRate(audio, stepRate(audio.playbackRate, /[.>]/.test(key) ? 1 : -1));
    document.querySelectorAll('audio[data-listen-enhanced]').forEach((other) => { if (other !== audio) setRate(other, rate, { remember: false }); });
    announce(audio, `Tốc độ ${String(rate).replace('.', ',')} lần.`);
  }
  return true;
}

function bindKeys() {
  if (keysBound || typeof document === 'undefined') return;
  keysBound = true;
  document.addEventListener('keydown', handleListeningKey);
}

/** Forget the active track (route change). */
export function resetListening() {
  activeAudio = null;
}
