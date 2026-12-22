// Screens for the guided session (#/session) and the placement check (#/placement),
// plus the bar a lesson shows while it is a step of today's session.
import { getBookContent, getLessons, getProgressMap, getSettings, setSettings, findLesson, setTutorContext, clearTutorHistory } from './store.js';
import { learningState } from './learning-state.js';
import { ensureLessonContent } from './book-content.js?v=83';
import { renderFurigana } from './furigana.js';
import { navigate } from './router.js';
import { addResult, buildStudySession, dueLeftToday, dueTomorrow, sessionStore, withOptionalSteps } from './study-session.js';
import { PLACEMENT_CATEGORIES, PLACEMENT_WEEKS, pickPlacementQuestions, placementStartWeeks } from './placement.js';
import { examHistoryStore } from './exam-history.js';
import { summarizeMastery } from './learning-engine.js';
import { examLessonTitle, isExamLessonId } from './exam-review-items.js';
import { bookQuestion } from './book-layout.js';
import { QUIZ_ACTIONS, handleQuizAction, renderAudioTrack, renderQuizItem, reviewEntry } from './quiz-items.js';
import { hydrateLessonAudio } from './lesson-audio.js';
import { activityLog } from './activity-log.js';
import { addDictationStep, dictationStore } from './dictation.js';
import { renderAnswerExplanation } from './answer-explanation.js';
import { explainedRecord } from './explanation-derive.js';
import { escapeHtml } from './html.js';

export const CATEGORY_NAME = { kanji: 'Hán tự', vocabulary: 'Từ vựng', grammar: 'Ngữ pháp', reading: 'Đọc hiểu', listening: 'Nghe hiểu' };
const LESSON_GUIDE = {
  new: 'Đọc phần Nội dung, làm Luyện tập (chấm theo đáp án in trong sách), rồi ôn Thẻ nhớ của bài.',
  context: 'Làm lại câu đến hạn trong phần Luyện tập của bài gốc để có đủ ngữ cảnh, âm thanh và lựa chọn.',
};

const plain = (text) => String(text ?? '').replace(/\{([^|}]+)\|[^}]+\}/g, '$1');
/** A reading practice prompt carries its whole conversation; lists show its first line. */
const firstLine = (text) => String(text ?? '').split('\n')[0];
const NEXT_BUTTON = '<button type="button" class="complete-modal-btn review-next" data-session-next>Tiếp tục</button>';

/** True when the learner has no graded answer and no finished lesson yet. */
export function hasNoEvidence() {
  return !examHistoryStore.get().length && summarizeMastery(learningState.getReviews()).assessed === 0 && !Object.values(getProgressMap()).some(Boolean);
}

function todaysPlan() {
  const settings = getSettings();
  // v53: a 3-minute "Nghe chép" step once a listening lesson is done (js/dictation.js).
  // v54: a 3-minute "Hán tự" step when kanji words are due (js/kanji-drills.js).
  // v55: a 3-minute "Ngữ pháp" step when grammar patterns are due (js/grammar-drills.js).
  // v56: a 3-minute "Từ vựng" step when vocabulary words are due (js/vocab-drills.js); the four
  // are chosen together by need, a few a day (js/study-session.js withOptionalSteps).
  const reviews = learningState.getReviews();
  const plan = buildStudySession({
    lessons: getLessons(),
    progress: getProgressMap(),
    reviews,
    minutes: settings.studyMinutes,
    focus: settings.studyFocus,
    examHistory: examHistoryStore.get(),
    startWeeks: settings.startWeeks,
    scheduler: settings.scheduler,
    lessonsToday: activityLog.today().l.length,
  });
  const dictation = addDictationStep(plan, { lessons: getLessons(), progress: getProgressMap(), records: dictationStore.read() })
    .steps.find((step) => step.kind === 'dictation') || null;
  return withOptionalSteps(plan, { reviews, scheduler: settings.scheduler, dictation });
}

/** What the daily limits held back today, said calmly; '' when nothing was. */
export function loadNoteText(load) {
  if (!load?.deferred) return '';
  if (load.spread) return `Phần ôn còn tồn được chia đều: hôm nay khoảng ${load.perDay} mục tồn, phần còn lại (${load.deferred} mục) để các ngày sau. Đổi cách chia trong Cài đặt.`;
  return `${load.deferred} mục đến hạn vượt giới hạn ôn mỗi ngày nên được để sang ngày mai. Đổi giới hạn trong Cài đặt.`;
}

const OPTIONAL_NAME = { vocab: 'Từ vựng', kanji: 'Hán tự', grammar: 'Ngữ pháp', dictation: 'Nghe chép' };

/** v56: the optional steps left for another day so the session keeps its length; '' when none. */
export function heldNoteText(optional) {
  const held = (optional?.held || []).map((kind) => OPTIONAL_NAME[kind]).filter(Boolean);
  const lessons = optional?.room?.lessons?.length || 0;
  if (!held.length && !lessons) return '';
  const due = (optional.held || []).some((kind) => kind !== 'dictation');
  const parts = [];
  if (held.length) parts.push(`Để phiên học không quá dài, hôm nay để dành bước ${held.join(', ')} cho ngày khác.${due ? ' Mục đến hạn của bước đó vẫn nằm trong lịch ôn, không mất đi.' : ''}`);
  // v57: room made for today's optional step in a short session.
  if (lessons) parts.push(`${lessons === 1 ? 'Bài mới cuối' : `${lessons} bài mới cuối`} để sang ngày mai cho vừa thời gian.`);
  return parts.join(' ');
}

/** v57: a step's eyebrow names it once: "Từ vựng · khoảng 3 phút", not "Từ vựng · Từ vựng · …". */
export function stepEyebrow(category, step) {
  return [category && category !== step.title ? category : '', step.title, `khoảng ${step.minutes} phút`].filter(Boolean).join(' · ');
}

/** The drill steps of a session: their category and heading, and where the drill mounts. */
const DRILL_STEPS = {
  kanji: { category: 'Hán tự', heading: 'Từ Hán tự đến hạn', host: 'kanji-session' },
  grammar: { category: 'Ngữ pháp', heading: 'Mẫu ngữ pháp đến hạn', host: 'grammar-session' },
  vocab: { category: 'Từ vựng', heading: 'Từ vựng đến hạn', host: 'vocab-session' },
};

/**
 * A drill step (Hán tự, Ngữ pháp, Từ vựng). v57: while it is under way its way out is a quiet
 * "Bỏ qua bước này" (a phone walk saw a red "Xong, sang bước tiếp" under every question,
 * one tap from skipping the step); stepDone makes it the next step once every item is answered.
 */
export function drillStepMarkup(step) {
  const drill = DRILL_STEPS[step.kind];
  return `<p class="eyebrow">${escapeHtml(stepEyebrow(drill.category, step))}</p>
        <h1 class="section-heading" data-route-heading>${drill.heading}</h1><div class="${drill.host}" data-${drill.host}></div>
        <div class="review-result__actions"><button type="button" class="study-btn" data-session-skip>Bỏ qua bước này</button></div>`;
}

function stepDone(root) {
  const quiet = root.querySelector('[data-session-skip]');
  if (!quiet) return;
  // A new button, not the quiet one restyled: no colour transition half-way (contrast).
  const button = quiet.cloneNode(false);
  button.className = 'complete-modal-btn';
  button.textContent = 'Xong, sang bước tiếp';
  quiet.replaceWith(button);
  button.focus({ preventScroll: true });
}

/** v57: a word's answer for the summary — its reading only when it is not the word itself (チラシ). */
export function mistakeAnswer(word) {
  return [word.reading && word.reading !== word.jp ? word.reading : '', word.meaning].filter(Boolean).join(' · ') || word.reading || '';
}

function lessonName(lessonId) {
  const found = findLesson(lessonId);
  return found ? { title: found.lesson.title || lessonId, category: found.category?.id || '' } : { title: lessonId, category: '' };
}

function stepSummary(step) {
  if (step.kind === 'questions') return `${step.items.length} câu`;
  if (step.kind === 'cards') return `${step.items.length} thẻ`;
  if (step.kind === 'dictation') return 'Nghe hiểu · chép lại 3 câu';
  if (step.kind === 'kanji') return `${step.keys?.length || 0} từ · đọc và chọn đúng chữ`;
  if (step.kind === 'grammar') return `${step.keys?.length || 0} mẫu · điền chỗ trống, sắp xếp câu`;
  if (step.kind === 'vocab') return `${step.keys?.length || 0} từ · nghe, gõ và điền vào câu`;
  if (step.kind === 'lesson') {
    const { title, category } = lessonName(step.lessonId);
    return `${CATEGORY_NAME[category] || ''} · <span lang="ja">${renderFurigana(title)}</span>`;
  }
  return 'Kết quả và lịch ôn tiếp theo';
}

const stepList = (steps, current = -1) => `
  <ol class="session-steps">
    ${steps.map((step, index) => `
      <li class="${index < current ? 'is-done' : index === current ? 'is-current' : ''}">
        <span class="session-step-num">${String(index + 1).padStart(2, '0')}</span>
        <span class="session-step-body"><strong>${escapeHtml(step.title)}</strong><small>${stepSummary(step)}</small></span>
        <span class="session-step-min">${step.minutes} phút</span>
      </li>`).join('')}
  </ol>`;

/** The answer buttons for a single-choice question; `selected` is -1 until answered. */
function choiceMarkup(item, selected) {
  const answered = selected >= 0;
  return item.options.map((option, index) => {
    const state = answered && index === item.correctIndex ? ' is-correct' : answered && index === selected ? ' is-incorrect' : '';
    return `<button type="button" class="quiz-option${state}" data-session-option="${index}"${answered ? ' disabled' : ''} lang="ja">${renderFurigana(option)}</button>`;
  }).join('');
}

function questionMarkup(rawItem, selected, { label, position }) {
  const answered = selected >= 0;
  const item = answered && selected !== rawItem.correctIndex ? explainedRecord(rawItem) : rawItem;
  const isExam = isExamLessonId(item.lessonId);
  const verdict = selected === item.correctIndex ? 'Chính xác — lịch ôn được giãn ra.' : `Chưa đúng. Đáp án${isExam ? '' : ' in trong sách'}: ${escapeHtml(plain(item.correctAnswer))}`;
  return `
    <p class="eyebrow">${escapeHtml(CATEGORY_NAME[item.categoryId] || item.categoryId)} · ${escapeHtml(isExam ? examLessonTitle(item.lessonId) : label)} · ${position}</p>
    <article class="review-question quiz-question${answered ? ' is-answered' : ''}">
      <div class="quiz-q-text" lang="ja">${renderFurigana(item.prompt)}</div>
      <div class="quiz-options">${choiceMarkup(item, selected)}</div>
      ${answered ? `<div class="quiz-explain" role="status"><p class="quiz-verdict">${verdict}</p>${renderAnswerExplanation({ isCorrect: selected === item.correctIndex, correctAnswer: item.correctAnswer, chosenAnswer: item.options?.[selected], explanation: item.explanation, evidence: item.evidence, knowledge: item.knowledge, questionId: item.reviewKey })}</div>` : ''}
    </article>
    ${answered ? '<button type="button" class="complete-modal-btn review-next" data-session-next>Tiếp tục</button>' : '<p class="review-hint">Chọn một đáp án.<span class="key-hint"> Phím 1–9 để chọn, Enter để tiếp tục.</span></p>'}`;
}

/**
 * An ordering, choose-all or written question asked in its printed form, from the lesson's
 * own content. `selected` is 1 or 0 once graded, 2 when answered without a printed key to grade
 * against; `loadFailed` when the lesson would not load.
 */
function formMarkup(rawItem, selected, { label, position, loadFailed }) {
  const item = selected === 0 ? explainedRecord(rawItem) : rawItem;
  const eyebrow = `<p class="eyebrow">${escapeHtml(CATEGORY_NAME[item.categoryId] || item.categoryId)} · ${escapeHtml(label)} · ${position}</p>`;
  const skip = '<button type="button" class="study-btn" data-session-skip>Bỏ qua câu này</button>';
  if (selected >= 0) {
    // After a reload the graded question is gone; what was recorded stays.
    return `${eyebrow}
      <article class="review-question quiz-question is-answered">
        <div class="quiz-q-text" lang="ja">${renderFurigana(firstLine(item.prompt))}</div>
        <div class="quiz-explain" role="status"><p class="quiz-verdict">${['Chưa đúng', 'Chính xác', 'Đã xem đáp án'][selected] || 'Đã trả lời'} — đáp án in trong sách: <span lang="ja">${escapeHtml(plain(item.correctAnswer))}</span></p>${renderAnswerExplanation({ isCorrect: selected === 0 ? false : selected === 1 ? true : null, questionId: item.reviewKey, correctAnswer: item.correctAnswer, explanation: item.explanation, evidence: item.evidence, knowledge: item.knowledge })}</div>
      </article>${NEXT_BUTTON}`;
  }
  if (loadFailed) {
    return `${eyebrow}<p role="alert">Không tải được bài gốc của câu này. Kiểm tra mạng rồi thử lại.</p>
      <div class="review-result__actions"><button type="button" class="complete-modal-btn" data-session-retry>Thử lại</button>${skip}</div>`;
  }
  const content = getBookContent(item.lessonId);
  if (!content) return `${eyebrow}<p class="review-hint" role="status">Đang tải câu hỏi từ bài gốc…</p>`;
  const found = bookQuestion(item.lessonId, content, Number(/:q(\d+)$/.exec(item.reviewKey)?.[1]));
  if (!found) return `${eyebrow}<p>Câu này không còn trong bài gốc.</p><div class="review-result__actions">${skip}</div>`;
  return `${eyebrow}
    <article class="review-question">
      ${item.categoryId === 'listening' ? renderAudioTrack(found.track) : ''}
      ${renderQuizItem(found.question, { reviewKey: item.reviewKey, categoryId: item.categoryId })}
    </article>
    <p class="review-hint">Làm như trong bài gốc; kết quả cập nhật lịch ôn.</p>`;
}

function cardMarkup(item, revealed, position) {
  return `
    <p class="eyebrow">${escapeHtml(CATEGORY_NAME[item.categoryId] || item.categoryId)} · thẻ ghi nhớ · ${position}</p>
    <article class="session-card">
      <p class="recall-prompt" lang="ja">${renderFurigana(item.prompt)}</p>
      ${revealed ? `<div class="recall-answer">${renderFurigana(item.correctAnswer)}</div>` : ''}
    </article>
    <div class="recall-actions">
      ${revealed
        ? '<button type="button" class="study-btn" data-session-card="wrong">Chưa nhớ</button><button type="button" class="complete-modal-btn" data-session-card="right">Đã nhớ</button><button type="button" class="study-btn recall-easy" data-session-card="easy" aria-label="Dễ — nhớ ngay, ôn thưa hơn">Dễ</button>'
        : '<button type="button" class="complete-modal-btn" data-session-reveal>Hiện đáp án</button>'}
    </div>`;
}

function summaryMarkup(session) {
  const { results } = session;
  const lessons = results.lessons.map((lessonId) => `<li lang="ja">${renderFurigana(lessonName(lessonId).title)}</li>`).join('');
  const mistakes = results.mistakes.slice(-6).map((item) => `<li><span lang="ja">${renderFurigana(firstLine(item.prompt))}</span> → <strong lang="ja">${escapeHtml(plain(item.correctAnswer))}</strong></li>`).join('');
  const tomorrow = dueTomorrow(learningState.getReviews());
  const left = dueLeftToday(learningState.getReviews(), { scheduler: getSettings()?.scheduler });
  return `
    <p class="eyebrow">今日のまとめ · Tổng kết</p>
    <h1 class="section-heading" data-route-heading>Phiên học hoàn thành</h1>
    <div class="session-summary-grid">
      <div><strong>${results.answered ? `${results.correct}/${results.answered}` : '—'}</strong><span>Câu ôn trả lời đúng</span></div>
      <div><strong>${results.cards ? `${results.remembered}/${results.cards}` : '—'}</strong><span>Thẻ nhớ được</span></div>
      <div><strong>${results.lessons.length}</strong><span>Bài đã học</span></div>
      <div><strong>${tomorrow}</strong><span>Mục đến hạn ngày mai</span></div>
    </div>
    ${left ? `<p class="session-load-note" data-session-left>Hôm nay còn ${left} mục đến hạn chưa ôn. Muốn ôn thêm thì bấm “Ôn 3 phút” ở trang chính; không thì chúng chờ bạn ở phiên sau.</p>` : ''}
    ${lessons ? `<section class="session-summary-list"><h2 class="subheading">Kiến thức mới</h2><ul>${lessons}</ul></section>` : ''}
    ${mistakes ? `<section class="session-summary-list"><h2 class="subheading">Lỗi sai cần nhớ</h2><ul>${mistakes}</ul><p class="readiness-evidence">Các câu này đã được đặt lại để ôn sớm và ghi vào Sổ lỗi sai.</p></section>` : ''}
    <div class="review-result__actions">
      <button type="button" class="complete-modal-btn" data-session-finish>Kết thúc phiên học</button>
      ${mistakes ? '<button type="button" class="study-btn" data-session-tutor>Hỏi gia sư về lỗi sai</button><a class="study-btn session-notebook-link" href="#/mistakes">Mở sổ lỗi sai</a>' : ''}
    </div>`;
}

function overviewMarkup(plan, finishedToday) {
  const onlySummary = plan.steps.length === 1;
  return `
    <p class="eyebrow">今日の学習 · Phiên học hôm nay</p>
    <h1 class="section-heading" data-route-heading>${finishedToday ? 'Bạn đã xong phiên học hôm nay' : 'Học theo kế hoạch'}</h1>
    <p>${onlySummary ? 'Không còn mục đến hạn và đã hết bài mới trong kế hoạch.' : `Khoảng ${plan.minutes} phút, hệ thống dẫn bạn qua từng bước — không cần tự mở từng bài.`}</p>
    ${onlySummary ? '' : stepList(plan.steps)}
    ${loadNoteText(plan.load) ? `<p class="session-load-note" data-session-load>${escapeHtml(loadNoteText(plan.load))}</p>` : ''}
    ${heldNoteText(plan.optional) ? `<p class="session-load-note" data-session-held>${escapeHtml(heldNoteText(plan.optional))}</p>` : ''}
    <div class="review-result__actions">
      ${onlySummary ? '' : `<button type="button" class="complete-modal-btn" data-session-start>${finishedToday ? 'Học thêm một phiên' : 'Bắt đầu phiên học'}</button>`}
      ${hasNoEvidence() ? '<button type="button" class="study-btn" data-session-placement>Kiểm tra đầu vào (12 câu)</button>' : ''}
      <button type="button" class="tts-btn back-btn" data-session-home>Về trang chính</button>
    </div>`;
}

export function renderStudySession(root) {
  // Restored after a reload, so an answered question cannot be answered and counted twice.
  let selected = sessionStore.active()?.selected ?? -1;
  let revealed = false;
  let disposed = false;
  let failedKey = '';
  let dictation = null;
  let kanjiStep = null;
  let grammarStep = null;
  let vocabStep = null;

  /** Loads the lesson a practice-form question lives in, then repaints if it is still on screen. */
  const loadForm = (item) => {
    void ensureLessonContent(item.lessonId).then((status) => {
      const session = sessionStore.active();
      const current = session?.steps[session.stepIndex]?.items?.[session.itemIndex];
      if (disposed || current?.reviewKey !== item.reviewKey) return;
      if (status !== 'loaded' || !getBookContent(item.lessonId)) failedKey = item.reviewKey;
      paint();
    });
  };

  /** Answered in #/review or another tab since this session began: not asked again. */
  const answeredElsewhere = (item, session) => Boolean(item?.reviewKey) && selected < 0
    && Date.parse(learningState.getStoredReviews().find((review) => review.key === item.reviewKey)?.lastReviewedAt) >= Date.parse(session.startedAt);
  const positionOf = (session) => (session ? `${session.stepIndex}:${session.itemIndex}` : '');

  const paint = () => {
    const session = sessionStore.active();
    if (!session) {
      const last = sessionStore.last();
      const plan = todaysPlan();
      root.innerHTML = `<section class="review-session study-session">${overviewMarkup(plan, Boolean(last?.finishedAt) && last.day === plan.day)}</section>`;
      return;
    }
    const step = session.steps[session.stepIndex];
    const head = `
      <header class="review-session__head">
        <button type="button" class="tts-btn back-btn" data-session-home>← Trang chính</button>
        <span>Bước ${session.stepIndex + 1}/${session.steps.length} · ${escapeHtml(step.title)}</span>
      </header>
      <progress class="review-session__progress" max="${session.steps.length}" value="${session.stepIndex}" aria-label="Tiến độ phiên học"></progress>`;
    let body = '';
    const item = step.items?.[session.itemIndex];
    if (answeredElsewhere(item, session)) {
      advance(session);
      return;
    }
    if (step.kind === 'questions' && item.isForm) {
      body = formMarkup(item, selected, { label: step.title, position: `${session.itemIndex + 1}/${step.items.length}`, loadFailed: failedKey === item.reviewKey });
      if (selected < 0 && failedKey !== item.reviewKey && !getBookContent(item.lessonId)) loadForm(item);
    } else if (step.kind === 'questions') {
      body = questionMarkup(item, selected, { label: step.title, position: `${session.itemIndex + 1}/${step.items.length}` });
    } else if (step.kind === 'cards') {
      body = cardMarkup(step.items[session.itemIndex], revealed, `${session.itemIndex + 1}/${step.items.length}`);
    } else if (step.kind === 'lesson') {
      const { title, category } = lessonName(step.lessonId);
      body = `
        <p class="eyebrow">${escapeHtml(stepEyebrow(CATEGORY_NAME[category] || '', step))}</p>
        <h1 class="section-heading" data-route-heading lang="ja">${renderFurigana(title)}</h1>
        <p>${escapeHtml(LESSON_GUIDE[step.phase] || '')}</p>
        <div class="review-result__actions">
          <button type="button" class="complete-modal-btn" data-session-open="${escapeHtml(step.lessonId)}">Mở bài học</button>
          <button type="button" class="study-btn" data-session-skip>Bỏ qua bước này</button>
        </div>`;
    } else if (step.kind === 'dictation') {
      body = `<p class="eyebrow">${escapeHtml(stepEyebrow('Nghe hiểu', step))}</p>
        <h1 class="section-heading" data-route-heading>Nghe chép</h1><div data-lp-session></div>
        <div class="review-result__actions"><button type="button" class="complete-modal-btn" data-session-skip>Xong, sang bước tiếp</button></div>`;
    } else if (DRILL_STEPS[step.kind]) {
      body = drillStepMarkup(step);
    } else {
      body = summaryMarkup(session);
    }
    root.innerHTML = `<section class="review-session study-session" data-pos="${positionOf(session)}">${head}${body}${step.kind === 'summary' ? '' : stepList(session.steps, session.stepIndex)}</section>`;
    hydrateLessonAudio(root);
    dictation?.destroy();
    dictation = null;
    kanjiStep?.destroy();
    kanjiStep = null;
    grammarStep?.destroy();
    grammarStep = null;
    vocabStep?.destroy();
    vocabStep = null;
    const vocabHost = root.querySelector('[data-vocab-session]');
    if (vocabHost) {
      void import('./vocab-drills.js').then((module) => {
        if (disposed || !vocabHost.isConnected) return;
        vocabStep = module.mountVocabStep(vocabHost, step, {
          // Words answered earlier in this session (before a reload) are not asked again.
          since: session.startedAt,
          onAnswer: (correct, item) => {
            const current = sessionStore.active();
            if (current) sessionStore.update({ results: addResult(current.results, { kind: 'question', correct, prompt: item.word.jp, correctAnswer: mistakeAnswer(item.word), lessonId: item.word.lessonId }) });
          },
          onDone: () => stepDone(root),
        });
      });
    }
    const grammarHost = root.querySelector('[data-grammar-session]');
    if (grammarHost) {
      void import('./grammar-drills.js').then((module) => {
        if (disposed || !grammarHost.isConnected) return;
        grammarStep = module.mountGrammarStep(grammarHost, step, {
          // Patterns answered earlier in this session (before a reload) are not asked again.
          since: session.startedAt,
          onAnswer: (correct, item) => {
            const current = sessionStore.active();
            if (current) sessionStore.update({ results: addResult(current.results, { kind: 'question', correct, prompt: item.pattern.recall?.prompt || item.pattern.label, correctAnswer: item.pattern.meaningVi || item.pattern.meaningEn, lessonId: item.pattern.lessonId }) });
          },
          onDone: () => stepDone(root),
        });
      });
    }
    const kanjiHost = root.querySelector('[data-kanji-session]');
    if (kanjiHost) {
      void import('./kanji-drills.js').then((module) => {
        if (disposed || !kanjiHost.isConnected) return;
        kanjiStep = module.mountKanjiStep(kanjiHost, step, {
          // Words answered earlier in this session (before a reload) are not asked again.
          since: session.startedAt,
          onAnswer: (correct, item) => {
            const current = sessionStore.active();
            if (current) sessionStore.update({ results: addResult(current.results, { kind: 'question', correct, prompt: item.word.jp, correctAnswer: item.word.reading, lessonId: item.word.lessonId }) });
          },
          onDone: () => stepDone(root),
        });
      });
    }
    const dictationHost = root.querySelector('[data-lp-session]');
    if (dictationHost) {
      void import('./listening-practice.js').then((module) => {
        if (!disposed && dictationHost.isConnected) dictation = module.mountDictationStep(dictationHost, step, { day: session.day });
      });
    }
    root.querySelector('[data-session-option]:not(:disabled), .review-question [data-action]:not(:disabled), [data-session-next], [data-session-reveal], [data-session-card="right"], [data-session-open], [data-session-retry]')?.focus({ preventScroll: true });
  };

  /** One click on a practice-form question; records it the way the lesson page does once graded. */
  const answerForm = (session, item, button) => {
    const result = handleQuizAction(button.dataset.action, button);
    if (!result || selected >= 0) return;
    const entry = reviewEntry(result);
    const isGraded = result.isCorrect !== null && result.container.dataset.answerSource === 'book';
    if (isGraded) {
      // 'mini-test' keeps the record's own source, so a re-answer stays retention evidence.
      learningState.recordReview({ ...entry, key: item.reviewKey, lessonId: item.lessonId, categoryId: item.categoryId, source: 'mini-test', now: new Date() });
    }
    selected = isGraded ? Number(result.isCorrect) : 2;
    sessionStore.update({
      selected,
      ...(isGraded ? { results: addResult(session.results, { kind: 'question', correct: result.isCorrect, prompt: entry.prompt, correctAnswer: entry.correctAnswer, lessonId: item.lessonId }) } : {}),
    });
    root.querySelector('.review-hint')?.replaceWith(document.createRange().createContextualFragment(NEXT_BUTTON));
    root.querySelector('[data-session-next]')?.focus({ preventScroll: true });
  };

  const advance = (session, patch = {}) => {
    const step = session.steps[session.stepIndex];
    const nextItem = session.itemIndex + 1;
    const moreItems = Array.isArray(step.items) && nextItem < step.items.length;
    sessionStore.update({ ...patch, stepIndex: moreItems ? session.stepIndex : session.stepIndex + 1, itemIndex: moreItems ? nextItem : 0, selected: -1 });
    selected = -1;
    revealed = false;
    paint();
  };

  // #app is shared by every route: the handler must leave with this page, or a
  // click on the next route would still run session logic (see cleanup below).
  const onClick = (event) => {
    const target = event.target;
    const session = sessionStore.active();
    if (target.closest('[data-session-home]')) return navigate('#/');
    if (target.closest('[data-session-placement]')) return navigate('#/placement');
    if (target.closest('[data-session-start]')) {
      sessionStore.start(todaysPlan());
      selected = -1;
      revealed = false;
      return paint();
    }
    // Another tab took the session on, or its day ended: show where it is now, grade nothing.
    if ((root.firstElementChild?.dataset.pos || '') !== positionOf(session)) {
      if (!target.closest('button')) return undefined;
      selected = session?.selected ?? -1;
      revealed = false;
      return paint();
    }
    if (!session) return undefined;
    const step = session.steps[session.stepIndex];
    const quizButton = target.closest('.review-question [data-action]');
    if (quizButton && QUIZ_ACTIONS.has(quizButton.dataset.action) && step.kind === 'questions') {
      return answerForm(session, step.items[session.itemIndex], quizButton);
    }
    if (target.closest('[data-session-retry]')) {
      failedKey = '';
      return paint();
    }
    const option = target.closest('[data-session-option]');
    if (option && step.kind === 'questions' && selected < 0) {
      const item = step.items[session.itemIndex];
      selected = Number(option.dataset.sessionOption);
      const correct = selected === item.correctIndex;
      // 'mini-test' keeps the record's own source, so a re-answer stays retention evidence.
      learningState.recordReview({
        key: item.reviewKey, lessonId: item.lessonId, categoryId: item.categoryId, prompt: item.prompt,
        options: item.options, correctIndex: item.correctIndex, correctAnswer: item.correctAnswer, explanation: item.explanation, evidence: item.evidence, knowledge: item.knowledge,
        selectedAnswer: item.options[selected] || '', correct, source: 'mini-test', now: new Date(),
      });
      sessionStore.update({ selected, results: addResult(session.results, { kind: 'question', correct, prompt: item.prompt, correctAnswer: item.correctAnswer, lessonId: item.lessonId }) });
      return paint();
    }
    if (target.closest('[data-session-next]')) return advance(session);
    if (target.closest('[data-session-reveal]')) {
      revealed = true;
      return paint();
    }
    const card = target.closest('[data-session-card]');
    if (card && step.kind === 'cards' && revealed) {
      const item = step.items[session.itemIndex];
      const easy = card.dataset.sessionCard === 'easy';
      const correct = easy || card.dataset.sessionCard === 'right';
      learningState.recordReview({ key: item.reviewKey, lessonId: item.lessonId, categoryId: item.categoryId, prompt: item.prompt, correctAnswer: item.correctAnswer, correct, grade: easy ? 'easy' : undefined, source: 'flashcard', selectedAnswer: easy ? 'Dễ' : correct ? 'Đã nhớ' : 'Chưa nhớ' });
      return advance(session, { results: addResult(session.results, { kind: 'card', correct }) });
    }
    const open = target.closest('[data-session-open]');
    if (open) return navigate(`#/lesson/${encodeURIComponent(open.dataset.sessionOpen)}`);
    if (target.closest('[data-session-skip]')) return advance(session);
    if (target.closest('[data-session-finish]')) {
      sessionStore.finish();
      return navigate('#/');
    }
    if (target.closest('[data-session-tutor]')) {
      clearTutorHistory();
      setTutorContext({
        category: 'Phiên học hôm nay',
        title: 'Lỗi sai trong phiên học',
        content: session.results.mistakes.map((item) => `- ${plain(item.prompt)} → đáp án in trong sách: ${plain(item.correctAnswer)}`).join('\n'),
        // v58: the server reads these as the learner's recent mistakes (js/tutor-context.js).
        mistakes: session.results.mistakes.slice(0, 5).map((item) => ({ key: item.reviewKey, prompt: item.prompt, correctAnswer: item.correctAnswer, categoryId: item.categoryId })),
        origin: 'session',
      });
      return navigate('#/tutor');
    }
    return undefined;
  };
  root.onclick = onClick;
  paint();
  return {
    preserveScroll: false,
    cleanup: () => {
      disposed = true;
      dictation?.destroy();
      kanjiStep?.destroy();
      grammarStep?.destroy();
      vocabStep?.destroy();
      if (root.onclick === onClick) root.onclick = null;
    },
  };
}

/**
 * The bar a lesson shows while it is the current step of today's session ('' otherwise).
 * A new lesson not marked learned yet offers to mark it on the way out ("Đã học xong"), so
 * the summary's "Bài đã học" and the curriculum agree; "Để sau" moves on without it.
 */
export function sessionLessonBar(lessonId, { done = true } = {}) {
  const session = sessionStore.active();
  const step = session?.steps[session.stepIndex];
  if (step?.kind !== 'lesson' || step.lessonId !== lessonId) return '';
  const unmarked = step.phase === 'new' && !done;
  const actions = unmarked
    ? `<span class="session-bar__actions">
        <button type="button" class="complete-modal-btn" data-action="session-finish">Đã học xong, sang bước tiếp</button>
        <button type="button" class="study-btn session-bar__later" data-action="session-later">Để sau</button>
      </span>`
    : '<button type="button" class="complete-modal-btn" data-action="session-next">Xong, sang bước tiếp</button>';
  return `
    <aside class="session-bar" aria-label="Phiên học hôm nay" data-session-bar>
      <div><span class="eyebrow">Phiên học · bước ${session.stepIndex + 1}/${session.steps.length}</span><strong>${escapeHtml(step.title)}</strong><small>${escapeHtml(LESSON_GUIDE[step.phase] || '')}</small></div>
      ${actions}
    </aside>`;
}

/**
 * Called from the lesson's session bar: the lesson step is done, back to the session.
 * `learned: false` ("Để sau") moves on without counting the lesson as learned today.
 */
export function advanceSessionFromLesson(lessonId, { learned = true } = {}) {
  const session = sessionStore.active();
  const step = session?.steps[session.stepIndex];
  if (step?.kind === 'lesson' && step.lessonId === lessonId) {
    const lessons = !learned || session.results.lessons.includes(lessonId) || step.phase !== 'new' ? session.results.lessons : [...session.results.lessons, lessonId];
    sessionStore.update({ stepIndex: session.stepIndex + 1, itemIndex: 0, results: { ...session.results, lessons } });
  }
  navigate('#/session');
}

export function renderPlacement(root) {
  let questions = [];
  let disposed = false;
  let index = 0;
  let selected = -1;
  const answers = {};

  const paint = () => {
    if (!questions.length) {
      root.innerHTML = '<section class="review-session"><p role="status">Đang chuẩn bị câu hỏi…</p></section>';
      return;
    }
    if (index >= questions.length) {
      const weeks = placementStartWeeks(questions, answers);
      const rows = Object.keys(PLACEMENT_CATEGORIES).map((categoryId) => {
        const sampled = questions.filter((question) => question.categoryId === categoryId);
        const right = sampled.filter((question) => answers[question.reviewKey]).length;
        return `<li><strong>${CATEGORY_NAME[categoryId]}</strong><span>${right}/${sampled.length} câu đúng</span><span>${weeks[categoryId] > 1 ? `Bắt đầu từ tuần ${weeks[categoryId]}` : 'Bắt đầu từ tuần 1'}</span></li>`;
      }).join('');
      root.innerHTML = `
        <section class="review-session study-session">
          <p class="eyebrow">Kết quả kiểm tra đầu vào</p>
          <h1 class="section-heading" data-route-heading>Gợi ý điểm bắt đầu</h1>
          <ul class="placement-result">${rows}</ul>
          <p class="readiness-evidence">Ước lượng thô từ 4 câu mỗi kỹ năng (ngày 1 của tuần 2, 4, 6, 8); đọc hiểu và nghe hiểu cần bài đọc hoặc audio nên chưa được kiểm tra. Áp dụng chỉ đổi điểm bắt đầu của kế hoạch — các bài bị bỏ qua không được tính là đã học.</p>
          <div class="review-result__actions">
            <button type="button" class="complete-modal-btn" data-placement-apply>Áp dụng và bắt đầu học</button>
            <button type="button" class="study-btn" data-placement-skip>Học từ tuần 1</button>
          </div>
        </section>`;
      root.onclick = (event) => {
        if (event.target.closest('[data-placement-apply]')) setSettings({ startWeeks: weeks });
        else if (event.target.closest('[data-placement-skip]')) setSettings({ startWeeks: {} });
        else return;
        navigate('#/session');
      };
      return;
    }
    root.innerHTML = `
      <section class="review-session study-session">
        <header class="review-session__head">
          <button type="button" class="tts-btn back-btn" data-placement-home>← Trang chính</button>
          <span>Câu ${index + 1}/${questions.length}</span>
        </header>
        <progress class="review-session__progress" max="${questions.length}" value="${index}" aria-label="Tiến độ kiểm tra đầu vào"></progress>
        ${questionMarkup(questions[index], selected, { label: `kiểm tra đầu vào · tuần ${questions[index].week}`, position: `${index + 1}/${questions.length}` })}
      </section>`;
    root.querySelector('[data-session-option]:not(:disabled), [data-session-next]')?.focus({ preventScroll: true });
  };

  root.onclick = (event) => {
    if (event.target.closest('[data-placement-home]')) return navigate('#/');
    const option = event.target.closest('[data-session-option]');
    if (option && selected < 0 && questions[index]) {
      const item = questions[index];
      selected = Number(option.dataset.sessionOption);
      const correct = selected === item.correctIndex;
      answers[item.reviewKey] = correct;
      // A placement answer is a real answer to a printed-key question, so it is retention evidence.
      learningState.recordReview({
        key: item.reviewKey, lessonId: item.lessonId, categoryId: item.categoryId, prompt: item.prompt,
        options: item.options, correctIndex: item.correctIndex, correctAnswer: item.correctAnswer,
        selectedAnswer: item.options[selected] || '', correct, source: 'lesson-book', now: new Date(),
      });
      return paint();
    }
    if (event.target.closest('[data-session-next]')) {
      index += 1;
      selected = -1;
      return paint();
    }
    return undefined;
  };

  paint();
  const lessonIds = Object.values(PLACEMENT_CATEGORIES).flatMap((prefix) => PLACEMENT_WEEKS.map((week) => `${prefix}${week}d1`));
  Promise.all(lessonIds.map((lessonId) => ensureLessonContent(lessonId).catch(() => null)))
    .then(() => {
      if (disposed) return;
      questions = pickPlacementQuestions(getBookContent);
      if (questions.length !== lessonIds.length) {
        root.innerHTML = '<section class="review-session"><p role="alert">Không tải đủ câu hỏi kiểm tra. Hãy kiểm tra kết nối rồi thử lại.</p><button type="button" class="study-btn" data-placement-home>Về trang chính</button></section>';
        return;
      }
      paint();
    });
  return { preserveScroll: false, cleanup() { disposed = true; root.onclick = null; } };
}
