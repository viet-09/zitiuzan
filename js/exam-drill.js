// js/exam-drill.js — "Luyện theo dạng" (v80): one 問題 of one past sitting at a time, marked answer by answer.
//
// #/exam/drill lists the 14 question types of 言語知識・読解; #/exam/drill/<type> opens the next set of one. v84: a set is
// also a step of the daily session (mountExamStep; js/session-plan.js examStep picks its type). v88: each type shows
// its latest answers against the ones before, mock exams included (js/type-progress.js).
import { LANGUAGE_MONDAI, mondaiType } from './exam-score.js';
import { PACE_SECONDS, invokeExamFn, optionButtons, partBodyHtml, secondsText, verdictHtml } from './exam-question.js';
import { buildExamReviewItems, examLessonId, examReviewKey } from './exam-review-items.js';
import { EXAM_DRILL_STORAGE_KEY, readExamDrills } from './study-state-adapters.js';
import { nextType, progressText, typeProgress, typeResults } from './type-progress.js';
import { examHistoryStore } from './exam-history.js';
import { PROGRESS_PULLED_EVENT } from './store.js';
import { STUDY_STATE_APPLIED_EVENT } from './study-state-sync.js';
import { STORAGE_CLEARED_EVENT, announceStudyStateChange } from './account-storage.js';
import { focusFromExamRow, installTutorLinks, tutorLinkMarkup } from './tutor-context.js';
import { guessToggleMarkup, renderAnswerExplanation } from './answer-explanation.js';
import { readExamSession } from './exam-session.js';
import { learningState } from './learning-state.js';
import { activityLog } from './activity-log.js';
import { renderFurigana } from './furigana.js';
import { navigate } from './router.js';
import { escapeHtml as esc } from './html.js';
installTutorLinks();
const LEVEL = 'N2';
const GROUPS = [
  { ja: '文字・語彙', label: 'Chữ và từ vựng', types: LANGUAGE_MONDAI.slice(0, 6) },
  { ja: '文法', label: 'Ngữ pháp', types: LANGUAGE_MONDAI.slice(6, 9) },
  { ja: '読解', label: 'Đọc hiểu', types: LANGUAGE_MONDAI.slice(9) },
];
/* * Known from mock exams alone, and practised in the book's lessons. */
const LISTENING_GROUP = { ja: '聴解', label: 'Nghe hiểu', types: [1, 2, 3, 4, 5].map((number) => mondaiType('listening', `問題${number}`)) };
const resultsNow = () => typeResults({ drills: readExamDrills(), history: examHistoryStore.get() });
/* * The sitting to drill `type` from next: the oldest one not done, then the one done longest ago. */
export function nextSitting(type, sittings, done, skip = new Set()) {
  const last = (sitting) => done[`${type}|${sitting}`]?.t || 0;
  return sittings.filter((sitting) => !skip.has(sitting))
    .sort((a, b) => last(a) - last(b) || a.localeCompare(b))[0] || null;
}
/* * The 問題 of a type in a sitting, whichever section it is filed under. */
export function findMondai(content, type) {
  for (const section of content?.sections || []) {
    const part = (section.parts || []).find((item) => item.questions?.length && mondaiType(section.id, item.part).key === type);
    if (part) return { section: section.id, part };
  }
  return null;
}
// The open set stays in memory, so leaving the page and coming back loses nothing.
let set = null;
let page = null;
/* * While the set is a step of the daily session: { onAnswer, onDone }. */
let step = null;
let sittings = null;
const contents = new Map();
globalThis.addEventListener?.(STORAGE_CLEARED_EVENT, () => { set = null; });
const isDone = () => set.part.questions.every((question) => set.answers.get(keyOf(question))?.check);
const keyOf = (question) => `${set.section}:${set.part.part}:${question.number}`;
const pause = () => { if (set?.since) { set.ms += Date.now() - set.since; set.since = 0; } };
const resume = () => { if (set && page && !set.since && !isDone()) set.since = Date.now(); };
async function loadSet(type) {
  sittings ||= ((await invokeExamFn('exam-fetch', {}))?.exams || []).filter((exam) => exam.level === LEVEL).map((exam) => exam.sitting);
  // Marking a question of the sitting being taken would turn that attempt into practice.
  const skip = new Set([readExamSession()?.sitting]);
  for (;;) {
    const sitting = nextSitting(type, sittings, readExamDrills(), skip);
    if (!sitting) return null;
    if (!contents.has(sitting)) contents.set(sitting, await invokeExamFn('exam-fetch', { level: LEVEL, sitting }));
    const found = findMondai(contents.get(sitting), type);
    if (found) return { type, sitting, ...found, answers: new Map(), ms: 0, since: 0 };
    skip.add(sitting);
  }
}
const rowOf = (question, answer) => ({
  question_id: keyOf(question),
  is_correct: answer.check.is_correct,
  user_answer: question.options[answer.selected],
  correct_answer: question.options[answer.check.correct_index],
  explanation: answer.check.explanation,
});
function questionCard(question) {
  const key = keyOf(question);
  const answer = set.answers.get(key) || {};
  const { selected = -1, check, busy, error } = answer;
  const note = (text) => `<p class="exam-check-error" role="status">${esc(text)}</p>`;
  let foot = '';
  if (busy) foot = note('Đang chấm…');
  else if (error) foot = note(error);
  else if (check && !check.gradable) foot = note('Câu này chưa có đáp án để chấm nên không tính vào điểm.');
  else if (check) {
    foot = verdictHtml({
      isCorrect: check.is_correct, correctIndex: check.correct_index, options: question.options,
      extra: renderAnswerExplanation({
        isCorrect: Boolean(check.is_correct), correctAnswer: question.options[check.correct_index],
        chosenAnswer: question.options[selected], explanation: check.explanation || '',
        questionId: examReviewKey(LEVEL, set.sitting, key), prompt: question.prompt, options: question.options,
        passage: question.passage || question.context, questionType: set.type, source: 'exam', manualAi: true,
      }) + (check.is_correct || !check.explanation ? '' : tutorLinkMarkup({ focus: focusFromExamRow(rowOf(question, answer), question, `Đề ${set.sitting} ${set.part.part} · câu ${question.number}`), origin: 'exam' })),
    });
  }
  return `
    <div class="quiz-question${check ? ' is-answered' : ''}" data-key="${esc(key)}" tabindex="-1">
      <div class="quiz-q-text" lang="ja">(${esc(question.number)}) ${renderFurigana(question.prompt)}</div>
      <div class="quiz-options">${optionButtons({ key, options: question.options, selected, correct: check?.correct_index, shown: Boolean(check?.gradable), disabled: Boolean(check || busy) })}</div>
      ${!check && !busy && set.type.category !== 'reading' && set.type.key !== 'text-grammar' ? guessToggleMarkup(Boolean(answer.guessed), `data-drill-guess="${esc(key)}"`) : ''}
      ${foot}
    </div>`;
}
function paintCard(question) {
  const card = [...(page?.querySelectorAll('.quiz-question') || [])].find((node) => node.dataset.key === keyOf(question));
  if (!card) return;
  const held = card.contains(document.activeElement);
  const next = document.createRange().createContextualFragment(questionCard(question)).firstElementChild;
  card.replaceWith(next);
  if (held) next.focus({ preventScroll: true });
}
function endMarkup() {
  const type = LANGUAGE_MONDAI.find((entry) => entry.key === set.type);
  const graded = [...set.answers.values()].filter((answer) => answer.check.gradable);
  const right = graded.filter((answer) => answer.check.is_correct).length;
  const progress = typeProgress(resultsNow(), set.type);
  return `<h2 class="subheading">Hết bộ · đúng ${right}/${graded.length} câu</h2>
    <p>Bạn làm trong ${secondsText(Math.max(1, Math.round(set.ms / 1000)))}. Nhịp nên giữ khi thi: khoảng ${secondsText(set.part.questions.length * PACE_SECONDS[set.type])}.</p>
    ${progress.before.total ? `<p>Dạng này: ${progressText(progress)}.</p>` : ''}
    ${step ? '' : `<div class="exam-resume-actions">
      <button type="button" class="complete-modal-btn" data-drill-next>Bộ tiếp theo</button>
      <a class="study-btn" href="${type.href}">Luyện trong sách</a>
    </div>`}`;
}
function saveSet() {
  const graded = [...set.answers.values()].filter((answer) => answer.check.gradable);
  const item = { t: Date.now(), v: [graded.filter((answer) => answer.check.is_correct).length, graded.length] };
  try {
    localStorage.setItem(EXAM_DRILL_STORAGE_KEY, JSON.stringify({ ...readExamDrills(), [`${set.type}|${set.sitting}`]: item }));
  } catch { /* storage full or blocked: the score still shows */ }
  announceStudyStateChange();
}
/* * Counts the answer once for the day: through its card when it has one, else directly. */
function record(question, answer) {
  const guessed = Boolean(answer.guessed);
  const type = LANGUAGE_MONDAI.find((entry) => entry.key === set.type);
  const correct = answer.check.is_correct;
  const now = new Date();
  // A reading question, or one of 文章の文法, cannot be recalled without its text.
  if (type.category !== 'reading' && type.key !== 'text-grammar') {
    const key = examReviewKey(LEVEL, set.sitting, keyOf(question));
    if (correct && learningState.getStoredReviews().some((review) => review.key === key)) {
      learningState.recordReview({ key, source: 'flashcard', correct, guessed, selectedAnswer: question.options[answer.selected], now });
      return;
    }
    // A guessed-correct question with no card yet still needs one, so it can be
    // filed for review; the card is built as for a wrong answer, then recorded right.
    const row = rowOf(question, answer);
    if (guessed && correct) row.is_correct = false;
    const [card] = buildExamReviewItems({ review: { detailed_review: [row] }, content: contents.get(set.sitting), level: LEVEL, sitting: set.sitting }).items;
    if (card) { learningState.recordReview({ ...card, correct, guessed, now }); return; }
  }
  activityLog.recordAnswer({ categoryId: type.category, correct });
}
async function choose(question, selected) {
  const current = set;
  const asStep = step;
  const key = keyOf(question);
  if (current.answers.get(key)?.busy || current.answers.get(key)?.check) return;
  current.answers.set(key, { selected, busy: true, guessed: current.answers.get(key)?.guessed });
  paintCard(question);
  let answer;
  try {
    const data = await invokeExamFn('exam-check', { level: LEVEL, sitting: current.sitting, section: current.section, part: current.part.part, number: question.number, selectedIndex: selected });
    if (!data?.check) throw new Error('no verdict');
    answer = { selected, check: data.check, guessed: current.answers.get(key)?.guessed };
  } catch (err) {
    answer = { selected, guessed: current.answers.get(key)?.guessed, error: Number(err?.status) === 429
      ? 'Hôm nay bạn đã chấm đủ 300 câu đề thi. Mai luyện tiếp nhé.'
      : 'Chưa chấm được câu này. Kiểm tra mạng rồi chạm lại đáp án.' };
  }
  if (set !== current) return; // signed out, or another type was opened meanwhile
  current.answers.set(key, answer);
  if (answer.check?.gradable) {
    record(question, answer);
    asStep?.onAnswer(answer.check.is_correct, { prompt: question.prompt, correctAnswer: question.options[answer.check.correct_index], lessonId: examLessonId(LEVEL, current.sitting) });
  }
  paintCard(question);
  if (!answer.check || !isDone()) return;
  pause();
  saveSet();
  const end = page?.querySelector('[data-drill-end]');
  if (end) end.innerHTML = endMarkup();
  if (asStep === step) step?.onDone();
}
function paintSet(type) {
  if (!page) return;
  page.querySelector('[data-drill-about]').innerHTML = `Đề ${esc(set.sitting)} · ${set.part.questions.length} câu · nên làm trong ${secondsText(set.part.questions.length * PACE_SECONDS[type.key])}. Chọn đáp án là chấm ngay.`;
  page.querySelector('[data-drill-body]').innerHTML = `
    ${set.part.instructionJa ? `<p class="exam-part-instruction" lang="ja">${renderFurigana(set.part.instructionJa)}</p>` : ''}
    ${partBodyHtml(set.part, type.key, questionCard)}
    <section class="exam-drill__end" data-drill-end role="status"></section>`;
  if (step) page.querySelector('.quiz-question').focus({ preventScroll: true });
  resume();
}
/* * The page of one question type. */
function renderSet(root, type) {
  root.innerHTML = `
    <section class="exam-page exam-drill">
      <header class="exam-picker-head">
        <a class="learn-link" href="#/exam/drill"><span aria-hidden="true">←</span> Các dạng</a>
        <p class="eyebrow"><span lang="ja">問題${LANGUAGE_MONDAI.indexOf(type) + 1} · ${esc(type.ja)}</span></p>
        <h1 class="section-heading" data-route-heading>${esc(type.label)}</h1>
        <p class="exam-picker-sub" data-drill-about role="status">Đang tải câu hỏi…</p>
      </header>
      <div data-drill-body></div>
    </section>`;
  return openSet(root.querySelector('.exam-drill'), type);
}
/* * Runs a set of `type` in `host` (its [data-drill-about] and [data-drill-body]): the one left open, else the next. Returns the cleanup. */
function openSet(host, type, asStep = null) {
  page = host;
  step = asStep;
  host.addEventListener('click', (event) => {
    if (event.target.closest('[data-drill-next]')) { set = null; navigate(location.hash); return; }
    const guessBtn = event.target.closest('[data-drill-guess]');
    if (guessBtn && set) {
      const key = guessBtn.dataset.drillGuess;
      const prev = set.answers.get(key) || {};
      if (!prev.check && !prev.busy) {
        set.answers.set(key, { ...prev, guessed: !prev.guessed });
        guessBtn.setAttribute('aria-pressed', String(!prev.guessed));
      }
      return;
    }
    const button = event.target.closest('[data-action="quiz-option"]');
    const question = button && set?.part.questions.find((item) => keyOf(item) === button.dataset.key);
    if (question) choose(question, Number(button.dataset.idx));
  });
  const onVisibility = () => (document.hidden ? pause() : resume());
  document.addEventListener('visibilitychange', onVisibility);
  if (set?.type === type.key && !isDone()) paintSet(type);
  else {
    set = null;
    loadSet(type.key).then((loaded) => {
      if (page !== host) return;
      set = loaded;
      if (set) paintSet(type);
      else page.querySelector('[data-drill-about]').textContent = 'Chưa có đề nào cho dạng này.';
    }, () => {
      if (page !== host) return;
      page.querySelector('[data-drill-about]').textContent = 'Chưa tải được câu hỏi. Kiểm tra mạng rồi thử lại.';
      page.querySelector('[data-drill-body]').innerHTML = '<button type="button" class="study-btn" data-drill-next>Thử lại</button>';
    });
  }
  return () => {
    pause();
    document.removeEventListener('visibilitychange', onVisibility);
    page = null;
    step = null;
  };
}
/* * The "Đề thật" step of the daily session: one set, with no way on from it. `since` is when the session began. */
export function mountExamStep(host, { type: key }, { onAnswer, onDone, since }) {
  const done = Object.entries(readExamDrills()).find(([id, item]) => id.startsWith(`${key}|`) && item.t >= Date.parse(since));
  if (done) {
    host.innerHTML = `<p role="status">Bạn đã làm xong bước này: đúng ${done[1].v.join('/')} câu. Sang bước tiếp nhé.</p>`;
    onDone();
    return { destroy() {} };
  }
  host.innerHTML = '<p class="exam-picker-sub" data-drill-about role="status">Đang tải câu hỏi…</p><div data-drill-body></div>';
  return { destroy: openSet(host, LANGUAGE_MONDAI.find((entry) => entry.key === key), { onAnswer, onDone }) };
}
/* * Where the latest answers stand from 0 to 100 %, and where the ones before stood. The card says both in words. */
function progressTrack({ recent, before }) {
  const x = ({ right, total }) => `${Math.round((right / total) * 100)}%`;
  return `<svg class="type-track" aria-hidden="true" focusable="false">
      <line x1="0" x2="100%" y1="50%" y2="50%" />
      ${before.total ? `<line class="type-track__move" x1="${x(before)}" x2="${x(recent)}" y1="50%" y2="50%" /><circle class="type-track__before" cx="${x(before)}" cy="50%" r="4" />` : ''}
      <circle cx="${x(recent)}" cy="50%" r="5" />
    </svg>`;
}
function paintHub(root) {
  const results = resultsNow();
  const next = nextType(results, LANGUAGE_MONDAI);
  const latest = typeProgress(results, next.key);
  const heard = results.some(({ type }) => type.startsWith('listening-'));
  const card = (type, number, href) => {
    const progress = typeProgress(results, type.key);
    return `<li><a class="exam-weak__link" href="${href}">
        <span class="exam-weak__type">${esc(type.label)}<br><span lang="ja">問題${number} · ${esc(type.ja)}</span></span>
        <span class="exam-weak__score">${progressText(progress) || 'Chưa làm'}</span>
        <span class="exam-weak__go" aria-hidden="true">→</span>
        ${progress.recent.total ? progressTrack(progress) : ''}
      </a></li>`;
  };
  root.innerHTML = `
    <section class="exam-page exam-drill">
      <header class="exam-picker-head">
        <a class="learn-link" href="#/exam"><span aria-hidden="true">←</span> Thi thử</a>
        <h1 class="section-heading" data-route-heading tabindex="-1">Luyện theo dạng</h1>
        <p class="exam-picker-sub">Làm riêng từng <span lang="ja">問題</span> của đề thật, chọn đáp án là chấm ngay. Câu lấy từ đề cũ trước, để dành đề mới cho thi thử.</p>
      </header>
      <a class="complete-modal-btn" href="#/exam/drill/${next.key}">${results.length ? 'Luyện tiếp' : 'Bắt đầu'}: ${esc(next.label)}</a>
      <p class="readiness-evidence">${latest.recent.total ? `Dạng nên luyện nhất lúc này. ${progressText(latest)}.` : 'Bạn chưa làm dạng này.'}</p>
      ${results.length ? `<p class="type-legend">Trên vạch 0–100%: <span class="type-legend__recent">câu mới nhất</span>, <span class="type-legend__before">câu trước đó</span>. Mỗi bên khoảng 10 câu, tính cả thi thử.</p>` : ''}
      ${[...GROUPS, ...(heard ? [LISTENING_GROUP] : [])].map((group) => `
        <h2 class="subheading"><span lang="ja">${group.ja}</span> · ${group.label}</h2>
        <ul class="exam-weak__list">${group.types.map((type, index) => (group === LISTENING_GROUP
          ? card(type, index + 1, type.href) : card(type, LANGUAGE_MONDAI.indexOf(type) + 1, `#/exam/drill/${type.key}`))).join('')}</ul>`).join('')}
    </section>`;
}
/* * The list, drawn again in place when the account's exams and sets arrive after it. Returns the cleanup. */
function renderHub(root) {
  const repaint = () => {
    const active = root.contains(document.activeElement) ? document.activeElement : null;
    paintHub(root);
    if (active) root.querySelector(active.matches('a') ? `a[class="${active.className}"][href="${active.getAttribute('href')}"]` : '[data-route-heading]')?.focus({ preventScroll: true });
  };
  paintHub(root);
  const events = [PROGRESS_PULLED_EVENT, STUDY_STATE_APPLIED_EVENT];
  events.forEach((type) => window.addEventListener(type, repaint));
  return () => events.forEach((type) => window.removeEventListener(type, repaint));
}
/* * The #/exam/drill route; `typeKey` is one of LANGUAGE_MONDAI, anything else shows the list. */
export function renderExamDrill(root, typeKey = '') {
  const type = LANGUAGE_MONDAI.find((entry) => entry.key === typeKey);
  return type ? renderSet(root, type) : renderHub(root);
}
