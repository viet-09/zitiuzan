// Adaptive mini-test: turns the learner's own scheduled mistakes into a short
// focused check, records the result back into SRS, and immediately recalculates
// JLPT readiness from the same evidence model used by the dashboard.

import { findLesson, getLessons, getProgressMap, setTutorContext, clearTutorHistory } from './store.js';
import { learningState } from './learning-state.js';
import { buildMiniTest, buildWeaknessProfile, calculateReadiness, formatWeaknessContext, getContextReviews, getLegacyReviews } from './learning-engine.js';
import { examHistoryStore } from './exam-history.js';
import { renderFurigana } from './furigana.js';
import { navigate } from './router.js';
import { captureDashboardState } from './dashboard.js';
import { CATEGORY_NAME } from './session-page.js';
import { recordPetMemory } from './pet.js?v=45';

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]));
}

function readiness() {
  return calculateReadiness({
    lessons: getLessons(),
    progress: getProgressMap(),
    reviews: learningState.getReviews(),
    examHistory: examHistoryStore.get(),
  });
}

const PRACTICE_SIZE = 10;
const practiceQuestions = () => buildMiniTest(learningState.getReviews(), { limit: PRACTICE_SIZE });

/** Every recorded mistake by skill. Shown only outside a running test, since it prints the answers. */
function mistakeBookMarkup() {
  const { top } = buildWeaknessProfile(learningState.getReviews(), { limit: Infinity });
  if (!top.length) return '';
  const row = (item) => {
    const isWrong = item.lastResult === 'wrong';
    const isCard = item.source === 'flashcard';
    const chosen = isWrong && !isCard && item.selectedAnswer ? `<span>Bạn chọn: <span lang="ja">${renderFurigana(item.selectedAnswer)}</span></span>` : '';
    return `<li>
      <p class="mistake-prompt" lang="ja">${renderFurigana(item.prompt)}</p>
      <p>Đáp án: <strong lang="ja">${renderFurigana(item.correctAnswer)}</strong></p>
      <p class="mistake-meta">${chosen}<span>${isCard ? 'Quên' : 'Sai'} ${Math.max(1, Number(item.lapses) || 0)} lần · ${isWrong ? 'chưa sửa được' : 'lần gần nhất đã đúng'}</span>
        <button type="button" class="study-btn" data-review-lesson="${escapeHtml(item.lessonId)}">Mở bài <span lang="ja">${renderFurigana(findLesson(item.lessonId)?.lesson.title || item.lessonId)}</span></button></p>
    </li>`;
  };
  const groups = Object.keys(CATEGORY_NAME).map((categoryId) => {
    const items = top.filter((item) => item.categoryId === categoryId);
    return items.length ? `<details><summary>${CATEGORY_NAME[categoryId]} (${items.length})</summary><ul>${items.map(row).join('')}</ul></details>` : '';
  }).join('');
  const practice = practiceQuestions().length;
  return `<section class="mistake-book"><h2 class="subheading">Sổ lỗi sai</h2>${groups}
    ${practice ? `<button type="button" class="study-btn" data-review-practice>Luyện lại ${practice} câu</button>` : ''}</section>`;
}

export function renderReview(root) {
  const contextLessons = () => [...new Map(getContextReviews(learningState.getReviews()).map((review) => [review.lessonId, review])).values()];
  const contextMarkup = () => {
    const items = contextLessons();
    const legacy = [...new Map(getLegacyReviews(learningState.getReviews()).map((review) => [review.lessonId, review])).values()];
    const buttons = (rows) => rows.map((item) => `<button type="button" class="study-btn" data-review-lesson="${escapeHtml(item.lessonId)}">${renderFurigana(item.prompt || item.lessonId)}</button>`).join('');
    const due = items.length ? `<section class="context-review-list"><h2 class="subheading">Ôn trong bài gốc</h2><p>Luyện đọc, nghe, sắp xếp câu, chọn nhiều đáp án và ôn thẻ trong bài gốc.</p>${buttons(items)}</section>` : '';
    const archive = legacy.length ? `<details class="context-review-list"><summary>Lịch sử ôn cũ (${legacy.length} bài)</summary><p>Đáp án cũ chưa rõ nguồn. Mở bài gốc để tạo kết quả mới có thể dùng cho lịch ôn.</p>${buttons(legacy)}</details>` : '';
    return due + archive;
  };
  let questions = buildMiniTest(learningState.getReviews(), { limit: 5, includeRetention: true });
  let initialReadiness = readiness();
  let index = 0;
  let selectedIndex = -1;
  let score = 0;
  let mistakes = [];
  let finished = false;
  let isPractice = false;
  let memoryRecorded = false;

  const paintEmpty = () => {
    root.innerHTML = `
      <section class="review-session review-session--empty">
        <p class="eyebrow">Mini-test thích ứng</p>
        <h1 class="section-heading" data-route-heading>${contextLessons().length ? 'Có bài cần ôn lại' : 'Chưa có câu đến hạn ôn'}</h1>
        <p>Hãy làm phần luyện tập trong một bài học. Các câu có đáp án trong dữ liệu bài học sẽ tự động xuất hiện ở đây đúng lịch ôn.</p>
        ${contextMarkup()}
        ${mistakeBookMarkup()}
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
        detail: `${deltaLabel} điểm phần trăm độ chính xác`,
      });
    }
    root.innerHTML = `
      <section class="review-session review-result">
        <p class="eyebrow">Vòng lặp đã cập nhật</p>
        <h1 class="section-heading" data-route-heading>${score}/${questions.length} câu đúng</h1>
        <div class="review-result__readiness" aria-label="Độ chính xác hiện tại ${current.overall}%">
          <span>Độ chính xác hiện tại</span><strong>${current.measuredCategories ? current.overall + '%' : '—'}</strong><small>${deltaLabel} điểm phần trăm sau mini-test · độ tin cậy ${current.confidence === 'high' ? 'cao' : current.confidence === 'medium' ? 'vừa' : 'thấp'}</small>
        </div>
        <p>Kết quả vừa được ghi lại vào lịch ôn. Khi bạn mở gia sư, hồ sơ luyện tập mới nhất sẽ được dùng để gợi ý bài ôn.</p>
        <div class="review-result__actions">
          <button type="button" class="study-btn" data-review-restart>Ôn tiếp</button>
          <button type="button" class="complete-modal-btn" data-review-tutor>Hỏi gia sư về điểm yếu</button>
          <button type="button" class="tts-btn back-btn" data-review-home>Về lộ trình</button>
        </div>
        ${contextMarkup()}
        ${mistakeBookMarkup()}
      </section>`;
  };

  const paintQuestion = () => {
    const question = questions[index];
    const answered = selectedIndex >= 0;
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
        <p class="eyebrow">${escapeHtml(CATEGORY_NAME[question.categoryId] || question.categoryId)} · ${isPractice ? 'luyện lại lỗi sai' : 'ôn đến hạn'}</p>
        <h1 class="section-heading" data-route-heading>Mini-test điểm yếu</h1>
        <article class="review-question quiz-question${answered ? ' is-answered' : ''}">
          <div class="quiz-q-text" lang="ja">${renderFurigana(question.prompt)}</div>
          <div class="quiz-options">${options}</div>
          ${answered ? `<div class="quiz-explain" role="status">${selectedIndex === question.correctIndex ? 'Chính xác — đã ghi vào lịch ôn.' : `Đáp án đúng: ${renderFurigana(question.correctAnswer)}`}</div>` : ''}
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
      questions = practiceQuestions();
      initialReadiness = readiness();
      index = 0;
      selectedIndex = -1;
      score = 0;
      mistakes = [];
      finished = false;
      memoryRecorded = false;
      isPractice = true;
      repaint();
      root.querySelector('.review-session')?.scrollIntoView({ block: 'start' });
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
        category: 'Ôn tập thích ứng',
        title: 'Mini-test điểm yếu',
        content: formatWeaknessContext(profile),
        ...(mistakes.length ? { focusedQuestion: mistakes[0] } : {}),
      });
      navigate('#/tutor');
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
        selectedAnswer: question.options[selectedIndex] || '',
        correct,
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
