// Screens for the guided session (#/session) and the placement check (#/placement),
// plus the bar a lesson shows while it is a step of today's session.
import { getBookContent, getSettings, setSettings, findLesson, setTutorContext, clearTutorHistory } from './store.js';
import { learningState } from './learning-state.js';
import { ensureLessonContent } from './book-content.js?v=112';
import { renderFurigana } from './furigana.js';
import { navigate } from './router.js';
import { addResult, dueLeftToday, dueTomorrow, sessionStore } from './study-session.js';
import { examStepLabel, hasNoEvidence, stepDetail, todaysPlan } from './session-plan.js';
import { PLACEMENT_CATEGORIES, PLACEMENT_WEEKS, pickPlacementQuestions, placementStartWeeks } from './placement.js';
import { examLessonTitle, isExamLessonId } from './exam-review-items.js';
import { bookQuestion } from './book-layout.js';
import { QUIZ_ACTIONS, handleQuizAction, renderAudioTrack, renderQuizItem, reviewEntry } from './quiz-items.js';
import { hydrateLessonAudio } from './lesson-audio.js';
import { flipGuess, guessToggleMarkup, renderAnswerExplanation } from './answer-explanation.js';
import { explainedRecord } from './explanation-derive.js';
import { escapeHtml, flashAttrs, flashHint, firstLine, flipKey, gradeBtns, innerCtl, plain } from './html.js';
export const CATEGORY_NAME = { kanji: 'Hán tự', vocabulary: 'Từ vựng', grammar: 'Ngữ pháp', reading: 'Đọc hiểu', listening: 'Nghe hiểu' };
const LESSON_GUIDE = {
  new: 'Đọc phần Nội dung, làm Luyện tập (chấm theo đáp án in trong sách), rồi ôn Thẻ nhớ của bài.',
  context: 'Làm lại câu đến hạn trong phần Luyện tập của bài gốc để có đủ ngữ cảnh, âm thanh và lựa chọn.',
};
/* * A reading practice prompt carries its whole conversation; lists show its first line. */
const NEXT_BUTTON = '<button type="button" class="complete-modal-btn review-next" data-session-next>Tiếp tục</button>';
/* * What the daily limits held back today, said calmly; '' when nothing was. */
function loadNoteText(load) {
  if (!load?.deferred) return '';
  if (load.spread) return `Phần ôn còn tồn được chia đều: hôm nay khoảng ${load.perDay} mục tồn, phần còn lại (${load.deferred} mục) để các ngày sau. Đổi cách chia trong Cài đặt.`;
  return `${load.deferred} mục đến hạn vượt giới hạn ôn mỗi ngày nên được để sang ngày mai. Đổi giới hạn trong Cài đặt.`;
}
const OPTIONAL_NAME = { vocab: 'Từ vựng', kanji: 'Hán tự', grammar: 'Ngữ pháp', dictation: 'Nghe chép', exam: 'Đề thật' };
/* * v56: the optional steps left for another day so the session keeps its length; '' when none. */
export function heldNoteText(optional) {
  const held = (optional?.held || []).map((kind) => OPTIONAL_NAME[kind]).filter(Boolean);
  const lessons = optional?.room?.lessons?.length || 0;
  if (!held.length && !lessons) return '';
  const due = (optional.held || []).some((kind) => !['dictation', 'exam'].includes(kind));
  const parts = [];
  if (held.length) parts.push(`Để phiên học không quá dài, hôm nay để dành bước ${held.join(', ')} cho ngày khác.${due ? ' Mục đến hạn của bước đó vẫn nằm trong lịch ôn, không mất đi.' : ''}`);
  // v57: room made for today's optional step in a short session.
  if (lessons) parts.push(`${lessons === 1 ? 'Bài mới cuối' : `${lessons} bài mới cuối`} để sang ngày mai cho vừa thời gian.`);
  return parts.join(' ');
}
/* * v57: a step's eyebrow names it once: "Từ vựng · khoảng 3 phút", not "Từ vựng · Từ vựng · …". */
export function stepEyebrow(category, step) {
  return [category && category !== step.title ? category : '', step.title, `khoảng ${step.minutes} phút`].filter(Boolean).join(' · ');
}
/* * The drill steps of a session: category and heading, where the drill mounts, its mount, and what the summary lists of a wrong answer. */
const DRILL_STEPS = {
  kanji: {
    category: 'Hán tự', heading: 'Từ Hán tự đến hạn', host: 'kanji-session',
    load: async () => (await import('./kanji-drills.js')).mountKanjiStep,
    mistake: ({ word }) => ({ prompt: word.jp, correctAnswer: word.reading, lessonId: word.lessonId }),
  },
  grammar: {
    category: 'Ngữ pháp', heading: 'Mẫu ngữ pháp đến hạn', host: 'grammar-session',
    load: async () => (await import('./grammar-drills.js')).mountGrammarStep,
    mistake: ({ pattern }) => ({ prompt: pattern.recall?.prompt || pattern.label, correctAnswer: pattern.meaningVi || pattern.meaningEn, lessonId: pattern.lessonId }),
  },
  vocab: {
    category: 'Từ vựng', heading: 'Từ vựng đến hạn', host: 'vocab-session',
    load: async () => (await import('./vocab-drills.js')).mountVocabStep,
    mistake: ({ word }) => ({ prompt: word.jp, correctAnswer: mistakeAnswer(word), lessonId: word.lessonId }),
  },
  exam: {
    category: 'Đề thật', heading: '', host: 'exam-drill',
    load: async () => (await import('./exam-drill.js')).mountExamStep,
    mistake: (item) => item,
  },
};
/* * * A drill step (Hán tự, Ngữ pháp, Từ vựng, Đề thật). v57: while it is under way its way out is a quiet * "Bỏ qua bước này" (a phone walk saw a red "Xong, sang bước tiếp" under every question, * one tap from skipping the step); stepDone makes it the next step once every item is answered. */
export function drillStepMarkup(step) {
  const drill = DRILL_STEPS[step.kind];
  return `<p class="eyebrow">${escapeHtml(stepEyebrow(drill.category, step))}</p>
        <h1 class="section-heading" data-route-heading>${escapeHtml(drill.heading || examStepLabel(step))}</h1><div class="${drill.host}" data-${drill.host}></div>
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
/* * v57: a word's answer for the summary — its reading only when it is not the word itself (チラシ). */
export function mistakeAnswer(word) {
  return [word.reading && word.reading !== word.jp ? word.reading : '', word.meaning].filter(Boolean).join(' · ') || word.reading || '';
}
function lessonName(lessonId) {
  const found = findLesson(lessonId);
  return found ? { title: found.lesson.title || lessonId, category: found.category?.id || '' } : { title: lessonId, category: '' };
}
function stepSummary(step) {
  if (step.kind !== 'lesson') return escapeHtml(stepDetail(step));
  const { title, category } = lessonName(step.lessonId);
  return `${CATEGORY_NAME[category] || ''} · <span lang="ja">${renderFurigana(title)}</span>`;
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
/* * The answer buttons for a single-choice question; `selected` is -1 until answered. */
function choiceMarkup(item, selected) {
  const answered = selected >= 0;
  return item.options.map((option, index) => {
    const state = answered && index === item.correctIndex ? ' is-correct' : answered && index === selected ? ' is-incorrect' : '';
    return `<button type="button" class="quiz-option${state}" data-session-option="${index}"${answered ? ' disabled' : ''} lang="ja">${renderFurigana(option)}</button>`;
  }).join('');
}
function questionMarkup(rawItem, selected, { label, position, guessed = false }) {
  const answered = selected >= 0;
  const item = answered ? explainedRecord(rawItem) : rawItem;
  const isExam = isExamLessonId(item.lessonId);
  const verdict = selected === item.correctIndex ? (guessed ? 'Chính xác — bạn đã đánh dấu chưa chắc, câu này sẽ ôn lại sớm hơn.' : 'Chính xác — lịch ôn được giãn ra.') : `Chưa đúng. Đáp án${isExam ? '' : ' in trong sách'}: ${escapeHtml(plain(item.correctAnswer))}`;
  return `
    <p class="eyebrow">${escapeHtml(CATEGORY_NAME[item.categoryId] || item.categoryId)} · ${escapeHtml(isExam ? examLessonTitle(item.lessonId) : label)} · ${position}</p>
    <article class="review-question quiz-question${answered ? ' is-answered' : ''}">
      <div class="quiz-q-text" lang="ja">${renderFurigana(item.prompt)}</div>
      <div class="quiz-options">${choiceMarkup(item, selected)}</div>
      ${answered ? '' : guessToggleMarkup(guessed, 'data-session-guess')}
      ${answered ? `<div class="quiz-explain" role="status"><p class="quiz-verdict">${verdict}</p>${renderAnswerExplanation({ isCorrect: selected === item.correctIndex, correctAnswer: item.correctAnswer, chosenAnswer: item.options?.[selected], explanation: item.explanation, evidence: item.evidence, knowledge: item.knowledge, questionId: item.reviewKey, prompt: item.prompt, options: item.options, passage: item.passage || item.context, lessonId: item.lessonId, categoryId: item.categoryId, source: isExam ? 'exam' : 'book' })}</div>` : ''}
    </article>
    ${answered ? '<button type="button" class="complete-modal-btn review-next" data-session-next>Tiếp tục</button>' : '<p class="review-hint">Chọn một đáp án.<span class="key-hint"> Phím 1–9 để chọn, Enter để tiếp tục.</span></p>'}`;
}
/* * * An ordering, choose-all or written question asked in its printed form, from the lesson's * own content. `selected` is 1 or 0 once graded, 2 when answered without a printed key to grade * against; `loadFailed` when the lesson would not load. */
function formMarkup(rawItem, selected, { label, position, loadFailed }) {
  const item = selected >= 0 ? explainedRecord(rawItem) : rawItem;
  const eyebrow = `<p class="eyebrow">${escapeHtml(CATEGORY_NAME[item.categoryId] || item.categoryId)} · ${escapeHtml(label)} · ${position}</p>`;
  const skip = '<button type="button" class="study-btn" data-session-skip>Bỏ qua câu này</button>';
  if (selected >= 0) {
    // After a reload the graded question is gone; what was recorded stays.
    return `${eyebrow}
      <article class="review-question quiz-question is-answered">
        <div class="quiz-q-text" lang="ja">${renderFurigana(firstLine(item.prompt))}</div>
        <div class="quiz-explain" role="status"><p class="quiz-verdict">${['Chưa đúng', 'Chính xác', 'Đã xem đáp án'][selected] || 'Đã trả lời'} — đáp án in trong sách: <span lang="ja">${escapeHtml(plain(item.correctAnswer))}</span></p>${renderAnswerExplanation({ isCorrect: selected === 0 ? false : selected === 1 ? true : null, questionId: item.reviewKey, correctAnswer: item.correctAnswer, chosenAnswer: selected === 1 ? item.correctAnswer : '', explanation: item.explanation, evidence: item.evidence, knowledge: item.knowledge, prompt: item.prompt, options: item.options, passage: item.passage || item.context, lessonId: item.lessonId, categoryId: item.categoryId, source: 'book' })}</div>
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
    <article class="session-card flashcard"${flashAttrs(revealed, 'data-session-flip')}>
      <p class="recall-prompt" lang="ja">${renderFurigana(item.prompt)}</p>
      ${revealed ? `<div class="recall-answer">${renderFurigana(item.correctAnswer)}</div>` : ''}
      ${flashHint(revealed)}
    </article>
    ${revealed ? gradeBtns('data-session-card="wrong"', 'data-session-card="right"', 'data-session-card="easy"') : ''}`;
}
function summaryMarkup(session) {
  const { results } = session;
  const lessons = results.lessons.map((lessonId) => `<li lang="ja">${renderFurigana(lessonName(lessonId).title)}</li>`).join('');
  const mistakes = results.mistakes.slice(-6).map((item) => `<li><span lang="ja">${renderFurigana(firstLine(item.prompt))}</span> → <strong lang="ja">${escapeHtml(plain(item.correctAnswer))}</strong></li>`).join('');
  const answers = [...(results.answers || [])].reverse(); // v104, newest first
  const answerRows = answers.map((item) => `<li>${item.correct ? 'Đúng' : 'Chưa đúng'} · <span lang="ja">${renderFurigana(firstLine(item.prompt))}</span> → <strong lang="ja">${escapeHtml(plain(item.correctAnswer))}</strong></li>`).join('');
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
    ${mistakes ? `<section class="session-summary-list"><h2 class="subheading">Lỗi sai cần nhớ (${results.mistakes.length})</h2><ul>${mistakes}</ul><p class="readiness-evidence">${results.mistakes.length > 6 ? 'Đang hiện 6 lỗi gần nhất; các lỗi còn lại ở Sổ lỗi sai. ' : ''}Các câu này đã được đặt lại để ôn sớm và ghi vào Sổ lỗi sai.</p></section>` : ''}
    ${answers.length ? `<details class="session-summary-list session-last-answers"><summary>Đáp án vừa rồi (${answers.length})</summary><ul>${answerRows}</ul>${results.answered + results.cards > answers.length ? `<p class="readiness-evidence">Đang hiện ${answers.length} đáp án gần nhất của phiên.</p>` : ''}</details>` : ''}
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
  let guessed = Boolean(sessionStore.active()?.guessed);
  let revealed = false;
  let disposed = false;
  let failedKey = '';
  let dictation = null;
  let drill = null;
  /* * Loads the lesson a practice-form question lives in, then repaints if it is still on screen. */
  const loadForm = (item) => {
    void ensureLessonContent(item.lessonId).then((status) => {
      const session = sessionStore.active();
      const current = session?.steps[session.stepIndex]?.items?.[session.itemIndex];
      if (disposed || current?.reviewKey !== item.reviewKey) return;
      if (status !== 'loaded' || !getBookContent(item.lessonId)) failedKey = item.reviewKey;
      paint();
    });
  };
  /* * Answered in #/review or another tab since this session began: not asked again. */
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
      body = questionMarkup(item, selected, { label: step.title, position: `${session.itemIndex + 1}/${step.items.length}`, guessed });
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
    drill?.destroy();
    drill = null;
    const spec = DRILL_STEPS[step.kind];
    const host = spec && root.querySelector(`[data-${spec.host}]`);
    if (host) {
      void spec.load().then((mount) => {
        if (disposed || !host.isConnected) return;
        drill = mount(host, step, {
          // What was answered earlier in this session (before a reload) is not asked again.
          since: session.startedAt,
          onAnswer: (correct, item) => {
            const current = sessionStore.active();
            if (current) sessionStore.update({ results: addResult(current.results, { kind: 'question', correct, ...spec.mistake(item) }) });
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
    root.querySelector('[data-session-option]:not(:disabled), .review-question [data-action]:not(:disabled), [data-session-next], [data-session-flip], [data-session-card="right"], [data-session-open], [data-session-retry]')?.focus({ preventScroll: true });
  };
  /* * One click on a practice-form question; records it the way the lesson page does once graded. */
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
    sessionStore.update({ ...patch, stepIndex: moreItems ? session.stepIndex : session.stepIndex + 1, itemIndex: moreItems ? nextItem : 0, selected: -1, guessed: false });
    selected = -1;
    guessed = false;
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
      guessed = Boolean(session?.guessed);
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
    const guessBtn = target.closest('[data-session-guess]');
    if (guessBtn && step.kind === 'questions' && selected < 0) {
      guessed = flipGuess(guessBtn);
      sessionStore.update({ guessed });
      return undefined;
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
        selectedAnswer: item.options[selected] || '', correct, guessed, source: 'mini-test', now: new Date(),
      });
      sessionStore.update({ selected, results: addResult(session.results, { kind: 'question', correct, prompt: item.prompt, correctAnswer: item.correctAnswer, lessonId: item.lessonId }) });
      return paint();
    }
    if (target.closest('[data-session-next]')) return advance(session);
    if (target.closest('[data-session-flip]') && !innerCtl(target) && step.kind === 'cards') {
      revealed = !revealed; return paint();
    }
    const card = target.closest('[data-session-card]');
    if (card && step.kind === 'cards' && revealed) {
      const item = step.items[session.itemIndex];
      const easy = card.dataset.sessionCard === 'easy';
      const correct = easy || card.dataset.sessionCard === 'right';
      learningState.recordReview({ key: item.reviewKey, lessonId: item.lessonId, categoryId: item.categoryId, prompt: item.prompt, correctAnswer: item.correctAnswer, correct, grade: easy ? 'easy' : undefined, source: 'flashcard', selectedAnswer: easy ? 'Dễ' : correct ? 'Đã nhớ' : 'Chưa nhớ' });
      return advance(session, { results: addResult(session.results, { kind: 'card', correct, prompt: item.prompt, correctAnswer: item.correctAnswer }) });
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
        askFirst: true,
        category: 'Phiên học hôm nay',
        title: 'Lỗi sai trong phiên học',
        content: session.results.mistakes.map((item) => `- ${plain(item.prompt)} → đáp án đúng: ${plain(item.correctAnswer)}`).join('\n'),
        // v58: the server reads these as the learner's recent mistakes (js/tutor-context.js).
        mistakes: session.results.mistakes.slice(0, 5).map((item) => ({ key: item.reviewKey, prompt: item.prompt, correctAnswer: item.correctAnswer, categoryId: item.categoryId })),
        origin: 'session',
      });
      return navigate('#/tutor');
    }
    return undefined;
  };
  const onKeyDown = (event) => {
    const session = sessionStore.active();
    if (!flipKey(event, '[data-session-flip]') || session?.steps[session.stepIndex]?.kind !== 'cards') return;
    event.preventDefault(); revealed = !revealed; paint();
  };
  root.onclick = onClick;
  root.onkeydown = onKeyDown;
  paint();
  return {
    preserveScroll: false,
    cleanup: () => {
      disposed = true;
      dictation?.destroy();
      drill?.destroy();
      if (root.onclick === onClick) root.onclick = null;
      if (root.onkeydown === onKeyDown) root.onkeydown = null;
    },
  };
}
/* * * The bar a lesson shows while it is the current step of today's session ('' otherwise). * A new lesson not marked learned yet offers to mark it on the way out ("Đã học xong"), so * the summary's "Bài đã học" and the curriculum agree; "Để sau" moves on without it. */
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
/* * * Called from the lesson's session bar: the lesson step is done, back to the session. * `learned: false` ("Để sau") moves on without counting the lesson as learned today. */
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
