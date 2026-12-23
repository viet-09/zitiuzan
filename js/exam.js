// js/exam.js — Mock JLPT exam: pick a sitting and a mode → answer every section under
// real exam timing → graded instantly with a JLPT-style estimate → results that teach
// (sections, 問題 types, wrong answers, drills, cards for the wrong ones) → optional AI
// explanation and targeted retest. Reuses lesson.js's .quiz-* markup.
//
// v57 modes:
//   * "Thi thật" (real): the clock never stops, a part handed in cannot be reopened, the
//     listening audio plays once with no pause or rewind, nothing is revealed before the
//     whole sitting is graded.
//   * "Luyện" (practice): pause (the clock stops, also while the app is closed), go back
//     to the language part from listening, replay the audio, and see the answer of each
//     question once it is answered (exam-check grades that one question on the server).
// Either way the answer key stays on the server until grading (exam-fetch strips it).

import { renderFurigana } from './furigana.js';
import { renderAnswerExplanation } from './answer-explanation.js';
import { validateExam } from './exam-content.js';
import { getClient, currentUser } from './supabase.js';
import { controlSelector } from './modal-dialog.js';
import { EXAM_GRADED_EVENT, examHistoryStore, fetchExamAttempt, fetchExamHistory } from './exam-history.js';
import { examAudioUrls } from './audio-source.js';
import { learningState } from './learning-state.js';
import { activityLog } from './activity-log.js';
import { attemptEstimate, estimateFromScore, isEstimate, mondaiType, partNumber } from './exam-score.js';
import { invokeExamFn, optionButtons, partBodyHtml, verdictHtml } from './exam-question.js';
import { renderResults, renderLikelihood } from './exam-results.js';
import { renderExamProgress } from './exam-chart.js';
import { buildExamReviewItems, examReviewKey } from './exam-review-items.js';
import {
  cleanSittingId,
  toSessionSnapshot,
  readExamSession,
  writeExamSession,
  clearExamSession,
  isSessionResumable,
  isSessionSubmittable,
  isExamSessionLive,
  watchExamTabs,
  answersFromSnapshot,
  practiceFromSnapshot,
  getExamSessionOwner,
  onExamSessionOwnerChange,
} from './exam-session.js';
import { escapeHtml as esc } from './html.js';

/** The mode the learner last chose, for the next sitting (this device only). */
export const EXAM_MODE_STORAGE_KEY = 'n2_exam_mode_v1';
function readModePreference() {
  try { return localStorage.getItem(EXAM_MODE_STORAGE_KEY) === 'practice' ? 'practice' : 'real'; } catch { return 'real'; }
}
function writeModePreference(mode) {
  try { localStorage.setItem(EXAM_MODE_STORAGE_KEY, mode === 'practice' ? 'practice' : 'real'); } catch { /* best effort */ }
}

const SECTION_LABELS = {
  vocab_grammar: '文字・語彙・文法',
  reading: '読解',
  listening: '聴解',
};

// Real JLPT N2 timing (from the exam cover page): 言語知識・読解 105 min,
// 聴解 50 min, taken in that fixed order with no going back once advanced.
const PHASES = [
  { id: 'language', label: '言語知識・読解', sectionIds: ['vocab_grammar', 'reading'], durationMs: 105 * 60 * 1000 },
  { id: 'listening', label: '聴解', sectionIds: ['listening'], durationMs: 50 * 60 * 1000 },
];

let rootEl = null;
let mountToken = 0;
let timerInterval = null;

const initialExamState = () => ({
  view: 'picker', // picker | taking | score | review | retest
  examList: [],
  listLoading: false,
  listError: '',
  picking: '',      // the paper being fetched ("N2:2010-07"): one at a time
  level: '',
  sitting: '',
  content: null,
  phaseIndex: 0,
  phaseDeadline: 0,
  activeSectionId: '',
  answers: new Map(), // `${section}:${part}:${number}` -> selectedIndex
  flags: new Set(), // question keys marked for review; local only, never graded
  resultFilter: 'wrong',
  submitting: false,
  submitError: '',
  // The last submission failed (offline, rate limit): the answers are kept,
  // in RAM and in the saved snapshot, until a retry succeeds.
  submitPending: false,
  // Second click needed before an unfinished sitting is thrown away.
  discardArmed: false,
  // Second click needed before a part with unanswered questions is handed in (it cannot be reopened).
  advanceArmed: false,
  review: null,
  history: [],
  historyLoading: false,
  historyError: false,
  retest: { answers: new Map() },
  audioUrls: [],     // release URLs for the current sitting, in playback order
  audioPartIndex: 0, // which entry of state.audioUrls is currently loaded
  audioMaxTime: 0,  // furthest point already played — seeking back is blocked
  explainLoading: false,
  explainError: '',
  // v57
  mode: 'real',             // the sitting being taken
  sittingId: '',            // v60: the id exam-fetch started a real sitting with; practice: this device's own
  pickMode: readModePreference(), // the choice on the picker
  phaseRemaining: null,     // practice: [ms, ms] left per phase while not running
  paused: false,            // practice: clock stopped, questions hidden
  checks: new Map(),        // practice: key -> { c: right?, i: right option }
  checking: new Set(),      // practice: keys being checked now
  checkErrors: new Map(),   // practice: key -> message
  checksUnavailable: '',    // practice: why answers cannot be shown one by one ('' = they can)
  sectionMs: {},            // time spent per content section, and per written 問題 (m1…m14) in real mode
  lastTick: 0,
  audioStarted: false,      // real mode: the one playthrough has begun
  audioInterrupted: false,  // real mode (v58): it stopped and could not play on by itself
  overtime: false,          // practice: the phase's suggested time is up
  resultContent: null,      // the sitting's questions, for the results screen
  resultMeta: null,         // { level, sitting, mode } of the results on screen
  resultNotice: '',
  reviewAdded: null,        // { count, skippedAudio } once "Ôn lại các câu sai" ran
  openingAttempt: '',       // history: the attempt being opened
  historyNotice: '',
});
let state = initialExamState();

// One sitting, one tab (js/exam-session.js watchExamTabs): a tab that starts or resumes
// the account's sitting pauses any other tab taking it, so neither overwrites the other.
let examTabs = null;
function claimSitting() {
  examTabs ||= watchExamTabs({ onElsewhere: pauseForOtherTab });
  examTabs.claim(getExamSessionOwner());
}
function releaseSitting() {
  examTabs?.release();
}
function pauseForOtherTab() {
  if (state.view !== 'taking') return;
  clearTimer();
  try { rootEl?.querySelector('audio[data-exam-audio]')?.pause(); } catch { /* no audio */ }
  state.view = 'elsewhere';
  paint();
  rootEl?.querySelector('#exam-elsewhere-title')?.focus({ preventScroll: true });
}

export function resetExamAccount() {
  ++mountToken;
  clearTimer();
  releaseSitting();
  state = initialExamState();
  clearExamSession();
}


function qKey(section, part, number) {
  return `${section}:${part}:${number}`;
}

function formatClock(ms) {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function clearTimer() {
  if (timerInterval) clearInterval(timerInterval);
  timerInterval = null;
}

/** Save the in-progress exam so a refresh or a reclaimed tab does not cost
 *  the learner the whole sitting. Called on every answer, phase change, and
 *  page hide. The exam content itself is re-fetched on resume — only the
 *  answers, phase, and the absolute deadline are stored here. */
function sittingSnapshot(extra = {}) {
  return toSessionSnapshot({
    level: state.level,
    sitting: state.sitting,
    phaseIndex: state.phaseIndex,
    phaseDeadline: state.phaseDeadline,
    activeSectionId: state.activeSectionId,
    answers: state.answers,
    flags: state.flags,
    audioPartIndex: state.audioPartIndex,
    submitPending: state.submitPending,
    mode: state.mode,
    phaseRemaining: currentRemaining(),
    checks: state.checks,
    sectionMs: state.sectionMs,
    audioTime: state.audioMaxTime,
    sittingId: state.sittingId,
    ...extra,
  });
}

/** Practice: time left in each phase right now (the running one from its deadline). */
function currentRemaining() {
  if (state.mode !== 'practice') return null;
  const remaining = [...(state.phaseRemaining || PHASES.map((phase) => phase.durationMs))];
  if (!state.paused && state.phaseDeadline > 0) remaining[state.phaseIndex] = Math.max(0, state.phaseDeadline - Date.now());
  return remaining;
}

function persistSession() {
  if (state.view !== 'taking') return;
  accrueSectionTime();
  writeExamSession(sittingSnapshot());
}

/** Count the time since the last tick towards the section on screen (visible, running pages only). */
function accrueSectionTime(now = Date.now()) {
  const last = state.lastTick;
  state.lastTick = now;
  if (!last || state.view !== 'taking' || state.paused || !state.activeSectionId) return;
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
  const delta = Math.min(5_000, Math.max(0, now - last));
  state.sectionMs[state.activeSectionId] = (state.sectionMs[state.activeSectionId] || 0) + delta;
}

/** Real mode: the time a written section ran since its last answer belongs to the 問題 answered now. */
function creditMondai(key) {
  accrueSectionTime();
  const [sectionId, part] = key.split(':');
  const section = state.content?.sections.find((entry) => entry.id === sectionId);
  if (state.mode === 'practice' || !section || sectionId === 'listening') return;
  const mondaiId = (label) => `m${partNumber(label)}`;
  const credited = [...new Set(section.parts.map((entry) => mondaiId(entry.part)))].reduce((sum, id) => sum + (state.sectionMs[id] || 0), 0);
  const id = mondaiId(part);
  state.sectionMs[id] = (state.sectionMs[id] || 0) + Math.max(0, (state.sectionMs[sectionId] || 0) - credited);
}

/** True once the current phase's clock has run out: answers are frozen (real mode only). */
function phaseExpired() {
  return state.mode !== 'practice' && state.view === 'taking' && state.phaseDeadline > 0 && state.phaseDeadline <= Date.now();
}

function resetForNewExam(mode = 'real') {
  state.mode = mode === 'practice' ? 'practice' : 'real';
  state.phaseRemaining = state.mode === 'practice' ? PHASES.map((phase) => phase.durationMs) : null;
  state.paused = false;
  state.checks = new Map();
  state.checking = new Set();
  state.checkErrors = new Map();
  state.checksUnavailable = '';
  state.sectionMs = {};
  state.lastTick = Date.now();
  state.audioStarted = false;
  state.audioInterrupted = false;
  state.overtime = false;
  state.reviewAdded = null;
  state.resultNotice = '';
  state.sittingId = '';
  state.advanceArmed = false;
  state.phaseIndex = 0;
  state.phaseDeadline = Date.now() + PHASES[0].durationMs;
  state.activeSectionId = '';
  state.answers = new Map();
  state.flags = new Set();
  state.resultFilter = 'wrong';
  state.review = null;
  state.submitError = '';
  state.submitPending = false;
  state.audioPartIndex = 0;
  state.audioMaxTime = 0;
  state.explainLoading = false;
  state.explainError = '';
}

async function loadExamList(token, message = '') {
  state.listLoading = true;
  state.listError = message;
  paint();
  try {
    const data = await invokeExamFn('exam-fetch', {});
    if (token !== mountToken) return;
    state.examList = Array.isArray(data?.exams) ? data.exams : [];
  } catch (err) {
    if (token !== mountToken) return;
    state.listError = err instanceof Error ? err.message : String(err);
  } finally {
    if (token === mountToken) {
      state.listLoading = false;
      paint();
    }
  }
}

async function loadHistory(token) {
  state.historyLoading = true;
  state.historyError = false;
  state.history = examHistoryStore.get();
  try {
    const sb = await getClient();
    const user = sb ? await currentUser() : null;
    if (!user) return;
    const data = await fetchExamHistory(sb, user.id);
    if ((await sb.auth.getSession()).data.session?.user?.id !== user.id || token !== mountToken) return;
    state.history = examHistoryStore.replace(data);
  } catch {
    if (token === mountToken) state.historyError = true;
  } finally {
    if (token === mountToken) {
      state.historyLoading = false;
      paint();
    }
  }
}

async function restoreFromSession(snapshot, token) {
  try {
    const data = await invokeExamFn('exam-fetch', {
      level: snapshot.level,
      sitting: snapshot.sitting,
    });
    if (token !== mountToken) return;

    validateExam(data, snapshot.level, snapshot.sitting);
    state.level = snapshot.level;
    state.sitting = snapshot.sitting;
    state.content = data;
    state.audioUrls = examAudioUrls(snapshot.level, snapshot.sitting);

    // Restore position and clock. In a real sitting the deadline is absolute, so time
    // spent with the tab closed still counts — resuming does not hand back a fresh 105
    // minutes. A practice sitting comes back paused, its clock where it was left.
    const extra = practiceFromSnapshot(snapshot);
    state.mode = extra.mode;
    state.sittingId = extra.sittingId;
    state.phaseIndex = Math.min(PHASES.length - 1, Math.max(0, Number(snapshot.phaseIndex) || 0));
    state.answers = answersFromSnapshot(snapshot);
    state.flags = new Set(Array.isArray(snapshot.flags) ? snapshot.flags : []);
    state.checks = extra.checks;
    state.checking = new Set();
    state.checkErrors = new Map();
    state.checksUnavailable = '';
    state.sectionMs = { ...extra.sectionMs };
    state.lastTick = Date.now();
    // Real mode: the start button comes back in case the browser blocks the autoplay,
    // and (v58) the recording goes on from where it had played to, never from the start.
    state.audioStarted = false;
    state.audioInterrupted = false;
    state.audioMaxTime = extra.audioTime;
    state.overtime = false;
    state.reviewAdded = null;
    if (state.mode === 'practice') {
      state.phaseRemaining = extra.phaseRemaining || PHASES.map((phase) => phase.durationMs);
      state.paused = true;
      state.phaseDeadline = 0;
    } else {
      state.phaseRemaining = null;
      state.paused = false;
      state.phaseDeadline = Number(snapshot.phaseDeadline) || (Date.now() + PHASES[state.phaseIndex].durationMs);
    }
    state.audioPartIndex = Math.max(0, Number(snapshot.audioPartIndex) || 0);
    state.activeSectionId = String(snapshot.activeSectionId || '') || firstSectionIdForPhase(state.phaseIndex);
    state.review = null;
    state.submitError = '';
    state.submitPending = false;
    state.discardArmed = false;
    state.advanceArmed = false;
    state.view = 'taking';
    claimSitting();
    paint();
    // This tab is taking the sitting now: a reload resumes it directly.
    persistSession();
    startPhaseTimer(token);
    if (state.phaseIndex > 0 && state.mode !== 'practice') playFirstListeningPart();
    if (state.paused) rootEl?.querySelector('#exam-paused-title')?.focus({ preventScroll: true });
  } catch (err) {
    if (token !== mountToken) return;
    // Preserve the original clock and answers across transient fetch failures.
    state.view = 'picker';
    state.listError = err instanceof Error ? err.message : String(err);
    paint();
    if (state.examList.length === 0) void loadExamList(token, state.listError);
    void loadHistory(token);
  }
}

async function pickExam(level, sitting, token) {
  state.picking = `${level}:${sitting}`;
  state.listError = '';
  paint();
  try {
    // v60: a real sitting starts on the server, which hands back its id (exam-review
    // stores the sheet as real only with it; an older server sends none).
    const real = state.pickMode !== 'practice';
    const data = await invokeExamFn('exam-fetch', real ? { level, sitting, start: 'real' } : { level, sitting })
      .finally(() => { if (token === mountToken) state.picking = ''; });
    // v90: the learner left, or opened something else meanwhile: no clock starts behind their back.
    if (token !== mountToken || !rootEl || state.view !== 'picker' || state.submitting) return;
    validateExam(data, level, sitting);
    clearExamSession();
    state.level = level;
    state.sitting = sitting;
    state.content = data;
    // Audio is public on a GitHub Release, so its URLs are derived here rather
    // than signed by exam-fetch — see js/audio-source.js.
    state.audioUrls = examAudioUrls(level, sitting);
    resetForNewExam(state.pickMode);
    // v86: a practice sheet has an id too, so one handed in twice is stored once.
    state.sittingId = cleanSittingId(state.mode === 'real' ? data.sitting_id : globalThis.crypto?.randomUUID?.());
    state.activeSectionId = firstSectionIdForPhase(0);
    state.view = 'taking';
    claimSitting();
    paint();
    startPhaseTimer(token);
  } catch (err) {
    if (token !== mountToken) return;
    state.listError = err instanceof Error ? err.message : String(err);
    paint();
  }
}

function firstSectionIdForPhase(phaseIndex) {
  const phase = PHASES[phaseIndex];
  const sections = state.content?.sections || [];
  const match = sections.find((s) => phase.sectionIds.includes(s.id));
  return match?.id || '';
}

function startPhaseTimer(token) {
  clearTimer();
  if (!rootEl) return;
  state.lastTick = Date.now();
  if (state.paused) return;
  timerInterval = setInterval(() => {
    if (token !== mountToken || state.view !== 'taking' || state.paused) {
      clearTimer();
      return;
    }
    accrueSectionTime();
    const msLeft = state.phaseDeadline - Date.now();
    if (msLeft <= 0 && state.mode !== 'practice') {
      clearTimer();
      void advancePhaseOrSubmit(token, true);
      return;
    }
    const el = rootEl?.querySelector('[data-timer]');
    if (el) el.textContent = clockText(msLeft);
    // Practice: the suggested time is up; the learner may go on, and is told once.
    if (msLeft <= 0 && !state.overtime) {
      state.overtime = true;
      el?.classList.add('is-overtime');
      const note = rootEl?.querySelector('[data-exam-overtime]');
      if (note) {
        note.hidden = false;
        note.textContent = 'Hết thời gian gợi ý của phần này. Chế độ luyện cho phép làm tiếp; đồng hồ đếm phần quá giờ.';
      }
    }
  }, 1000);
}

/** "12:34", or "+1:05" past the end of a practice phase. */
function clockText(msLeft) {
  return msLeft >= 0 || state.mode !== 'practice' ? formatClock(msLeft) : `+${formatClock(-msLeft)}`;
}

/** Practice: stop the clock (and the audio) and hide the questions until "Tiếp tục". */
function pauseSitting() {
  if (state.mode !== 'practice' || state.paused || state.view !== 'taking') return;
  accrueSectionTime();
  state.phaseRemaining = currentRemaining();
  state.paused = true;
  state.phaseDeadline = 0;
  clearTimer();
  try { rootEl?.querySelector('audio[data-exam-audio]')?.pause(); } catch { /* no audio */ }
  persistSession();
  paint();
  rootEl?.querySelector('#exam-paused-title')?.focus({ preventScroll: true });
}

function resumeSitting(token) {
  if (state.mode !== 'practice' || !state.paused) return;
  const remaining = state.phaseRemaining || PHASES.map((phase) => phase.durationMs);
  state.paused = false;
  state.phaseDeadline = Date.now() + Number(remaining[state.phaseIndex] ?? PHASES[state.phaseIndex].durationMs);
  state.overtime = state.phaseDeadline <= Date.now();
  state.lastTick = Date.now();
  paint();
  persistSession();
  startPhaseTimer(token);
  rootEl?.querySelector('[data-timer]')?.closest('.exam-timer-bar')?.querySelector('[data-action="exam-pause"]')?.focus({ preventScroll: true });
}

/** Practice: move to another phase, keeping each phase's own clock. */
function switchPracticePhase(index, token) {
  const remaining = currentRemaining() || PHASES.map((phase) => phase.durationMs);
  state.phaseRemaining = remaining;
  accrueSectionTime();
  state.phaseIndex = index;
  state.activeSectionId = firstSectionIdForPhase(index);
  state.paused = false;
  state.phaseDeadline = Date.now() + Number(remaining[index] ?? PHASES[index].durationMs);
  state.overtime = state.phaseDeadline <= Date.now();
  state.advanceArmed = false;
  try { rootEl?.querySelector('audio[data-exam-audio]')?.pause(); } catch { /* no audio */ }
  paint();
  startPhaseTimer(token);
  persistSession();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

/** Called on manual "next phase / submit" click, or automatically at 0:00. */
async function advancePhaseOrSubmit(token, auto = false) {
  if (state.phaseIndex < PHASES.length - 1) {
    if (state.mode === 'practice') {
      switchPracticePhase(state.phaseIndex + 1, token);
      return;
    }
    accrueSectionTime();
    state.phaseIndex += 1;
    state.activeSectionId = firstSectionIdForPhase(state.phaseIndex);
    state.phaseDeadline = Date.now() + PHASES[state.phaseIndex].durationMs;
    state.audioPartIndex = 0;
    state.audioMaxTime = 0;
    if (auto) state.submitError = '';
    paint();
    startPhaseTimer(token);
    playFirstListeningPart();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  } else {
    await submitExam(token, auto);
  }
  // A phase boundary is a natural resume point — record where we are.
  persistSession();
}

function playFirstListeningPart() {
  window.setTimeout(() => {
    const el = rootEl?.querySelector('audio[data-exam-audio]');
    if (el) el.play().catch(() => { /* autoplay may be blocked — controls remain visible */ });
  }, 0);
}

/** Large listening files are split into multiple parts (see
 * js/audio-source.js's examAudioUrls) — advance
 * to the next part and keep playing when the current one ends, so the
 * audio reads as one continuous track to the test-taker. */
function handleAudioPartEnded() {
  const urls = state.audioUrls;
  if (state.audioPartIndex >= urls.length - 1) return;
  state.audioPartIndex += 1;
  // A new part is a new track — the rewind guard restarts with it.
  state.audioMaxTime = 0;
  const el = rootEl?.querySelector('audio[data-exam-audio]');
  if (el) {
    el.src = urls[state.audioPartIndex];
    el.play().catch(() => { /* autoplay may be blocked — controls remain visible */ });
  }
}

/** Every paint() fully replaces rootEl's innerHTML, which destroys and
 * recreates the <audio> element even when the user just answered a
 * question — without this, listening playback would restart from 0 on
 * every click. Captures {currentTime, paused, maxTime} before the swap. */
function captureAudioState() {
  const el = rootEl?.querySelector('audio[data-exam-audio]');
  return el
    ? { currentTime: el.currentTime, paused: el.paused, maxTime: state.audioMaxTime }
    : null;
}

/** Rewind protection for the listening section.
 *
 *  The real JLPT plays the listening section once, straight through, with no
 *  replay and no scrubbing — that is the whole point of the section. A native
 *  `<audio controls>` element happily lets the test-taker drag the playhead
 *  back and hear a question twice, which makes the mock exam a much weaker
 *  diagnostic than the real thing.
 *
 *  The element keeps its native controls (pause/volume are still useful and
 *  are allowed by the real exam), but any attempt to seek behind the furthest
 *  point already played is clamped back. Forward skips are allowed because
 *  the recorded exam has natural gaps between items and the learner has to
 *  land on the next question's audio; skipping forward cannot reveal anything
 *  heard earlier.
 */
function installSeekGuard(el) {
  if (!el) return;
  // Practice mode replays freely.
  if (state.mode === 'practice') return;
  // Started once sound really plays ('playing'), not on a play() that a browser refused.
  el.addEventListener('playing', () => {
    const resumed = state.audioInterrupted;
    state.audioInterrupted = false;
    rootEl?.querySelectorAll('[data-exam-audio-start], [data-exam-audio-resume]').forEach((button) => button.remove());
    if (state.audioStarted && !resumed) return;
    state.audioStarted = true;
    const status = rootEl?.querySelector('[data-exam-audio-status]');
    if (status) status.textContent = 'Đang phát — như thi thật, không dừng hay tua lại được.';
  });
  // v58: never behind what was already heard — also after a reload, where the element starts
  // at 0 (iOS loads nothing before play, so the clamp runs again when playback begins).
  const ahead = () => {
    if (state.audioMaxTime > 0 && el.currentTime + 0.5 < state.audioMaxTime) {
      try { el.currentTime = state.audioMaxTime; } catch { /* not seekable yet: 'play' tries again */ }
    }
  };
  el.addEventListener('loadedmetadata', ahead);
  el.addEventListener('play', ahead);
  el.addEventListener('timeupdate', () => {
    const bar = rootEl?.querySelector('[data-exam-audio-progress]');
    if (!bar || !Number.isFinite(el.duration) || el.duration <= 0) return;
    const parts = Math.max(1, state.audioUrls.length);
    const value = Math.round(((state.audioPartIndex + el.currentTime / el.duration) / parts) * 100);
    bar.setAttribute('aria-valuenow', String(value));
    bar.style.setProperty('--meter', `${value}%`);
  });
  // The real exam never stops the recording: a pause from outside the page (a media
  // key, the OS) is answered by playing on.
  // v58: when it cannot play on by itself (an iPhone during a call or after Siri), a
  // "Phát tiếp" button goes on from where it stopped — the old status pointed to a button
  // that was not there.
  el.addEventListener('pause', () => {
    if (!el.isConnected) return; // a repaint replaced this element, and its successor plays on
    if (state.audioStarted && !el.ended && state.view === 'taking' && !state.paused) {
      el.play().catch(() => {
        state.audioInterrupted = true;
        const live = rootEl?.querySelector('.exam-audio-live');
        if (live && !live.querySelector('[data-exam-audio-start]')) live.insertAdjacentHTML('afterbegin', AUDIO_RESUME_BUTTON);
        // v59: the audio panel sits above the questions and is often scrolled away on a phone;
        // the timer bar stays in view (sticky), so "Phát tiếp" is there too.
        const bar = rootEl?.querySelector('.exam-timer-bar');
        if (bar && !bar.querySelector('[data-exam-audio-resume]')) bar.querySelector('.exam-timer-clock')?.insertAdjacentHTML('afterend', AUDIO_RESUME_TOP);
        const status = rootEl?.querySelector('[data-exam-audio-status]');
        if (status) status.textContent = 'Âm thanh bị dừng ngoài ý muốn — bấm "Phát tiếp" để nghe tiếp từ chỗ đang dừng.';
      });
    }
  });
  el.addEventListener('timeupdate', () => {
    if (Number.isFinite(el.currentTime) && el.currentTime > state.audioMaxTime) {
      state.audioMaxTime = el.currentTime;
    }
  });
  el.addEventListener('seeking', () => {
    if (el.currentTime + 0.5 < state.audioMaxTime) {
      el.currentTime = state.audioMaxTime;
    }
  });
  // No 'loadstart' reset here: paint() rebuilds the <audio> element on every
  // answer, so every swap fires loadstart and would zero the high-water mark.
  // Part changes reset it explicitly in handleAudioPartEnded(); a fresh exam
  // resets it in resetForNewExam().
}

/** Restores playback position/state after a paint() swap, and (re)wires
 * the ended handler onto whichever <audio> element now exists in the DOM. */
function applyAudioState(saved) {
  const el = rootEl?.querySelector('audio[data-exam-audio]');
  if (!el) return;
  el.onended = handleAudioPartEnded;
  el.volume = audioVolume;
  installSeekGuard(el);
  if (saved) {
    el.currentTime = Math.max(saved.currentTime, state.mode === 'practice' ? 0 : state.audioMaxTime);
    state.audioMaxTime = Math.max(state.audioMaxTime, saved.maxTime || 0);
    if (!saved.paused) el.play().catch(() => { /* autoplay may be blocked — controls remain visible */ });
  }
}

async function submitExam(token, auto = false) {
  if (state.submitting) return;
  clearTimer();
  // The outcome belongs to this sitting even if the learner left the exam
  // screen and came back (a new mount) meanwhile: it is recorded in the module
  // state, and painted if the exam screen is open. Only an account switch
  // (resetExamAccount replaces `state`) makes it someone else's.
  const sitting = state;
  accrueSectionTime();
  if (state.mode === 'practice' && !state.paused) state.phaseRemaining = currentRemaining();
  sitting.submitting = true;
  state.submitError = auto ? 'Hết giờ — đang tự động nộp bài…' : '';
  paint();
  const answers = Array.from(state.answers.entries()).map(([key, selectedIndex]) => {
    const [section, part, number] = key.split(':');
    return { section, part, number: Number(number), selectedIndex };
  });
  // Captured now: if the submission fails after the learner left the page,
  // the answers must still be saved, and saved for this account only.
  const owner = getExamSessionOwner();
  const pendingSnapshot = sittingSnapshot({ submitPending: true, userId: owner });
  try {
    // exam-review only grades — instant, no AI call — so the score always
    // comes back right away. The AI explanation/weakness/retest is a
    // separate opt-in step (see requestDetailedReview), fetched only if the
    // user clicks "Xem chi tiết" on the score screen. An empty answer sheet
    // (the clock ran out first) is graded too.
    const review = await invokeExamFn('exam-review', {
      level: sitting.level, sitting: sitting.sitting, answers,
      // v57, informational: an older server ignores both.
      mode: sitting.mode, section_ms: { ...sitting.sectionMs },
      // v60: without it the server stores a real sheet as practice.
      ...(sitting.sittingId ? { sitting_id: sitting.sittingId } : {}),
    });
    // The exam is graded and recorded — the resume snapshot is spent, even if
    // the learner has already moved on to another page.
    if (getExamSessionOwner() === owner) clearExamSession();
    if (sitting !== state) return;
    // An older server sends no estimate, mode or times: the results still show them,
    // the estimate computed here from the graded score (js/exam-score.js).
    state.review = {
      ...review,
      mode: review.mode === 'practice' || review.mode === 'real' ? review.mode : state.mode,
      section_ms: review.section_ms && typeof review.section_ms === 'object' ? review.section_ms : { ...state.sectionMs },
    };
    state.resultContent = state.content;
    state.resultMeta = { level: state.level, sitting: state.sitting, mode: state.review.mode };
    state.reviewAdded = null;
    // v60: a sheet handed in as real but stored as practice says why.
    state.resultNotice = typeof review.mode_note === 'string' ? review.mode_note.slice(0, 240) : '';
    const estimate = isEstimate(review.estimate) ? review.estimate : estimateFromScore(review.score);
    examHistoryStore.add({
      id: review.session_id,
      detailed_review: review.detailed_review,
      jlpt_level: state.level,
      score: review.score,
      source_file: state.sitting,
      created_at: review.timestamp || new Date().toISOString(),
      ...(estimate ? { estimate } : {}),
      mode: state.review.mode,
      section_ms: state.review.section_ms,
    });
    state.history = examHistoryStore.get();
    // v60: graded here, by this learner: the exam achievements may be news (js/achievement-watch.js).
    try { window.dispatchEvent(new CustomEvent(EXAM_GRADED_EVENT, { detail: { id: review.session_id } })); } catch { /* no window */ }
    state.retest = { answers: new Map() };
    state.submitPending = false;
    state.submitError = '';
    state.view = 'score';
    releaseSitting();
  } catch (err) {
    // Too many attempts today (429), offline, a server error: nothing the
    // learner answered may be lost. Keep it all, saved, and let them retry.
    if (owner && getExamSessionOwner() === owner) writeExamSession(pendingSnapshot);
    if (sitting !== state) return;
    state.submitPending = true;
    const message = err instanceof Error ? err.message : String(err);
    state.submitError = `${message} Các câu trả lời của bạn vẫn được giữ — bấm nộp bài để thử lại.`;
    // Time left in the phase keeps counting on the open exam screen; time already up stays up.
    if (rootEl && state.view === 'taking' && state.phaseDeadline > Date.now()) startPhaseTimer(mountToken);
  } finally {
    // Never left set: a stuck flag disabled "Nộp bài" for the rest of the visit.
    sitting.submitting = false;
    if (sitting === state) paint();
  }
}

/** Submit a sitting saved earlier whose clock ran out (or whose submission
 *  failed), straight from its snapshot — the exam content is not needed. */
function submitSavedSitting(snapshot, token) {
  state.level = snapshot.level;
  state.sitting = snapshot.sitting;
  state.phaseIndex = Math.min(PHASES.length - 1, Math.max(0, Number(snapshot.phaseIndex) || 0));
  state.phaseDeadline = Number(snapshot.phaseDeadline) || 0;
  state.activeSectionId = String(snapshot.activeSectionId || '');
  state.audioPartIndex = Math.max(0, Number(snapshot.audioPartIndex) || 0);
  state.answers = answersFromSnapshot(snapshot);
  state.flags = new Set(Array.isArray(snapshot.flags) ? snapshot.flags : []);
  const extra = practiceFromSnapshot(snapshot);
  state.mode = extra.mode;
  state.sittingId = extra.sittingId;
  state.checks = extra.checks;
  state.sectionMs = { ...extra.sectionMs };
  state.phaseRemaining = extra.phaseRemaining;
  state.paused = true;
  state.lastTick = 0;
  // The questions are not loaded on this path: the results fetch them afterwards.
  if (state.content?.sitting !== snapshot.sitting || state.content?.level !== snapshot.level) state.content = null;
  state.submitPending = true;
  state.discardArmed = false;
  void submitExam(token, false).then(() => { if (state.view === 'score') void ensureResultContent(token); });
}

/** The results screen shows each wrong question's text and makes cards from it: fetch the
 *  sitting (exam-fetch, no key) when it is not already in memory. Best effort. */
async function ensureResultContent(token) {
  const meta = state.resultMeta;
  if (!meta || state.resultContent) return;
  const sitting = state;
  try {
    const data = await invokeExamFn('exam-fetch', { level: meta.level, sitting: meta.sitting });
    validateExam(data, meta.level, meta.sitting);
    if (sitting !== state || state.resultMeta !== meta) return;
    state.resultContent = data;
  } catch {
    if (sitting !== state || state.resultMeta !== meta) return;
    state.resultNotice = 'Chưa tải được đề để hiện nội dung câu hỏi và tạo thẻ ôn. Kiểm tra mạng rồi mở lại kết quả.';
  }
  if (token === mountToken && sitting === state && (state.view === 'score' || state.view === 'review')) paint();
}

/** Open a past attempt's results from the history list. */
async function openAttempt(id, token) {
  if (!id || state.openingAttempt) return;
  const sitting = state;
  state.openingAttempt = id;
  state.historyNotice = '';
  paint();
  try {
    const sb = await getClient();
    const user = sb ? await currentUser() : null;
    if (!user) throw new Error('Chưa đăng nhập.');
    const row = await fetchExamAttempt(sb, user.id, id);
    if (sitting !== state || state.view !== 'picker') return; // an exam started meanwhile goes on
    if (!row) throw new Error('Không tìm thấy lượt thi này.');
    state.review = {
      session_id: row.id,
      timestamp: row.created_at,
      jlpt_level: row.jlpt_level,
      source_file: row.source_file,
      score: row.score,
      detailed_review: Array.isArray(row.detailed_review) ? row.detailed_review : [],
      weakness_tags: Array.isArray(row.weakness_tags) ? row.weakness_tags : [],
      retest_generated: row.retest_generated === true,
      retest_questions: row.retest_questions || null,
      estimate: isEstimate(row.estimate) ? row.estimate : attemptEstimate(row),
      mode: row.mode === 'practice' ? 'practice' : 'real',
      section_ms: row.section_ms && typeof row.section_ms === 'object' ? row.section_ms : {},
    };
    state.resultMeta = { level: row.jlpt_level, sitting: row.source_file, mode: state.review.mode };
    state.resultContent = state.content?.level === row.jlpt_level && state.content?.sitting === row.source_file ? state.content : null;
    state.reviewAdded = null;
    state.flags = new Set();
    state.resultNotice = '';
    state.explainError = '';
    state.retest = { answers: new Map() };
    state.view = 'score';
    paint();
    rootEl?.querySelector('[data-route-heading]')?.focus?.({ preventScroll: true });
    window.scrollTo({ top: 0 });
    void ensureResultContent(token);
  } catch (err) {
    if (sitting !== state) return;
    state.historyNotice = `Chưa mở được lượt thi này: ${err instanceof Error ? err.message : String(err)}`;
  } finally {
    if (sitting === state) {
      state.openingAttempt = '';
      if (state.view === 'picker') paint();
    }
  }
}

/** "Ôn lại các câu sai": the wrong answers of the results on screen become review cards. */
function addWrongToReview() {
  const meta = state.resultMeta;
  if (!meta || !state.review || !state.resultContent) return;
  const existingKeys = new Set(learningState.getStoredReviews().map((review) => review.key));
  const { items, skipped } = buildExamReviewItems({
    review: state.review, content: state.resultContent, level: meta.level, sitting: meta.sitting, existingKeys,
  });
  // Filed, not answered today: the cards sync and reach Sổ lỗi sai, but today's answers,
  // mistakes and daily goal do not count them (v58).
  activityLog.uncounted(() => {
    for (const item of items) learningState.recordReview({ ...item, now: new Date() });
  });
  state.reviewAdded = { count: items.length, skippedAudio: skipped.audio, existing: skipped.existing };
  paint();
  rootEl?.querySelector('.exam-review-added')?.focus?.();
}

async function requestDetailedReview(token) {
  if (state.explainLoading || !state.review?.session_id) return;
  // Like submitExam: the answer is kept even across a remount of the exam screen.
  const sitting = state;
  const attemptId = sitting.review.session_id;
  // By the time the answer is here the learner may be in an exam, the retest, or another result.
  const atResults = () => sitting === state && (state.view === 'score' || state.view === 'review');
  const isShown = () => atResults() && state.review?.session_id === attemptId;
  sitting.explainLoading = true;
  sitting.explainError = '';
  paint();
  try {
    const detailed = await invokeExamFn('exam-review-explain', { attempt_id: attemptId });
    if (!isShown()) return;
    // An older server's answer lacks the v57 fields: keep the ones already shown.
    const previous = state.review;
    state.review = {
      ...detailed,
      estimate: isEstimate(detailed.estimate) ? detailed.estimate : previous.estimate,
      mode: detailed.mode || previous.mode,
      section_ms: detailed.section_ms && Object.keys(detailed.section_ms).length ? detailed.section_ms : previous.section_ms,
    };
    state.view = 'review';
  } catch (err) {
    if (!isShown()) return;
    state.explainError = err instanceof Error ? err.message : String(err);
  } finally {
    sitting.explainLoading = false;
    if (atResults()) paint();
  }
}

// ---
// Rendering
// ---

/** The unfinished sitting this account left behind, if any, and what can be done with it. */
function unfinishedSitting() {
  const saved = readExamSession();
  if (isSessionResumable(saved)) return { saved, kind: 'resume' };
  if (isSessionSubmittable(saved)) return { saved, kind: 'submit' };
  return null;
}

function renderUnfinishedBanner() {
  const unfinished = unfinishedSitting();
  if (!unfinished) return '';
  const { saved, kind } = unfinished;
  const answered = Array.isArray(saved.answers) ? saved.answers.length : 0;
  const name = `${esc(saved.level)} · ${esc(saved.sitting)}`;
  const phase = PHASES[Math.min(PHASES.length - 1, Math.max(0, Number(saved.phaseIndex) || 0))];
  const practice = saved.mode === 'practice';
  const left = practice
    ? Number(Array.isArray(saved.phaseRemaining) ? saved.phaseRemaining[Number(saved.phaseIndex) || 0] : 0)
    : Number(saved.phaseDeadline) - Date.now();
  const minutesLeft = Math.max(practice ? 0 : 1, Math.ceil(left / 60_000));
  const text = kind === 'resume'
    ? practice
      ? `Bạn có bài luyện đang làm dở: <strong>${name}</strong> — đã trả lời ${answered} câu, phần ${esc(phase.label)} còn ${minutesLeft} phút gợi ý. Chế độ luyện dừng đồng hồ khi bạn rời đi.`
      : `Bạn có bài thi đang làm dở: <strong>${name}</strong> — đã trả lời ${answered} câu, phần ${esc(phase.label)} còn khoảng ${minutesLeft} phút. Đồng hồ vẫn chạy trong lúc bạn rời đi.`
    : `Bài thi <strong>${name}</strong> chưa được nộp${saved.submitPending ? '' : ' và đã hết giờ khi bạn rời đi'} — ${answered} câu trả lời của bạn vẫn được giữ. Nộp bài để xem điểm.`;
  const primary = kind === 'resume'
    ? '<button type="button" class="complete-modal-btn" data-action="exam-resume">Tiếp tục bài thi đang làm</button>'
    : `<button type="button" class="complete-modal-btn" data-action="exam-submit-saved"${state.submitting ? ' disabled' : ''}>${state.submitting ? 'Đang nộp bài…' : 'Nộp bài & xem kết quả'}</button>`;
  const discard = `<button type="button" class="study-btn" data-action="exam-discard"${state.submitting ? ' disabled' : ''}>${state.discardArmed ? `Bấm lần nữa để bỏ ${answered} câu đã làm` : 'Bỏ bài này'}</button>`;
  return `
    <section class="exam-resume-banner" role="region" aria-label="Bài thi chưa hoàn thành">
      <p>${text}</p>
      ${kind === 'submit' && state.submitError ? `<p role="alert">${esc(state.submitError)}</p>` : ''}
      <div class="exam-resume-actions">${primary}${discard}</div>
    </section>`;
}

function renderModePicker() {
  const option = (value, title, text) => `
    <label class="exam-mode__option">
      <input type="radio" name="exam-mode" value="${value}" data-exam-mode${state.pickMode === value ? ' checked' : ''}>
      <span class="exam-mode__text"><strong>${title}</strong><small>${text}</small></span>
    </label>`;
  return `
    <fieldset class="exam-mode">
      <legend class="exam-mode__legend">Cách làm bài</legend>
      <div class="exam-mode__options">
        ${option('real', 'Thi thật', 'Đồng hồ không dừng, nộp phần nào là xong phần đó, phần nghe phát một lần. Đáp án hiện sau khi nộp cả bài.')}
        ${option('practice', 'Luyện', 'Tạm dừng được, quay lại phần trước, nghe lại, và xem đáp án từng câu sau khi chọn.')}
      </div>
    </fieldset>`;
}

function historyItem(attempt) {
  const estimate = attemptEstimate(attempt);
  const verdict = estimate?.complete ? (estimate.pass ? 'Đạt' : 'Chưa đạt') : '';
  const canOpen = Boolean(attempt.id) && !String(attempt.id).startsWith('exam:');
  const opening = state.openingAttempt === attempt.id;
  return `
    <li class="exam-history-item">
      <span class="exam-history-name">${esc(attempt.jlpt_level)} · ${esc(attempt.source_file)}${attempt.mode === 'practice' ? ' <small class="exam-history-mode">luyện</small>' : ''}</span>
      <span class="exam-history-score">${esc(attempt.score?.total)}/${esc(attempt.score?.max)} (${esc(attempt.score?.percentage)})</span>
      ${estimate?.complete ? `<span class="exam-history-estimate" data-pass="${estimate.pass ? 'yes' : 'no'}">≈ ${estimate.total}/180 · ${verdict}</span>` : ''}
      ${canOpen ? `<button type="button" class="learn-link exam-history-open" data-action="exam-open-attempt" data-id="${esc(attempt.id)}"${opening ? ' disabled' : ''}>${opening ? 'Đang mở…' : 'Xem lại'}</button>` : ''}
      ${attempt.invalidCredits ? '<small class="exam-history-warning">Điểm gốc có câu bỏ trống được tính đúng. Đã loại các câu này khỏi đánh giá và bỏ lượt thi này khỏi xu hướng.</small>' : ''}
    </li>`;
}

function renderPicker() {
  const listBody = state.listLoading
    ? '<p class="dash-empty-state">Đang tải danh sách đề…</p>'
    : state.examList.length === 0
    ? (state.listError ? '' : '<p class="dash-empty-state">Chưa có đề thi nào được tải lên.</p>')
    : `<div class="exam-picker-grid">${state.examList.map((e) => `
        <button type="button" class="exam-pick-btn" data-action="pick-exam" data-level="${esc(e.level)}" data-sitting="${esc(e.sitting)}">
          <span class="exam-pick-level">${esc(e.level)}</span>
          <span class="exam-pick-sitting">${state.picking === `${e.level}:${e.sitting}` ? 'Đang mở…' : esc(e.sitting)}</span>
        </button>`).join('')}</div>`;

  const historyBody = state.history.length === 0
    ? ''
    : `<section class="exam-history">
        <h3 class="subheading">Lịch sử thi thử</h3>
        ${state.historyNotice ? `<p role="alert">${esc(state.historyNotice)}</p>` : ''}
        <ul class="exam-history-list">
          ${state.history.map(historyItem).join('')}
        </ul>
      </section>`;
  const progress = state.history.length
    ? `<div class="exam-results__progress exam-picker-progress">
        ${renderExamProgress(state.history, { headingId: 'exam-picker-progress' })}
        ${renderLikelihood(state.history, { reviews: learningState.getReviews() })}
      </div>` : '';

  rootEl.innerHTML = `
    <section class="exam-page">
      <h2 class="sr-only" data-route-heading>Thi thử JLPT</h2>
      <header class="exam-picker-head">
        <h1 class="section-heading">📝 Thi thử JLPT</h1>
        <p class="exam-picker-sub">言語知識・読解 105 phút, 聴解 50 phút. Nộp bài xong bạn có ngay điểm ước tính theo thang JLPT (0–180), kết quả theo từng dạng câu hỏi, và thẻ ôn cho câu sai.</p>
      </header>
      ${renderUnfinishedBanner()}
      <a class="exam-weak__link exam-drill-link" href="#/exam/drill">
        <span class="exam-weak__type">Luyện theo dạng</span>
        <span class="exam-weak__score">Ít thời gian? Làm riêng từng <span lang="ja">問題</span> của đề thật, vài phút mỗi bộ, chấm ngay từng câu.</span>
        <span class="exam-weak__go" aria-hidden="true">→</span>
      </a>
      ${renderModePicker()}
      ${state.listError ? `<p class="dash-empty-state" role="alert">${esc(state.listError)}</p>` : ''}
      ${state.picking ? `<p class="sr-only" role="status">Đang mở đề ${esc(state.picking.replace(':', ' '))}…</p>` : ''}
      ${listBody}
      ${state.historyError ? '<p role="status">Chưa đồng bộ được lịch sử thi. Dữ liệu đã lưu trên máy vẫn được giữ.</p>' : ''}
      ${progress}
      ${historyBody}
    </section>`;
}

function questionAnswered(section, part, number) {
  return state.answers.has(qKey(section, part, number));
}

/** Practice mode: the "Xem đáp án" control and the verdict of a checked question. */
function practiceCheckHtml(key, selected, options, question = null) {
  if (state.view !== 'taking' || state.mode !== 'practice') return '';
  const check = state.checks.get(key);
  if (check) {
    const right = options[check.i];
    const explanation = renderAnswerExplanation({
      isCorrect: Boolean(check.c),
      correctAnswer: right || '',
      chosenAnswer: options[selected] || '',
      explanation: check.e || '',
      whyChosenWrong: check.n ? `Ghi chú: ${check.n}` : '',
      questionId: examReviewKey(state.level, state.sitting, key),
      prompt: question?.prompt || '', options, passage: question?.passage || question?.context || '', questionType: mondaiType(...key.split(':')).key, source: 'exam',
    });
    return verdictHtml({ isCorrect: check.c, correctIndex: check.i, options, extra: explanation });
  }
  const error = state.checkErrors.get(key);
  if (selected < 0) return '';
  if (state.checksUnavailable) return error ? `<p class="exam-check-error" role="status">${esc(error)}</p>` : '';
  const busy = state.checking.has(key);
  return `<div class="exam-check">
      <button type="button" class="study-btn exam-check__btn" data-action="exam-check" data-key="${esc(key)}"${busy ? ' disabled' : ''}>${busy ? 'Đang chấm…' : 'Xem đáp án'}</button>
      ${error ? `<span class="exam-check-error" role="status">${esc(error)}</span>` : ''}
    </div>`;
}

function flagButton(key) {
  if (state.view !== 'taking') return '';
  const flagged = state.flags.has(key);
  return `<button type="button" class="exam-flag-btn${flagged ? ' is-flagged' : ''}" data-action="exam-flag" data-key="${esc(key)}" aria-pressed="${flagged}">${flagged ? '⚑ Đã đánh dấu' : '⚐ Đánh dấu để xem lại'}</button>`;
}

function renderQuestionCard(section, part, question, { reveal = false } = {}) {
  const key = qKey(section, part, question.number);
  const selected = reveal ? question.selectedIndex ?? -1 : state.answers.get(key) ?? -1;
  // A practice check shows this one question's key, once it was answered and checked.
  const check = !reveal && state.mode === 'practice' && state.view === 'taking' ? state.checks.get(key) : null;
  const shown = reveal || Boolean(check);
  const correct = reveal ? question.answerIndex : check ? check.i : -1;
  const options = Array.isArray(question.options) ? question.options : [];
  // exam-fetch forwards `audioOnly`; a listening question with no prompt is
  // also treated as audio-only, for content served before that field was
  // allowlisted, rather than render an empty "(3)" with bare options.
  const audioOnly = question.audioOnly === true
    || (section === 'listening' && !String(question.prompt ?? '').trim());
  const buttons = (audio) => optionButtons({ key, options, selected, correct, shown, audio });

  if (audioOnly) {
    return `
      <div class="quiz-question exam-audio-question${shown ? ' is-answered' : ''}" data-key="${esc(key)}" tabindex="-1">
        <div class="quiz-q-text exam-audio-q" id="${esc(audioLabelId(key))}">Câu ${esc(question.number)}</div>
        <div class="exam-audio-choices" role="group" aria-labelledby="${esc(audioLabelId(key))}">${buttons(true)}</div>
        ${flagButton(key)}
        ${practiceCheckHtml(key, selected, options, question)}
      </div>`;
  }

  const explainHtml = reveal && question.explanation
    ? `<div class="quiz-explain" role="status">${esc(question.explanation)}</div>`
    : '';
  return `
    <div class="quiz-question${shown ? ' is-answered' : ''}" data-key="${esc(key)}" tabindex="-1">
      <div class="quiz-q-text" lang="ja">(${esc(question.number)}) ${renderFurigana(question.prompt)}</div>
      <div class="quiz-options">${buttons(false)}</div>
      ${explainHtml}
      ${flagButton(key)}
      ${practiceCheckHtml(key, selected, options, question)}
    </div>`;
}

/** A DOM id for an audio-only question's label ("listening:問題1:2" → "exam-q-listening-1-2"). */
function audioLabelId(key) {
  return `exam-q-${String(key).replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '')}`;
}

function renderPart(section, part) {
  const questions = Array.isArray(part.questions) ? part.questions : [];
  // v58: the listening sheet says its rule once per 問題, not under each of its 30 questions.
  const audioOnlyPart = questions.some((q) => q.audioOnly === true || (section === 'listening' && !String(q.prompt ?? '').trim()));
  return `
    <div class="exam-part" data-part="${esc(part.part)}">
      <h4 class="quiz-section-title" lang="ja">${esc(part.part)}</h4>
      ${part.instructionJa ? `<p class="exam-part-instruction" lang="ja">${renderFurigana(part.instructionJa)}</p>` : ''}
      ${audioOnlyPart ? '<p class="exam-audio-part-hint">🎧 Câu của phần này không in trên đề: nghe rồi chọn đáp án, như tờ phiếu trả lời khi thi thật.</p>' : ''}
      ${partBodyHtml(part, mondaiType(section, part.part).key, (q) => renderQuestionCard(section, part.part, q))}
    </div>`;
}

function sectionProgress(section) {
  let total = 0;
  let done = 0;
  for (const part of section.parts) {
    for (const q of part.questions) {
      total += 1;
      if (questionAnswered(section.id, part.part, q.number)) done += 1;
    }
  }
  return { total, done };
}

/** What handing in now would leave open. In practice moving on closes nothing, and the last part hands in every section. */
function leftOpen() {
  const practice = state.mode === 'practice';
  const open = { unanswered: 0, flagged: 0 };
  if (practice && state.phaseIndex < PHASES.length - 1) return open;
  for (const section of state.content?.sections || []) {
    if (!practice && !PHASES[state.phaseIndex].sectionIds.includes(section.id)) continue;
    for (const part of section.parts) {
      for (const q of part.questions) {
        if (!questionAnswered(section.id, part.part, q.number)) open.unanswered += 1;
        if (state.flags.has(qKey(section.id, part.part, q.number))) open.flagged += 1;
      }
    }
  }
  return open;
}

/** The 問題 number out of a part label like "問題12", else its position. */
function partOrdinal(part, index) {
  const digits = /(\d+)/.exec(String(part ?? ''));
  return digits ? digits[1] : String(index + 1);
}

/** Answer-sheet-style navigator: every question in the visible sections as a
 * small cell, green once answered — click jumps straight to that question.
 *
 * 聴解 restarts its numbering inside every 問題, so five sections of "1 2 3 4 5"
 * end up stacked on top of each other and no cell says which question it is.
 * There the label is prefixed with its 問題 (1.1, 1.2 … 2.1). 言語知識・読解 runs
 * 1..72 straight through, where a bare number is already unambiguous and much
 * easier to scan, so the prefix is added only when it actually disambiguates.
 */
export function buildTrackerEntries(visibleSections) {
  const entries = (visibleSections || []).flatMap((section) => (section.parts || []).flatMap((part, partIndex) =>
    (part.questions || []).map((q) => ({
      sectionId: section.id,
      part: part.part,
      number: q.number,
      ordinal: partOrdinal(part.part, partIndex),
    }))
  ));
  const repeats = new Set(entries.map((entry) => entry.number)).size !== entries.length;
  return entries.map((entry) => ({
    ...entry,
    label: repeats ? `${entry.ordinal}.${entry.number}` : String(entry.number),
  }));
}

function renderTracker(visibleSections) {
  const cells = buildTrackerEntries(visibleSections).map(({ sectionId, part, number, label }) => {
    const key = qKey(sectionId, part, number);
    const answered = questionAnswered(sectionId, part, number);
    const flagged = state.flags.has(key);
    // The title always spells the position out in full, prefix or not.
    const title = `${part} · Câu ${number}${answered ? ' — đã làm' : ' — chưa làm'}${flagged ? ' — đã đánh dấu' : ''}`;
    return `<button type="button" class="exam-tracker-cell${answered ? ' is-answered' : ''}${flagged ? ' is-flagged' : ''}" data-action="exam-jump" data-key="${esc(key)}" title="${esc(title)}" aria-label="${esc(title)}">${flagged ? '⚑' : ''}${esc(label)}</button>`;
  }).join('');

  return `
    <aside class="exam-tracker" aria-label="Theo dõi câu đã làm">
      <h3 class="exam-tracker-title">Theo dõi</h3>
      <p class="exam-tracker-summary">${buildTrackerEntries(visibleSections).filter(({sectionId, part, number}) => !questionAnswered(sectionId, part, number)).length} câu chưa làm · ${buildTrackerEntries(visibleSections).filter(({sectionId, part, number}) => state.flags.has(qKey(sectionId, part, number))).length} câu đã đánh dấu</p>
      <button type="button" class="study-btn exam-tracker-attention" data-action="exam-jump-attention">Tới câu cần xem lại</button>
      <div class="exam-tracker-grid">${cells}</div>
    </aside>`;
}

function renderAudioPlayer() {
  const urls = Array.isArray(state.audioUrls) ? state.audioUrls : [];
  if (urls.length === 0) return '<p class="dash-empty-state">🎧 Chưa có file nghe cho đề này.</p>';
  const src = urls[state.audioPartIndex] || urls[0];
  const partHint = urls.length > 1 ? ` File dài được chia làm ${urls.length} phần — hết phần này sẽ tự phát tiếp phần sau.` : '';
  if (state.mode === 'practice') {
    return `
      <div class="exam-audio-player" data-audio-mode="practice">
        <audio data-exam-audio controls preload="auto" src="${esc(src)}"></audio>
        <div class="exam-audio-tools">
          <button type="button" class="study-btn" data-action="exam-audio-back">⟲ Nghe lại 5 giây</button>
        </div>
        <p class="exam-audio-hint">Chế độ luyện: tạm dừng, tua lại và nghe lại thoải mái.${esc(partHint)}</p>
      </div>`;
  }
  // Real mode: one playthrough, no pause or rewind — only start (browsers need a press
  // before sound) and volume. The progress bar shows where the recording is.
  const resumingAudio = state.audioMaxTime > 0 || state.audioPartIndex > 0;
  return `
    <div class="exam-audio-player" data-audio-mode="real">
      <audio data-exam-audio preload="auto" src="${esc(src)}"></audio>
      <div class="exam-audio-live">
        ${state.audioInterrupted ? AUDIO_RESUME_BUTTON : state.audioStarted ? '' : `<button type="button" class="complete-modal-btn" data-action="exam-audio-start" data-exam-audio-start>${resumingAudio ? '▶ Nghe tiếp' : '▶ Bắt đầu phần nghe'}</button>`}
        <div class="exam-audio-progress" role="progressbar" aria-label="Tiến độ phần nghe" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" data-exam-audio-progress><span></span></div>
        <label class="exam-audio-volume"><span>Âm lượng</span><input type="range" min="0" max="100" step="5" value="${Math.round(audioVolume * 100)}" data-exam-volume aria-label="Âm lượng phần nghe"></label>
      </div>
      <p class="exam-audio-hint" data-exam-audio-status aria-live="polite">${state.audioInterrupted
        ? 'Âm thanh bị dừng ngoài ý muốn — bấm "Phát tiếp" để nghe tiếp từ chỗ đang dừng.'
        : state.audioStarted
          ? 'Đang phát — như thi thật, không dừng hay tua lại được.'
          : resumingAudio
            ? 'Phần nghe đi tiếp từ chỗ đã phát tới — như thi thật, không nghe lại đoạn đã qua.'
            : 'Như thi thật: âm thanh phát một lần, liên tục, không dừng hay tua lại.'}${esc(partHint)}</p>
    </div>`;
}

let audioVolume = 1;
const AUDIO_RESUME_BUTTON = '<button type="button" class="complete-modal-btn" data-action="exam-audio-start" data-exam-audio-start>▶ Phát tiếp</button>';
/** v59: the same button in the timer bar, which stays in view while the questions scroll. */
const AUDIO_RESUME_TOP = '<button type="button" class="complete-modal-btn exam-audio-resume" data-action="exam-audio-start" data-exam-audio-resume>▶ Phát tiếp<span class="sr-only"> — âm thanh phần nghe bị dừng ngoài ý muốn</span></button>';

function renderPausedPanel() {
  return `
    <div class="exam-paused" role="region" aria-labelledby="exam-paused-title">
      <h2 id="exam-paused-title" class="exam-paused__title" tabindex="-1">Đã tạm dừng</h2>
      <p>Đồng hồ đã dừng${state.phaseRemaining ? ` — phần ${esc(PHASES[state.phaseIndex].label)} còn ${esc(formatClock(Number(state.phaseRemaining[state.phaseIndex]) || 0))}` : ''}. Câu hỏi được ẩn trong lúc dừng.</p>
      <button type="button" class="complete-modal-btn" data-action="exam-resume-sitting">▶ Làm tiếp</button>
    </div>`;
}

function renderTaking() {
  const sections = state.content?.sections || [];
  const phase = PHASES[state.phaseIndex];
  const visibleSections = sections.filter((s) => phase.sectionIds.includes(s.id));
  const activeSection = visibleSections.find((s) => s.id === state.activeSectionId) || visibleSections[0];

  const tabs = visibleSections.length > 1 ? visibleSections.map((section) => {
    const { total, done } = sectionProgress(section);
    const active = section.id === activeSection?.id;
    return `<button type="button" class="tab-btn${active ? ' active' : ''}" data-action="exam-section-tab" data-id="${esc(section.id)}" aria-pressed="${active}">
      ${esc(SECTION_LABELS[section.id] || section.nameJa)} <span class="exam-tab-count">${done}/${total}</span>
    </button>`;
  }).join('') : '';

  const practice = state.mode === 'practice';
  const audioHtml = phase.id === 'listening' && !state.paused ? renderAudioPlayer() : '';
  const partsHtml = activeSection ? activeSection.parts.map((part) => renderPart(activeSection.id, part)).join('') : '';

  const totalAnswered = visibleSections.reduce((sum, s) => sum + sectionProgress(s).done, 0);
  const totalQuestions = visibleSections.reduce((sum, s) => sum + sectionProgress(s).total, 0);
  const isLastPhase = state.phaseIndex >= PHASES.length - 1;
  const msLeft = state.paused
    ? Number(state.phaseRemaining?.[state.phaseIndex] ?? PHASES[state.phaseIndex].durationMs)
    : state.phaseDeadline - Date.now();
  const { unanswered, flagged } = leftOpen();
  const armed = state.advanceArmed && (unanswered > 0 || flagged > 0) && !state.submitting && !state.submitPending;
  const advanceLabel = state.submitting ? 'Đang chấm bài…'
    : armed ? `Còn ${unanswered} câu chưa làm · ${flagged} câu đã đánh dấu · bấm lần nữa để ${isLastPhase ? 'nộp bài' : 'nộp phần này'}`
      : isLastPhase ? 'Nộp bài & xem kết quả' : practice ? 'Sang phần Nghe →' : 'Nộp phần này → chuyển sang Nghe';
  // A part handed in cannot be reopened: while questions are open the top button is quiet,
  // and the first press only asks to press again.
  const advanceButton = (extraClass, quiet = false) => `
    <button type="button" class="${quiet && !armed ? 'study-btn' : 'complete-modal-btn'}${extraClass ? ' ' + extraClass : ''}" data-action="exam-advance" ${state.submitting ? 'disabled' : ''}>
      ${advanceLabel}
    </button>`;

  const overtime = practice && !state.paused && msLeft <= 0;
  const practiceTools = practice ? `
        <button type="button" class="study-btn exam-pause-btn" data-action="${state.paused ? 'exam-resume-sitting' : 'exam-pause'}">${state.paused ? '▶ Làm tiếp' : '⏸ Tạm dừng'}</button>
        ${state.phaseIndex > 0 ? `<button type="button" class="study-btn" data-action="exam-back-phase">← ${esc(PHASES[0].label)}</button>` : ''}` : '';

  rootEl.innerHTML = `
    <section class="exam-page" data-exam-mode="${practice ? 'practice' : 'real'}">
      <h2 class="sr-only" data-route-heading>Đang thi ${esc(state.level)} ${esc(state.sitting)}</h2>
      <header class="exam-timer-bar">
        <span class="exam-timer-phase">${esc(phase.label)}</span>
        <span class="exam-mode-badge" data-mode="${practice ? 'practice' : 'real'}">${practice ? 'Luyện' : 'Thi thật'}</span>
        <span class="exam-timer-clock${overtime ? ' is-overtime' : ''}${state.paused ? ' is-paused' : ''}" data-timer role="timer" aria-label="Thời gian còn lại của phần ${esc(phase.label)}">${clockText(msLeft)}</span>
        ${!practice && !state.paused && phase.id === 'listening' && state.audioInterrupted ? AUDIO_RESUME_TOP : ''}
        <span class="lesson-meta">${totalAnswered}/${totalQuestions} câu</span>
        ${practiceTools}
        ${state.paused ? '' : advanceButton('exam-advance-top', unanswered > 0 || flagged > 0)}
      </header>
      <p class="exam-overtime-note" data-exam-overtime role="status"${overtime ? '' : ' hidden'}>${overtime ? 'Hết thời gian gợi ý của phần này. Chế độ luyện cho phép làm tiếp; đồng hồ đếm phần quá giờ.' : ''}</p>
      ${practice && state.checksUnavailable ? `<p class="exam-check-unavailable" role="status">${esc(state.checksUnavailable)}</p>` : ''}
      ${state.paused ? renderPausedPanel() : `
      ${renderTracker(visibleSections)}
      ${tabs ? `<div class="category-tabs" role="group" aria-label="Phần thi">${tabs}</div>` : ''}
      ${audioHtml}
      <div class="exam-questions">${partsHtml}</div>`}
      ${state.submitError ? `<p class="dash-empty-state" role="alert">${esc(state.submitError)}</p>` : ''}
      ${state.paused ? '' : `<footer class="exam-submit-bar">
        ${advanceButton()}
      </footer>`}
    </section>`;
}

/** The results screen (js/exam-results.js): right after grading, after the AI explanation,
 *  and for an attempt opened from the history. */
function renderResultsView() {
  const review = state.review;
  if (!review) return renderPicker();
  rootEl.innerHTML = renderResults({
    review,
    content: state.resultContent,
    meta: state.resultMeta || { level: state.level, sitting: state.sitting, mode: state.mode },
    history: state.history,
    reviews: learningState.getReviews(),
    flaggedKeys: [...state.flags],
    resultFilter: state.resultFilter,
    ui: {
      explainLoading: state.explainLoading,
      explainError: state.explainError,
      reviewAdded: state.reviewAdded,
      notice: state.resultNotice,
    },
  });
}

/** Bars and meters take their size through the CSSOM: the CSP allows no inline style attribute. */
function applyMeters() {
  rootEl?.querySelectorAll('[data-meter]').forEach((el) => el.style.setProperty('--meter', `${Math.max(0, Math.min(100, Number(el.dataset.meter) || 0))}%`));
}

function renderRetest() {
  const questions = state.review?.retest_questions || [];
  const items = questions.map((q, idx) => renderQuestionCard('retest', 'retest', {
    number: idx + 1,
    prompt: q.prompt,
    options: q.options,
    answerIndex: q.answerIndex,
    explanation: q.explanation,
    selectedIndex: state.retest.answers.get(idx) ?? -1,
  }, { reveal: state.retest.answers.has(idx) })).join('');

  rootEl.innerHTML = `
    <section class="exam-page">
      <h2 class="sr-only" data-route-heading>Luyện tập củng cố</h2>
      <header class="lesson-toolbar">
        <button type="button" class="tts-btn back-btn" data-action="exam-back-to-review">← Quay lại kết quả</button>
        <span class="lesson-meta">Luyện tập củng cố · ${state.retest.answers.size}/${questions.length} câu</span>
      </header>
      <div class="exam-questions" data-retest="1">${items}</div>
    </section>`;
}

function renderElsewhere() {
  rootEl.innerHTML = `
    <section class="exam-page">
      <div class="exam-resume-banner exam-elsewhere" role="alert">
        <h2 id="exam-elsewhere-title" class="exam-elsewhere__title" tabindex="-1">Bài thi đang mở ở tab khác</h2>
        <p>Bạn vừa làm tiếp bài thi này ở một tab hoặc cửa sổ khác. Tab này đã tạm dừng để hai nơi không ghi đè câu trả lời của nhau. Đồng hồ vẫn chạy.</p>
        <div class="exam-resume-actions"><button type="button" class="complete-modal-btn" data-action="exam-take-back">Làm tiếp ở tab này</button></div>
      </div>
    </section>`;
}

function renderRestoring() {
  rootEl.innerHTML = `
    <section class="exam-page">
      <div class="exam-loading">
        <div class="spinner" aria-hidden="true"></div>
        <p>Đang phục hồi bài thi đang dở dang…</p>
      </div>
    </section>`;
}

function paint() {
  if (!rootEl) return;
  const savedAudio = captureAudioState();
  const active = document.activeElement;
  // Never the hand-in button: a held Enter would go on and hand in the next part too.
  const held = rootEl.contains(active) && active.dataset.action !== 'exam-advance' ? controlSelector(active) : '';
  if (state.view === 'restoring') renderRestoring();
  else if (state.view === 'elsewhere') renderElsewhere();
  else if (state.view === 'taking' && state.content) renderTaking();
  else if (state.view === 'score' || state.view === 'review') renderResultsView();
  else if (state.view === 'retest') renderRetest();
  else renderPicker();
  applyMeters();
  applyAudioState(savedAudio);
  // Every control is a new one now: the keyboard stays on the one it was on, else on its question.
  if (held) (rootEl.querySelector(held) || rootEl.querySelector(`.quiz-question[data-key="${CSS.escape(active.dataset.key || '')}"]`))?.focus({ preventScroll: true });
}

// ---
// Events
// ---

/** Practice: grade one answered question on the server (exam-check) and show its key. */
async function checkQuestion(key, token) {
  if (state.mode !== 'practice' || state.view !== 'taking' || state.checks.has(key) || state.checking.has(key)) return;
  const selectedIndex = state.answers.get(key);
  if (!Number.isInteger(selectedIndex)) return;
  const [section, part, number] = key.split(':');
  const sitting = state;
  state.checking.add(key);
  state.checkErrors.delete(key);
  paint();
  try {
    const data = await invokeExamFn('exam-check', { level: state.level, sitting: state.sitting, section, part, number: Number(number), selectedIndex });
    if (sitting !== state) return;
    const check = data?.check;
    if (check?.gradable === false) {
      state.checkErrors.set(key, 'Câu này chưa có đáp án để chấm.');
    } else if (check && Number.isInteger(check.correct_index) && state.answers.get(key) === selectedIndex) {
      state.checks.set(key, { c: check.is_correct === true, i: check.correct_index, ...(check.is_correct !== true && typeof check.explanation === 'string' ? { e: check.explanation.slice(0, 1200) } : {}), ...(check.is_correct !== true && typeof check.reference_note === 'string' ? { n: check.reference_note.slice(0, 600) } : {}) });
      persistSession();
    }
  } catch (err) {
    if (sitting !== state) return;
    const status = Number(err?.status) || 0;
    const message = err instanceof Error ? err.message : String(err);
    if (status === 404 || status === 503 || status === 429 || status === 0) {
      // No per-question checks on this server now (not deployed yet, allowance spent, offline):
      // the sitting goes on and every answer shows once it is handed in.
      state.checksUnavailable = status === 429 ? message : 'Chưa xem được đáp án từng câu lúc này. Bạn cứ làm tiếp — đáp án sẽ hiện khi nộp bài.';
    } else {
      state.checkErrors.set(key, message);
    }
  } finally {
    sitting.checking.delete(key);
    if (sitting === state && token === mountToken) paint();
  }
}

function onRootChange(event) {
  const mode = event.target.closest?.('[data-exam-mode]');
  if (mode && mode.checked) {
    state.pickMode = mode.value === 'practice' ? 'practice' : 'real';
    writeModePreference(state.pickMode);
  }
}

function onRootInput(event) {
  const volume = event.target.closest?.('[data-exam-volume]');
  if (volume) {
    audioVolume = Math.max(0, Math.min(1, Number(volume.value) / 100));
    const el = rootEl?.querySelector('audio[data-exam-audio]');
    if (el) el.volume = audioVolume;
  }
}

function onRootClick(event) {
  const token = mountToken;
  if (event.target.closest('[data-action="exam-pause"]')) { pauseSitting(); return; }
  if (event.target.closest('[data-action="exam-resume-sitting"]')) { resumeSitting(token); return; }
  if (event.target.closest('[data-action="exam-back-phase"]')) {
    if (state.mode === 'practice' && state.phaseIndex > 0) switchPracticePhase(0, token);
    return;
  }
  const checkBtn = event.target.closest('[data-action="exam-check"]');
  if (checkBtn) { void checkQuestion(checkBtn.getAttribute('data-key') || '', token); return; }
  if (event.target.closest('[data-action="exam-audio-start"]')) {
    const el = rootEl?.querySelector('audio[data-exam-audio]');
    el?.play().catch(() => {
      const status = rootEl?.querySelector('[data-exam-audio-status]');
      if (status) status.textContent = 'Trình duyệt chưa phát được âm thanh. Kiểm tra loa hoặc mạng rồi bấm lại.';
    });
    return;
  }
  if (event.target.closest('[data-action="exam-audio-back"]')) {
    const el = rootEl?.querySelector('audio[data-exam-audio]');
    if (el && state.mode === 'practice') el.currentTime = Math.max(0, el.currentTime - 5);
    return;
  }
  const openBtn = event.target.closest('[data-action="exam-open-attempt"]');
  if (openBtn) { void openAttempt(openBtn.getAttribute('data-id') || '', token); return; }
  if (event.target.closest('[data-action="exam-add-review"]')) { addWrongToReview(); return; }
  const pick = event.target.closest('[data-action="pick-exam"]');
  if (pick) {
    if (state.submitting || state.picking) return; // the sheet being graded, or the paper on its way, lands on this screen
    const [level, sitting] = [pick.getAttribute('data-level'), pick.getAttribute('data-sitting')];
    // A new sitting takes the unfinished one's place: asked first, like "Bỏ bài này".
    if (unfinishedSitting() && !state.discardArmed) {
      state.discardArmed = true;
      state.listError = 'Bạn còn một bài làm dở. Bấm lại đề này nếu muốn bỏ bài đó và bắt đầu đề mới.';
      paint();
      return;
    }
    state.discardArmed = false;
    void pickExam(level, sitting, token);
    return;
  }
  const tab = event.target.closest('[data-action="exam-section-tab"]');
  if (tab) {
    state.activeSectionId = tab.getAttribute('data-id') || '';
    paint();
    return;
  }
  const flag = event.target.closest('[data-action="exam-flag"]');
  if (flag) {
    const key = flag.getAttribute('data-key') || '';
    if (key) {
      if (state.flags.has(key)) state.flags.delete(key); else state.flags.add(key);
      state.advanceArmed = false;
      paint();
      persistSession();
    }
    return;
  }
  const resultFilter = event.target.closest('[data-result-filter]');
  if (resultFilter) {
    state.resultFilter = resultFilter.getAttribute('data-result-filter') || 'wrong';
    paint();
    return;
  }
  if (event.target.closest('[data-action="exam-jump-attention"]')) {
    const cell = [...(rootEl?.querySelectorAll('.exam-tracker-cell') || [])]
      .find((item) => item.classList.contains('is-flagged') || !item.classList.contains('is-answered'));
    cell?.click();
    return;
  }
  const jump = event.target.closest('[data-action="exam-jump"]');
  if (jump) {
    const key = jump.getAttribute('data-key') || '';
    const [section] = key.split(':');
    if (section && section !== state.activeSectionId) {
      state.activeSectionId = section;
      paint();
    }
    rootEl?.querySelector(`.quiz-question[data-key="${key}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    return;
  }
  if (event.target.closest('[data-action="exam-take-back"]')) {
    // Pick the sitting up where the other tab left it (its answers are the saved ones).
    const saved = readExamSession();
    if (isSessionResumable(saved)) {
      state.view = 'restoring';
      paint();
      void restoreFromSession(saved, token);
    } else {
      state.view = 'picker';
      paint();
      void loadExamList(token);
      void loadHistory(token);
    }
    return;
  }
  if (event.target.closest('[data-action="exam-resume"]')) {
    const saved = readExamSession();
    if (isSessionResumable(saved)) {
      state.view = 'restoring';
      paint();
      void restoreFromSession(saved, token);
    } else {
      paint();
    }
    return;
  }
  if (event.target.closest('[data-action="exam-submit-saved"]')) {
    const saved = readExamSession();
    if (isSessionSubmittable(saved) && !state.submitting) submitSavedSitting(saved, token);
    return;
  }
  if (event.target.closest('[data-action="exam-discard"]')) {
    if (!state.discardArmed) {
      state.discardArmed = true;
      paint();
      return;
    }
    state.discardArmed = false;
    state.listError = '';
    state.submitPending = false;
    state.submitError = '';
    clearExamSession();
    paint();
    return;
  }
  const option = event.target.closest('[data-action="quiz-option"]');
  if (option && !option.disabled) {
    const key = option.getAttribute('data-key');
    const idx = Number(option.getAttribute('data-idx'));
    if (state.view === 'retest') {
      const numberMatch = /:(\d+)$/.exec(key);
      const qIndex = numberMatch ? Number(numberMatch[1]) - 1 : -1;
      if (qIndex >= 0 && !state.retest.answers.has(qIndex)) {
        state.retest.answers.set(qIndex, idx);
        paint();
      }
      return;
    }
    // Time is up for this phase: the answers stand as they are (the timer is
    // submitting them, or a failed submission waits for a retry).
    if (phaseExpired() || state.submitting || state.paused) return;
    // Practice: a checked question's answer stands (its key is on screen).
    if (state.checks.has(key)) return;
    state.checkErrors.delete(key);
    state.advanceArmed = false;
    state.answers.set(key, idx);
    creditMondai(key);
    paint();
    // Every answer is a resume point.
    persistSession();
    return;
  }
  if (event.target.closest('[data-action="exam-exit"]')) {
    clearTimer();
    releaseSitting();
    state.view = 'picker';
    state.review = null;
    state.resultMeta = null;
    state.resultContent = null;
    state.reviewAdded = null;
    state.explainError = '';
    paint();
    void loadExamList(token);
    void loadHistory(token);
    return;
  }
  if (event.target.closest('[data-action="exam-view-detail"]')) {
    void requestDetailedReview(token);
    return;
  }
  const advance = event.target.closest('[data-action="exam-advance"]');
  if (advance) {
    const { unanswered, flagged } = leftOpen();
    if ((unanswered > 0 || flagged > 0) && !state.advanceArmed && !state.submitting && !state.submitPending) {
      state.advanceArmed = true;
      const top = advance.classList.contains('exam-advance-top');
      paint();
      rootEl?.querySelector(top ? '.exam-advance-top' : 'footer [data-action="exam-advance"]')?.focus();
      return;
    }
    state.advanceArmed = false;
    void advancePhaseOrSubmit(token, false);
    return;
  }
  if (event.target.closest('[data-action="exam-start-retest"]')) {
    state.view = 'retest';
    paint();
    return;
  }
  if (event.target.closest('[data-action="exam-back-to-review"]')) {
    state.view = 'review';
    paint();
  }
}

export function renderExam(root) {
  const token = ++mountToken;
  rootEl = root;
  // A restore abandoned by an earlier mount never finished: start over.
  if (state.view === 'restoring') state.view = 'picker';
  root.addEventListener('click', onRootClick);
  root.addEventListener('change', onRootChange);
  root.addEventListener('input', onRootInput);

  // A closed tab, a backgrounded tab on mobile, or a swipe-away must still
  // leave a resumable snapshot behind. Wired before the resume branch so a
  // resumed exam is persisted too, not just a freshly picked one.
  const onPageHide = () => persistSession();
  window.addEventListener('pagehide', onPageHide);
  window.addEventListener('visibilitychange', onPageHide);
  // The account is often not known yet on a cold start (the exam route can
  // paint before auth settles). Once it is, offer — or, after a reload of this
  // same tab, resume — that account's unfinished sitting.
  const unsubscribeOwner = onExamSessionOwnerChange(() => {
    setTimeout(() => {
      if (token !== mountToken || rootEl !== root || state.view !== 'picker') return;
      const saved = readExamSession();
      if (isSessionResumable(saved) && isExamSessionLive(saved)) {
        state.view = 'restoring';
        paint();
        void restoreFromSession(saved, token);
      } else {
        paint();
      }
    }, 0);
  });
  const cleanup = () => {
    // Late history and grading responses must not repaint the next route.
    rootEl = null;
    // v90: as the page promises, a practice clock stops when the learner leaves it (a real one runs on),
    // and how far the recording had played is kept.
    pauseSitting();
    persistSession();
    clearTimer();
    // The recording left with this page: coming back, a press plays it on from there.
    state.audioStarted = false;
    state.audioInterrupted = false;
    root.removeEventListener('click', onRootClick);
    root.removeEventListener('change', onRootChange);
    root.removeEventListener('input', onRootInput);
    window.removeEventListener('pagehide', onPageHide);
    window.removeEventListener('visibilitychange', onPageHide);
    unsubscribeOwner();
  };

  // Resume path: a reload of the tab that was taking the exam goes straight
  // back to it, clock still running from its absolute deadline. A sitting left
  // in an earlier visit is offered on the picker instead ("Tiếp tục bài thi
  // đang làm"), and one whose time ran out can only be submitted.
  const saved = readExamSession();
  if (state.view === 'picker' && isSessionResumable(saved) && isExamSessionLive(saved)) {
    // Convert the saved snapshot into state fields before painting, so the
    // very first render already shows the in-progress exam instead of the
    // picker. Fetching the content is async, so we show a "Đang phục hồi…”
    // state in the meantime to avoid a misleading picker flash.
    state.view = 'restoring';
    paint();

    void restoreFromSession(saved, token);
    return { preserveScroll: false, cleanup };
  }

  if (state.discardArmed) state.listError = ''; // the question asked before leaving
  state.discardArmed = false;
  state.picking = '';
  paint();
  if (state.view === 'picker') {
    if (state.examList.length === 0) void loadExamList(token);
    void loadHistory(token);
  } else if (state.view === 'taking') {
    startPhaseTimer(token);
  } else if (state.view === 'score' || state.view === 'review') {
    void ensureResultContent(token);
  }
  return { preserveScroll: false, cleanup };
}
