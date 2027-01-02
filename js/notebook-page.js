// js/notebook-page.js — Sổ lỗi sai route and focused drill.
import { findLesson, getBookContent } from './store.js';
import { learningState } from './learning-state.js';
import { ensureLessonContent } from './book-content.js?v=114';
import { renderFurigana } from './furigana.js';
import { navigate } from './router.js';
import { bookQuestion } from './book-layout.js';
import { QUIZ_ACTIONS, handleQuizAction, renderAudioTrack, renderQuizItem, reviewEntry } from './quiz-items.js';
import { hydrateLessonAudio } from './lesson-audio.js';
import { flipGuess, guessToggleMarkup, renderAnswerExplanation, renderReviewExplanation } from './answer-explanation.js';
import { deriveExplanationForReview, explainedRecord, withDerivedExplanation } from './explanation-derive.js';
import { recordPetMemory } from './pet.js?v=114';
import { dayKey, shortDate } from './local-days.js';
import { examLessonTitle, isExamLessonId } from './exam-review-items.js';
import { isRecallCard } from './learning-engine.js';
import { focusFromReview, mistakeFromEntry, openTutorSheet } from './tutor-context.js';
import { aiPracticeSection, handleAiPracticeClick } from './ai-practice.js';
import { CLEAR_AFTER, LEECH_LAPSES, NOTEBOOK_CHANGED_EVENT, buildNotebook, filterNotebook, notebookStore, pickDrillRound, requeueAfterMistake, summarizeNotebook, } from './mistake-notebook.js';
import { escapeHtml, flashAttrs, flashHint, firstLine, flipKey, gradeBtns, innerCtl, plain } from './html.js';
import { clinicLessonOnlyCount, clinicPlanItems, clinicStore, visibleClinicCandidates } from './leech-clinic.js';
import { diagnosticsStore } from './learning-diagnostics.js';
import { cramPool, lessonWeek, pickCramItems, requeueCramMistake } from './cram.js';
import { confusableEvidence, loadConfusablePairs, matchConfusablePair, personalPairs, renderConfusableCard } from './confusable-pairs.js';
let curatedPairs = [];
loadConfusablePairs().then((pairs) => { curatedPairs = pairs; });
export const SKILLS = Object.freeze([
  ['kanji', 'Hán tự'], ['vocabulary', 'Từ vựng'], ['grammar', 'Ngữ pháp'], ['reading', 'Đọc hiểu'], ['listening', 'Nghe hiểu'],
]);
const SKILL_NAME = Object.fromEntries(SKILLS);
const ROUND_SIZE = 10;
const PAGE_SIZE = 40;
function currentNotebook(now = new Date()) {
  return buildNotebook(learningState.getReviews(), notebookStore.read(), now);
}
function streakDots(streak, label = true) {
  const dots = Array.from({ length: CLEAR_AFTER }, (_, index) => `<i class="${index < streak ? 'is-on' : ''}"></i>`).join('');
  return `<span class="nb-streak" role="img" aria-label="Đúng ${streak}/${CLEAR_AFTER} lần liên tiếp">${dots}</span>${label ? `<span class="nb-streak__text" aria-hidden="true">${streak}/${CLEAR_AFTER}</span>` : ''}`;
}
function lessonLabel(lessonId) {
  // v57: wrong answers of a mock exam are filed under their sitting (js/exam-review-items.js).
  if (isExamLessonId(lessonId)) return { title: examLessonTitle(lessonId), place: '' };
  const found = findLesson(lessonId);
  if (!found) return { title: lessonId, place: '' };
  const unit = found.category?.id === 'listening' ? 'Chương' : 'Tuần';
  return { title: found.lesson.title || lessonId, place: `${unit} ${found.week?.week ?? ''} · Ngày ${found.lesson.day ?? ''}` };
}
/** A "Câu này nghe khó" line (js/listening-practice.js): its text, and how it is cleared. */
function listeningItemMarkup(entry) {
  const text = entry.review.prompt;
  return `
    <li class="nb-item nb-item--listening${entry.learned ? ' is-learned' : ''}">
      <p class="nb-item__prompt" lang="ja">${text ? renderFurigana(text) : `Một câu của track <span lang="ja">${escapeHtml(entry.review.track)}</span> (đánh dấu trên máy khác)`}</p>
      <p class="nb-item__answer">Câu nghe khó · luyện bằng <strong>Nghe chép</strong> trong bài: chép đúng từ 90% trở lên ${CLEAR_AFTER} lần liên tiếp.</p>
      <div class="nb-item__meta">
        ${entry.learned ? '' : streakDots(entry.streak)}
        <span>Đánh dấu ${entry.wrongTimes} lần</span>
        ${entry.learned ? '' : '<span class="nb-badge nb-badge--lesson">Ôn trong bài gốc</span>'}
      </div>
      ${entry.learned ? `<p class="nb-item__learned"><span>Đã nghe rõ</span><button type="button" class="learn-link" data-nb-restore="${escapeHtml(entry.key)}">Đưa lại vào sổ</button></p>` : ''}
    </li>`;
}
/** v54: the kanji of a kanji-book item, each opening its detail sheet (js/kanji-detail.js). */
function kanjiLinks(entry) {
  if (entry.categoryId !== 'kanji') return '';
  const chars = [...new Set([...plain(firstLine(entry.review.prompt))].filter((ch) => /\p{Script=Han}/u.test(ch)))].slice(0, 4);
  if (!chars.length) return '';
  return `<p class="nb-item__kanji"><span>Xem chữ</span>${chars.map((char) => `<button type="button" class="kq-kanji__btn" data-kanji-detail="${escapeHtml(char)}" aria-label="Chi tiết chữ ${escapeHtml(char)}"><span lang="ja">${escapeHtml(char)}</span></button>`).join('')}</p>`;
}
function itemMarkup(entry) {
  if (entry.review?.source === 'listening-mark') return listeningItemMarkup(entry);
  const { review } = entry;
  const isCard = isRecallCard(review);
  const chosen = !isCard && review.lastResult === 'wrong' && review.selectedAnswer
    ? `<span class="nb-item__chosen">Lần gần nhất bạn chọn: <span lang="ja">${renderFurigana(review.selectedAnswer)}</span></span>` : '';
  const badges = [
    isCard ? '<span class="nb-badge">Thẻ nhớ</span>' : '',
    entry.leech ? '<span class="nb-badge nb-badge--leech">Câu khó</span>' : '',
    entry.guessed && !entry.learned ? '<span class="nb-badge">Đúng nhưng chưa chắc</span>' : '',
    !entry.learned && !entry.drill ? '<span class="nb-badge nb-badge--lesson">Ôn trong bài gốc</span>' : '',
  ].join('');
  const tip = entry.leech && !entry.learned ? `
    <div class="nb-item__tip">
      <p>Câu này đã sai ${entry.wrongTimes} lần. Lặp lại thêm ít hiệu quả — hãy đọc lại phần giải thích trong bài, tự đặt một câu ví dụ của riêng bạn, hoặc hỏi gia sư.</p>
      <button type="button" class="learn-link" data-nb-tutor="${escapeHtml(entry.key)}">Hỏi gia sư về lỗi này</button>
    </div>` : '';
  const listModel = isExamLessonId(entry.lessonId) || isCard ? null : deriveExplanationForReview(review);
  const explanation = isCard ? '' : renderReviewExplanation(listModel?.source === 'locator' ? review : withDerivedExplanation(review, listModel), { chosenAnswer: '' });
  const learned = entry.learned ? `
    <p class="nb-item__learned"><span>Đã thuộc${entry.learnedAt && dayKey(new Date(entry.learnedAt)) ? ` ngày ${shortDate(dayKey(new Date(entry.learnedAt)))}` : ''}</span>
      <button type="button" class="learn-link" data-nb-restore="${escapeHtml(entry.key)}">Đưa lại vào sổ</button></p>` : '';
  return `
    <li class="nb-item${entry.leech && !entry.learned ? ' is-leech' : ''}${entry.learned ? ' is-learned' : ''}">
      <p class="nb-item__prompt" lang="ja">${renderFurigana(firstLine(review.prompt) || '—')}</p>
      <p class="nb-item__answer">${isCard ? 'Mặt sau' : 'Đáp án'}: <strong lang="ja">${renderFurigana(firstLine(review.correctAnswer))}</strong></p>
      ${chosen ? `<p class="nb-item__answer">${chosen}</p>` : ''}
      ${explanation}
      ${kanjiLinks(entry)}
      <div class="nb-item__meta">
        ${entry.learned ? '' : streakDots(entry.streak)}
        <span>${isCard ? 'Quên' : 'Sai'} ${entry.wrongTimes} lần</span>
        ${badges}
        ${!entry.learned && !tip ? `<button type="button" class="learn-link" data-nb-tutor="${escapeHtml(entry.key)}">Hỏi gia sư về lỗi này</button>` : ''}
      </div>
      ${tip}${learned}
    </li>`;
}
function groupsMarkup(entries, limit) {
  const groups = new Map();
  for (const entry of entries.slice(0, limit)) {
    if (!groups.has(entry.lessonId)) groups.set(entry.lessonId, []);
    groups.get(entry.lessonId).push(entry);
  }
  return [...groups.entries()].map(([lessonId, items]) => {
    const { title, place } = lessonLabel(lessonId);
    const drillable = items.some((entry) => entry.drill && !entry.learned);
    const total = entries.filter((entry) => entry.lessonId === lessonId).length;
    return `
      <section class="nb-lesson" aria-labelledby="nb-lesson-${escapeHtml(lessonId)}">
        <header class="nb-lesson__head">
          <div>
            <p class="nb-lesson__place">${escapeHtml(SKILL_NAME[findLesson(lessonId)?.category?.id] || (isExamLessonId(lessonId) ? 'Thi thử' : ''))}${place ? ` · ${escapeHtml(place)}` : ''} · ${total} câu</p>
            <h2 class="nb-lesson__title" id="nb-lesson-${escapeHtml(lessonId)}"${isExamLessonId(lessonId) ? '' : ' lang="ja"'}>${renderFurigana(title)}</h2>
          </div>
          <div class="nb-lesson__actions">
            ${drillable ? `<button type="button" class="study-btn" data-nb-drill-lesson="${escapeHtml(lessonId)}">Luyện bài này</button>` : ''}
            ${isExamLessonId(lessonId) ? '<a class="study-btn" href="#/exam">Thi thử</a>' : `<button type="button" class="study-btn" data-nb-open="${escapeHtml(lessonId)}">Mở</button>`}
          </div>
        </header>
        <ol class="nb-list">${items.map(itemMarkup).join('')}</ol>
      </section>`;
  }).join('');
}
function clinicCardMarkup(entries) {
  const plan = clinicStore.read();
  const candidates = visibleClinicCandidates(entries, plan);
  const planned = clinicPlanItems(plan);
  const lessonOnly = clinicLessonOnlyCount(entries);
  if (!candidates.length && !planned.length && !lessonOnly) return '';
  const hidden = plan.hideUntil > Date.now();
  const byKey = new Map(entries.map((entry) => [entry.key, entry]));
  return `
    <section class="notebook-clinic" aria-labelledby="nb-clinic-title">
      <h2 class="subheading" id="nb-clinic-title">Phiên sửa mục cứng đầu</h2>
      ${candidates.length ? `<p class="notebook__hint">${candidates.length} mục hay sai nhất (sai từ 4 lần, hoặc 3 lần và gần đây vẫn sai), tối đa 5 câu một phiên. Trả lời trước, rồi xem giải thích và chọn giữ lịch, hạ nhịp hay tạm gác gợi ý.</p>
      <ul class="nb-clinic-list">${candidates.map((entry) => `<li><span lang="ja">${renderFurigana(firstLine(entry.review.prompt))}</span><small>${escapeHtml(entry.reason)}</small></li>`).join('')}</ul>
      <div class="review-result__actions"><button type="button" class="complete-modal-btn" data-nb-clinic>Bắt đầu phiên sửa lỗi · ${candidates.length} câu</button>
      ${hidden ? '<button type="button" class="study-btn" data-nb-clinic-unhide>Hiện lại gợi ý</button>' : '<button type="button" class="study-btn" data-nb-clinic-hide>Ẩn gợi ý 14 ngày</button>'}</div>`
      : '<p class="notebook__hint">Hiện không có mục nào cần phiên sửa lỗi trên máy này.</p>'}
      ${lessonOnly ? `<p class="notebook__hint">${lessonOnly} mục cứng đầu khác cần mở bài gốc (đọc/nghe) nên không vào phiên này.</p>` : ''}
      ${planned.length ? `<p class="notebook__hint">Đang hạ nhịp/tạm gác gợi ý (lịch ôn chính không đổi):</p>
      <ul class="nb-clinic-list">${planned.map((item) => `<li><span lang="ja">${renderFurigana(firstLine(byKey.get(item.key)?.review.prompt || item.key))}</span><small>${item.mode === 'shelve' ? 'Tạm gác' : 'Hạ nhịp'} tới ${shortDate(dayKey(new Date(item.until)))}</small><button type="button" class="learn-link" data-nb-clinic-undo="${escapeHtml(item.key)}">Bỏ tạm gác</button></li>`).join('')}</ul>` : ''}
    </section>`;
}
function cramCardMarkup(entries) {
  const reviews = learningState.getReviews();
  const count = (source) => cramPool({ entries, reviews, source }).length;
  const options = [];
  const add = (value, label) => { const n = count(value); if (n) options.push(`<option value="${escapeHtml(value)}">${escapeHtml(label)} · ${n} câu</option>`); };
  add('clinic', 'Mục cứng đầu');
  add('notebook', 'Sổ lỗi đang sửa');
  for (const [id, label] of SKILLS) add(`skill:${id}`, label);
  const weeks = new Set(); const lessons = new Set();
  for (const review of reviews) {
    if (lessonWeek(review.lessonId)) weeks.add(`week:${review.categoryId}:${lessonWeek(review.lessonId)}`);
    if (review.lessonId) lessons.add(review.lessonId);
  }
  for (const source of [...weeks].sort()) {
    const [, skill, week] = source.split(':');
    add(source, `${SKILL_NAME[skill] || skill} · Tuần ${week}`);
  }
  for (const lessonId of [...lessons].sort()) {
    const { place, title } = lessonLabel(lessonId);
    add(`lesson:${lessonId}`, place ? `${SKILL_NAME[findLesson(lessonId).category?.id]} · ${place}` : title);
  }
  if (!options.length) return '';
  return `
    <section class="notebook-clinic notebook-cram" aria-labelledby="nb-cram-title">
      <h2 class="subheading" id="nb-cram-title" tabindex="-1">Luyện thêm (cram)</h2>
      <p class="notebook__hint">Phiên ngắn luyện thêm, tách khỏi lịch ôn: không đổi lịch ôn, sổ lỗi hay chuỗi ngày. Chỉ tổng số câu cram đúng/tổng được đếm ẩn danh trên máy này.</p>
      <div class="nb-cram-controls">
        <label>Nguồn<select data-nb-cram-source>${options.join('')}</select></label>
        <label>Số câu<select data-nb-cram-size><option value="5">5 câu</option><option value="10" selected>10 câu</option></select></label>
        <button type="button" class="complete-modal-btn" data-nb-cram>Bắt đầu luyện thêm</button>
      </div>
    </section>`;
}
function listMarkup(view) {
  const entries = currentNotebook();
  const summary = summarizeNotebook(entries);
  const shown = filterNotebook(entries, { categoryId: view.skill, status: view.status });
  const round = pickDrillRound(entries, { size: ROUND_SIZE, categoryId: view.skill });
  if (!entries.length) {
    return `
      <section class="notebook notebook--empty">
        <p class="eyebrow"><span lang="ja">間違いノート</span> · Sổ lỗi sai</p>
        <h1 class="section-heading" data-route-heading>Sổ lỗi sai còn trống</h1>
        <p class="notebook__lead">Khi bạn trả lời sai trong bài học, phiên học, mini-test hay quên một thẻ nhớ, câu đó được ghi vào đây. Trả lời đúng ${CLEAR_AFTER} lần liên tiếp thì câu chuyển sang “Đã thuộc”.</p>
        <div class="review-result__actions">
          <a class="complete-modal-btn" href="#/session">Bắt đầu phiên học</a>
          <a class="study-btn" href="#/curriculum">Xem giáo trình</a>
        </div>
        ${cramCardMarkup(entries)}
        <div data-mined></div>
        ${aiPracticeSection()}
      </section>`;
  }
  const skillCount = (id) => {
    const bucket = summary.byCategory[id];
    return bucket ? (view.status === 'learned' ? bucket.learned : bucket.active) : 0;
  };
  const statusCount = view.status === 'learned' ? summary.learned : summary.active;
  const skills = [['', 'Tất cả', statusCount], ...SKILLS.map(([id, label]) => [id, label, skillCount(id)])]
    .filter(([id, , count]) => !id || count > 0 || view.skill === id);
  return `
    <section class="notebook">
      <header class="notebook__head">
        <p class="eyebrow"><span lang="ja">間違いノート</span> · Sổ lỗi sai</p>
        <h1 class="section-heading" data-route-heading>Sổ lỗi sai</h1>
        <p class="notebook__lead">Mọi câu bạn từng làm sai, và câu đúng nhưng bạn đánh dấu chưa chắc — trong bài học, phiên học, mini-test và thẻ nhớ. Trả lời đúng ${CLEAR_AFTER} lần liên tiếp thì câu chuyển sang “Đã thuộc”.</p>
      </header>
      <dl class="notebook__stats">
        <div><dt>Đang sửa</dt><dd>${summary.active}</dd></div>
        <div><dt>Đã thuộc</dt><dd>${summary.learned}</dd></div>
        <div${summary.leeches ? ' class="is-alert"' : ''}><dt>Câu khó · sai từ ${LEECH_LAPSES} lần</dt><dd>${summary.leeches}</dd></div>
      </dl>
      <div class="notebook__cta">
        ${round.length
          ? `<button type="button" class="complete-modal-btn" data-nb-drill>Luyện đến khi thuộc · ${round.length} câu</button>
             <p class="notebook__hint">${view.skill ? `${escapeHtml(SKILL_NAME[view.skill])}. ` : ''}Câu sai sẽ được hỏi lại sau vài câu.<span class="key-hint"> Phím 1–9 để chọn, Enter để tiếp tục.</span></p>`
          : `<p class="notebook__hint">${summary.active ? 'Các câu đang sửa ở đây là đọc hiểu và nghe hiểu: hãy làm lại chúng trong bài gốc để có đủ đoạn văn và audio.' : 'Bạn đã sửa xong mọi lỗi sai. Học bài mới hoặc ôn theo lịch để giữ phong độ.'}</p>`}
      </div>
      ${clinicCardMarkup(entries)}
      ${cramCardMarkup(entries)}
      ${personalPairsMarkup()}
      <div class="notebook__filters">
        <fieldset class="nb-segment">
          <legend class="sr-only">Trạng thái</legend>
          ${[['active', `Đang sửa (${summary.active})`], ['learned', `Đã thuộc (${summary.learned})`]].map(([value, label]) => `
            <label class="nb-segment__option"><input type="radio" name="nb-status" value="${value}" data-nb-status${view.status === value ? ' checked' : ''}><span>${label}</span></label>`).join('')}
        </fieldset>
        <fieldset class="nb-chips">
          <legend class="sr-only">Kỹ năng</legend>
          ${skills.map(([id, label, count]) => `
            <label class="learn-filter"${id ? ` data-cat="${id}"` : ''}><input type="radio" name="nb-skill" value="${id}" data-nb-skill${view.skill === id ? ' checked' : ''}><span>${label} <small>${count}</small></span></label>`).join('')}
        </fieldset>
      </div>
      <p class="sr-only" role="status" aria-live="polite" data-nb-live></p>
      ${shown.length ? groupsMarkup(shown, view.limit) : `<p class="notebook__none">${view.status === 'learned' ? 'Chưa có câu nào đã thuộc ở mục này.' : 'Không còn câu nào đang sửa ở mục này.'}</p>`}
      ${shown.length > view.limit ? `<button type="button" class="study-btn notebook__more" data-nb-more>Xem thêm ${Math.min(PAGE_SIZE, shown.length - view.limit)} câu (còn ${shown.length - view.limit})</button>` : ''}
      <div data-mined></div>
        ${aiPracticeSection()}
    </section>`;
}
function personalPairsMarkup() {
  const personal = personalPairs(curatedPairs, confusableEvidence.read()).slice(0, 3);
  if (!personal.length) return '';
  return `<section class="notebook-clinic" aria-labelledby="nb-pairs-title"><h2 class="subheading" id="nb-pairs-title">Cặp dễ nhầm của bạn</h2>
    <p class="notebook__hint">Chỉ hiện khi bạn đã nhầm cùng một cặp ít nhất hai lần; số lần nhầm đi theo tài khoản giữa các máy.</p>
    ${personal.map(({ pair, count }) => renderConfusableCard(pair, { count })).join('')}</section>`;
}
// --- drill ---
function drillQuestion(entry) {
  const { review } = entry;
  const options = (review.options || []).map((option) => String(option ?? '')).filter(Boolean);
  let correctIndex = Number(review.correctIndex);
  if (!(correctIndex >= 0 && correctIndex < options.length)) correctIndex = options.indexOf(String(review.correctAnswer || ''));
  return { ...entry, options, correctIndex };
}
function verdictMarkup(answer, questionId) {
  if (!answer) return '';
  const after = answer.after;
  const correctExplanation = answer.correct && answer.kind !== 'form' && answer.kind !== 'card'
    ? renderAnswerExplanation({
      isCorrect: true, correctAnswer: answer.correctAnswer, chosenAnswer: answer.selectedAnswer,
      explanation: answer.explanation, evidence: answer.evidence, knowledge: answer.knowledge, questionId,
      prompt: answer.prompt, options: answer.options, passage: answer.passage, lessonId: answer.lessonId, categoryId: answer.categoryId, source: 'book',
    }) : '';
  if (answer.correct && answer.cram) return `<div class="quiz-explain nb-verdict" role="status"><p>Chính xác. Phiên cram không đổi lịch ôn hay sổ lỗi.</p>${correctExplanation}</div>`;
  if (answer.correct && after?.learned) return `<div class="quiz-explain nb-verdict is-learned" role="status"><p><strong>Đã thuộc!</strong> Đúng ${CLEAR_AFTER} lần liên tiếp — câu này chuyển sang “Đã thuộc”.</p>${correctExplanation}</div>`;
  if (answer.correct && answer.guessed) return `<div class="quiz-explain nb-verdict" role="status"><p>Chính xác — bạn đã đánh dấu chưa chắc, câu này ở lại sổ để ôn lại sớm hơn.</p>${correctExplanation}</div>`;
  if (answer.correct) return `<div class="quiz-explain nb-verdict" role="status"><p>Chính xác — đúng ${after?.streak ?? 1}/${CLEAR_AFTER} lần liên tiếp.</p>${correctExplanation}</div>`;
  if (answer.ungraded) return `<div class="quiz-explain nb-verdict" role="status">Câu này chưa có đáp án in trong sách để chấm, nên không tính vào sổ.</div>`;
  const explanation = answer.kind === 'form' ? '' : renderAnswerExplanation({
    isCorrect: false,
    correctAnswer: answer.correctAnswer,
    chosenAnswer: answer.kind === 'card' ? '' : answer.selectedAnswer,
    explanation: answer.explanation,
    evidence: answer.evidence,
    knowledge: answer.knowledge,
    questionId,
    prompt: answer.prompt, options: answer.options, passage: answer.passage, lessonId: answer.lessonId, categoryId: answer.categoryId, source: 'book',
    nearMiss: false, // the full confusable card below covers it (v100)
  });
  const hit = answer.kind === 'card' ? null : matchConfusablePair(curatedPairs, answer);
  const card = hit ? renderConfusableCard(hit.pair, { count: confusableEvidence.read().pairs[hit.pair.id]?.n || 0 }) : '';
  return `<div class="quiz-explain nb-verdict is-wrong" role="status"><p>Chưa đúng${answer.correctAnswer ? `. Đáp án: <strong lang="ja">${escapeHtml(plain(answer.correctAnswer))}</strong>` : ''}${answer.requeued ? (answer.cram ? ' — câu này sẽ quay lại cuối phiên.' : ' — câu này sẽ được hỏi lại sau vài câu.') : '.'}</p>${explanation}${card}</div>`;
}
export function renderNotebook(root, param = '') {
  const view = { skill: '', status: 'active', limit: PAGE_SIZE };
  let drill = null;
  let disposed = false;
  const startDrill = ({ lessonId = '' } = {}) => {
    const round = pickDrillRound(currentNotebook(), { size: ROUND_SIZE, categoryId: lessonId ? '' : view.skill, lessonId });
    if (!round.length) return false;
    drill = {
      mode: 'drill', queue: round.map(drillQuestion), index: 0, answer: null, revealed: false, loadFailed: '',
      results: { answered: 0, correct: 0, learned: [], missed: [] }, finished: false, lessonId, planChoice: {},
    };
    return true;
  };
  const startClinic = () => {
    const candidates = visibleClinicCandidates(currentNotebook(), clinicStore.read());
    if (!candidates.length) return false;
    drill = {
      mode: 'clinic', queue: candidates.map(drillQuestion), index: 0, answer: null, revealed: false, loadFailed: '',
      results: { answered: 0, correct: 0, learned: [], missed: [] }, finished: false, lessonId: '', planChoice: {},
    };
    diagnosticsStore.recordSession({ kind: 'clinic', phase: 'started' });
    return true;
  };
  const startCram = (source = 'notebook', size = 10) => {
    const items = pickCramItems({ entries: currentNotebook(), reviews: learningState.getReviews(), source, size });
    if (!items.length) return false;
    drill = {
      mode: 'cram', queue: items.map(drillQuestion), index: 0, answer: null, revealed: false, loadFailed: '',
      results: { answered: 0, correct: 0, learned: [], missed: [] }, finished: false, lessonId: '', planChoice: {},
      cramSource: source, cramSize: size,
    };
    diagnosticsStore.recordSession({ kind: 'cram', phase: 'started' });
    return true;
  };
  const clinicActionsMarkup = (item) => {
    if (drill.mode !== 'clinic' || item.retry || !drill.answer || drill.answer.ungraded) return '';
    const choice = drill.planChoice[item.key] || 'keep';
    const button = (value, label) => `<button type="button" class="study-btn" data-nb-clinic-action="${value}" aria-pressed="${choice === value}">${label}</button>`;
    return `<div class="nb-clinic-actions" role="group" aria-label="Chọn nhịp cho mục này">
      <p class="notebook__hint">Vì sao vào phiên này: ${escapeHtml(item.reason || '')}. Lịch ôn chính không đổi; hạ nhịp/tạm gác chỉ dừng gợi ý phiên sửa lỗi, và đi theo tài khoản giữa các máy.</p>
      <div class="review-result__actions">${button('keep', 'Giữ lịch')}${button('slow', 'Hạ nhịp 7 ngày')}${button('shelve', 'Tạm gác 14 ngày')}</div>
    </div>`;
  };
  const after = (key) => buildNotebook(learningState.getReviews().filter((review) => review.key === key), notebookStore.read())[0] || null;
  const record = (item, { correct, selectedAnswer, entry = null, guessed = false }) => {
    if (drill.mode === 'cram') {
      // v69 hard contract: cram never records a review. No FSRS, notebook,
      // activity, pet or readiness write — only the diagnostics aggregate.
      diagnosticsStore.recordCram({ correct });
      drill.results.answered += 1;
      if (correct) drill.results.correct += 1;
      else if (!drill.results.missed.some((missed) => missed.key === item.key)) drill.results.missed.push(item);
      const queue = correct ? drill.queue : requeueCramMistake(drill.queue, drill.index);
      drill.answer = {
        correct, cram: true, after: null, requeued: queue !== drill.queue,
        correctAnswer: entry?.correctAnswer ?? item.review.correctAnswer,
        selectedAnswer, kind: item.drill,
        explanation: entry?.explanation ?? item.review.explanation,
        evidence: entry?.evidence ?? item.review.evidence,
        knowledge: entry?.knowledge ?? item.review.knowledge,
        prompt: item.review.prompt, options: entry?.options ?? item.options, passage: item.review.passage || item.review.context, lessonId: item.lessonId,
      };
      drill.queue = queue;
      if (item.drill !== 'card') {
        const explained = explainedRecord({ ...item.review, ...drill.answer, key: item.key || item.review.key });
        drill.answer = { ...drill.answer, explanation: explained.explanation, evidence: explained.evidence, knowledge: explained.knowledge };
      }
      return;
    } else if (item.drill === 'card') {
      learningState.recordReview({
        key: item.key, lessonId: item.lessonId, categoryId: item.categoryId, prompt: item.review.prompt,
        correctAnswer: item.review.correctAnswer, correct, source: 'flashcard', selectedAnswer,
        explanation: entry?.explanation ?? item.review.explanation, evidence: entry?.evidence ?? item.review.evidence, knowledge: entry?.knowledge ?? item.review.knowledge,
      });
    } else {
      // 'mini-test' keeps the record's own source, so the answer stays retention evidence.
      learningState.recordReview({
        key: item.key, lessonId: item.lessonId, categoryId: item.categoryId, prompt: item.review.prompt,
        options: entry?.options ?? item.options, correctIndex: entry ? entry.correctIndex : item.correctIndex,
        correctAnswer: entry?.correctAnswer ?? item.review.correctAnswer, selectedAnswer, correct, guessed, source: 'mini-test', now: new Date(),
        explanation: entry?.explanation ?? item.review.explanation, evidence: entry?.evidence ?? item.review.evidence, knowledge: entry?.knowledge ?? item.review.knowledge,
      });
    }
    const state = after(item.key);
    drill.results.answered += 1;
    if (correct) drill.results.correct += 1;
    else if (!drill.results.missed.some((missed) => missed.key === item.key)) drill.results.missed.push(item);
    if (state?.learned && !drill.results.learned.some((learned) => learned.key === item.key)) drill.results.learned.push(item);
    let requeued = false;
    if (!correct) {
      const next = requeueAfterMistake(drill.queue, drill.index, { alreadyRequeued: Boolean(item.retry) || drill.queue.slice(drill.index + 1).some((queued) => queued.key === item.key) });
      requeued = next !== drill.queue;
      drill.queue = next;
    }
    drill.answer = {
      correct, guessed, after: state, correctAnswer: entry?.correctAnswer ?? item.review.correctAnswer, requeued,
      selectedAnswer, kind: item.drill,
      explanation: entry?.explanation ?? item.review.explanation,
      evidence: entry?.evidence ?? item.review.evidence,
      knowledge: entry?.knowledge ?? item.review.knowledge,
      prompt: item.review.prompt, options: entry?.options ?? item.options, passage: item.review.passage || item.review.context, lessonId: item.lessonId,
    };
    if (item.drill !== 'card') {
      const explained = explainedRecord({ ...item.review, ...drill.answer, key: item.key || item.review.key });
      drill.answer = { ...drill.answer, explanation: explained.explanation, evidence: explained.evidence, knowledge: explained.knowledge };
    }
  };
  const loadForm = (item) => {
    void ensureLessonContent(item.lessonId).then((status) => {
      if (disposed || drill?.queue[drill.index]?.key !== item.key) return;
      if (status !== 'loaded' || !getBookContent(item.lessonId)) drill.loadFailed = item.key;
      paint();
    });
  };
  const drillBody = () => {
    const item = drill.queue[drill.index];
    // A repeat is not a new question: the total stays what the start button promised.
    const asked = (entries) => entries.filter((entry) => !entry.retry).length;
    const repeats = drill.queue.slice(drill.index + 1).filter((entry) => entry.retry).length;
    const position = `${item.retry ? 'Hỏi lại' : `Câu ${asked(drill.queue.slice(0, drill.index + 1))}/${asked(drill.queue)}`}${repeats ? ` · còn ${repeats} câu hỏi lại` : ''}`;
    const eyebrow = `<p class="eyebrow">${escapeHtml(SKILL_NAME[item.categoryId] || item.categoryId)}${isExamLessonId(item.lessonId) ? ` · ${escapeHtml(examLessonTitle(item.lessonId))}` : ''} · ${drill.mode === 'clinic' ? 'Phiên sửa mục cứng đầu' : drill.mode === 'cram' ? 'Luyện thêm (cram)' : 'Sổ lỗi sai'}${item.retry ? ' · hỏi lại' : ''}</p>`;
    const answered = Boolean(drill.answer);
    const next = answered ? `<button type="button" class="complete-modal-btn review-next" data-nb-next>${drill.index >= drill.queue.length - 1 ? 'Xem kết quả' : 'Câu tiếp theo'}</button>` : '';
    const streak = drill.mode === 'cram'
      ? '<div class="nb-drill__streak"><span>Phiên cram không đổi lịch ôn, sổ lỗi hay chuỗi ngày.</span></div>'
      : `<div class="nb-drill__streak">${streakDots(answered ? drill.answer.after?.streak ?? 0 : item.streak, false)}<span>${answered && drill.answer.after?.learned ? 'Đã thuộc' : `Cần đúng ${CLEAR_AFTER} lần liên tiếp`}</span></div>`;
    let body = '';
    if (item.drill === 'card') {
      body = `
        <article class="review-question session-card${answered ? '' : ' flashcard'}"${answered ? '' : flashAttrs(drill.revealed, 'data-nb-flip')}>
          <p class="recall-prompt" lang="ja">${renderFurigana(item.review.prompt)}</p>
          ${drill.revealed || answered ? `<div class="recall-answer">${renderFurigana(item.review.correctAnswer)}</div>` : ''}
          ${answered ? '' : flashHint(drill.revealed)}
        </article>
        ${answered ? verdictMarkup(drill.answer, item.key) + clinicActionsMarkup(item) : drill.revealed
          ? gradeBtns('data-session-card="wrong" data-nb-card="0"', 'data-session-card="right" data-nb-card="1"')
          : ''}`;
    } else if (item.drill === 'form') {
      const content = getBookContent(item.lessonId);
      if (answered) {
        body = `<article class="review-question quiz-question is-answered"><div class="quiz-q-text" lang="ja">${renderFurigana(firstLine(item.review.prompt))}</div></article>${verdictMarkup(drill.answer)}${clinicActionsMarkup(item)}`;
      } else if (drill.loadFailed === item.key) {
        body = '<p role="alert">Không tải được bài gốc của câu này. Kiểm tra mạng rồi thử lại.</p><div class="review-result__actions"><button type="button" class="complete-modal-btn" data-nb-retry>Thử lại</button><button type="button" class="study-btn" data-nb-skip>Bỏ qua câu này</button></div>';
      } else if (!content) {
        body = '<p class="review-hint" role="status">Đang tải câu hỏi từ bài gốc…</p>';
        loadForm(item);
      } else {
        const found = bookQuestion(item.lessonId, content, Number(/:q(\d+)$/.exec(item.key)?.[1]));
        body = found
          ? `<article class="review-question">${item.categoryId === 'listening' ? renderAudioTrack(found.track) : ''}${renderQuizItem(found.question, { reviewKey: item.key, categoryId: item.categoryId, guess: drill.mode !== 'cram' })}</article>`
          : '<p>Câu này không còn trong bài gốc.</p><div class="review-result__actions"><button type="button" class="study-btn" data-nb-skip>Bỏ qua câu này</button></div>';
      }
    } else {
      const options = item.options.map((option, index) => {
        const state = answered && index === item.correctIndex ? ' is-correct' : answered && index === drill.answer.selected ? ' is-incorrect' : '';
        return `<button type="button" class="quiz-option${state}" data-nb-option="${index}"${answered ? ' disabled' : ''} lang="ja">${renderFurigana(option)}</button>`;
      }).join('');
      body = `
        <article class="review-question quiz-question${answered ? ' is-answered' : ''}">
          <div class="quiz-q-text" lang="ja">${renderFurigana(item.review.prompt)}</div>
          <div class="quiz-options">${options}</div>
          ${answered || drill.mode === 'cram' ? '' : guessToggleMarkup(Boolean(drill.guessed), 'data-nb-guess')}
        </article>
        ${verdictMarkup(drill.answer, item.key)}${clinicActionsMarkup(item)}`;
    }
    return `
      <section class="review-session notebook-drill">
        <header class="review-session__head">
          <button type="button" class="tts-btn back-btn" data-nb-exit>← Sổ lỗi sai</button>
          <span>${position}</span>
        </header>
        <progress class="review-session__progress" max="${drill.queue.length}" value="${drill.index + (answered ? 1 : 0)}" aria-label="Tiến độ vòng luyện"></progress>
        ${eyebrow}
        <h1 class="section-heading" data-route-heading>${drill.mode === 'clinic' ? 'Sửa mục cứng đầu' : drill.mode === 'cram' ? 'Luyện thêm, không đổi lịch' : 'Luyện đến khi thuộc'}</h1>
        ${streak}
        ${body}
        ${next || (item.drill === 'choice' ? '<p class="review-hint">Chọn một đáp án.<span class="key-hint"> Phím 1–9 để chọn, Enter để tiếp tục.</span></p>' : '')}
      </section>`;
  };
  const resultBody = () => {
    const { answered, correct, learned, missed } = drill.results;
    if (drill.mode === 'cram') {
      return `
      <section class="review-session notebook-drill notebook-result">
        <p class="eyebrow">Kết thúc phiên cram</p>
        <h1 class="section-heading" data-route-heading>${answered ? `${correct}/${answered} lần trả lời đúng` : 'Chưa trả lời câu nào'}</h1>
        <p class="notebook__hint">Phiên này không đổi lịch ôn, sổ lỗi hay chuỗi ngày — chỉ tổng số câu cram được đếm ẩn danh trên máy này.</p>
        ${missed.length ? `<section class="session-summary-list"><h2 class="subheading">Cần xem lại</h2><ul>${missed.map((item) => `<li><span lang="ja">${renderFurigana(firstLine(item.review.prompt))}</span> → <strong lang="ja">${escapeHtml(plain(firstLine(item.review.correctAnswer)))}</strong></li>`).join('')}</ul></section>` : ''}
        <div class="review-result__actions">
          <button type="button" class="complete-modal-btn" data-nb-again>Luyện thêm vòng nữa</button>
          <button type="button" class="study-btn" data-nb-exit>Về sổ lỗi sai</button>
        </div>
      </section>`;
    }
    if (drill.mode === 'clinic') {
      return `
      <section class="review-session notebook-drill notebook-result">
        <p class="eyebrow">Kết thúc phiên sửa mục cứng đầu</p>
        <h1 class="section-heading" data-route-heading>${answered ? `${correct}/${answered} lần trả lời đúng` : 'Chưa trả lời câu nào'}</h1>
        <p class="notebook__hint">Xong phiên này chưa có nghĩa là đã thuộc: mục chỉ rời sổ khi đúng ${CLEAR_AFTER} lần liên tiếp như thường lệ, và lịch ôn chính vẫn theo FSRS.</p>
        ${missed.length ? `<section class="session-summary-list"><h2 class="subheading">Cần xem lại</h2><ul>${missed.map((item) => `<li><span lang="ja">${renderFurigana(firstLine(item.review.prompt))}</span> → <strong lang="ja">${escapeHtml(plain(firstLine(item.review.correctAnswer)))}</strong></li>`).join('')}</ul></section>` : ''}
        <div class="review-result__actions">
          <button type="button" class="complete-modal-btn" data-nb-exit>Về sổ lỗi sai</button>
          ${missed.length ? '<button type="button" class="study-btn" data-nb-tutor-round>Hỏi gia sư về lỗi sai</button>' : ''}
        </div>
      </section>`;
    }
    const remaining = pickDrillRound(currentNotebook(), { size: ROUND_SIZE, categoryId: drill.lessonId ? '' : view.skill, lessonId: drill.lessonId }).length;
    return `
      <section class="review-session notebook-drill notebook-result">
        <p class="eyebrow">Kết thúc vòng luyện</p>
        <h1 class="section-heading" data-route-heading>${answered ? `${correct}/${answered} lần trả lời đúng` : 'Chưa trả lời câu nào'}</h1>
        <div class="session-summary-grid">
          <div><strong>${learned.length}</strong><span>Câu vừa thuộc</span></div>
          <div><strong>${missed.length}</strong><span>Câu còn sai</span></div>
          <div><strong>${summarizeNotebook(currentNotebook()).active}</strong><span>Câu đang sửa</span></div>
        </div>
        ${learned.length ? `<section class="session-summary-list"><h2 class="subheading">Vừa thuộc</h2><ul>${learned.map((item) => `<li lang="ja">${renderFurigana(firstLine(item.review.prompt))}</li>`).join('')}</ul></section>` : ''}
        ${missed.length ? `<section class="session-summary-list"><h2 class="subheading">Cần xem lại</h2><ul>${missed.map((item) => `<li><span lang="ja">${renderFurigana(firstLine(item.review.prompt))}</span> → <strong lang="ja">${escapeHtml(plain(firstLine(item.review.correctAnswer)))}</strong></li>`).join('')}</ul></section>` : ''}
        <div class="review-result__actions">
          ${remaining ? `<button type="button" class="complete-modal-btn" data-nb-again>Luyện vòng tiếp · ${remaining} câu</button>` : ''}
          <button type="button" class="${remaining ? 'study-btn' : 'complete-modal-btn'}" data-nb-exit>Về sổ lỗi sai</button>
          ${missed.length ? '<button type="button" class="study-btn" data-nb-tutor-round>Hỏi gia sư về lỗi sai</button>' : ''}
        </div>
      </section>`;
  };
  const paint = () => {
    if (disposed) return;
    if (!drill) root.innerHTML = listMarkup(view);
    else root.innerHTML = drill.finished ? resultBody() : drillBody();
    hydrateLessonAudio(root);
    const mined = root.querySelector('[data-mined]');
    if (mined) void import('./sentence-mining.js').then((m) => { if (mined.isConnected) m.mountMinedPanel(mined); }).catch(() => {});
  };
  /** Repainting drops focus: hand it to the next control. */
  const repaint = ({ focus = '' } = {}) => {
    paint();
    const heading = root.querySelector('[data-route-heading]');
    heading?.setAttribute('tabindex', '-1');
    const target = (focus && root.querySelector(focus))
      || (drill && root.querySelector('[data-nb-option]:not(:disabled), .review-question [data-action]:not(:disabled), [data-nb-next], [data-nb-flip], [data-nb-card="1"], [data-nb-again], [data-nb-retry]'))
      || heading;
    target?.focus({ preventScroll: !drill?.finished && Boolean(drill) });
  };
  const finishRound = () => {
    if (!drill.finished && (drill.mode === 'clinic' || drill.mode === 'cram')) diagnosticsStore.recordSession({ kind: drill.mode, phase: 'completed' });
    drill.finished = true;
    if (drill.mode !== 'cram' && drill.results.learned.length) {
      recordPetMemory({
        type: 'notebook',
        title: `Sửa xong ${drill.results.learned.length} lỗi sai`,
        detail: `Vòng luyện Sổ lỗi sai: ${drill.results.correct}/${drill.results.answered} lần đúng`,
      });
    }
  };
  const advance = () => {
    if (drill.index >= drill.queue.length - 1) finishRound();
    else {
      drill.index += 1;
      drill.answer = null;
      drill.guessed = false;
      drill.revealed = false;
    }
    repaint();
    root.querySelector('.review-session')?.scrollIntoView({ block: 'start' });
  };
  // v58: the tutor opens in a sheet over the notebook, on the item itself (question, the
  // learner's answer, the printed answer) or on the round's missed items as recent mistakes.
  const askTutor = (items, trigger = null) => {
    const single = items.length === 1 ? items[0] : null;
    const lessonId = single?.lessonId || single?.review?.lessonId || '';
    void openTutorSheet({
      origin: 'notebook',
      lessonId: isExamLessonId(lessonId) ? '' : lessonId,
      title: single && !isExamLessonId(lessonId) ? lessonLabel(lessonId).title : '',
      focus: single ? focusFromReview(single.review || single) : null,
      mistakes: single ? [] : items.map(mistakeFromEntry).filter(Boolean),
    }, { trigger });
  };
  const onClick = (event) => {
    const target = event.target;
    if (!drill) {
      if (handleAiPracticeClick(target, root)) return;
      if (target.closest('[data-nb-drill]')) {
        if (startDrill()) repaint();
        return;
      }
      if (target.closest('[data-nb-cram]')) {
        const source = root.querySelector('[data-nb-cram-source]')?.value || 'notebook';
        const size = Number(root.querySelector('[data-nb-cram-size]')?.value) || 10;
        if (startCram(source, size)) repaint();
        return;
      }
      if (target.closest('[data-nb-clinic]')) {
        if (startClinic()) repaint();
        return;
      }
      if (target.closest('[data-nb-clinic-hide]')) { clinicStore.act({ type: 'hide' }); repaint({ focus: '[data-nb-clinic-unhide]' }); return; }
      if (target.closest('[data-nb-clinic-unhide]')) { clinicStore.act({ type: 'unhide' }); repaint({ focus: '[data-nb-clinic-hide]' }); return; }
      const undo = target.closest('[data-nb-clinic-undo]');
      if (undo) { clinicStore.act({ type: 'keep', key: undo.dataset.nbClinicUndo }); repaint(); return; }
      const lessonDrill = target.closest('[data-nb-drill-lesson]');
      if (lessonDrill) {
        if (startDrill({ lessonId: lessonDrill.dataset.nbDrillLesson })) repaint();
        return;
      }
      const open = target.closest('[data-nb-open]');
      if (open) return navigate(`#/lesson/${encodeURIComponent(open.dataset.nbOpen)}`);
      const restore = target.closest('[data-nb-restore]');
      if (restore) {
        notebookStore.restore(restore.dataset.nbRestore);
        repaint({ focus: '[data-nb-status][value="learned"]' });
        root.querySelector('[data-nb-live]').textContent = 'Đã đưa câu này lại vào mục Đang sửa.';
        return;
      }
      const tutor = target.closest('[data-nb-tutor]');
      if (tutor) {
        const entry = currentNotebook().find((item) => item.key === tutor.dataset.nbTutor);
        if (entry) askTutor([entry], tutor);
        return;
      }
      if (target.closest('[data-nb-more]')) {
        const focusIndex = view.limit;
        view.limit += PAGE_SIZE;
        paint();
        const item = root.querySelectorAll('.nb-item')[focusIndex];
        item?.setAttribute('tabindex', '-1');
        item?.focus();
      }
      return;
    }
    if (target.closest('[data-nb-exit]')) {
      drill = null;
      if (['drill', 'clinic', 'cram'].includes(param)) return navigate('#/mistakes');
      repaint();
      return;
    }
    if (target.closest('[data-nb-again]')) {
      if (drill.mode === 'cram') startCram(drill.cramSource, drill.cramSize);
      else if (drill.mode === 'clinic') startClinic();
      else startDrill({ lessonId: drill.lessonId });
      repaint();
      return;
    }
    if (target.closest('[data-nb-tutor-round]')) return askTutor(drill.results.missed.map((item) => after(item.key) || item), target.closest('[data-nb-tutor-round]'));
    if (drill.finished) return;
    const item = drill.queue[drill.index];
    const clinicAction = target.closest('[data-nb-clinic-action]');
    if (clinicAction && drill.mode === 'clinic') {
      clinicStore.act({ type: clinicAction.dataset.nbClinicAction, key: item.key });
      drill.planChoice[item.key] = clinicAction.dataset.nbClinicAction;
      return repaint({ focus: `[data-nb-clinic-action="${clinicAction.dataset.nbClinicAction}"]` });
    }
    if (target.closest('[data-nb-next]') && drill.answer) return advance();
    if (target.closest('[data-nb-skip]')) {
      drill.answer = null;
      return advance();
    }
    if (target.closest('[data-nb-retry]')) {
      drill.loadFailed = '';
      return repaint();
    }
    const guessBtn = target.closest('[data-nb-guess]');
    if (guessBtn && !drill.answer && item.drill === 'choice') {
      drill.guessed = flipGuess(guessBtn);
      return undefined;
    }
    const option = target.closest('[data-nb-option]');
    if (option && !drill.answer && item.drill === 'choice') {
      const selected = Number(option.dataset.nbOption);
      record(item, { correct: selected === item.correctIndex, selectedAnswer: item.options[selected] || '', guessed: Boolean(drill.guessed) });
      drill.answer.selected = selected;
      return repaint();
    }
    if (target.closest('[data-nb-flip]') && !innerCtl(target) && item.drill === 'card' && !drill.answer) {
      drill.revealed = !drill.revealed; return repaint();
    }
    const card = target.closest('[data-nb-card]');
    if (card && drill.revealed && !drill.answer && item.drill === 'card') {
      const correct = card.dataset.nbCard === '1';
      record(item, { correct, selectedAnswer: correct ? 'Đã nhớ' : 'Chưa nhớ' });
      return repaint();
    }
    const quizButton = target.closest('.review-question [data-action]');
    if (quizButton && QUIZ_ACTIONS.has(quizButton.dataset.action) && item.drill === 'form' && !drill.answer) {
      const result = handleQuizAction(quizButton.dataset.action, quizButton);
      if (!result) return undefined;
      const entry = reviewEntry(result);
      if (result.isCorrect !== null && result.container.dataset.answerSource === 'book') {
        record(item, { correct: result.isCorrect, selectedAnswer: entry.selectedAnswer, entry, guessed: Boolean(entry.guessed) });
      } else {
        drill.answer = { ungraded: true };
      }
      // The graded question stays on screen; only the verdict and the next button are added.
      const article = root.querySelector('.review-question');
      article?.insertAdjacentHTML('afterend', verdictMarkup(drill.answer) + clinicActionsMarkup(item) + `<button type="button" class="complete-modal-btn review-next" data-nb-next>${drill.index >= drill.queue.length - 1 ? 'Xem kết quả' : 'Câu tiếp theo'}</button>`);
      if (drill.mode !== 'cram') root.querySelector('.nb-drill__streak')?.replaceWith(document.createRange().createContextualFragment(`<div class="nb-drill__streak">${streakDots(drill.answer.after?.streak ?? 0, false)}<span>${drill.answer.after?.learned ? 'Đã thuộc' : `Cần đúng ${CLEAR_AFTER} lần liên tiếp`}</span></div>`));
      root.querySelector('[data-nb-next]')?.focus({ preventScroll: true });
    }
    return undefined;
  };
  // PC keyboard for drill/clinic/cram choice questions (the hint promises 1–9 + Enter).
  const onKeyDown = (event) => {
    if (!drill || drill.finished || event.ctrlKey || event.metaKey || event.altKey) return;
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(event.target?.tagName || '')) return;
    const item = drill.queue[drill.index];
    if (flipKey(event, '[data-nb-flip]') && item?.drill === 'card' && !drill.answer) {
      event.preventDefault(); drill.revealed = !drill.revealed; repaint();
    } else if (/^[1-9]$/.test(event.key) && item?.drill === 'choice' && !drill.answer) {
      const button = root.querySelector(`[data-nb-option="${Number(event.key) - 1}"]:not(:disabled)`);
      if (button) { event.preventDefault(); button.click(); }
    } else if (event.key === 'Enter' && drill.answer && !event.target?.closest?.('button, a')) {
      const next = root.querySelector('[data-nb-next]');
      if (next) { event.preventDefault(); next.click(); }
    }
  };
  const onChange = (event) => {
    if (drill) return;
    if (event.target.matches('[data-nb-status]')) {
      view.status = event.target.value;
      view.limit = PAGE_SIZE;
      repaint({ focus: `[data-nb-status][value="${view.status}"]` });
    } else if (event.target.matches('[data-nb-skill]')) {
      view.skill = event.target.value;
      view.limit = PAGE_SIZE;
      repaint({ focus: `[data-nb-skill][value="${view.skill}"]` });
    }
  };
  // Another tab or a sync can change the records while the list is open.
  const onNotebookChanged = () => { if (!drill && root.querySelector('.notebook')) paint(); };
  root.addEventListener('click', onClick);
  root.addEventListener('change', onChange);
  root.addEventListener('keydown', onKeyDown);
  window.addEventListener(NOTEBOOK_CHANGED_EVENT, onNotebookChanged);
  paint();
  loadConfusablePairs().then(() => { if (!disposed && !drill) paint(); });
  if (param === 'cram') root.querySelector('#nb-cram-title')?.focus({ preventScroll: false });
  if ((param === 'drill' && startDrill()) || (param === 'clinic' && startClinic())) {
    paint();
    // Straight into the first answer, after the router has focused the page heading.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (!disposed && drill) root.querySelector('[data-nb-option]:not(:disabled), .review-question [data-action]:not(:disabled), [data-nb-flip]')?.focus({ preventScroll: true });
    }));
  }
  return {
    preserveScroll: false,
    cleanup() {
      disposed = true;
      root.removeEventListener('click', onClick);
      root.removeEventListener('change', onChange);
      root.removeEventListener('keydown', onKeyDown);
      window.removeEventListener(NOTEBOOK_CHANGED_EVENT, onNotebookChanged);
    },
  };
}
