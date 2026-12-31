// js/stats-page.js — #/stats. Charts are HTML/CSS/SVG with text summaries.

import { learningState } from './learning-state.js';
import { activityLog, ACTIVITY_CHANGED_EVENT } from './activity-log.js';
import {
  HEATMAP_WEEKS, SKILL_ORDER, TREND_WEEKS, buildHeatmap, dailySeries, recentAccuracy, weeklyBuckets,
} from './study-stats.js';
import { dayKey, longDate, shortDate, weekdayLong, weekdayShort } from './local-days.js';
import { getSettings } from './store.js';
import { averageRecall, forecastOutlook, normalizeScheduler, planReviewLoad } from './review-load.js';
import { currentStreakView } from './streak-view.js';
import { restDayBadge } from './streak.js';
import { activitySyncAvailable, getStudySyncStatus } from './study-state-sync.js';
import { examHistoryStore } from './exam-history.js';
import { typeProgress, typeResults } from './type-progress.js';
import { readExamDrills } from './study-state-adapters.js';
import { LANGUAGE_MONDAI } from './exam-score.js';
import { renderExamProgress } from './exam-chart.js';
import { renderLikelihood } from './exam-results.js';
import { progressInputs, readinessFrom, renderReadinessSection, renderWeeklySection, shareReport, weeklyFrom } from './progress-views.js';
import { buildDiagnosticsExport, diagnosticsStore, summarizeDiagnostics } from './learning-diagnostics.js';
import { calibrationReport } from './calibration.js';
import { buildNotebook, notebookStore, summarizeNotebook } from './mistake-notebook.js';
import { escapeHtml } from './html.js';

const SKILL_NAME = Object.freeze({ kanji: 'Hán tự', vocabulary: 'Từ vựng', grammar: 'Ngữ pháp', reading: 'Đọc hiểu', listening: 'Nghe hiểu', other: 'Khác' });
const SKILL_ABBR = Object.freeze({ kanji: 'HT', vocabulary: 'TV', grammar: 'NP', reading: 'ĐH', listening: 'NH', other: 'Khác' });

export function formatDuration(minutes) {
  const total = Math.max(0, Math.round(minutes));
  if (total < 60) return `${total} phút`;
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  return rest ? `${hours} giờ ${rest} phút` : `${hours} giờ`;
}

/** "Thứ Ba, 9/12: 25 phút · 2 bài · 14 câu (đúng 11)". */
export function describeDay(cell) {
  const parts = [];
  if (cell.minutes) parts.push(`${cell.minutes} phút`);
  if (cell.lessons) parts.push(`${cell.lessons} bài`);
  if (cell.answered) parts.push(`${cell.answered} câu (đúng ${cell.correct})`);
  const head = `${weekdayLong(cell.day)}, ${shortDate(cell.day)}`;
  return `${head}: ${parts.length ? parts.join(' · ') : 'chưa học'}${cell.estimated ? ' — ước tính' : ''}`;
}

// --- heatmap ---

function monthLabels(columns) {
  let previous = '';
  return columns.map((column, index) => {
    // Label a column when a month starts inside it (or the first column).
    const firstOfMonth = column.cells.find((cell) => cell.day.endsWith('-01'));
    const month = firstOfMonth ? firstOfMonth.day.slice(5, 7) : index === 0 ? column.start.slice(5, 7) : '';
    if (!month || month === previous) return '<span></span>';
    previous = month;
    return `<span>Th${Number(month)}</span>`;
  }).join('');
}

function renderHeatmap(heatmap) {
  const cells = heatmap.columns.flatMap((column) => column.cells);
  const activeCells = cells.filter((cell) => !cell.future);
  const { totals } = heatmap;
  const summary = totals.activeDays
    ? `Bạn có hoạt động học ${totals.activeDays} trên ${totals.days} ngày, tổng ${formatDuration(totals.minutes)}, ${totals.lessons} bài và ${totals.answered} câu trả lời.`
    : 'Chưa có hoạt động nào trong 16 tuần qua. Hoàn thành một bài hoặc một phiên ôn để bắt đầu ghi nhật ký.';
  const todayIndex = cells.findIndex((cell) => cell.day === dayKey());
  const rows = heatmap.columns.map((column) => {
    const days = column.cells.filter((cell) => !cell.future);
    return `<tr><th scope="row">${shortDate(column.start)}</th><td>${days.filter((cell) => cell.level).length}/${days.length}</td><td>${days.reduce((s, c) => s + (c.minutes || 0), 0)}</td><td>${days.reduce((s, c) => s + (c.lessons || 0), 0)}</td><td>${days.reduce((s, c) => s + (c.answered || 0), 0)}</td></tr>`;
  }).reverse().join('');
  return `
    <section class="stats-section stats-heatmap" aria-labelledby="stats-heatmap-title">
      <header class="stats-section__head">
        <h2 id="stats-heatmap-title">Lịch hoạt động <span class="stats-section__sub">16 tuần</span></h2>
        <p class="stats-section__summary" id="stats-heatmap-summary">${escapeHtml(summary)}</p>
      </header>
      <div class="heatmap">
        <div class="heatmap__months" aria-hidden="true">${monthLabels(heatmap.columns)}</div>
        <div class="heatmap__weekdays" aria-hidden="true">${['T2', '', 'T4', '', 'T6', '', 'CN'].map((d) => `<span>${d}</span>`).join('')}</div>
        <div class="heatmap__grid" role="group" tabindex="0" data-heatmap
          aria-label="Lịch 16 tuần, mỗi ô là một ngày. Dùng phím mũi tên để nghe từng ngày."
          aria-describedby="stats-heatmap-summary">
          ${cells.map((cell, index) => `<span class="heatmap__cell" data-level="${cell.level}"${cell.future ? ' data-future' : ''}${cell.estimated ? ' data-estimated' : ''} data-index="${index}"${cell.future ? '' : ` title="${escapeHtml(describeDay(cell))}"`}${index === todayIndex ? ' data-today' : ''}></span>`).join('')}
        </div>
      </div>
      <div class="heatmap__foot">
        <p class="heatmap__readout" aria-live="polite" data-heatmap-readout>${escapeHtml(activeCells.length ? describeDay(cells[todayIndex] || activeCells.at(-1)) : '')}</p>
        <p class="heatmap__legend" aria-hidden="true"><span>Ít</span>${[0, 1, 2, 3, 4].map((level) => `<span class="heatmap__cell" data-level="${level}"></span>`).join('')}<span>Nhiều</span></p>
      </div>
      <details class="stats-table">
        <summary>Xem dạng bảng theo tuần</summary>
        <div class="stats-table__scroll" tabindex="0" role="region" aria-label="Bảng hoạt động theo tuần">
          <table>
            <caption class="sr-only">Hoạt động học theo tuần, tuần mới nhất trước</caption>
            <thead><tr><th scope="col">Tuần từ</th><th scope="col">Ngày có học</th><th scope="col">Phút</th><th scope="col">Bài</th><th scope="col">Câu trả lời</th></tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      </details>
    </section>`;
}

// --- mistakes + accuracy ---

function renderMistakes(buckets) {
  const max = Math.max(1, ...buckets.map((bucket) => bucket.wrong));
  const totalWrong = buckets.reduce((sum, bucket) => sum + bucket.wrong, 0);
  const bySkill = {};
  for (const bucket of buckets) for (const [skill, count] of Object.entries(bucket.wrongBy)) bySkill[skill] = (bySkill[skill] || 0) + count;
  const top = Object.entries(bySkill).sort((a, b) => b[1] - a[1])[0];
  const skills = [...SKILL_ORDER, ...Object.keys(bySkill).filter((skill) => !SKILL_ORDER.includes(skill))];
  const summary = totalWrong
    ? `${totalWrong} câu sai trong 8 tuần; nhiều nhất ở ${SKILL_NAME[top[0]] || top[0]} (${top[1]} câu). Ôn đúng chỗ sai là cách lên điểm nhanh nhất.`
    : 'Chưa có câu sai nào trong 8 tuần qua.';
  const columns = buckets.map((bucket) => `
    <li class="mistake-col" data-bar="${Math.round((bucket.wrong / max) * 100)}">
      <span class="mistake-col__value">${bucket.wrong || ''}</span>
      <span class="mistake-col__stack">
        ${skills.filter((skill) => bucket.wrongBy[skill]).map((skill) => `<span data-cat="${skill}" data-grow="${bucket.wrongBy[skill]}"></span>`).join('')}
      </span>
      <span class="mistake-col__label">${shortDate(bucket.start)}</span>
    </li>`).join('');
  return `
    <section class="stats-section" aria-labelledby="stats-mistakes-title">
      <header class="stats-section__head">
        <h2 id="stats-mistakes-title">Lỗi sai theo kỹ năng <span class="stats-section__sub">8 tuần</span></h2>
        <p class="stats-section__summary">${escapeHtml(summary)}</p>
      </header>
      ${totalWrong ? `<ol class="mistake-chart" aria-hidden="true">${columns}</ol>
      <ul class="skill-legend" aria-hidden="true">${SKILL_ORDER.map((skill) => `<li data-cat="${skill}">${SKILL_NAME[skill]}</li>`).join('')}</ul>` : ''}
    </section>`;
}

function renderAccuracy(buckets) {
  const width = 360;
  const height = 170;
  const pad = { left: 38, right: 14, top: 12, bottom: 28 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;
  const x = (index) => pad.left + (buckets.length > 1 ? (index / (buckets.length - 1)) * plotW : plotW / 2);
  const y = (value) => pad.top + plotH - (value / 100) * plotH;
  const points = buckets.map((bucket, index) => ({ ...bucket, index })).filter((bucket) => bucket.accuracy != null);
  // Connect only consecutive weeks; a week without answers is a gap, not a slope.
  const segments = [];
  let current = [];
  buckets.forEach((bucket, index) => {
    if (bucket.accuracy == null) { if (current.length) segments.push(current); current = []; return; }
    current.push(`${x(index).toFixed(1)},${y(bucket.accuracy).toFixed(1)}`);
  });
  if (current.length) segments.push(current);
  const latest = points.at(-1);
  const first = points[0];
  const summary = points.length
    ? `Tuần gần nhất có dữ liệu: đúng ${latest.accuracy}%${points.length > 1 ? ` (${latest.accuracy - first.accuracy >= 0 ? 'tăng' : 'giảm'} ${Math.abs(latest.accuracy - first.accuracy)} điểm so với tuần ${shortDate(first.start)})` : ''}.`
    : 'Chưa có câu trả lời nào trong 8 tuần qua.';
  const label = points.length
    ? `Độ chính xác theo tuần: ${points.map((point) => `tuần ${shortDate(point.start)} ${point.accuracy}%`).join(', ')}.`
    : 'Biểu đồ độ chính xác trống.';
  return `
    <section class="stats-section" aria-labelledby="stats-accuracy-title">
      <header class="stats-section__head">
        <h2 id="stats-accuracy-title">Độ chính xác <span class="stats-section__sub">theo tuần</span></h2>
        <p class="stats-section__summary">${escapeHtml(summary)}</p>
      </header>
      ${points.length ? `<svg class="accuracy-chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeHtml(label)}">
        ${[0, 50, 100].map((value) => `<line class="accuracy-chart__grid" x1="${pad.left}" x2="${width - pad.right}" y1="${y(value)}" y2="${y(value)}" /><text class="accuracy-chart__axis" x="${pad.left - 6}" y="${y(value) + 4}" text-anchor="end">${value}%</text>`).join('')}
        ${segments.map((segment) => segment.length > 1 ? `<polyline class="accuracy-chart__line" points="${segment.join(' ')}" />` : '').join('')}
        ${points.map((point) => `<circle class="accuracy-chart__dot" cx="${x(point.index).toFixed(1)}" cy="${y(point.accuracy).toFixed(1)}" r="${point === latest ? 4.5 : 3}"${point.estimated ? ' data-estimated' : ''} />`).join('')}
        ${buckets.map((bucket, index) => (index % 2 === buckets.length % 2 || index === buckets.length - 1 ? `<text class="accuracy-chart__axis" x="${x(index).toFixed(1)}" y="${height - 6}" text-anchor="middle">${shortDate(bucket.start)}</text>` : '')).join('')}
      </svg>` : ''}
    </section>`;
}

function renderWeeklyTable(buckets) {
  const skills = SKILL_ORDER;
  return `
    <details class="stats-table">
      <summary>Xem bảng số liệu 8 tuần</summary>
      <div class="stats-table__scroll" tabindex="0" role="region" aria-label="Bảng lỗi sai và độ chính xác theo tuần">
        <table>
          <caption class="sr-only">Câu trả lời, độ chính xác và số câu sai theo kỹ năng, mỗi hàng một tuần</caption>
          <thead><tr><th scope="col">Tuần từ</th><th scope="col">Câu</th><th scope="col">Đúng</th>${skills.map((skill) => `<th scope="col"><abbr title="Sai · ${SKILL_NAME[skill]}">${SKILL_ABBR[skill]}</abbr></th>`).join('')}</tr></thead>
          <tbody>${[...buckets].reverse().map((bucket) => `<tr><th scope="row">${shortDate(bucket.start)}${bucket.estimated ? '*' : ''}</th><td>${bucket.answered}</td><td>${bucket.accuracy == null ? '—' : `${bucket.accuracy}%`}</td>${skills.map((skill) => `<td>${bucket.wrongBy[skill] || 0}</td>`).join('')}</tr>`).join('')}</tbody>
        </table>
      </div>
    </details>`;
}

// --- forecast ---

function forecastLabel(day, index) {
  // Short like its neighbours ("Mai", "T2"): "Hôm nay" was cut to "Hôm …" in a 390px column.
  if (index === 0) return { top: 'Nay', bottom: shortDate(day) };
  if (index === 1) return { top: 'Mai', bottom: shortDate(day) };
  return { top: weekdayShort(day), bottom: shortDate(day) };
}

function renderForecast(outlook, { plan, recall, scheduler }) {
  const forecast = outlook.forecast.slice(0, 7);
  const total = outlook.week1Total;
  const max = Math.max(1, ...forecast.map((day) => day.count));
  const peak = forecast.reduce((best, day) => (day.count > best.count ? day : best), forecast[0]);
  const parts = [];
  if (total) {
    parts.push(peak.count > forecast[0].count
      ? `${total} mục ôn theo kế hoạch trong 7 ngày (hôm nay ${forecast[0].count}); ngày nhiều nhất là ${weekdayLong(peak.day)} ${shortDate(peak.day)} với ${peak.count} mục.`
      : `${total} mục ôn theo kế hoạch trong 7 ngày, hôm nay ${forecast[0].count} mục.`);
  }
  else parts.push('Không có mục nào cần ôn trong 7 ngày tới.');
  if (plan.spread) parts.push(`Có ${plan.backlog} mục tồn từ trước, được chia khoảng ${plan.perDay} mục mỗi ngày trong ${plan.daysToClear} ngày.`);
  else if (plan.deferred.length) parts.push(`${plan.deferred.length} mục vượt giới hạn ${scheduler.reviewsPerDay} mục mỗi ngày được dời sang các ngày sau.`);
  const recallText = recall == null ? '' : `Ước tính bạn còn nhớ khoảng ${Math.round(recall * 100)}% các mục đã học (mục tiêu ${Math.round(scheduler.retention * 100)}%).`;
  const summary = parts.join(' ');
  const week2Text = outlook.week2Total
    ? `Tuần sau nữa (8–14 ngày tới): ${outlook.week2Total} mục theo kế hoạch, nhiều nhất ${weekdayLong(outlook.peakWeek2.day)} ${shortDate(outlook.peakWeek2.day)} (${outlook.peakWeek2.count} mục).${outlook.capDaysWeek2 ? ` Có ${outlook.capDaysWeek2} ngày chạm giới hạn ${scheduler.reviewsPerDay} mục mỗi ngày — cân nhắc giảm bài mới vài hôm nếu muốn nhẹ nhịp.` : ''}`
    : total ? 'Tuần sau nữa (8–14 ngày tới) chưa có mục nào đến hạn theo kế hoạch.' : '';
  return `
    <section class="stats-section" aria-labelledby="stats-forecast-title">
      <header class="stats-section__head">
        <h2 id="stats-forecast-title">Lịch ôn 7 ngày tới</h2>
        <p class="stats-section__summary" data-stats-forecast-summary>${escapeHtml(summary)}</p>
        ${week2Text ? `<p class="stats-section__summary" data-stats-forecast-week2>${escapeHtml(week2Text)}</p>` : ''}
        ${scheduler.fsrs && recallText ? `<p class="stats-section__summary stats-recall" data-stats-recall>${escapeHtml(recallText)}</p>` : ''}
      </header>
      ${total ? `<ol class="forecast" aria-label="Số mục ôn theo kế hoạch mỗi ngày">
        ${forecast.map((day, index) => {
          const label = forecastLabel(day.day, index);
          return `<li class="forecast__day${index === 0 ? ' is-today' : ''}" data-bar="${Math.round((day.count / max) * 100)}">
            <span class="sr-only">${index === 0 ? 'Hôm nay' : index === 1 ? 'Ngày mai' : weekdayLong(day.day)} ${shortDate(day.day)}: ${day.count} mục</span>
            <span class="forecast__count" aria-hidden="true">${day.count}</span>
            <span class="forecast__bar" aria-hidden="true"></span>
            <span class="forecast__label" aria-hidden="true"><strong>${label.top}</strong>${label.bottom}</span>
          </li>`;
        }).join('')}
      </ol>` : ''}
      ${forecast[0].count ? '<a class="complete-modal-btn stats-forecast__cta" href="#/session">Ôn các mục hôm nay</a>' : ''}
    </section>`;
}

// --- mock exams (v57) ---

/** v88: strongest/weakest question type over the latest answers. */
function renderTypeLine(history) {
  const results = typeResults({ drills: readExamDrills(), history });
  if (!results.length) return '';
  const known = LANGUAGE_MONDAI.map((type) => ({ ...type, ...typeProgress(results, type.key).recent }))
    .filter(({ total }) => total >= 5).sort((a, b) => b.right / b.total - a.right / a.total);
  const [best, worst] = [known[0], known.at(-1)];
  const name = ({ label, right, total }) => `<strong>${escapeHtml(label)}</strong> (đúng ${right}/${total})`;
  return `${known.length > 1 && best.right / best.total > worst.right / worst.total
    ? `<p class="stats-section__summary">Theo dạng câu, gần đây bạn chắc nhất ở ${name(best)}, yếu nhất ở ${name(worst)}.</p>` : ''}
      <p><a class="learn-link" href="#/exam/drill">Xem tiến bộ từng dạng câu</a></p>`;
}

/** Mock-exam estimated scores from the cached history. */
function renderExamSection(reviews, now) {
  const history = examHistoryStore.get();
  return `
    <section class="stats-section stats-exam" aria-labelledby="stats-exam-title">
      <header class="stats-section__head">
        <h2 id="stats-exam-title">Thi thử JLPT <span class="stats-section__sub">điểm ước tính</span></h2>
      </header>
      <div class="exam-results__progress">
        ${renderExamProgress(history, { headingId: 'stats-exam-progress', headingLevel: 3, title: 'Các lần thi gần đây' })}
        ${history.length ? renderLikelihood(history, { reviews, now, headingLevel: 3 }) : ''}
      </div>
      ${renderTypeLine(history)}
      <a class="study-btn stats-exam__cta" href="#/exam">${history.length ? 'Làm thêm một đề' : 'Làm đề thi thử'}</a>
    </section>`;
}


// --- v67 learning diagnostics ---

/** Local diagnostic aggregates with denominators. */
function renderDiagnostics(reviews, now) {
  const diagnostics = diagnosticsStore.read();
  const summary = summarizeDiagnostics(diagnostics);
  const cal = calibrationReport({ diagnostics, examHistory: examHistoryStore.get(), now });
  const calRows = cal.gate.criteria.map((c) => `<li><span>${escapeHtml(c.label)}</span><strong>${c.have}/${c.need} — ${c.met ? 'đạt' : `còn thiếu ${c.need - c.have}`}</strong></li>`).join('');
  const calibration = `
      <h3 class="subheading">Hiệu chỉnh lịch ôn</h3>
      <p class="stats-section__summary">${cal.gate.met
        ? 'Dữ liệu trên máy này đã đạt cổng cứng để mô tả độ khớp của lịch ôn. Lịch ôn và mức sẵn sàng vẫn không tự thay đổi: hiệu chỉnh thuật toán cần một bản riêng có rà soát bằng chứng.'
        : 'Chưa đủ dữ liệu để hiệu chỉnh. Lịch ôn FSRS và mức sẵn sàng giữ nguyên — hiệu chỉnh trên mẫu nhỏ dễ làm lịch tệ đi hơn là tốt lên. Cổng cứng cần đủ cả bốn:'}</p>
      <ul class="diagnostics-list">${calRows}
        ${cal.retention.n ? `<li><span>Nhớ thật (mô tả)</span><strong>${cal.retention.correct}/${cal.retention.n} đúng (${cal.retention.rate}%, khoảng tin cậy 95%: ${cal.retention.ci.low}–${cal.retention.ci.high}%)</strong></li>` : ''}
      </ul>
      ${cal.retention.n ? `<p class="stats-section__summary">Mục tiêu nhớ mặc định ${cal.targetPct}% ${cal.ciContainsTarget ? 'nằm trong' : 'nằm ngoài'} khoảng tin cậy trên. Đây là đối chiếu mô tả với mẫu số hiện có, không phải khuyến nghị đổi cài đặt và không hứa điểm thi.</p>` : ''}`;
  const notebook = summarizeNotebook(buildNotebook(reviews, notebookStore.read(), now));
  const pct = (value) => (value == null ? 'chưa đủ dữ liệu' : `${value}%`);
  const bucketRows = summary.retention.buckets.filter((bucket) => bucket.n)
    .map((bucket) => `<li><span>Khoảng hẹn ${escapeHtml(bucket.label)}</span><strong>${bucket.correct}/${bucket.n} đúng (${pct(bucket.rate)})</strong></li>`).join('');
  const skillRows = Object.entries(summary.retention.bySkill).filter(([, row]) => row.n)
    .map(([skill, row]) => `<li><span>${escapeHtml(SKILL_NAME[skill] || skill)}</span><strong>${row.correct}/${row.n} đúng (${pct(row.rate)})</strong></li>`).join('');
  const sessionText = [['study', 'Phiên học'], ['clinic', 'Phiên sửa mục cứng đầu'], ['cram', 'Luyện thêm (cram)']]
    .filter(([kind]) => summary.sessions[kind].started)
    .map(([kind, label]) => `${label}: hoàn thành ${summary.sessions[kind].completed}/${summary.sessions[kind].started} (${pct(summary.sessions[kind].rate)})`).join(' · ');
  return `
    <section class="stats-section stats-diagnostics" aria-labelledby="stats-diagnostics-title">
      <header class="stats-section__head">
        <h2 id="stats-diagnostics-title">Chẩn đoán học tập <span class="stats-section__sub">chỉ trên máy này</span></h2>
        <p class="stats-section__summary">Số đo tổng hợp từ ${escapeHtml(shortDate(summary.sinceDay))} (từ bản v67), lưu chỉ trên máy này và không gửi đi đâu. Lịch sử cũ không suy ra được các số này nên mẫu số bắt đầu từ 0 — đừng kết luận khi mẫu còn nhỏ.</p>
      </header>
      <ul class="diagnostics-list">
        <li><span>Nhớ thật khi đến hạn (true retention)</span><strong>${summary.retention.n ? `${summary.retention.correct}/${summary.retention.n} đúng (${pct(summary.retention.rate)})` : 'chưa có lượt ôn chín nào'}</strong></li>
        ${bucketRows}${skillRows}
        <li><span>Lỗi lặp lại</span><strong>${summary.repeatErrors.wrong ? `${summary.repeatErrors.repeat}/${summary.repeatErrors.wrong} câu sai là mục từng sai trước (${pct(summary.repeatErrors.rate)})` : 'chưa có câu sai nào trên mục đã học'}</strong></li>
        <li><span>Sổ lỗi sai hiện tại</span><strong>${notebook.active} đang sửa · ${notebook.learned} đã thuộc · ${notebook.leeches} câu khó</strong></li>
        ${sessionText ? `<li><span>Hoàn thành phiên</span><strong>${escapeHtml(sessionText)}</strong></li>` : ''}
        ${summary.cram.answered ? `<li><span>Luyện thêm (cram, không đổi lịch ôn)</span><strong>${summary.cram.correct}/${summary.cram.answered} đúng (${pct(summary.cram.rate)})</strong></li>` : ''}
      </ul>
      <p class="stats-section__summary">“Nhớ thật” chỉ tính lượt ôn đã hẹn từ 1 ngày trở lên và trả lời vào/sau ngày đến hạn; luyện lại trong ngày không tính. Mục tiêu nhớ trong Cài đặt để đối chiếu, không phải lời hứa điểm thi.</p>
      ${calibration}
      <button type="button" class="study-btn diagnostics-export" data-diagnostics-export>Tải chẩn đoán ẩn danh (JSON)</button>
      <p class="stats-section__summary" role="status" aria-live="polite" data-diagnostics-status></p>
    </section>`;
}

function bindDiagnostics(root, reviews, now) {
  root.querySelector('[data-diagnostics-export]')?.addEventListener('click', () => {
    const notebook = summarizeNotebook(buildNotebook(reviews, notebookStore.read(), now));
    const data = buildDiagnosticsExport({ diagnostics: diagnosticsStore.read(), notebook, now: new Date() });
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'zitiuzan-learning-diagnostics.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    const status = root.querySelector('[data-diagnostics-status]');
    if (status) status.textContent = 'Đã tải file chẩn đoán ẩn danh: chỉ số tổng hợp, không có câu hỏi, tài khoản hay thiết bị.';
  });
}

// --- page ---

/** Apply data-bar/data-grow via CSSOM (CSP: no inline styles). */
function applyBars(root) {
  root.querySelectorAll('[data-bar]').forEach((el) => el.style.setProperty('--bar', `${el.dataset.bar}%`));
  root.querySelectorAll('[data-grow]').forEach((el) => { el.style.flexGrow = el.dataset.grow; });
}

function bindHeatmap(root, cells) {
  const grid = root.querySelector('[data-heatmap]');
  const readout = root.querySelector('[data-heatmap-readout]');
  if (!grid || !readout) return;
  const past = cells.map((cell, index) => (cell.future ? -1 : index)).filter((index) => index >= 0);
  let selected = past.includes(cells.findIndex((cell) => cell.day === dayKey())) ? cells.findIndex((cell) => cell.day === dayKey()) : past.at(-1);
  const select = (index) => {
    if (index == null || cells[index]?.future) return;
    selected = index;
    grid.querySelectorAll('.is-selected').forEach((el) => el.classList.remove('is-selected'));
    grid.querySelector(`[data-index="${index}"]`)?.classList.add('is-selected');
    readout.textContent = describeDay(cells[index]);
  };
  grid.addEventListener('keydown', (event) => {
    const steps = { ArrowUp: -1, ArrowDown: 1, ArrowLeft: -7, ArrowRight: 7, Home: -Infinity, End: Infinity };
    if (!(event.key in steps)) return;
    event.preventDefault();
    const step = steps[event.key];
    if (step === -Infinity) return select(past[0]);
    if (step === Infinity) return select(past.at(-1));
    const next = selected + step;
    if (next >= 0 && next < cells.length && !cells[next].future) select(next);
  });
  grid.addEventListener('focus', () => select(selected));
  grid.addEventListener('blur', () => grid.querySelectorAll('.is-selected').forEach((el) => el.classList.remove('is-selected')));
  grid.addEventListener('click', (event) => {
    const index = Number(event.target.closest('[data-index]')?.dataset.index);
    if (Number.isInteger(index)) select(index);
  });
}

/** Whose activity this is: the account's devices, or this device alone. */
export function activityScope({ state = getStudySyncStatus().state, available = activitySyncAvailable() } = {}) {
  const account = !['preview', 'signed-out'].includes(state);
  if (account && available) return { everyDevice: true, lede: '16 tuần gần nhất, trên mọi thiết bị bạn đăng nhập.', where: 'trên mọi thiết bị của bạn' };
  return {
    everyDevice: false,
    lede: account ? '16 tuần gần nhất, chỉ gồm việc học trên thiết bị này.' : '16 tuần gần nhất, trên thiết bị này.',
    where: 'trên thiết bị này',
  };
}

/** v59: week shown, 0 = this week. */
let weekOffset = 0;

export function renderStatsPage(root) {
  weekOffset = 0;
  paintStats(root);
  // Another device's days arrive after the page is drawn (the sign-in pull, coming back to
  // the tab): drawn again in place, where the reader was, unless they are on the heatmap.
  const onActivity = (event) => {
    if (event.detail?.kind !== 'remote' || !root.isConnected) return;
    const active = document.activeElement;
    const onHeading = active?.matches?.('[data-route-heading]') && root.contains(active);
    if (root.contains(active) && !onHeading) return;
    const y = window.scrollY;
    paintStats(root);
    window.scrollTo(0, y);
    if (onHeading) root.querySelector('[data-route-heading]')?.focus({ preventScroll: true });
  };
  window.addEventListener(ACTIVITY_CHANGED_EVENT, onActivity);
  return { preserveScroll: false, cleanup: () => window.removeEventListener(ACTIVITY_CHANGED_EVENT, onActivity) };
}

function paintStats(root) {
  const now = new Date();
  const scope = activityScope();
  const log = activityLog.read(now);
  const reviews = learningState.getReviews();
  const series = dailySeries(log, reviews, { now, days: HEATMAP_WEEKS * 7 });
  const heatmap = buildHeatmap(series, { now, weeks: HEATMAP_WEEKS });
  const buckets = weeklyBuckets(series, { now, weeks: TREND_WEEKS });
  const scheduler = normalizeScheduler(getSettings().scheduler);
  const forecast = forecastOutlook(reviews, { now, settings: scheduler });
  const plan = planReviewLoad(reviews, { now, settings: scheduler });
  const recall = averageRecall(reviews, now);
  const accuracy = recentAccuracy(series, 30);
  const streakView = currentStreakView(now);
  const estimated = series.some((day) => day.estimated);
  const { totals } = heatmap;
  const progress = progressInputs(now);

  root.innerHTML = `
    <article class="stats-page">
      <header class="stats-page__head">
        <a class="back-btn" href="#/"><span aria-hidden="true">←</span> Hôm nay</a>
        <p class="eyebrow"><span lang="ja">学習記録</span> · Thống kê học tập</p>
        <h1 class="stats-page__title" data-route-heading tabindex="-1">Nhịp học của bạn</h1>
        <p class="stats-page__lede" data-activity-scope="${scope.everyDevice ? 'account' : 'device'}">${escapeHtml(scope.lede)}</p>
      </header>
      <dl class="stats-summary">
        <div><dt>Ngày có học</dt><dd>${totals.activeDays}<small>/${totals.days}</small></dd></div>
        <div class="stats-summary__streak"><dt>Chuỗi ngày học</dt><dd><span data-streak-value>${streakView.value}</span><small> ngày</small> <small class="streak-note" data-streak-note${streakView.note ? '' : ' hidden'}>${streakView.note ? `· ${escapeHtml(streakView.note)}` : ''}</small><span data-streak-rest-slot>${restDayBadge(streakView)}</span></dd></div>
        <div><dt>Thời gian học</dt><dd>${escapeHtml(formatDuration(totals.minutes))}</dd></div>
        <div><dt>Đúng · 30 ngày</dt><dd>${accuracy.accuracy == null ? '—' : `${accuracy.accuracy}%`}${accuracy.answered ? `<small> ${accuracy.answered} câu</small>` : ''}</dd></div>
      </dl>
      ${renderReadinessSection(readinessFrom(progress))}
      ${renderWeeklySection(weeklyFrom(progress, weekOffset), { streak: streakView })}
      ${renderHeatmap(heatmap)}
      <div class="stats-grid">
        ${renderMistakes(buckets)}
        ${renderAccuracy(buckets)}
      </div>
      ${renderWeeklyTable(buckets)}
      ${renderForecast(forecast, { plan, recall, scheduler })}
      ${renderExamSection(reviews, now)}
      ${renderDiagnostics(reviews, now)}
      <p class="stats-note">Số liệu ghi ${escapeHtml(scope.where)} từ ${escapeHtml(longDate(log.since))}${estimated ? '. Những ngày trước đó (đánh dấu * hoặc ô viền chấm) được ước tính từ lần trả lời gần nhất của từng câu, nên có thể thiếu' : ''}. Mỗi ngày tính theo giờ của thiết bị nơi bạn học. Thời gian học chỉ tính khi trang bài học, ôn tập, thi thử hoặc gia sư đang mở và bạn đang thao tác.</p>
    </article>`;
  applyBars(root);
  bindHeatmap(root, heatmap.columns.flatMap((column) => column.cells));
  bindWeekly(root, progress, streakView);
  bindDiagnostics(root, reviews, now);
}

/** Week navigation redraws the report alone, keeping the focus on the button pressed. */
function bindWeekly(root, progress, streak) {
  const section = root.querySelector('#weekly-report');
  if (!section) return;
  let report = weeklyFrom(progress, weekOffset);
  section.addEventListener('click', (event) => {
    const step = Number(event.target.closest('[data-week-step]')?.dataset.weekStep);
    if (step) {
      weekOffset = Math.min(0, weekOffset + step);
      report = weeklyFrom(progress, weekOffset);
      const holder = document.createElement('div');
      holder.innerHTML = renderWeeklySection(report, { streak });
      const fresh = holder.firstElementChild;
      section.replaceChildren(...fresh.childNodes);
      section.dataset.weekStart = report.start;
      const again = section.querySelector(`[data-week-step="${step}"]`);
      (again && !again.disabled ? again : section.querySelector('[data-week-step]:not([disabled])'))?.focus();
      return;
    }
    if (event.target.closest('[data-week-share]')) void shareReport(report, section);
  });
}

