// Dashboard list, progress and return-position restoration.
import { getLessons, countProgress, isDone, getProgressMap, getBookContent, findLesson, getSettings, setSettings, } from './store.js';
import { renderFurigana } from './furigana.js';
import { navigate, rememberOpenDetails } from './router.js';
import { announceLessonCompleted, PET_CONTEXT_EVENT } from './pet.js?v=114';
import { toggleLessonCompletion } from './completion.js';
import { buildDailyPlan, buildNextBestAction, buildTodayGuidance, buildMiniTest, buildSearchIndex, buildWeaknessProfile, calculateReadiness, examGuidance, normalizeSearchText, searchCurriculum, searchTermMatches, summarizeMastery, isRetentionEvidence, getDueReviews, } from './learning-engine.js';
import { learningState } from './learning-state.js';
import { initialExpandedWeeks } from './dashboard-state.js';
import { examHistoryStore } from './exam-history.js';
import { ensureAllBookContent } from './book-content.js?v=114';
import { sessionStore } from './study-session.js';
import { hasNoEvidence, stepDetail, todaysPlan } from './session-plan.js';
import { renderPlanBand } from './feature-panels.js'; // features: exam plan + daily goal band
import { renderOnboarding } from './onboarding.js';
import { getResume, installResumeTracking, openResume, relativeTimeVi, resumePlaceLabel, resumeTarget } from './resume.js';
import { requireAccount } from './auth-gate.js';
import { currentStreakView } from './streak-view.js';
import { streakStatMarkup } from './streak.js';
import { isPreview } from './preview-mode.js';
import { installAchievementWatch } from './achievement-watch.js';
import { plannedForecast, priorityReviewSummary } from './review-load.js';
import { escapeHtml } from './html.js';
import { buildNotebook, notebookStore } from './mistake-notebook.js';
import { examTodayCard, markExamSessionLive, onExamSessionOwnerChange, readExamSession } from './exam-session.js';
import { clinicStore, visibleClinicCandidates } from './leech-clinic.js';
installResumeTracking();
installAchievementWatch();
const dashboardState = {
  activeCategory: 'all',
  expandedWeeks: new Set(),
  initialized: false,
  windowScrollY: 0,
  appScrollTop: 0,
  restorePending: false,
  returnRoute: '#/',
  sessionSettingsOpen: false,
  // Curriculum search text, kept across redraws.
  searchQuery: '',
  searchFocused: false,
};
function weekKey(categoryId, weekNumber) {
  return `${categoryId}:${weekNumber}`;
}
function initializeExpandedWeeks(data) {
  if (dashboardState.initialized) return;
  dashboardState.expandedWeeks = initialExpandedWeeks(data, isDone);
  dashboardState.initialized = true;
}
export function captureDashboardState() {
  const root = document.getElementById('app');
  dashboardState.windowScrollY = Math.max(0, window.scrollY || 0);
  dashboardState.appScrollTop = Math.max(0, root ? root.scrollTop : 0);
  dashboardState.restorePending = true;
  dashboardState.returnRoute = /^(#\/curriculum|#\/review)/.test(location.hash) ? location.hash : '#/';
}
export function getLessonReturnRoute() { return dashboardState.returnRoute; }
function restoreDashboardPosition(root) {
  if (!dashboardState.restorePending) return false;
  dashboardState.restorePending = false;
  const windowY = dashboardState.windowScrollY;
  const appY = dashboardState.appScrollTop;
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      if (root) root.scrollTop = appY;
      window.scrollTo({ top: windowY, left: 0, behavior: 'auto' });
    });
  });
  return true;
}
/** Render the dashboard and report whether the router should preserve scroll. */
export function renderDashboard(root) {
  const data = getLessons();
  if (!data || !Array.isArray(data.categories)) {
    root.innerHTML = '<p class="dash-empty-state" role="alert">Không tải được dữ liệu bài học.</p>';
    return { preserveScroll: false };
  }
  initializeExpandedWeeks(data);
  if (dashboardState.activeCategory !== 'all'
      && !data.categories.some((cat) => cat.id === dashboardState.activeCategory)) {
    dashboardState.activeCategory = 'all';
  }
  root.innerHTML = `
    <h2 class="sr-only" data-route-heading>Tổng quan học tập</h2>
    <section class="onboarding" id="onboarding" aria-labelledby="onboarding-title" hidden></section>
    <section class="learning-hub" id="learning-hub" aria-labelledby="learning-hub-title"></section>
    <div class="progress-band" id="progress-band" hidden></div>
    <section class="plan-band" id="plan-band" aria-labelledby="plan-band-title"></section>
    <section class="stats-bar" id="dash-stats" aria-label="Tiến độ học"></section>
    <section class="curriculum-overview" id="curriculum-overview" aria-labelledby="curriculum-overview-title"></section>
  `;
  renderStats();
  const onboarding = document.getElementById('onboarding');
  const planBand = document.getElementById('plan-band');
  const onboardingOpen = renderOnboarding(onboarding, {
    onClose: () => {
      renderLearningHub(data);
      planBand.hidden = false;
      renderPlanBand(planBand);
      document.getElementById('learning-hub-title')?.focus({ preventScroll: true });
    },
  });
  renderLearningHub(data);
  // v60: the plan band waits while the first-run card asks the same questions.
  planBand.hidden = Boolean(onboardingOpen);
  renderPlanBand(planBand); // features: exam plan + daily goal band
  renderCurriculumOverview(data);
  bindEvents(data);
  mountProgressBand();
  return {
    preserveScroll: restoreDashboardPosition(root),
    cleanup: stopExamTodayCountdown,
  };
}

function mountProgressBand() {
  const band = document.getElementById('progress-band');
  if (!band || hasNoEvidence()) return;
  import('./progress-views.js').then((views) => {
    if (!band.isConnected) return;
    views.mountDashboardProgress(band, {
      onDismiss: () => document.getElementById('learning-hub-title')?.focus({ preventScroll: true }),
    });
  }).catch((error) => console.warn('[progress] dashboard cards failed:', error?.message || error));
}
export function renderCurriculum(root, categoryId = '') {
  const data = getLessons();
  if (!Array.isArray(data?.categories)) return renderDashboard(root);
  initializeExpandedWeeks(data);
  if (categoryId && data.categories.some((category) => category.id === categoryId)) dashboardState.activeCategory = categoryId;
  else if (!dashboardState.restorePending) dashboardState.activeCategory = 'all';
  root.innerHTML = `
    <header class="curriculum-page-head"><p class="eyebrow">日本語総まとめ N2</p><h1 class="section-heading" data-route-heading>Giáo trình</h1><p>Chọn kỹ năng và tuần học theo lộ trình của sách.</p></header>
    <section class="stats-bar" id="dash-stats" aria-label="Tiến độ học"></section>
    <section class="curriculum-browser" aria-labelledby="curriculum-browser-title">
      <h2 class="sr-only" id="curriculum-browser-title">Bài học theo kỹ năng</h2>
      <div class="curriculum-search-row">
        <label class="curriculum-search"><span class="sr-only">Tìm trong toàn bộ nội dung N2</span><input type="search" data-learning-search placeholder="Tìm bài theo tên hoặc nội dung…" autocomplete="off"><span aria-hidden="true">⌕</span></label>
      </div>
      <div class="learning-search-results" data-learning-results aria-live="polite"></div>
      <div class="category-tabs" id="category-tabs" role="group" aria-label="Lọc theo kỹ năng"></div>
      <div id="dash-main"></div>
    </section>`;
  renderStats();
  renderTabs(data);
  renderCategories(data);
  bindEvents(data);
  bindLessonSearch(data, root);
  return { preserveScroll: restoreDashboardPosition(root) };
}
const CATEGORY_SHORT = Object.freeze({
  kanji: 'Hán tự', vocabulary: 'Từ vựng', grammar: 'Ngữ pháp', reading: 'Đọc', listening: 'Nghe',
});
const CONFIDENCE_LABEL = Object.freeze({ low: 'thấp', medium: 'vừa', high: 'cao' });
function lessonButton(item, label = 'Học ngay') {
  const found = findLesson(item.lessonId);
  const title = item.title || found?.lesson?.title || item.lessonId;
  return `
    <article class="plan-item">
      <div>
        <span class="plan-item-type">${item.type === 'review' ? 'Ôn đến hạn' : escapeHtml(CATEGORY_SHORT[item.categoryId] || item.categoryId)}${item.minutes ? ` · ${item.minutes} phút` : ''}</span>
        <div class="plan-item-title" lang="ja">${renderFurigana(title)}</div>
      </div>
      <button type="button" class="study-btn" ${item.type === 'review' && !item.requiresLesson ? 'data-learning-review' : `data-learning-open="${escapeHtml(item.lessonId)}"`}>${item.type === 'review' ? 'Ôn tập' : label}</button>
    </article>`;
}
const UNIT_LABEL = (categoryId) => (categoryId === 'listening' ? 'Chương' : 'Tuần');

const EXAM_PHASE_LABELS = ['言語知識・読解', '聴解'];
const examClock = (ms) => { const s = Math.ceil(Math.max(0, ms) / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

function examTodayCardHtml() {
  const info = examTodayCard(readExamSession());
  if (!info) return '';
  const submit = info.kind === 'submit';
  const meta = submit
    ? 'bài đã hết giờ và chưa được nộp — <strong>không làm tiếp được</strong>, chỉ còn nộp bài để xem điểm.'
    : `còn <strong data-exam-today-clock>${examClock(info.remainingMs)}</strong> — đồng hồ vẫn chạy.`;
  return `<section class="resume-card exam-today-card" data-exam-today data-kind="${info.kind}" aria-labelledby="exam-today-title">
    <div class="resume-card__text">
      <p class="eyebrow"><span lang="ja">試験</span> · Bài thi thật ${submit ? 'đã hết giờ' : 'đang dở'}</p>
      <h3 class="resume-card__title" id="exam-today-title">${escapeHtml(info.level)} · ${escapeHtml(info.sitting)}</h3>
      <p class="resume-card__meta">Phần <span lang="ja">${EXAM_PHASE_LABELS[info.phaseIndex]}</span> · đã trả lời ${info.answered} câu · ${meta}</p>
    </div>
    <a class="resume-card__btn" href="#/exam" data-exam-today-link aria-describedby="exam-today-title">${submit ? 'Mở để nộp bài' : 'Tiếp tục bài thi'} <span aria-hidden="true">→</span></a>
  </section>`;
}

let examTodayTimer = null;
function stopExamTodayCountdown() { clearInterval(examTodayTimer); examTodayTimer = null; }

function startExamTodayCountdown(hub) {
  stopExamTodayCountdown();
  if (!hub.querySelector('[data-exam-today]')) return;
  examTodayTimer = setInterval(() => {
    const cardEl = hub.querySelector('[data-exam-today]');
    if (!cardEl?.isConnected) { stopExamTodayCountdown(); return; }
    const info = examTodayCard(readExamSession());
    if (!info) { cardEl.remove(); stopExamTodayCountdown(); return; }
    if (info.kind !== cardEl.dataset.kind) {
      const hadFocus = cardEl.contains(document.activeElement);
      cardEl.outerHTML = examTodayCardHtml();
      if (hadFocus) hub.querySelector('[data-exam-today-link]')?.focus({ preventScroll: true });
    } else {
      const clock = cardEl.querySelector('[data-exam-today-clock]');
      if (clock) clock.textContent = examClock(info.remainingMs);
    }
  }, 1000);
}

// The account is often known only after Hôm nay first paints; the card follows it.
let lastHubData = null;
onExamSessionOwnerChange(() => {
  if (lastHubData && document.getElementById('learning-hub')) renderLearningHub(lastHubData);
});

function resumeCard() {
  const resume = getResume();
  const target = resumeTarget(resume, { lessons: getLessons(), isDone });
  const found = target ? findLesson(target.lessonId) : null;
  if (!found?.lesson) return '';
  const { lesson, category, week } = found;
  const where = [CATEGORY_SHORT[category?.id] || category?.name, week ? `${UNIT_LABEL(category?.id)} ${week.week}` : '', lesson.day ? `Ngày ${lesson.day}` : '']
    .filter(Boolean).map(escapeHtml).join(' · ');
  if (target.kind === 'next') {
    return `
    <section class="resume-card" aria-labelledby="resume-card-title">
      <div class="resume-card__text">
        <p class="eyebrow"><span lang="ja">次へ</span> · Bài tiếp theo</p>
        <h3 class="resume-card__title" id="resume-card-title" lang="ja">${renderFurigana(lesson.title || target.lessonId)}</h3>
        <p class="resume-card__meta">${where}<span aria-hidden="true"> — </span><span>bạn đã học xong bài trước · ${escapeHtml(relativeTimeVi(resume.at))}</span></p>
      </div>
      <button type="button" class="resume-card__btn" data-resume-next="${escapeHtml(target.lessonId)}" aria-describedby="resume-card-title">Học bài này <span aria-hidden="true">→</span></button>
    </section>`;
  }
  return `
    <section class="resume-card" aria-labelledby="resume-card-title">
      <div class="resume-card__text">
        <p class="eyebrow"><span lang="ja">続き</span> · Học tiếp</p>
        <h3 class="resume-card__title" id="resume-card-title" lang="ja">${renderFurigana(lesson.title || resume.lessonId)}</h3>
        <p class="resume-card__meta">${where}<span aria-hidden="true"> — </span><span>dừng ở <strong>${escapeHtml(resumePlaceLabel(resume))}</strong> · ${escapeHtml(relativeTimeVi(resume.at))}</span></p>
      </div>
      <button type="button" class="resume-card__btn" data-resume aria-describedby="resume-card-title">Học tiếp <span aria-hidden="true">→</span></button>
    </section>`;
}
function trendLabel(trend) {
  if (!trend?.samples || trend.delta == null) return 'Chưa đủ mẫu';
  if (trend.delta > 0) return `+${trend.delta} điểm`;
  if (trend.delta < 0) return `${trend.delta} điểm`;
  return 'Ổn định';
}
/** Review items the displayed session itself will ask (unique keys; lessons/exam sets are not review items). */
function sessionReviewCount(session) {
  const keys = new Set();
  for (const step of session?.steps || []) {
    for (const item of step.items || []) keys.add(item.reviewKey || item.key || `${step.kind}:${keys.size}`);
    for (const key of step.keys || []) keys.add(key);
  }
  return keys.size;
}
/**
 * v101: weak/new reviews today, and what is calmly left for later days.
 * v108: the day's review plan and this session's share are named separately —
 * the plan can hold far more items than one session asks.
 */
function priorityLine(s, sessionCount = 0) {
  if (!s?.due) return '';
  const head = s.priority
    ? `Ôn ưu tiên hôm nay: ${s.priority} mục còn yếu/mới trong ${s.today} mục kế hoạch ôn hôm nay; phiên này giao ${sessionCount} mục ôn${s.recentMistakes ? `, gồm ${s.recentMistakes} lỗi gần đây` : ''}.`
    : `Không có mục ưu tiên hôm nay; kế hoạch ôn hôm nay có ${s.today} mục, phiên này giao ${sessionCount} mục ôn, để tối vẫn ổn.`;
  const tail = s.deferred ? ` ${s.deferred} mục còn lại ${s.spread ? `đã chia sang các ngày sau (khoảng ${s.daysToClear} ngày)` : 'để sang ngày mai'}.` : '';
  return `<p class="today-forecast" data-priority-reviews>${escapeHtml(head + tail)}</p>`;
}
function renderLearningHub(data) {
  const hub = document.getElementById('learning-hub');
  if (!hub) return;
  lastHubData = data;
  const reviews = learningState.getReviews();
  const dueReviews = getDueReviews(reviews.filter(isRetentionEvidence));
  const progress = getProgressMap();
  const settings = getSettings();
  const examHistory = examHistoryStore.get();
  const readiness = calculateReadiness({ lessons: data, progress, reviews, examHistory });
  const mastery = summarizeMastery(reviews);
  const stored = learningState.getStoredReviews();
  const recovered = reviews.filter((row, i) => row.source === 'lesson-book' && stored[i]?.source !== row.source);
  const restored = recovered.filter(row => row.attempts > 0).length;
  const focus = settings.studyFocus || '';
  const plan = buildDailyPlan({ lessons: data, progress, reviews, examHistory, maxItems: 3, minutes: settings.studyMinutes, focus, startWeeks: settings.startWeeks });
  const activeSession = sessionStore.active();
  const session = activeSession || todaysPlan();
  const lastSession = sessionStore.last();
  const finishedToday = !activeSession && Boolean(lastSession?.finishedAt) && lastSession.day === session.day;
  const finishedResults = finishedToday ? lastSession.results || {} : null;
  const sessionSteps = session.steps.filter((step) => step.kind !== 'summary');
  const weaknessProfile = buildWeaknessProfile(reviews, { limit: 3 });
  const miniTest = buildMiniTest(reviews, { limit: 5, includeRetention: true });
  const nextAction = buildNextBestAction({ plan, weaknessProfile, miniTest });
  const guidance = buildTodayGuidance({
    dueCount: dueReviews.length,
    repeatedMistakes: weaknessProfile.top.filter((item) => (Number(item.lapses) || 0) > 1).length,
    weakestCategory: weaknessProfile.top[0]?.categoryId || readiness.weakestCategory || '',
    forecast: plannedForecast(reviews, { settings: settings.scheduler }),
  });
  const bookmarks = learningState.getBookmarks().map((lessonId) => {
    const found = findLesson(lessonId);
    return found ? { type: 'bookmark', lessonId, categoryId: found.category.id, title: found.lesson.title } : null;
  }).filter(Boolean);
  const isNewLearner = hasNoEvidence();
  // The side panel is a composite readiness estimate, not raw accuracy.
  const skillRows = Object.entries(readiness.byCategory).map(([categoryId, value]) => {
    const evidence = readiness.evidenceByCategory[categoryId] || {};
    const measured = Boolean(evidence.reviewAttempts || evidence.examQuestions);
    const name = CATEGORY_SHORT[categoryId] || categoryId;
    const counts = [evidence.reviewItems ? `${evidence.reviewItems} câu trong bài (lần gần nhất)` : '', evidence.examQuestions ? `${evidence.examQuestions} câu thi thử` : ''].filter(Boolean).join(' · ');
    return { measured, html: `
    <div class="readiness-row${measured ? '' : ' is-unmeasured'}">
      <span>${escapeHtml(name)}</span>
      <progress max="100" value="${measured ? value : 0}" aria-label="${escapeHtml(name)}: ${measured ? `${value}%` : 'chưa đủ dữ liệu'}"></progress>
      <strong>${measured ? `${value}%` : '—'}</strong>
      <small>${measured ? `${escapeHtml(counts)} · tin cậy ${escapeHtml(CONFIDENCE_LABEL[evidence.confidence] || 'thấp')}` : 'Chưa có câu trả lời'}</small>
    </div>` };
  });
  const stepLabel = (step) => (step.kind === 'lesson'
    ? `<strong>${escapeHtml(CATEGORY_SHORT[findLesson(step.lessonId)?.category?.id] || step.title)}</strong><span lang="ja">${renderFurigana(findLesson(step.lessonId)?.lesson?.title || '')}</span>`
    : `<strong>${escapeHtml(step.title)}</strong><span>${escapeHtml(stepDetail(step))}</span>`);
  const measured = readiness.measuredCategories > 0;
  const unmeasured = Object.keys(readiness.byCategory)
    .filter((categoryId) => {
      const evidence = readiness.evidenceByCategory[categoryId] || {};
      return !(evidence.reviewAttempts || evidence.examQuestions);
    })
    .map((categoryId) => CATEGORY_SHORT[categoryId] || categoryId);
  // One primary action: the session (or the next best step).
  const placementLabel = isNewLearner ? 'Kiểm tra đầu vào' : 'Kiểm tra kiến thức';
  const sessionLength = `${Number(settings.studyMinutes) || session.minutes} phút`;
  const focusLabel = CATEGORY_SHORT[focus] || 'Tự động';
  const reopen = rememberOpenDetails(hub);
  hub.innerHTML = `
    <header class="learning-hub-head">
      <div><p class="eyebrow">Lộ trình thích ứng</p><h2 id="learning-hub-title" tabindex="-1">Hôm nay học gì?</h2></div>
    </header>
    ${examTodayCardHtml()}
    ${resumeCard()}
    <div class="hub-columns">
      <div class="hub-main">
        <section class="today-primary-action session-cta" aria-label="Phiên học hôm nay">
          <div>
            <p class="eyebrow">今日の学習 · ${activeSession ? `Đang học · bước ${activeSession.stepIndex + 1}/${activeSession.steps.length}` : finishedToday ? `Phiên học ${session.minutes} phút · đã xong` : `Phiên học ${session.minutes} phút`}</p>
            <h3>${finishedToday ? 'Đã xong phiên hôm nay' : sessionSteps.length ? (activeSession ? 'Tiếp tục phiên học' : 'Sẵn sàng cho hôm nay') : 'Đã hết việc cho hôm nay'}</h3>
            ${finishedToday && finishedResults?.answered ? `<p class="learning-guidance" data-finished-today>Phiên vừa xong: đúng ${finishedResults.correct}/${finishedResults.answered} câu ôn${finishedResults.lessons?.length ? ` · ${finishedResults.lessons.length} bài đã học` : ''}. Nghỉ ngơi, hoặc học thêm một phiên nếu còn sức.</p>` : ''}
            ${examGuidance(readiness) ? `<p class="learning-guidance">${escapeHtml(examGuidance(readiness))}</p>` : ''}
            ${sessionSteps.length ? `<ol class="session-preview">${sessionSteps.map((step, index) => `<li class="${activeSession && index < activeSession.stepIndex ? 'is-done' : ''}">${stepLabel(step)}</li>`).join('')}</ol>` : `<p>${escapeHtml(nextAction.reason)}</p>`}
            <p class="today-guidance"><strong>Vì sao bước này?</strong> ${escapeHtml(guidance.reason)} ${escapeHtml(guidance.advice)}</p>
            <p class="today-forecast" data-today-forecast>${escapeHtml(guidance.forecastText)}</p>
            ${priorityLine(priorityReviewSummary(reviews, { settings: settings.scheduler }), sessionReviewCount(session))}
            <details class="session-settings"${dashboardState.sessionSettingsOpen ? ' open' : ''}>
              <summary><span>Phiên <strong data-session-length>${escapeHtml(sessionLength)}</strong> · Ưu tiên <strong>${escapeHtml(focusLabel)}</strong></span><span class="session-settings__change">Đổi</span></summary>
              <div class="study-preferences">
                <label>Thời lượng<select data-study-minutes>${[15, 30, 60, 90].map((minutes) => `<option value="${minutes}"${Number(settings.studyMinutes) === minutes ? ' selected' : ''}>${minutes} phút</option>`).join('')}</select></label>
                <label>Ưu tiên<select data-study-focus><option value="">Tự động</option>${Object.entries(CATEGORY_SHORT).map(([id, name]) => `<option value="${id}"${settings.studyFocus === id ? ' selected' : ''}>${name}</option>`).join('')}</select></label>
              </div>
            </details>
          </div>
          <div class="session-cta-actions">
            ${sessionSteps.length ? `<button type="button" class="complete-modal-btn" data-learning-route="#/session"${activeSession ? '' : ' data-session-begin'}>${activeSession ? 'Tiếp tục phiên học' : finishedToday ? 'Học thêm một phiên' : 'Bắt đầu phiên học'}</button>` : `<button type="button" class="complete-modal-btn" data-learning-route="${escapeHtml(nextAction.route)}">${escapeHtml(nextAction.label)}</button>`}
            ${sessionSteps.length && nextAction.type === 'review' ? `<button type="button" class="study-btn" data-learning-route="${escapeHtml(nextAction.route)}">${escapeHtml(nextAction.label)}</button>` : ''}
          </div>
        </section>
        <details class="plan-alternatives">
          <summary>Hoặc chọn từng bài trong kế hoạch</summary>
          <div class="daily-plan" aria-label="Kế hoạch học hôm nay">
            ${plan.length ? plan.map((item) => lessonButton(item)).join('') : '<p class="dash-empty-state">Bạn đã hoàn thành kế hoạch hôm nay 🎉</p>'}
          </div>
        </details>
      </div>
      <aside class="hub-side readiness-card${measured ? '' : ' is-empty'}" aria-label="Chỉ số sẵn sàng ước tính">
        <p class="plan-heading">Chỉ số sẵn sàng ước tính</p>
        ${recovered.length ? `<p class="learning-guidance">Đã đối chiếu lịch sử với sách · ${restored} câu khớp.${recovered.length > restored ? ` Cần làm lại ${recovered.length - restored} câu do đổi đáp án.` : ''}</p>` : ''}
        ${readiness.languageSection.total ? `<p class="learning-guidance">Kiến thức ngôn ngữ · đúng ${readiness.languageSection.correct}/${readiness.languageSection.total} câu thi đã trả lời. Phần chung được thống kê riêng.</p>` : ''}
        ${measured ? `${skillRows.filter((row) => row.measured).map((row) => row.html).join('')}
        ${unmeasured.length ? `<p class="readiness-unmeasured">Chưa đo: ${escapeHtml(unmeasured.join(', '))}</p>` : ''}
        <div class="mastery-strip" aria-label="Khả năng ghi nhớ đã kiểm tra">
          <div><strong>${mastery.assessed}</strong><span>Mục đã kiểm tra</span></div>
          <div><strong>${mastery.consolidating + mastery.retained}</strong><span>Đang củng cố / nhớ lâu</span></div>
          <div><strong>${dueReviews.length}</strong><span>Đến hạn ôn</span></div>
        </div>
        <div class="readiness-trends"><span>7 ngày: <strong>${trendLabel(readiness.trend.days7)}</strong></span><span>30 ngày: <strong>${trendLabel(readiness.trend.days30)}</strong></span></div>`
    : `<p class="readiness-empty">${isNewLearner
      ? 'Chưa đo kỹ năng nào. Mỗi câu luyện tập có đáp án in trong sách sẽ cập nhật chỉ số sẵn sàng của kỹ năng đó.'
      : 'Tiến độ bài học được giữ nguyên. Chưa có câu trả lời nào để đo kỹ năng.'}</p>
        <div class="readiness-empty__action"><button type="button" class="study-btn" data-learning-route="#/placement">${placementLabel}</button><small>12 câu · khoảng 5 phút</small></div>`}
        ${!measured && !mastery.assessed && dueReviews.length ? `<p class="readiness-unmeasured">${dueReviews.length} mục đến hạn ôn</p>` : ''}
      </aside>
    </div>
    <div class="learning-tools">
      <button type="button" class="learning-search-trigger" data-learn-search aria-keyshortcuts="Control+K Meta+K /">
        <span class="learning-search-trigger__icon" aria-hidden="true">⌕</span>
        <span class="learning-search-trigger__label">Tra cứu kanji, từ vựng, ngữ pháp…</span>
        <kbd class="learning-search-trigger__kbd" aria-hidden="true">Ctrl K</kbd>
      </button>
      ${bookmarks.length ? `<details class="saved-lessons"><summary>Bài đã lưu (${bookmarks.length})</summary><div>${bookmarks.slice(0, 8).map((item) => lessonButton(item, 'Mở')).join('')}</div></details>` : ''}
    </div>
    ${isNewLearner ? '' : `<details class="learning-loop-details">
      <summary>Vì sao đây là bước phù hợp?</summary>
      <ol class="learning-loop" aria-label="Vòng lặp học thích ứng">
        <li><span>01</span><strong>Học bài</strong><small>${readiness.evidence.completedLessons} bài xong</small></li>
        <li><span>02</span><strong>Ghi lỗi sai</strong><small>${weaknessProfile.total} mục từng sai</small></li>
        <li><span>03</span><strong>Lên lịch ôn</strong><small>${dueReviews.length} đến hạn</small></li>
        <li><span>04</span><strong>Gia sư đúng lỗi</strong><small>Cá nhân hóa</small></li>
        <li><span>05</span><strong>Mini-test</strong><small>${miniTest.length ? `${miniTest.length} câu sẵn sàng` : 'Chờ dữ liệu lỗi'}</small></li>
        <li><span>06</span><strong>Chỉ số sẵn sàng</strong><small>${measured ? readiness.overall + '%' : 'Chưa đủ dữ liệu'}</small></li>
      </ol>
      <p class="readiness-evidence">Ước tính từ ${readiness.evidence.completedLessons}/${readiness.evidence.totalLessons} bài · ${readiness.evidence.reviewAttempts} lượt trả lời có nguồn · ${readiness.evidence.examAttempts} đề thi thử · ${readiness.measuredCategories}/${Object.keys(readiness.byCategory).length} kỹ năng có dữ liệu. Đây là chỉ báo học tập, không phải điểm JLPT chuẩn hóa. Thời lượng là dự kiến.</p>
    </details>`}
  `;
  reopen();
  const clinicPlan = clinicStore.read();
  const clinic = {
    count: visibleClinicCandidates(buildNotebook(reviews, notebookStore.read()), clinicPlan).length,
    hidden: clinicPlan.hideUntil > Date.now(),
  };
  window.dispatchEvent(new CustomEvent(PET_CONTEXT_EVENT, {
    detail: { dailyPlan: plan, weaknessProfile, miniTest, readiness, reviews, guidance, clinic },
  }));
  bindLearningHub(data, hub);
  startExamTodayCountdown(hub);
}
function bindLearningHub(data, hub) {
  hub.onclick = (event) => {
    // v107: claim the sitting for this tab, so the card resumes straight in.
    const examLink = event.target.closest('[data-exam-today-link]');
    if (examLink) {
      if (examLink.closest('[data-exam-today]')?.dataset.kind === 'resume') markExamSessionLive(readExamSession());
      return;
    }
    // The hub already shows the plan, so starting goes straight into step 1.
    if (event.target.closest('[data-session-begin]') && !isPreview() && !sessionStore.active()) {
      sessionStore.start(todaysPlan());
      navigate('#/session');
      return;
    }
    if (event.target.closest('[data-resume]')) {
      captureDashboardState();
      openResume();
      return;
    }
    const next = event.target.closest('[data-resume-next]')?.dataset.resumeNext;
    if (next) {
      captureDashboardState();
      navigate(`#/lesson/${encodeURIComponent(next)}`);
      return;
    }
    const route = event.target.closest('[data-learning-route]')?.dataset.learningRoute;
    if (route) {
      if (route.startsWith('#/lesson/')) captureDashboardState();
      navigate(route);
      return;
    }
    if (event.target.closest('[data-learning-review]')) {
      navigate('#/review');
      return;
    }
    if (event.target.closest('[data-learning-tutor]')) {
      navigate('#/tutor');
      return;
    }
    const open = event.target.closest('[data-learning-open]');
    if (!open?.dataset.learningOpen) return;
    captureDashboardState();
    navigate(`#/lesson/${encodeURIComponent(open.dataset.learningOpen)}`);
  };
  // A changed length or focus repaints the session; keep the learner where they were.
  const repaintFrom = (selector) => {
    dashboardState.sessionSettingsOpen = true;
    renderLearningHub(data);
    document.querySelector(`#learning-hub ${selector}`)?.focus({ preventScroll: true });
  };
  hub.querySelector('.session-settings')?.addEventListener('toggle', (event) => {
    dashboardState.sessionSettingsOpen = event.currentTarget.open;
  });
  hub.querySelector('[data-study-minutes]')?.addEventListener('change', (event) => {
    setSettings({ studyMinutes: Number(event.target.value) });
    repaintFrom('[data-study-minutes]');
  });
  hub.querySelector('[data-study-focus]')?.addEventListener('change', (event) => {
    setSettings({ studyFocus: event.target.value });
    repaintFrom('[data-study-focus]');
  });
}
/**
 * "Tìm bài trong giáo trình": finds lessons by title and body text, on the
 * curriculum page. (Single kanji, words and grammar patterns are the masthead's
 * "Tra cứu", js/quick-search.js; the two used to share the dashboard.)
 */
// Words too common to narrow a lesson search when the query has other words (compared without diacritics).
const COMMON_WORDS = new Set([
  'khong', 'la', 'cua', 'va', 'co', 'cho', 'nhung', 'cac', 'mot', 'duoc', 'trong', 'voi', 'nay', 'do', 'thi',
  'ma', 'de', 'khi', 'nhu', 'cung', 'da', 'se', 'dang', 'rat', 'hay', 'hoac', 'bai', 'nao', 'gi', 've',
  'the', 'of', 'to', 'a', 'an', 'and', 'in', 'is', 'how',
]);
/**
 * Lessons for the Giáo trình search: every meaningful word of the query must appear in
 * the lesson (a lone common word is still searched), ranked by searchCurriculum.
 */
export function findLessons(index, query, limit = 12) {
  const words = normalizeSearchText(query).toLowerCase().split(' ').filter(Boolean);
  if (!words.length) return [];
  const meaningful = words.filter((word) => !COMMON_WORDS.has(word.replace(/đ/g, 'd')));
  const terms = meaningful.length ? meaningful : words;
  return searchCurriculum(index, terms.join(' '), Number.MAX_SAFE_INTEGER)
    .filter((item) => terms.every((term) => searchTermMatches(item.searchText.toLowerCase(), term)))
    .slice(0, Math.max(1, limit));
}
function bindLessonSearch(data, scope) {
  // Title index first; a real query upgrades it in the background.
  let searchIndex = buildSearchIndex(data, getBookContent);
  let fullIndexPending = false;
  const results = scope.querySelector('[data-learning-results]');
  const searchInput = scope.querySelector('[data-learning-search]');
  if (!searchInput || !results) return;
  // Only a blur leaving the field on the page means the learner moved on.
  searchInput.addEventListener('blur', () => {
    queueMicrotask(() => { if (searchInput.isConnected) dashboardState.searchFocused = false; });
  });
  const upgradeSearchIndex = () => {
    if (fullIndexPending) return;
    fullIndexPending = true;
    void ensureAllBookContent().then(() => {
      searchIndex = buildSearchIndex(data, getBookContent);
      // Re-run whatever the learner has typed while the bodies arrived.
      const query = searchInput.value.trim();
      if (query) searchInput.dispatchEvent(new Event('input'));
    });
  };
  searchInput.addEventListener('focus', () => {
    dashboardState.searchFocused = true;
  });
  searchInput.addEventListener('input', (event) => {
    dashboardState.searchQuery = event.target.value;
    const query = event.target.value.trim();
    if (!query) {
      results.innerHTML = '';
      return;
    }
    if (query.length >= 2) upgradeSearchIndex();
    const matches = findLessons(searchIndex, query, 12);
    results.innerHTML = matches.length
      ? `<p class="search-result-count">${matches.length} kết quả phù hợp nhất</p><div class="search-result-grid">${matches.map((item) => lessonButton({ ...item, type: 'search' }, 'Mở')).join('')}</div>`
      : '<p class="dash-empty-state">Không tìm thấy bài phù hợp. Tìm một chữ, từ hay mẫu ngữ pháp cụ thể? Dùng <button type="button" class="link-btn" data-learn-search>Tra cứu</button>.</p>';
  });
  results.addEventListener('click', (event) => {
    const open = event.target.closest('[data-learning-open]');
    if (!open?.dataset.learningOpen) return;
    captureDashboardState();
    navigate(`#/lesson/${encodeURIComponent(open.dataset.learningOpen)}`);
  });
  if (dashboardState.searchQuery) {
    const hadFocus = dashboardState.searchFocused;
    searchInput.value = dashboardState.searchQuery;
    searchInput.dispatchEvent(new Event('input'));
    if (hadFocus) {
      searchInput.focus({ preventScroll: true });
      const end = searchInput.value.length;
      try { searchInput.setSelectionRange(end, end); } catch { /* type=search may refuse */ }
    }
  }
}
function renderStats() {
  const statsEl = document.getElementById('dash-stats');
  if (!statsEl) return;
  const progress = countProgress() || { total: 0, done: 0 };
  const total = Number(progress.total) || 0;
  const done = Number(progress.done) || 0;
  const percent = total > 0 ? Math.round((done / total) * 100) : 0;
  // One streak everywhere: the server's when signed in (js/streak-view.js).
  const streakView = currentStreakView();
  const streak = streakView.value;
  // A row of zeros tells a new learner nothing; it appears with the first finished lesson or study day.
  statsEl.hidden = !done && !streak && !streakView.freezes;
  statsEl.innerHTML = `
    <div class="stat-item">
      <div class="stat-value">${done} / ${total}</div>
      <div class="stat-label">Bài học xong</div>
      <progress class="dashboard-progress" max="100" value="${percent}" aria-label="${percent}% hoàn thành">${percent}%</progress>
    </div>
    <div class="stat-item">
      <div class="stat-value">${percent}%</div>
      <div class="stat-label">Hoàn thành</div>
    </div>
    ${streakStatMarkup(streakView)}
  `;
  window.dispatchEvent(new CustomEvent('n2:stats-rendered', { detail: { streak } }));
}
function renderTabs(data) {
  const tabsEl = document.getElementById('category-tabs');
  if (!tabsEl) return;
  const makeTab = (id, label) => {
    const active = dashboardState.activeCategory === id;
    return `<button type="button" aria-pressed="${active}" class="tab-btn${active ? ' active' : ''}" data-cat="${escapeHtml(id)}">${escapeHtml(label)}</button>`;
  };
  tabsEl.innerHTML = makeTab('all', 'Tất cả')
    + (data.categories || []).map((cat) => makeTab(cat.id, cat.name)).join('');
}
function renderCurriculumOverview(data) {
  const overview = document.getElementById('curriculum-overview');
  if (!overview) return;
  const rows = (data.categories || []).map((category) => {
    const lessons = (category.weeks || []).flatMap((week) => week.lessons || []);
    const done = lessons.filter((lesson) => isDone(lesson.id)).length;
    const percentage = lessons.length ? Math.round((done / lessons.length) * 100) : 0;
    return `
      <button type="button" class="curriculum-skill-row" data-curriculum-category="${escapeHtml(category.id)}">
        <span><strong>${escapeHtml(category.name)}</strong>${category.nameEn ? `<small lang="en">${escapeHtml(category.nameEn)}</small>` : ''}</span>
        <progress max="100" value="${percentage}" aria-label="${escapeHtml(category.name)}: ${percentage}%">${percentage}%</progress>
        <span>${done}/${lessons.length}</span>
      </button>`;
  }).join('');
  overview.innerHTML = `
    <header class="curriculum-overview__head">
      <div><p class="eyebrow">Lớp nội dung thứ hai</p><h2 id="curriculum-overview-title">Toàn bộ giáo trình</h2></div>
      <button type="button" class="study-btn curriculum-toggle" data-curriculum-toggle>Xem toàn bộ giáo trình</button>
    </header>
    <div class="curriculum-skill-list">${rows}</div>`;
}
function renderCategories(data) {
  const mainEl = document.getElementById('dash-main');
  if (!mainEl) return;
  const categories = (data.categories || []).filter(
    (cat) => dashboardState.activeCategory === 'all' || cat.id === dashboardState.activeCategory
  );
  if (categories.length === 0) {
    mainEl.innerHTML = '<p class="dash-empty-state">Không có bài học nào.</p>';
    return;
  }
  mainEl.innerHTML = categories.map(renderCategoryBlock).join('');
}
function renderCategoryBlock(category) {
  const weeks = Array.isArray(category.weeks) ? category.weeks : [];
  let total = 0;
  let done = 0;
  weeks.forEach((week) => (week.lessons || []).forEach((lesson) => {
    total += 1;
    if (isDone(lesson.id)) done += 1;
  }));
  const nameEn = category.nameEn ? ` (${escapeHtml(category.nameEn)})` : '';
  return `
    <section class="category-block" data-cat-id="${escapeHtml(category.id)}" aria-labelledby="category-${escapeHtml(category.id)}">
      <div class="category-header">
        <h3 id="category-${escapeHtml(category.id)}">${escapeHtml(category.name)}${nameEn}</h3>
        <span class="category-progress-text" aria-live="polite">${done}/${total} xong</span>
      </div>
      <div class="weeks-container">
        ${weeks.map((week) => renderWeekCard(category, week)).join('')}
      </div>
    </section>`;
}
function renderWeekCard(category, week) {
  const lessons = Array.isArray(week.lessons) ? week.lessons : [];
  const done = lessons.filter((lesson) => isDone(lesson.id)).length;
  const key = weekKey(category.id, week.week);
  const expanded = dashboardState.expandedWeeks.has(key);
  const panelId = `week-${category.id}-${week.week}`;
  const unitLabel = category.unitType === 'chapter' || category.id === 'listening' ? 'Chương' : 'Tuần';
  const title = week.title ? ` · ${renderFurigana(week.title)}` : '';
  return `
    <section class="week-card" data-week-key="${escapeHtml(key)}">
      <h4 class="week-title">
        <button class="week-toggle" type="button" aria-expanded="${expanded}" aria-controls="${panelId}">
          <span>${unitLabel} ${escapeHtml(week.week)}${title}</span>
          <span class="week-count">${done}/${lessons.length}</span>
        </button>
      </h4>
      <div class="lessons-grid" id="${panelId}"${expanded ? '' : ' hidden'}>
        ${expanded ? lessons.map(renderLessonItem).join('') : ''}
      </div>
    </section>`;
}
function renderLessonItem(lesson) {
  const done = isDone(lesson.id);
  const typeLabel = lesson.type === 'practice' ? 'Thực chiến' : 'Bài học';
  const title = String(lesson.title || '');
  return `
    <article class="lesson-item${done ? ' completed' : ''}" data-id="${escapeHtml(lesson.id)}">
      <button type="button" class="custom-checkbox complete-btn" aria-pressed="${done}" aria-label="${done ? 'Đánh dấu chưa hoàn thành' : 'Đánh dấu hoàn thành'}: ${escapeHtml(title.replace(/\{([^|{}]+)\|[^{}]+\}/g, '$1'))}"></button>
      <div class="lesson-content">
        <div class="lesson-meta">Ngày ${escapeHtml(lesson.day)} • ${typeLabel}</div>
        <div class="lesson-title" lang="ja">${renderFurigana(title)}</div>
        ${lesson.titleEn ? `<div class="lesson-title-en" lang="en">${escapeHtml(lesson.titleEn)}</div>` : ''}
      </div>
      <button type="button" class="bookmark-btn${learningState.isBookmarked(lesson.id) ? ' is-saved' : ''}" data-action="bookmark" aria-pressed="${learningState.isBookmarked(lesson.id)}" aria-label="${learningState.isBookmarked(lesson.id) ? 'Bỏ lưu' : 'Lưu'} bài ${escapeHtml(title.replace(/\{([^|{}]+)\|[^{}]+\}/g, '$1'))}">${learningState.isBookmarked(lesson.id) ? '★' : '☆'}</button>
      <button type="button" class="study-btn" aria-label="Học ${escapeHtml(title.replace(/\{([^|{}]+)\|[^{}]+\}/g, '$1'))}">Học</button>
    </article>`;
}
function updateAncestorCounts(item, data) {
  const weekCard = item.closest('.week-card');
  if (weekCard) {
    const [categoryId, weekNumber] = (weekCard.dataset.weekKey || '').split(':');
    const lessons = data.categories?.find((category) => category.id === categoryId)?.weeks
      ?.find((week) => String(week.week) === weekNumber)?.lessons || [];
    const count = lessons.filter((lesson) => isDone(lesson.id)).length;
    const total = lessons.length;
    const output = weekCard.querySelector('.week-count');
    if (output) output.textContent = `${count}/${total}`;
  }
  const category = item.closest('.category-block');
  if (category) {
    const categoryData = data.categories?.find((entry) => entry.id === category.dataset.catId);
    const lessons = (categoryData?.weeks || []).flatMap((week) => week.lessons || []);
    const count = lessons.filter((lesson) => isDone(lesson.id)).length;
    const total = lessons.length;
    const output = category.querySelector('.category-progress-text');
    if (output) output.textContent = `${count}/${total} xong`;
  }
}
function bindEvents(data) {
  const tabsEl = document.getElementById('category-tabs');
  const mainEl = document.getElementById('dash-main');
  const overviewEl = document.getElementById('curriculum-overview');
  overviewEl?.addEventListener('click', (event) => {
    if (event.target.closest('[data-curriculum-toggle]')) {
      dashboardState.activeCategory = 'all';
      navigate('#/curriculum');
      return;
    }
    const categoryId = event.target.closest('[data-curriculum-category]')?.dataset.curriculumCategory;
    if (categoryId) navigate(`#/curriculum/${encodeURIComponent(categoryId)}`);
  });
  tabsEl?.addEventListener('click', (event) => {
    const button = event.target.closest('.tab-btn');
    if (!button) return;
    const category = button.dataset.cat;
    if (!category || category === dashboardState.activeCategory) return;
    dashboardState.activeCategory = category;
    tabsEl.querySelectorAll('.tab-btn').forEach((tab) => {
      const active = tab === button;
      tab.classList.toggle('active', active);
      tab.setAttribute('aria-pressed', String(active));
    });
    renderCategories(data);
  });
  mainEl?.addEventListener('click', async (event) => {
    const weekButton = event.target.closest('.week-toggle');
    if (weekButton) {
      const card = weekButton.closest('.week-card');
      const panel = card?.querySelector('.lessons-grid');
      const key = card?.dataset.weekKey;
      if (!panel || !key) return;
      const expanded = weekButton.getAttribute('aria-expanded') !== 'true';
      weekButton.setAttribute('aria-expanded', String(expanded));
      panel.hidden = !expanded;
      if (expanded) {
        dashboardState.expandedWeeks.add(key);
        if (!panel.childElementCount) {
          const [categoryId, weekNumber] = key.split(':');
          const lessons = data.categories
            ?.find((category) => category.id === categoryId)?.weeks
            ?.find((week) => String(week.week) === weekNumber)?.lessons || [];
          panel.innerHTML = lessons.map(renderLessonItem).join('');
        }
      } else {
        dashboardState.expandedWeeks.delete(key);
        panel.innerHTML = '';
      }
      return;
    }
    const item = event.target.closest('.lesson-item');
    if (!item) return;
    const id = item.dataset.id;
    if (!id) return;
    const bookmarkButton = event.target.closest('[data-action="bookmark"]');
    if (bookmarkButton) {
      const saved = learningState.toggleBookmark(id);
      bookmarkButton.classList.toggle('is-saved', saved);
      bookmarkButton.setAttribute('aria-pressed', String(saved));
      bookmarkButton.setAttribute('aria-label', `${saved ? 'Bỏ lưu' : 'Lưu'} bài ${item.querySelector('.lesson-title')?.textContent?.trim() || id}`);
      bookmarkButton.textContent = saved ? '★' : '☆';
      if (document.getElementById('learning-hub')) renderLearningHub(data);
      return;
    }
    if (event.target.closest('.study-btn')) {
      captureDashboardState();
      navigate(`#/lesson/${encodeURIComponent(id)}`);
      return;
    }
    const completionButton = event.target.closest('.complete-btn');
    if (!completionButton) return;
    if (!requireAccount('đánh dấu bài đã học')) return;
    const result = await toggleLessonCompletion({
      lessonId: id,
      categoryId: item.closest('.category-block')?.getAttribute('data-cat-id') || '',
      done: completionButton.getAttribute('aria-pressed') !== 'true',
    });
    if (result.requiresAuth) return;
    const done = result.done;
    item.classList.toggle('completed', done);
    completionButton.setAttribute('aria-pressed', String(done));
    const lessonTitle = item.querySelector('.lesson-title')?.textContent?.trim() || id;
    completionButton.setAttribute('aria-label', `${done ? 'Đánh dấu chưa hoàn thành' : 'Đánh dấu hoàn thành'}: ${lessonTitle}`);
    updateAncestorCounts(item, data);
    renderStats();
    if (done) {
      announceLessonCompleted({ id, done, streak: currentStreakView().value });
    }
  });
}
