// Adaptive mini-test: turns the learner's own scheduled mistakes into a short focused check, records the result back
// into SRS, and immediately recalculates JLPT readiness from the same evidence model used by the dashboard.
import { getLessons, getProgressMap, setTutorContext, clearTutorHistory } from './store.js';
import { learningState } from './learning-state.js';
import { buildMiniTest, buildWeaknessProfile, calculateReadiness, formatWeaknessContext, getContextReviews, getDueReviews, getLegacyReviews, isRecallCard, isRetentionEvidence } from './learning-engine.js';
import { CLEAR_AFTER, buildNotebook, drillKind, notebookStore, summarizeNotebook } from './mistake-notebook.js';
import { examHistoryStore } from './exam-history.js';
import { renderFurigana } from './furigana.js';
import { navigate } from './router.js';
import { captureDashboardState } from './dashboard.js';
import { CATEGORY_NAME } from './session-page.js';
import { recordPetMemory } from './pet.js?v=114';
import { dueKanjiWordReviews } from './kanji-due.js';
import { dueGrammarReviews } from './grammar-due.js';
import { dueVocabReviews } from './vocab-due.js';
import { flipGuess, guessToggleMarkup, renderAnswerExplanation } from './answer-explanation.js';
import { explainedRecord } from './explanation-derive.js';
import { escapeHtml } from './html.js';
import { examLessonTitle, isExamLessonId } from './exam-review-items.js';
import { dayKey, longDate } from './local-days.js';
function readiness() {
  return calculateReadiness({
    lessons: getLessons(),
    progress: getProgressMap(),
    reviews: learningState.getReviews(),
    examHistory: examHistoryStore.get(),
  });
}
/**
 * The Sổ lỗi sai card: how many mistakes are still being fixed, and the way into the notebook
 * and its drill (js/notebook-page.js). Shown only outside a running test.
 */
function mistakeBookMarkup() {
  const entries = buildNotebook(learningState.getReviews(), notebookStore.read());
  if (!entries.length) return '';
  const summary = summarizeNotebook(entries);
  const round = Math.min(10, summary.drillable);
  return `<section class="notebook-card mistake-book" aria-labelledby="mistake-book-title">
    <div class="notebook-card__head"><h2 class="subheading" id="mistake-book-title">Sổ lỗi sai</h2><a class="learn-link" href="#/mistakes">Mở sổ lỗi sai <span aria-hidden="true">→</span></a></div>
    <p class="notebook-card__counts"><strong>${summary.active}</strong> câu đang sửa · ${summary.learned} câu đã thuộc${summary.leeches ? ` · ${summary.leeches} câu khó` : ''}. Đúng ${CLEAR_AFTER} lần liên tiếp thì câu chuyển sang “Đã thuộc”.</p>
    ${round ? `<div class="notebook-card__actions"><button type="button" class="study-btn" data-review-practice>Luyện đến khi thuộc · ${round} câu</button></div>` : ''}
  </section>`;
}
/** v54: the way into the kanji drills (js/kanji-drills.js), with today's due kanji words. */
function kanjiCardMarkup() {
  const due = dueKanjiWordReviews(learningState.getReviews()).length;
  return `<section class="notebook-card kanji-card" aria-labelledby="kanji-card-title">
    <div class="notebook-card__head"><h2 class="subheading" id="kanji-card-title"><span lang="ja">漢字</span> · Luyện Hán tự</h2><a class="learn-link" href="#/kanji">Mở <span aria-hidden="true">→</span></a></div>
    <p class="notebook-card__counts">${due ? `<strong>${due}</strong> từ Hán tự đến hạn ôn.` : 'Không có từ Hán tự nào đến hạn hôm nay.'} Đọc từ, chọn đúng chữ giữa các chữ giống nhau, hoặc tìm từ theo nghĩa — mỗi vòng 10 câu.</p>
    <div class="notebook-card__actions"><a class="study-btn" href="#/kanji/${due ? 'reading' : 'confusable'}">${due ? `Ôn ${Math.min(10, due)} từ đến hạn` : 'Luyện chữ dễ nhầm'}</a></div>
  </section>`;
}
/** v55: the way into the grammar drills (js/grammar-drills.js), with today's due patterns. */
function grammarCardMarkup() {
  const due = dueGrammarReviews(learningState.getReviews()).length;
  return `<section class="notebook-card grammar-card" aria-labelledby="grammar-card-title">
    <div class="notebook-card__head"><h2 class="subheading" id="grammar-card-title"><span lang="ja">文法</span> · Luyện ngữ pháp</h2><a class="learn-link" href="#/grammar">Mở <span aria-hidden="true">→</span></a></div>
    <p class="notebook-card__counts">${due ? `<strong>${due}</strong> mẫu ngữ pháp đến hạn ôn.` : 'Không có mẫu ngữ pháp nào đến hạn hôm nay.'} Điền mẫu đúng vào câu, sắp xếp câu ★ và chọn cách nối như đề JLPT — mỗi vòng 10 câu.</p>
    <div class="notebook-card__actions"><a class="study-btn" href="#/grammar/cloze">${due ? `Ôn ${Math.min(10, due)} mẫu đến hạn` : 'Luyện chọn mẫu đúng'}</a></div>
  </section>`;
}
/** v56: the way into the vocabulary drills (js/vocab-drills.js), with today's due words. */
function vocabCardMarkup() {
  const due = dueVocabReviews(learningState.getReviews()).length;
  return `<section class="notebook-card vocab-card" aria-labelledby="vocab-card-title">
    <div class="notebook-card__head"><h2 class="subheading" id="vocab-card-title"><span lang="ja">語彙</span> · Luyện từ vựng</h2><a class="learn-link" href="#/vocab">Mở <span aria-hidden="true">→</span></a></div>
    <p class="notebook-card__counts">${due ? `<strong>${due}</strong> từ vựng đến hạn ôn.` : 'Không có từ vựng nào đến hạn hôm nay.'} Nghe từ, gõ lại theo nghĩa, chọn cách đọc và điền từ vào câu của sách — mỗi vòng 10 câu.</p>
    <div class="notebook-card__actions"><a class="study-btn" href="#/vocab/${due ? 'type' : 'cloze'}">${due ? `Ôn ${Math.min(10, due)} từ đến hạn` : 'Luyện điền từ vào câu'}</a></div>
  </section>`;
}
/** v80: the way into the drills on past exams (js/exam-drill.js). */
const examCardMarkup = () => `<section class="notebook-card exam-card" aria-labelledby="exam-card-title">
    <div class="notebook-card__head"><h2 class="subheading" id="exam-card-title"><span lang="ja">模試</span> · Luyện theo dạng đề thi</h2><a class="learn-link" href="#/exam/drill">Mở <span aria-hidden="true">→</span></a></div>
    <p class="notebook-card__counts">Câu của đề N2 các năm, chia theo từng <span lang="ja">問題</span>: vài phút một bộ, chấm ngay từng câu.</p>
  </section>`;
/** Nothing to ask now: what is due below, or when the schedule goes on, with practice that leaves it alone. */
function emptyLeadMarkup(hasDue) {
  if (hasDue) return '<p>Các mục đến hạn nằm ngay bên dưới.</p>';
  const reviews = learningState.getReviews();
  const ahead = getDueReviews(reviews.filter(isRetentionEvidence), '9999-12-31');
  if (!ahead.length) return '<p>Hãy làm phần luyện tập trong một bài học. Các câu có đáp án trong dữ liệu bài học sẽ tự động xuất hiện ở đây đúng lịch ôn.</p>';
  const next = dayKey(new Date(ahead[0].dueAt));
  return `<p data-next-review>Hôm nay không còn mục nào đến hạn. Lần ôn tiếp theo: <strong>${longDate(next)}</strong> · ${ahead.filter((review) => dayKey(new Date(review.dueAt)) === next).length} mục.</p>
    ${reviews.some(drillKind) ? '<p>Muốn học thêm, bạn có thể luyện ngay. Phần này không đổi lịch ôn.</p><div class="review-result__actions"><a class="study-btn" href="#/mistakes/cram">Luyện thêm</a></div>' : ''}`;
}
export function renderReview(root) {
  const contextLessons = () => [...new Map(getContextReviews(learningState.getReviews()).map((review) => [review.lessonId, review])).values()];
  const examCards = () => learningState.getDueReviews().filter((review) => isExamLessonId(review.lessonId) && isRecallCard(review)).length;
  const contextMarkup = () => {
    const cards = examCards();
    const exam = cards ? `<section class="context-review-list"><h2 class="subheading">Câu sai trong đề thi</h2><p>${cards} câu đến hạn ôn.</p><button type="button" class="study-btn" data-review-practice>Luyện đến khi thuộc</button></section>` : '';
    const items = contextLessons();
    const legacy = [...new Map(getLegacyReviews(learningState.getReviews()).map((review) => [review.lessonId, review])).values()];
    const buttons = (rows) => rows.map((item) => `<button type="button" class="study-btn" data-review-lesson="${escapeHtml(item.lessonId)}">${renderFurigana(item.prompt || item.lessonId)}</button>`).join('');
    const due = items.length ? `<section class="context-review-list"><h2 class="subheading">Ôn trong bài gốc</h2><p>Luyện đọc, nghe, sắp xếp câu, chọn nhiều đáp án và ôn thẻ trong bài gốc.</p>${buttons(items)}</section>` : '';
    const archive = legacy.length ? `<details class="context-review-list"><summary>Lịch sử ôn cũ (${legacy.length} bài)</summary><p>Đáp án cũ chưa rõ nguồn. Mở bài gốc để tạo kết quả mới có thể dùng cho lịch ôn.</p>${buttons(legacy)}</details>` : '';
    return exam + due + archive;
  };
  let questions = buildMiniTest(learningState.getReviews(), { limit: 5, includeRetention: true });
  let initialReadiness = readiness();
  let index = 0;
  let selectedIndex = -1;
  let guessed = false;
  let score = 0;
  let mistakes = [];
  let finished = false;
  let memoryRecorded = false;
  const paintEmpty = () => {
    root.innerHTML = `
      <section class="review-session review-session--empty">
        <p class="eyebrow">Mini-test thích ứng</p>
        <h1 class="section-heading" data-route-heading>${contextLessons().length ? 'Có bài cần ôn lại' : examCards() ? 'Có câu cần ôn lại' : 'Chưa có câu đến hạn ôn'}</h1>
        ${emptyLeadMarkup(contextLessons().length || examCards())}
        ${contextMarkup()}
        ${mistakeBookMarkup()}
        ${examCardMarkup()}
        ${vocabCardMarkup()}
        ${kanjiCardMarkup()}
        ${grammarCardMarkup()}
        <button type="button" class="complete-modal-btn" data-review-home>Về lộ trình hôm nay</button>
      </section>`;
  };
  const paintResult = () => {
    const current = readiness();
    const delta = current.overall - initialReadiness.overall;
    const deltaLabel = delta > 0 ? `+${delta}` : String(delta);
    if (!memoryRecorded) {
      memoryRecorded = true;
      recordPetMemory({
        type: 'mini-test',
        title: `Hoàn thành mini-test ${score}/${questions.length}`,
        detail: `${deltaLabel} điểm phần trăm chỉ số sẵn sàng`,
      });
    }
    root.innerHTML = `
      <section class="review-session review-result">
        <p class="eyebrow">Vòng lặp đã cập nhật</p>
        <h1 class="section-heading" data-route-heading>${score}/${questions.length} câu đúng</h1>
        <div class="review-result__readiness" aria-label="Chỉ số sẵn sàng ước tính ${current.overall}%">
          <span>Chỉ số sẵn sàng ước tính</span><strong>${current.measuredCategories ? current.overall + '%' : '—'}</strong><small>${deltaLabel} điểm phần trăm sau mini-test · độ tin cậy ${current.confidence === 'high' ? 'cao' : current.confidence === 'medium' ? 'vừa' : 'thấp'}</small>
        </div>
        <p>Kết quả vừa được ghi lại vào lịch ôn. Khi bạn mở gia sư, hồ sơ luyện tập mới nhất sẽ được dùng để gợi ý bài ôn.</p>
        <div class="review-result__actions">
          <button type="button" class="study-btn" data-review-restart>Ôn tiếp</button>
          <button type="button" class="complete-modal-btn" data-review-tutor>Hỏi gia sư về điểm yếu</button>
          <button type="button" class="tts-btn back-btn" data-review-home>Về lộ trình</button>
        </div>
        ${contextMarkup()}
        ${mistakeBookMarkup()}
        ${examCardMarkup()}
        ${vocabCardMarkup()}
        ${kanjiCardMarkup()}
        ${grammarCardMarkup()}
      </section>`;
  };
  const paintQuestion = () => {
    const answered = selectedIndex >= 0;
    const rawQuestion = questions[index];
    const question = answered ? explainedRecord(rawQuestion) : rawQuestion;
    const options = question.options.map((option, optionIndex) => {
      const classes = ['quiz-option'];
      if (answered && optionIndex === question.correctIndex) classes.push('is-correct');
      else if (answered && optionIndex === selectedIndex) classes.push('is-incorrect');
      return `<button type="button" class="${classes.join(' ')}" data-review-option="${optionIndex}"${answered ? ' disabled' : ''} lang="ja">${renderFurigana(option)}</button>`;
    }).join('');
    const nextLabel = index === questions.length - 1 ? 'Xem kết quả' : 'Câu tiếp theo';
    root.innerHTML = `
      <section class="review-session">
        <header class="review-session__head">
          <button type="button" class="tts-btn back-btn" data-review-home>← Lộ trình</button>
          <span>Câu ${index + 1}/${questions.length}</span>
        </header>
        <progress class="review-session__progress" max="${questions.length}" value="${index + (answered ? 1 : 0)}" aria-label="Tiến độ mini-test"></progress>
        <p class="eyebrow">${escapeHtml(CATEGORY_NAME[question.categoryId] || question.categoryId)}${isExamLessonId(question.lessonId) ? ` · ${escapeHtml(examLessonTitle(question.lessonId))}` : ''} · ôn đến hạn</p>
        <h1 class="section-heading" data-route-heading>Mini-test điểm yếu</h1>
        <article class="review-question quiz-question${answered ? ' is-answered' : ''}">
          <div class="quiz-q-text" lang="ja">${renderFurigana(question.prompt)}</div>
          <div class="quiz-options">${options}</div>
          ${answered ? '' : guessToggleMarkup(guessed, 'data-review-guess')}
          ${answered ? `<div class="quiz-explain" role="status"><p class="quiz-verdict">${selectedIndex === question.correctIndex ? (guessed ? 'Chính xác — bạn đã đánh dấu chưa chắc, câu này sẽ ôn lại sớm hơn.' : 'Chính xác — đã ghi vào lịch ôn.') : `Đáp án đúng: ${renderFurigana(question.correctAnswer)}`}</p>${renderAnswerExplanation({ isCorrect: selectedIndex === question.correctIndex, correctAnswer: question.correctAnswer, chosenAnswer: question.options?.[selectedIndex], explanation: question.explanation, evidence: question.evidence, knowledge: question.knowledge, questionId: question.reviewKey, prompt: question.prompt, options: question.options, passage: question.passage || question.context, lessonId: question.lessonId, categoryId: question.categoryId, source: isExamLessonId(question.lessonId) ? 'exam' : 'book' })}</div>` : ''}
        </article>
        ${index === 0 && !answered ? contextMarkup() : ''}
        ${answered ? `<button type="button" class="complete-modal-btn review-next" data-review-next>${nextLabel}</button>` : '<p class="review-hint">Chọn một đáp án để cập nhật lịch ôn.<span class="key-hint"> Phím 1–9 để chọn, Enter để tiếp tục.</span></p>'}
      </section>`;
  };
  const paint = () => {
    if (!questions.length) paintEmpty();
    else if (finished) paintResult();
    else paintQuestion();
  };
  // Repainting drops focus, so hand it to the next control for keyboard and screen-reader users.
  const repaint = () => {
    paint();
    const heading = root.querySelector('[data-route-heading]');
    heading?.setAttribute('tabindex', '-1');
    (root.querySelector('[data-review-option]:not(:disabled), [data-review-next]') || heading)?.focus({ preventScroll: !finished });
  };
  const onClick = (event) => {
    const lessonId = event.target.closest('[data-review-lesson]')?.dataset.reviewLesson;
    if (lessonId) {
      captureDashboardState();
      navigate(`#/lesson/${encodeURIComponent(lessonId)}`);
      return;
    }
    if (event.target.closest('[data-review-practice]')) {
      navigate('#/mistakes/drill');
      return;
    }
    if (event.target.closest('[data-review-restart]')) {
      navigate('#/review');
      return;
    }
    if (event.target.closest('[data-review-home]')) {
      navigate('#/');
      return;
    }
    if (event.target.closest('[data-review-tutor]')) {
      const profile = buildWeaknessProfile(learningState.getReviews(), { limit: 5 });
      clearTutorHistory();
      setTutorContext({
        askFirst: true,
        category: 'Ôn tập thích ứng',
        title: 'Mini-test điểm yếu',
        content: formatWeaknessContext(profile),
        ...(mistakes.length ? { focusedQuestion: mistakes[0] } : {}),
      });
      navigate('#/tutor');
      return;
    }
    const guessBtn = event.target.closest('[data-review-guess]');
    if (guessBtn && selectedIndex < 0) {
      guessed = flipGuess(guessBtn);
      return;
    }
    const option = event.target.closest('[data-review-option]');
    if (option && selectedIndex < 0) {
      const question = questions[index];
      selectedIndex = Number(option.dataset.reviewOption);
      const correct = selectedIndex === question.correctIndex;
      if (correct) score += 1;
      else mistakes.push({ prompt: question.prompt, options: question.options, correctAnswer: question.correctAnswer,
        selectedAnswer: question.options[selectedIndex], source: 'book-key' });
      learningState.recordReview({
        key: question.reviewKey,
        lessonId: question.lessonId,
        categoryId: question.categoryId,
        prompt: question.prompt,
        options: question.options,
        correctIndex: question.correctIndex,
        correctAnswer: question.correctAnswer,
        explanation: question.explanation, evidence: question.evidence, knowledge: question.knowledge,
        selectedAnswer: question.options[selectedIndex] || '',
        correct, guessed,
        source: 'mini-test',
        now: new Date(),
      });
      repaint();
      return;
    }
    if (event.target.closest('[data-review-next]') && selectedIndex >= 0) {
      if (index >= questions.length - 1) finished = true;
      else {
        index += 1;
        selectedIndex = -1;
        guessed = false;
      }
      repaint();
    }
  };
  root.addEventListener('click', onClick);
  paint();
  return {
    preserveScroll: false,
    cleanup() { root.removeEventListener('click', onClick); },
  };
}
