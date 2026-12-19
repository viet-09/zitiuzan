// js/exam.js — Mock JLPT exam: pick a sitting → answer every section under
// real exam timing → AI-graded review → targeted retest. Reuses lesson.js's
// .quiz-* markup for visual consistency but with its own interaction
// (select-only during the real exam — no reveal; immediate reveal during
// the retest, like lesson practice quizzes).

import { renderFurigana } from './furigana.js';
import { validateExam } from './exam-content.js';
import { getClient, currentUser, SESSION_EXPIRED_MESSAGE } from './supabase.js';
import { examHistoryStore, fetchExamHistory } from './exam-history.js';
import { examAudioUrls } from './audio-source.js';
import {
  toSessionSnapshot,
  readExamSession,
  writeExamSession,
  clearExamSession,
  isSessionResumable,
  isSessionSubmittable,
  isExamSessionLive,
  watchExamTabs,
  answersFromSnapshot,
  getExamSessionOwner,
  onExamSessionOwnerChange,
} from './exam-session.js';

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
  level: '',
  sitting: '',
  content: null,
  phaseIndex: 0,
  phaseDeadline: 0,
  activeSectionId: '',
  answers: new Map(), // `${section}:${part}:${number}` -> selectedIndex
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

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]));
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

async function invokeExamFn(name, body) {
  const sb = await getClient();
  if (!sb) throw new Error('Chưa đăng nhập — vui lòng đăng nhập để làm bài thi thử.');
  const { data, error } = await sb.functions.invoke(name, { body });
  if (error) {
    if (error.context?.status === 401) throw new Error(SESSION_EXPIRED_MESSAGE);
    let message = error.message || 'Yêu cầu thất bại';
    try {
      const body2 = await error.context?.clone()?.json();
      if (body2?.error) message = body2.error;
    } catch { /* ignore */ }
    throw new Error(message);
  }
  if (data?.error) throw new Error(data.error);
  return data;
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
    audioPartIndex: state.audioPartIndex,
    submitPending: state.submitPending,
    ...extra,
  });
}

function persistSession() {
  if (state.view !== 'taking') return;
  writeExamSession(sittingSnapshot());
}

/** True once the current phase's clock has run out: answers are frozen. */
function phaseExpired() {
  return state.view === 'taking' && state.phaseDeadline > 0 && state.phaseDeadline <= Date.now();
}

function resetForNewExam() {
  state.advanceArmed = false;
  state.phaseIndex = 0;
  state.phaseDeadline = Date.now() + PHASES[0].durationMs;
  state.activeSectionId = '';
  state.answers = new Map();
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

    // Restore position and clock. The deadline is absolute, so time spent
    // with the tab closed still counts — resuming does not hand back a fresh
    // 105 minutes.
    state.phaseIndex = Math.min(PHASES.length - 1, Math.max(0, Number(snapshot.phaseIndex) || 0));
    state.phaseDeadline = Number(snapshot.phaseDeadline) || (Date.now() + PHASES[state.phaseIndex].durationMs);
    state.answers = answersFromSnapshot(snapshot);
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
    if (state.phaseIndex > 0) playFirstListeningPart();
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
  state.listError = '';
  try {
    const data = await invokeExamFn('exam-fetch', { level, sitting });
    if (token !== mountToken) return;
    validateExam(data, level, sitting);
    clearExamSession();
    state.level = level;
    state.sitting = sitting;
    state.content = data;
    // Audio is public on a GitHub Release, so its URLs are derived here rather
    // than signed by exam-fetch — see js/audio-source.js.
    state.audioUrls = examAudioUrls(level, sitting);
    resetForNewExam();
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
  timerInterval = setInterval(() => {
    if (token !== mountToken || state.view !== 'taking') {
      clearTimer();
      return;
    }
    const msLeft = state.phaseDeadline - Date.now();
    if (msLeft <= 0) {
      clearTimer();
      void advancePhaseOrSubmit(token, true);
      return;
    }
    const el = rootEl?.querySelector('[data-timer]');
    if (el) el.textContent = formatClock(msLeft);
  }, 1000);
}

/** Called on manual "next phase / submit" click, or automatically at 0:00. */
async function advancePhaseOrSubmit(token, auto = false) {
  if (state.phaseIndex < PHASES.length - 1) {
    state.phaseIndex += 1;
    state.activeSectionId = firstSectionIdForPhase(state.phaseIndex);
    state.phaseDeadline = Date.now() + PHASES[state.phaseIndex].durationMs;
    state.audioPartIndex = 0;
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
  installSeekGuard(el);
  if (saved) {
    el.currentTime = saved.currentTime;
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
    const review = await invokeExamFn('exam-review', { level: sitting.level, sitting: sitting.sitting, answers });
    // The exam is graded and recorded — the resume snapshot is spent, even if
    // the learner has already moved on to another page.
    if (getExamSessionOwner() === owner) clearExamSession();
    if (sitting !== state) return;
    state.review = review;
    examHistoryStore.add({
      id: review.session_id,
      detailed_review: review.detailed_review,
      jlpt_level: state.level,
      score: review.score,
      source_file: state.sitting,
      created_at: new Date().toISOString(),
    });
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
  state.submitPending = true;
  state.discardArmed = false;
  void submitExam(token, false);
}

async function requestDetailedReview(token) {
  if (state.explainLoading || !state.review?.session_id) return;
  // Like submitExam: the answer is kept even across a remount of the exam screen.
  const sitting = state;
  sitting.explainLoading = true;
  sitting.explainError = '';
  paint();
  try {
    const detailed = await invokeExamFn('exam-review-explain', { attempt_id: sitting.review.session_id });
    if (sitting !== state) return;
    state.review = detailed;
    state.view = 'review';
  } catch (err) {
    if (sitting !== state) return;
    state.explainError = err instanceof Error ? err.message : String(err);
  } finally {
    sitting.explainLoading = false;
    if (sitting === state) paint();
  }
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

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
  const minutesLeft = Math.max(1, Math.ceil((Number(saved.phaseDeadline) - Date.now()) / 60_000));
  const text = kind === 'resume'
    ? `Bạn có bài thi đang làm dở: <strong>${name}</strong> — đã trả lời ${answered} câu, phần ${esc(phase.label)} còn khoảng ${minutesLeft} phút. Đồng hồ vẫn chạy trong lúc bạn rời đi.`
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

function renderPicker() {
  const listBody = state.listLoading
    ? '<p class="dash-empty-state">Đang tải danh sách đề…</p>'
    : state.examList.length === 0
    ? (state.listError ? '' : '<p class="dash-empty-state">Chưa có đề thi nào được tải lên.</p>')
    : `<div class="exam-picker-grid">${state.examList.map((e) => `
        <button type="button" class="exam-pick-btn" data-action="pick-exam" data-level="${esc(e.level)}" data-sitting="${esc(e.sitting)}">
          <span class="exam-pick-level">${esc(e.level)}</span>
          <span class="exam-pick-sitting">${esc(e.sitting)}</span>
        </button>`).join('')}</div>`;

  const historyBody = state.history.length === 0
    ? ''
    : `<section class="exam-history">
        <h3 class="subheading">Lịch sử thi thử</h3>
        <ul class="exam-history-list">
          ${state.history.map((a) => `
            <li class="exam-history-item">
              <span>${esc(a.jlpt_level)} · ${esc(a.source_file)}</span>
              <span class="exam-history-score">${esc(a.score?.total)}/${esc(a.score?.max)} (${esc(a.score?.percentage)})</span>
              ${a.invalidCredits ? '<small class="exam-history-warning">Điểm gốc có câu bỏ trống được tính đúng. Đã loại các câu này khỏi đánh giá và bỏ lượt thi này khỏi xu hướng.</small>' : ''}
            </li>`).join('')}
        </ul>
      </section>`;

  rootEl.innerHTML = `
    <section class="exam-page">
      <h2 class="sr-only" data-route-heading>Thi thử JLPT</h2>
      <header class="exam-picker-head">
        <h1 class="section-heading">📝 Thi thử JLPT</h1>
        <p class="exam-picker-sub">言語知識・読解 105 phút, 聴解 50 phút. Sau khi nộp, bạn nhận điểm ngay và có thể yêu cầu AI giải thích câu sai.</p>
      </header>
      ${renderUnfinishedBanner()}
      ${state.listError ? `<p class="dash-empty-state" role="alert">${esc(state.listError)}</p>` : ''}
      ${listBody}
      ${state.historyError ? '<p role="status">Chưa đồng bộ được lịch sử thi. Dữ liệu đã lưu trên máy vẫn được giữ.</p>' : ''}
      ${historyBody}
    </section>`;
}

function questionAnswered(section, part, number) {
  return state.answers.has(qKey(section, part, number));
}

function renderQuestionCard(section, part, question, { reveal = false } = {}) {
  const key = qKey(section, part, question.number);
  const selected = reveal ? question.selectedIndex ?? -1 : state.answers.get(key) ?? -1;
  const correct = reveal ? question.answerIndex : -1;
  const options = Array.isArray(question.options) ? question.options : [];
  // exam-fetch forwards `audioOnly`; a listening question with no prompt is
  // also treated as audio-only, for content served before that field was
  // allowlisted, rather than render an empty "(3)" with bare options.
  const audioOnly = question.audioOnly === true
    || (section === 'listening' && !String(question.prompt ?? '').trim());

  if (audioOnly) {
    const buttonsHtml = options.map((option, idx) => {
      const classes = ['exam-audio-choice'];
      if (reveal) {
        if (idx === correct) classes.push('is-correct');
        else if (idx === selected) classes.push('is-incorrect');
      } else if (idx === selected) {
        classes.push('is-selected');
      }
      const disabledAttr = reveal ? ' disabled' : '';
      return `<button type="button" class="${classes.join(' ')}" data-action="quiz-option" data-key="${esc(key)}" data-idx="${idx}"${disabledAttr}>${esc(option)}</button>`;
    }).join('');
    return `
      <div class="quiz-question${reveal ? ' is-answered' : ''}" data-key="${esc(key)}">
        <div class="quiz-q-text">🎧 (${esc(question.number)}) Nghe rồi chọn đáp án đúng — câu này không in trên đề, giống tờ phiếu trả lời khi thi thật.</div>
        <div class="exam-audio-choices">${buttonsHtml}</div>
      </div>`;
  }

  const optionsHtml = options.map((option, idx) => {
    const classes = ['quiz-option'];
    if (reveal) {
      if (idx === correct) classes.push('is-correct');
      else if (idx === selected) classes.push('is-incorrect');
    } else if (idx === selected) {
      classes.push('is-selected');
    }
    const disabledAttr = reveal ? ' disabled' : '';
    return `<button type="button" class="${classes.join(' ')}" data-action="quiz-option" data-key="${esc(key)}" data-idx="${idx}" lang="ja"${disabledAttr}>${renderFurigana(option)}</button>`;
  }).join('');
  const explainHtml = reveal && question.explanation
    ? `<div class="quiz-explain" role="status">${esc(question.explanation)}</div>`
    : '';
  return `
    <div class="quiz-question${reveal ? ' is-answered' : ''}" data-key="${esc(key)}">
      <div class="quiz-q-text" lang="ja">(${esc(question.number)}) ${renderFurigana(question.prompt)}</div>
      <div class="quiz-options">${optionsHtml}</div>
      ${explainHtml}
    </div>`;
}

function renderPart(section, part) {
  const passages = Array.isArray(part.passages) ? part.passages : [];
  const passagesHtml = passages.map((p) => `
    <div class="passage-block">
      <div class="passage-text" lang="ja">${renderFurigana(p.text)}</div>
    </div>`).join('');
  const questions = Array.isArray(part.questions) ? part.questions : [];
  return `
    <div class="exam-part" data-part="${esc(part.part)}">
      <h4 class="quiz-section-title" lang="ja">${esc(part.part)}</h4>
      ${part.instructionJa ? `<p class="exam-part-instruction" lang="ja">${renderFurigana(part.instructionJa)}</p>` : ''}
      ${passagesHtml}
      ${questions.map((q) => renderQuestionCard(section, part.part, q)).join('')}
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
    // The title always spells the position out in full, prefix or not.
    const title = `${part} · Câu ${number}${answered ? ' — đã làm' : ' — chưa làm'}`;
    return `<button type="button" class="exam-tracker-cell${answered ? ' is-answered' : ''}" data-action="exam-jump" data-key="${esc(key)}" title="${esc(title)}">${esc(label)}</button>`;
  }).join('');

  return `
    <aside class="exam-tracker" aria-label="Theo dõi câu đã làm">
      <h3 class="exam-tracker-title">Theo dõi</h3>
      <div class="exam-tracker-grid">${cells}</div>
    </aside>`;
}

function renderAudioPlayer() {
  const urls = Array.isArray(state.audioUrls) ? state.audioUrls : [];
  if (urls.length === 0) return '<p class="dash-empty-state">🎧 Chưa có file nghe cho đề này.</p>';
  const src = urls[state.audioPartIndex] || urls[0];
  const partHint = urls.length > 1 ? ` File dài được chia làm ${urls.length} phần — hết phần này sẽ tự phát tiếp phần sau, không cần bấm gì.` : '';
  return `
    <div class="exam-audio-player">
      <audio data-exam-audio controls preload="auto" src="${esc(src)}"></audio>
      <p class="exam-audio-hint">Bật âm lượng — audio phát liên tục như thi thật, không tua lại giữa các câu.${esc(partHint)}</p>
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

  const audioHtml = phase.id === 'listening' ? renderAudioPlayer() : '';
  const partsHtml = activeSection ? activeSection.parts.map((part) => renderPart(activeSection.id, part)).join('') : '';

  const totalAnswered = visibleSections.reduce((sum, s) => sum + sectionProgress(s).done, 0);
  const totalQuestions = visibleSections.reduce((sum, s) => sum + sectionProgress(s).total, 0);
  const isLastPhase = state.phaseIndex >= PHASES.length - 1;
  const msLeft = state.phaseDeadline - Date.now();
  const unanswered = Math.max(0, totalQuestions - totalAnswered);
  const armed = state.advanceArmed && unanswered > 0 && !state.submitting && !state.submitPending;
  const advanceLabel = state.submitting ? 'Đang chấm bài…'
    : armed ? `Còn ${unanswered} câu chưa làm · bấm lần nữa để ${isLastPhase ? 'nộp bài' : 'nộp phần này'}`
      : isLastPhase ? 'Nộp bài & xem kết quả' : 'Nộp phần này → chuyển sang Nghe';
  // A part handed in cannot be reopened: while questions are open the top button is quiet,
  // and the first press only asks to press again.
  const advanceButton = (extraClass, quiet = false) => `
    <button type="button" class="${quiet && !armed ? 'study-btn' : 'complete-modal-btn'}${extraClass ? ' ' + extraClass : ''}" data-action="exam-advance" ${state.submitting ? 'disabled' : ''}>
      ${advanceLabel}
    </button>`;

  rootEl.innerHTML = `
    <section class="exam-page">
      <h2 class="sr-only" data-route-heading>Đang thi ${esc(state.level)} ${esc(state.sitting)}</h2>
      <header class="exam-timer-bar">
        <span class="exam-timer-phase">${esc(phase.label)}</span>
        <span class="exam-timer-clock" data-timer>${formatClock(msLeft)}</span>
        <span class="lesson-meta">${totalAnswered}/${totalQuestions} câu</span>
        ${advanceButton('exam-advance-top', unanswered > 0)}
      </header>
      ${renderTracker(visibleSections)}
      ${tabs ? `<div class="category-tabs" role="group" aria-label="Phần thi">${tabs}</div>` : ''}
      ${audioHtml}
      <div class="exam-questions">${partsHtml}</div>
      ${state.submitError ? `<p class="dash-empty-state" role="alert">${esc(state.submitError)}</p>` : ''}
      <footer class="exam-submit-bar">
        ${advanceButton()}
      </footer>
    </section>`;
}

/** Shown immediately after grading — score is already final at this point
 * (exam-review never calls Gemini). "Xem chi tiết" is the only thing that
 * triggers the AI explanation/weakness/retest generation; "Kết thúc" skips
 * it entirely and the attempt just sits in history as a bare score. */
function scoreGuidance() {
  return `<p class="readiness-evidence">Kết quả là tỷ lệ đúng trên các câu có đáp án chấm được. JLPT N2 chính thức dùng điểm chuẩn hóa (0–180), đạt tổng từ 90 và mỗi phần Kiến thức ngôn ngữ, Đọc, Nghe từ 19/60. Không thể quy đổi trực tiếp tỷ lệ này thành điểm JLPT hoặc kết luận đỗ/trượt. <a href="https://www.jlpt.jp/e/guideline/results.html" target="_blank" rel="noopener noreferrer">Quy tắc chính thức</a>.</p>`;
}

function renderScore() {
  const review = state.review;
  if (!review) return renderPicker();
  const bySection = review.score?.bySection || {};
  const sectionRows = Object.entries(bySection).map(([id, v]) => `
    <div class="stat-item">
      <div class="stat-value">${esc(v.correct)}/${esc(v.total)}</div>
      <div class="stat-label">${esc(SECTION_LABELS[id] || id)}</div>
    </div>`).join('');

  rootEl.innerHTML = `
    <section class="exam-page">
      <h2 class="sr-only" data-route-heading>Kết quả thi thử</h2>
      <header class="exam-review-head">
        <h1 class="section-heading">Kết quả: ${esc(review.score?.total)}/${esc(review.score?.max)} (${esc(review.score?.percentage)})</h1>
      </header>
      <section class="stats-bar">${sectionRows}</section>
      ${scoreGuidance()}
      ${state.explainError ? `<p class="dash-empty-state" role="alert">${esc(state.explainError)}</p>` : ''}
      <footer class="exam-submit-bar">
        <button type="button" class="complete-modal-btn" data-action="exam-view-detail" ${state.explainLoading ? 'disabled' : ''}>
          ${state.explainLoading ? 'Đang tạo nhận xét…' : 'Xem chi tiết'}
        </button>
        <button type="button" class="tts-btn back-btn" data-action="exam-exit">Kết thúc</button>
      </footer>
    </section>`;
}

function renderReview() {
  const review = state.review;
  if (!review) return renderPicker();
  const bySection = review.score?.bySection || {};
  const sectionRows = Object.entries(bySection).map(([id, v]) => `
    <div class="stat-item">
      <div class="stat-value">${esc(v.correct)}/${esc(v.total)}</div>
      <div class="stat-label">${esc(SECTION_LABELS[id] || id)}</div>
    </div>`).join('');

  // exam-review explains (and reveals the key for) only questions answered
  // wrong; a question left blank carries no correct_answer or explanation.
  const rows = (review.detailed_review || []).filter((r) => !r.is_correct);
  const wrongItems = rows.filter(isAnsweredReviewRow);
  const blankItems = rows.filter((r) => !isAnsweredReviewRow(r));
  const wrongHtml = wrongItems.map((r) => `
        <article class="exam-review-item">
          <div class="exam-review-id">${esc(r.question_id)}</div>
          <div class="correction-original">Bạn chọn: ${esc(r.user_answer)}</div>
          ${r.correct_answer ? `<div class="correction-fixed">Đáp án đúng: ${esc(r.correct_answer)}</div>` : ''}
          ${r.explanation ? `<p class="exam-review-explain">${esc(r.explanation)}</p>` : ''}
          ${r.remediation_rule ? `<p class="exam-review-rule">📌 ${esc(r.remediation_rule)}</p>` : ''}
        </article>`).join('');
  const blankHtml = blankItems.length ? `
        <h4 class="subheading">Câu bỏ trống (${blankItems.length})</h4>
        ${blankItems.map((r) => `
        <article class="exam-review-item exam-review-item--blank">
          <div class="exam-review-id">${esc(r.question_id)}</div>
          <div class="correction-original">Bạn chưa trả lời câu này</div>
        </article>`).join('')}` : '';
  const reviewHtml = rows.length === 0
    ? '<p class="dash-empty-state">🎉 Làm đúng hết! Không có câu nào cần xem lại.</p>'
    : wrongHtml + blankHtml;

  const tagsHtml = (review.weakness_tags || []).length
    ? `<div class="exam-weakness-tags">${review.weakness_tags.map((t) => `<span class="tag-chip">${esc(t)}</span>`).join('')}</div>`
    : '';

  const retestCta = review.retest_generated
    ? `<button type="button" class="complete-modal-btn" data-action="exam-start-retest">Làm bài luyện tập củng cố (${review.retest_questions.length} câu)</button>`
    : '';

  rootEl.innerHTML = `
    <section class="exam-page">
      <h2 class="sr-only" data-route-heading>Kết quả thi thử</h2>
      <header class="exam-review-head">
        <h1 class="section-heading">Kết quả: ${esc(review.score?.total)}/${esc(review.score?.max)} (${esc(review.score?.percentage)})</h1>
      </header>
      <section class="stats-bar">${sectionRows}</section>
      ${scoreGuidance()}
      ${tagsHtml}
      <h3 class="subheading">Xem lại câu sai</h3>
      <div class="exam-review-list">${reviewHtml}</div>
      <footer class="exam-submit-bar">
        ${retestCta}
        <button type="button" class="tts-btn back-btn" data-action="exam-exit">← Chọn đề khác</button>
      </footer>
    </section>`;
}

const UNANSWERED_LABEL = '(không trả lời)';

/** Did the learner pick an answer for this graded row? Newer rows say so
 *  (`answered`); older ones are read from the label exam-review writes. */
export function isAnsweredReviewRow(row) {
  if (!row || typeof row !== 'object') return false;
  if (typeof row.answered === 'boolean') return row.answered;
  const answer = typeof row.user_answer === 'string' ? row.user_answer.trim() : '';
  return answer !== '' && answer !== UNANSWERED_LABEL;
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
  if (state.view === 'restoring') renderRestoring();
  else if (state.view === 'elsewhere') renderElsewhere();
  else if (state.view === 'taking' && state.content) renderTaking();
  else if (state.view === 'score') renderScore();
  else if (state.view === 'review') renderReview();
  else if (state.view === 'retest') renderRetest();
  else renderPicker();
  applyAudioState(savedAudio);
}

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

function onRootClick(event) {
  const token = mountToken;
  const pick = event.target.closest('[data-action="pick-exam"]');
  if (pick) {
    void pickExam(pick.getAttribute('data-level'), pick.getAttribute('data-sitting'), token);
    return;
  }
  const tab = event.target.closest('[data-action="exam-section-tab"]');
  if (tab) {
    state.activeSectionId = tab.getAttribute('data-id') || '';
    paint();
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
      rootEl?.querySelector('[data-action="exam-discard"]')?.focus();
      return;
    }
    state.discardArmed = false;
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
    if (phaseExpired() || state.submitting) return;
    state.advanceArmed = false;
    state.answers.set(key, idx);
    paint();
    // Every answer is a resume point.
    persistSession();
    return;
  }
  if (event.target.closest('[data-action="exam-exit"]')) {
    clearTimer();
    releaseSitting();
    state.view = 'picker';
    // The learner explicitly abandoned the sitting — the resume snapshot
    // must go too, otherwise a later "Thi thử" would revive it.
    clearExamSession();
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
    const visible = (state.content?.sections || []).filter((section) => PHASES[state.phaseIndex].sectionIds.includes(section.id));
    const unanswered = visible.reduce((sum, section) => { const { total, done } = sectionProgress(section); return sum + total - done; }, 0);
    if (unanswered > 0 && !state.advanceArmed && !state.submitting && !state.submitPending) {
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
    clearTimer();
    // Late history and grading responses must not repaint the next route.
    rootEl = null;
    root.removeEventListener('click', onRootClick);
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

  state.discardArmed = false;
  paint();
  if (state.view === 'picker') {
    if (state.examList.length === 0) void loadExamList(token);
    void loadHistory(token);
  } else if (state.view === 'taking') {
    startPhaseTimer(token);
  }
  return { preserveScroll: false, cleanup };
}
