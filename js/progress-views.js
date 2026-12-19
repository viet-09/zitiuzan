// js/progress-views.js — v59: the views of "Mức sẵn sàng thi" (js/readiness.js), "Báo cáo
// tuần" (js/weekly-report.js) and "Thành tích" (js/achievements.js), as HTML strings plus
// the little wiring they need. Loaded with #/stats and #/profile, and after the first paint
// on the dashboard (never part of the first screen's code).
//
// Every chart or summary carries its words: levels are written out, not only drawn; tables
// have captions; the readiness pips and the achievement marks are decoration (aria-hidden).

import { getLessons, getProgressMap, getSettings } from './store.js';
import { remainingByCategory } from './study-plan.js';
import { learningState } from './learning-state.js';
import { activityLog } from './activity-log.js';
import { examHistoryStore } from './exam-history.js';
import { buildNotebook, notebookStore, summarizeNotebook } from './mistake-notebook.js';
import { getDueReviews, isRetentionEvidence } from './learning-engine.js';
import { tokyoDay } from './streak.js';
import { currentStreakView } from './streak-view.js';
import { longDate, shortDate } from './local-days.js';
import { BANDS, LEVELS, MIN_ACCURACY_ANSWERS, MIN_RECALL_ITEMS, SKILL_LABEL, assessReadiness } from './readiness.js';
import { REPORT_SKILLS, buildWeeklyReport, comparisonLabel, minutesText, shareText, weekLabel } from './weekly-report.js';
import {
  ACHIEVEMENTS, achievementFacts, createProgressMarks, evaluateAchievements, newlyEarned, toastText,
} from './achievements.js';

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (ch) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[ch]));

export const progressMarks = createProgressMarks();

/** What the three views read, gathered once. */
export function progressInputs(now = new Date()) {
  const settings = getSettings();
  const reviews = learningState.getReviews();
  const log = activityLog.read(now);
  const notebookEntries = buildNotebook(reviews, notebookStore.read(), now);
  return {
    now,
    today: tokyoDay(now),
    settings,
    lessons: getLessons(),
    progress: getProgressMap(),
    reviews,
    days: log.days,
    examHistory: examHistoryStore.get(),
    notebookEntries,
    notebookActive: summarizeNotebook(notebookEntries).active,
  };
}

export function readinessFrom(input) {
  return assessReadiness({
    today: input.today,
    examDate: input.settings.examTargetDate,
    now: input.now,
    categories: remainingByCategory(input.lessons, input.progress, input.settings.startWeeks),
    reviews: input.reviews,
    days: input.days,
    examHistory: input.examHistory,
    dueCount: getDueReviews(input.reviews.filter(isRetentionEvidence), input.now).length,
    notebookActive: input.notebookActive,
  });
}

// --- readiness -------------------------------------------------------------------

function timingText(timing) {
  switch (timing.status) {
    case 'upcoming': return `Kỳ thi ${longDate(timing.examDate)} · còn ${timing.daysLeft} ngày`;
    case 'exam-day': return `Hôm nay là ngày thi (${longDate(timing.examDate)})`;
    case 'past': return `Kỳ thi ${longDate(timing.examDate)} đã qua`;
    default: return 'Chưa đặt ngày thi · ước tính theo những gì bạn đã học';
  }
}

/** Four pips for a level (decoration: the level is written beside it). */
function pips(rank) {
  return `<span class="readiness-pips" aria-hidden="true">${[1, 2, 3, 4].map((n) => `<span${n <= rank ? ' class="is-on"' : ''}></span>`).join('')}</span>`;
}

function actionList(actions, className) {
  if (!actions.length) return '';
  return `<ol class="${className}">${actions.map((item) => `
    <li><a class="readiness-action" href="${esc(item.href)}" data-readiness-action="${esc(item.id)}">
      <strong>${esc(item.label)}</strong><span>${esc(item.detail)}</span><span class="readiness-action__go" aria-hidden="true">→</span>
    </a></li>`).join('')}</ol>`;
}

/** Nothing learned and nothing answered in any skill (v60: one sentence, not five empty rows). */
export function nothingYet(result) {
  return result.measured === 0 && !result.skills.some((row) => row.signals.coverage?.covered);
}

/** The #/stats section. */
export function renderReadinessSection(result) {
  const rank = BANDS[result.band].rank;
  return `
    <section class="stats-section readiness" id="readiness" aria-labelledby="stats-readiness-title" data-readiness-band="${esc(result.band)}">
      <header class="stats-section__head">
        <h2 id="stats-readiness-title">Mức sẵn sàng thi <span class="stats-section__sub">ước tính</span></h2>
        <p class="stats-section__summary" data-readiness-timing>${esc(timingText(result.timing))}</p>
      </header>
      <div class="readiness-band" data-band="${esc(result.band)}">
        <p class="readiness-band__label"><span class="readiness-band__kicker">Mức chung</span> <strong data-readiness-band-label>${esc(result.bandLabel)}</strong>${result.band === 'insufficient' ? '' : pips(rank)}</p>
        <p class="readiness-band__summary">${esc(result.summary)}</p>
        ${result.notes.length ? `<p class="readiness-band__note">${esc(result.notes.join(' '))}</p>` : ''}
      </div>
      ${nothingYet(result) ? `<p class="readiness-skills__empty" data-readiness-empty>Cả 5 kỹ năng (${esc(Object.values(SKILL_LABEL).join(', '))}) chưa có bài đã học hay câu trả lời nào để đo.</p>` : `<ul class="readiness-skills" aria-label="Mức sẵn sàng theo kỹ năng">
        ${result.skills.map((row) => `
        <li class="readiness-skill" data-level="${esc(row.level)}" data-skill="${esc(row.skill)}">
          <p class="readiness-skill__head"><span class="readiness-skill__name">${esc(SKILL_LABEL[row.skill])}</span>${row.level === 'unknown' ? '' : pips(LEVELS[row.level].rank)}<span class="readiness-skill__level">${esc(LEVELS[row.level].label)}</span></p>
          <p class="readiness-skill__reason">${esc(row.reason)}</p>
        </li>`).join('')}
      </ul>`}
      ${result.actions.length ? `<div class="readiness-next">
        <h3 class="readiness-next__title" id="readiness-next-title">Điều giúp nhiều nhất lúc này</h3>
        ${actionList(result.actions, 'readiness-actions')}
      </div>` : ''}
      <details class="readiness-basis">
        <summary>Ước tính thế nào</summary>
        <ul>
          <li>Mỗi kỹ năng dựa trên tối đa bốn nguồn: số bài đã học, trí nhớ FSRS của các mục đã học (từ ${MIN_RECALL_ITEMS} mục), độ chính xác 30 ngày qua (từ ${MIN_ACCURACY_ANSWERS} câu) và điểm thi thử gần đây. Có nguồn nào thì dùng nguồn đó; chỉ có số bài thì ghi "chưa đủ dữ liệu".</li>
          <li>Thi thử nặng nhất (40%), rồi độ chính xác (25%), trí nhớ (20%), số bài (15%). Một phần thi dưới 19/60 giữ kỹ năng đó ở mức "Cần củng cố", vì JLPT trượt nếu một phần dưới 19.</li>
          <li>Mức chung cần ít nhất ba kỹ năng đã đo, tính cả kỹ năng yếu nhất. Chưa có đề thi thử đủ ba phần trong 180 ngày thì mức chung không vượt quá "Gần sẵn sàng".</li>
          <li>Đây là chỉ báo để định hướng ôn tập, không phải điểm JLPT hay lời hứa đỗ.</li>
        </ul>
      </details>
    </section>`;
}

/** The dashboard's compact card (empty string when there is nothing to say yet). */
export function renderReadinessCard(result) {
  if (nothingYet(result)) return '';
  // The exam date is set in the plan right below the card, so the card names the next study step.
  const first = result.actions.find((item) => item.id !== 'set-date');
  return `
    <section class="readiness-mini" aria-labelledby="readiness-mini-title" data-readiness-band="${esc(result.band)}">
      <div class="readiness-mini__head">
        <p class="eyebrow"><span lang="ja">試験準備</span> · Mức sẵn sàng thi</p>
        <h3 class="readiness-mini__title" id="readiness-mini-title">${esc(result.bandLabel)}</h3>
      </div>
      <ul class="readiness-mini__skills" aria-label="Theo kỹ năng">
        ${result.skills.map((row) => `<li data-level="${esc(row.level)}"><span>${esc(SKILL_LABEL[row.skill])}</span><strong>${esc(LEVELS[row.level].label)}</strong></li>`).join('')}
      </ul>
      ${first ? `<p class="readiness-mini__next">Nên làm: <a href="${esc(first.href)}" data-readiness-action="${esc(first.id)}">${esc(first.label)}</a></p>` : ''}
      <a class="learn-link readiness-mini__more" href="#/stats">Xem chi tiết và cách ước tính</a>
    </section>`;
}

// --- weekly report -------------------------------------------------------------------

function delta(value, unit, { percentPoints = false } = {}) {
  if (value == null) return '';
  if (value === 0) return '<small class="week-delta" data-trend="same">bằng trước</small>';
  const amount = Math.abs(value);
  const words = percentPoints ? `${amount} điểm` : `${amount}${unit ? ` ${unit}` : ''}`;
  return `<small class="week-delta" data-trend="${value > 0 ? 'up' : 'down'}"><span aria-hidden="true">${value > 0 ? '+' : '−'}</span><span class="sr-only">${value > 0 ? 'nhiều hơn' : 'ít hơn'} </span>${esc(words)}</small>`;
}

export function weeklyFrom(input, offset = 0) {
  return buildWeeklyReport({ days: input.days, notebookEntries: input.notebookEntries, today: input.today, offset, notebookActive: input.notebookActive });
}

/** v60: an empty past week is "Tuần trước…", not "Tuần này…". */
export function emptyWeekText(report) {
  if (report.isCurrent) return 'Tuần này chưa có buổi học nào được ghi lại. Nghỉ ngơi cũng là một phần của việc học. Khi sẵn sàng, một phiên ngắn là đủ để bắt đầu lại.';
  return `${weekTitle(report)} không có buổi học nào được ghi lại. Nghỉ ngơi cũng là một phần của việc học.`;
}

function weekTitle(report) {
  if (report.offset === 0) return 'Tuần này';
  if (report.offset === -1) return 'Tuần trước';
  return `${-report.offset} tuần trước`;
}

/**
 * v60: nothing this week and nothing in the week it is compared with: a grid of zeros
 * "bằng trước" and a button to share them say nothing, so the section keeps its words alone.
 */
export function blankWeek(report) {
  return Boolean(report.empty && !report.previous.activeDays && !report.previous.answered && !report.fixedPrevious);
}

/** The #/stats section with its week navigation. */
export function renderWeeklySection(report, { streak = null } = {}) {
  const c = report.current;
  const against = comparisonLabel(report);
  const skillRows = REPORT_SKILLS.filter((skill) => c.bySkill[skill].answered || report.previous.bySkill[skill].answered);
  const blank = blankWeek(report);
  return `
    <section class="stats-section weekly-report" id="weekly-report" aria-labelledby="stats-week-title" data-week-start="${esc(report.start)}">
      <header class="stats-section__head weekly-report__head">
        <h2 id="stats-week-title">Báo cáo tuần</h2>
        <div class="weekly-report__nav" role="group" aria-label="Chọn tuần">
          <button type="button" class="week-nav-btn" data-week-step="-1"${report.canGoBack ? '' : ' disabled'} aria-label="Xem tuần trước đó"><span aria-hidden="true">←</span></button>
          <p class="weekly-report__range" data-week-range aria-live="polite"><strong>${esc(weekTitle(report))}</strong> <span>${esc(weekLabel(report))}${report.isCurrent ? ' · đến hôm nay' : ''}</span></p>
          <button type="button" class="week-nav-btn" data-week-step="1"${report.canGoForward ? '' : ' disabled'} aria-label="Xem tuần sau đó"><span aria-hidden="true">→</span></button>
        </div>
        <p class="stats-section__summary">Thứ Hai đến Chủ Nhật theo giờ Tokyo. So với ${esc(against)}.</p>
      </header>
      ${report.empty ? `<p class="weekly-report__empty">${esc(emptyWeekText(report))}</p>` : ''}
      ${blank ? '' : `<dl class="weekly-report__grid">
        <div><dt>Thời gian học</dt><dd>${esc(minutesText(c.minutes))} ${delta(report.deltas.minutes, 'phút')}</dd></div>
        <div><dt>Bài học xong</dt><dd>${c.lessons} ${delta(report.deltas.lessons, 'bài')}</dd></div>
        <div><dt>Câu trả lời</dt><dd>${c.answered}${c.accuracy == null ? '' : `<small> · đúng ${c.accuracy}%</small>`} ${delta(report.deltas.answered, 'câu')}</dd></div>
        <div><dt>Lỗi đã sửa</dt><dd>${report.fixed} ${delta(report.deltas.fixed, 'lỗi')}</dd></div>
        <div><dt>Ngày có học</dt><dd>${c.activeDays}<small>/${report.elapsedDays}</small>${report.restDays ? `<small> · ${report.restDays} ngày không học</small>` : ''}</dd></div>
        ${streak && report.isCurrent ? `<div><dt>Chuỗi hiện tại</dt><dd>${esc(streak.value)}<small> ngày</small></dd></div>` : ''}
      </dl>`}
      ${skillRows.length ? `<div class="stats-table weekly-report__skills"><div class="stats-table__scroll" tabindex="0" role="region" aria-label="Độ chính xác theo kỹ năng trong tuần">
        <table>
          <caption class="sr-only">Số câu và tỉ lệ đúng theo kỹ năng, tuần đang xem so với ${esc(against)}</caption>
          <thead><tr><th scope="col">Kỹ năng</th><th scope="col">Câu</th><th scope="col">Đúng</th><th scope="col">Trước đó</th></tr></thead>
          <tbody>${skillRows.map((skill) => {
            const now = c.bySkill[skill];
            const before = report.previous.bySkill[skill];
            return `<tr><th scope="row">${esc(SKILL_LABEL[skill])}</th><td>${now.answered}</td><td>${now.accuracy == null ? '—' : `${now.accuracy}%`}</td><td>${before.accuracy == null ? '—' : `${before.accuracy}%`}</td></tr>`;
          }).join('')}</tbody>
        </table>
      </div></div>` : ''}
      <ul class="weekly-report__notes">
        ${report.improvement ? `<li><strong>Tiến bộ nhất</strong><span>${esc(report.improvement.text)}</span></li>` : ''}
        ${report.weakest ? `<li><strong>Cần chú ý</strong><span>${esc(report.weakest.text)}</span></li>` : ''}
        <li><strong>${report.isCurrent ? 'Gợi ý tiếp theo' : 'Tuần tới nên'}</strong><span><a href="${esc(report.focus.href)}" data-week-focus>${esc(report.focus.label)}</a> · ${esc(report.focus.reason)}</span></li>
      </ul>
      ${blank ? '' : `<div class="weekly-report__share">
        <button type="button" class="study-btn" data-week-share>Chia sẻ báo cáo</button>
        <p class="weekly-report__share-note">Chỉ gồm các con số, không kèm tên hay tài khoản.</p>
        <p class="weekly-report__status" data-week-status role="status" aria-live="polite"></p>
        <textarea class="weekly-report__text" data-week-text readonly rows="7" aria-label="Báo cáo tuần dạng chữ" hidden>${esc(shareText(report))}</textarea>
      </div>`}
    </section>`;
}

/**
 * Share the report as plain text: the Web Share API where there is one, else the clipboard,
 * else the text shown selected so it can be copied by hand.
 */
export async function shareReport(report, section, nav = globalThis.navigator) {
  const text = shareText(report);
  const status = section?.querySelector('[data-week-status]');
  const say = (message) => { if (status) status.textContent = message; };
  if (typeof nav?.share === 'function') {
    try {
      await nav.share({ title: 'Báo cáo tuần · JLPT N2', text });
      say('Đã mở bảng chia sẻ.');
      return 'shared';
    } catch (error) {
      if (error?.name === 'AbortError') return 'cancelled';
    }
  }
  try {
    await nav.clipboard.writeText(text);
    say('Đã chép báo cáo. Dán vào nơi bạn muốn chia sẻ.');
    return 'copied';
  } catch {
    const area = section?.querySelector('[data-week-text]');
    if (area) {
      area.hidden = false;
      area.focus();
      area.select();
    }
    say('Không chép tự động được. Báo cáo đã được chọn sẵn bên dưới, hãy chép bằng tay.');
    return 'manual';
  }
}

/** The dashboard's recap of last week, on the first visits of a new week until dismissed. */
export function renderWeekRecap(report) {
  const c = report.current;
  return `
    <section class="week-recap" aria-labelledby="week-recap-title" data-week-start="${esc(report.start)}">
      <div class="week-recap__text">
        <p class="eyebrow"><span lang="ja">週間まとめ</span> · Báo cáo tuần trước</p>
        <h3 class="week-recap__title" id="week-recap-title">Tuần ${esc(shortDate(report.start))} – ${esc(shortDate(report.end))}: học ${c.activeDays}/7 ngày, ${esc(minutesText(c.minutes))}</h3>
        <p class="week-recap__line">${c.lessons} bài · ${c.answered} câu${c.accuracy == null ? '' : ` (đúng ${c.accuracy}%)`}${report.fixed ? ` · sửa ${report.fixed} lỗi` : ''}.${report.improvement ? ` Tiến bộ nhất: ${esc(report.improvement.text)}.` : ''}</p>
        <p class="week-recap__line">Tuần này nên: <a href="${esc(report.focus.href)}">${esc(report.focus.label)}</a></p>
      </div>
      <div class="week-recap__actions">
        <a class="study-btn" href="#/stats" data-week-recap-open>Xem báo cáo</a>
        <button type="button" class="link-btn week-recap__dismiss" data-week-recap-dismiss>Ẩn báo cáo này</button>
      </div>
    </section>`;
}

/** Last week's report when the dashboard should offer it, else null. */
export function recapToShow(input, marks = progressMarks.read()) {
  const report = weeklyFrom(input, -1);
  if (report.empty || marks.recap === report.start) return null;
  return report;
}

/**
 * Fill the dashboard's progress band: last week's recap (once per week, dismissible) and the
 * compact readiness card. `container` is the band; `onDismiss` puts the focus back.
 */
export function mountDashboardProgress(container, { now = new Date(), onDismiss = null } = {}) {
  if (!container?.isConnected) return;
  const input = progressInputs(now);
  const recap = recapToShow(input);
  const card = renderReadinessCard(readinessFrom(input));
  container.innerHTML = `${recap ? renderWeekRecap(recap) : ''}${card}`;
  container.hidden = !recap && !card;
  container.querySelector('[data-week-recap-dismiss]')?.addEventListener('click', () => {
    progressMarks.write({ ...progressMarks.read(), recap: recap.start });
    container.querySelector('.week-recap')?.remove();
    container.hidden = !container.children.length;
    onDismiss?.();
  });
}

// --- achievements ------------------------------------------------------------------

export function achievementsFrom(input) {
  return evaluateAchievements(achievementFacts({
    lessons: input.lessons,
    progress: input.progress,
    reviews: input.reviews,
    notebookEntries: input.notebookEntries,
    examHistory: input.examHistory,
    days: input.days,
    streak: currentStreakView(input.now).value,
    now: input.now,
  }));
}

function achievementItem(entry) {
  return `
        <li class="achievement" data-achievement="${esc(entry.id)}" data-earned="${entry.earned}" data-group="${esc(entry.group)}">
          <span class="achievement__mark" lang="ja" aria-hidden="true">${esc(entry.mark)}</span>
          <span class="achievement__body">
            <strong class="achievement__title">${esc(entry.title)}</strong>
            <span class="achievement__detail">${esc(entry.detail)}</span>
            ${entry.earned
              ? '<span class="achievement__state">Đã đạt</span>'
              : `<span class="achievement__state">Chưa đạt · ${entry.value}/${entry.target}</span>
            <progress class="achievement__progress" max="${entry.target}" value="${entry.value}" aria-label="${esc(`${entry.title}: ${entry.value} trên ${entry.target}`)}"></progress>`}
          </span>
        </li>`;
}

/**
 * Earned ones, then the next mark of each kind (the locked one of its group closest to done),
 * and the farther marks folded away (v60: a new learner used to scroll past 24 locked cards,
 * most at 0, before reaching the rest of the profile).
 */
export function achievementSplit(list) {
  const groups = [...new Set(ACHIEVEMENTS.map((entry) => entry.group))];
  const earned = list.filter((entry) => entry.earned);
  const next = groups.map((group) => list.filter((entry) => entry.group === group && !entry.earned)
    .sort((a, b) => b.progress - a.progress)[0]).filter(Boolean);
  const later = list.filter((entry) => !entry.earned && !next.includes(entry));
  return { earned, next, later };
}

/** The profile's section: earned first, the next mark of each kind, the farther ones folded. */
export function renderAchievementsSection(list, { preview = false } = {}) {
  const { earned, next, later } = achievementSplit(list);
  return `
    <section class="achievements" id="achievements" aria-labelledby="achievements-title">
      <header class="achievements__head">
        <h2 id="achievements-title" class="subheading">Thành tích</h2>
        <p class="achievements__count" data-achievements-count><strong>${earned.length}</strong>/${list.length} đã đạt</p>
      </header>
      <p class="achievements__help">${preview ? 'Trong lần xem thử, thành tích chỉ được tính trong tab này và không được lưu.' : 'Mỗi thành tích được tính từ chính việc học của bạn trên mọi thiết bị, không có hạn chót và không mất đi.'}</p>
      ${earned.length ? `<h3 class="achievements__group">Đã đạt</h3>
      <ul class="achievement-grid">${earned.map(achievementItem).join('')}
      </ul>` : ''}
      ${next.length ? `<h3 class="achievements__group">Mốc tiếp theo</h3>
      <ul class="achievement-grid">${next.map(achievementItem).join('')}
      </ul>` : ''}
      ${later.length ? `<details class="achievements__more">
        <summary>Các mốc xa hơn (${later.length})</summary>
        <ul class="achievement-grid">${later.map(achievementItem).join('')}
        </ul>
      </details>` : ''}
    </section>`;
}

const prefersReducedMotion = () => Boolean(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

export const TOAST_MS = 6500;

/** One quiet toast for what was just earned. Never more than one on screen. */
export function showAchievementToast(fresh, doc = globalThis.document) {
  const text = toastText(fresh);
  if (!text || !doc?.body) return null;
  doc.querySelector('.achievement-toast')?.remove();
  const toast = doc.createElement('div');
  toast.className = `achievement-toast${prefersReducedMotion() ? ' is-still' : ''}`;
  toast.setAttribute('role', 'status');
  toast.innerHTML = `
    <span class="achievement-toast__mark" lang="ja" aria-hidden="true">${esc(fresh[0].mark)}</span>
    <span class="achievement-toast__text"><span class="sr-only">Thành tích mới: </span><strong>${esc(text.title)}</strong><span>${esc(text.detail)}</span></span>
    <a class="achievement-toast__link" href="#/profile" data-achievement-toast-link>Xem</a>
    <button type="button" class="achievement-toast__close" aria-label="Đóng thông báo thành tích">×</button>`;
  const close = () => toast.remove();
  toast.querySelector('button').addEventListener('click', close);
  toast.querySelector('a').addEventListener('click', close);
  doc.body.append(toast);
  // v60: it does not vanish under a keyboard user who has moved into it (WCAG 2.2.1).
  let timer = setTimeout(close, TOAST_MS);
  toast.addEventListener('focusin', () => clearTimeout(timer));
  toast.addEventListener('focusout', (event) => {
    if (toast.contains(event.relatedTarget)) return;
    clearTimeout(timer);
    timer = setTimeout(close, TOAST_MS);
  });
  return toast;
}

/**
 * Work out the achievements, remember the new ones, and announce those in `announce` (the
 * groups the triggering study can have earned). Others are recorded quietly: an achievement
 * earned on another device and arriving with a sync is not news here. Returns the fresh ones.
 */
export function checkAchievements({ announce = [], now = new Date() } = {}) {
  if (!getLessons()) return [];
  const list = achievementsFrom(progressInputs(now));
  const { fresh, marks } = newlyEarned(list, progressMarks.read());
  if (!fresh.length && progressMarks.read().baselined) return [];
  progressMarks.write({ ...marks, recap: progressMarks.read().recap });
  const toAnnounce = fresh.filter((entry) => announce.includes(entry.group));
  if (toAnnounce.length) showAchievementToast(toAnnounce);
  return fresh;
}
