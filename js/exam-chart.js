// js/exam-chart.js — the mock exam's progress over attempts, drawn as inline SVG (no
// chart library): the estimated total (0–180) against the pass line at 90, and the three
// sections (0–60) against the 19-point floor, each with a text summary and a data table
// for screen readers. Used on the exam page and on Thống kê (js/stats-page.js).

import { PASS_SECTION, PASS_TOTAL, SCORED_SECTIONS, SECTION_MAX, TOTAL_MAX, attemptEstimate } from './exam-score.js';

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (ch) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[ch]));

/** "12/9" from an ISO time, in the app's own time zone for days (Asia/Tokyo). */
export function attemptDayLabel(iso) {
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return '';
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Tokyo', day: 'numeric', month: 'numeric' }).formatToParts(new Date(time));
  const value = (type) => parts.find((part) => part.type === type)?.value || '';
  return `${Number(value('day'))}/${Number(value('month'))}`;
}

/**
 * The points of the chart, oldest first: attempts whose estimate is complete, at most `limit`.
 * @returns {Array<{ id:string, at:string, label:string, total:number, pass:boolean, mode:string,
 *   sections: Record<string, number> }>}
 */
export function chartSeries(attempts, { limit = 12 } = {}) {
  return (Array.isArray(attempts) ? attempts : [])
    .filter((attempt) => !attempt?.jlpt_level || attempt.jlpt_level === 'N2')
    .map((attempt) => ({ attempt, estimate: attemptEstimate(attempt), at: Date.parse(attempt?.created_at) }))
    .filter(({ estimate, at }) => estimate?.complete && Number.isFinite(at))
    .sort((a, b) => a.at - b.at)
    .slice(-limit)
    .map(({ attempt, estimate, at }) => ({
      id: String(attempt.id || attempt.session_id || at),
      at: new Date(at).toISOString(),
      label: attemptDayLabel(new Date(at).toISOString()),
      sitting: String(attempt.source_file || ''),
      total: estimate.total,
      pass: estimate.pass === true,
      mode: attempt.mode === 'practice' ? 'practice' : 'real',
      sections: Object.fromEntries(SCORED_SECTIONS.map((section) => [section.id, estimate.sections[section.id].scaled])),
    }));
}

const WIDTH = 360;
const PAD = { left: 34, right: 12, top: 12, bottom: 26 };

function frame(height) {
  const plotW = WIDTH - PAD.left - PAD.right;
  const plotH = height - PAD.top - PAD.bottom;
  return { plotW, plotH, height };
}

function xAt(index, count, plotW) {
  return PAD.left + (count > 1 ? (index / (count - 1)) * plotW : plotW / 2);
}

function axisLabels(series, plotW, height) {
  // At most 6 dates, the newest always.
  const step = Math.max(1, Math.ceil(series.length / 6));
  return series.map((point, index) => ((index % step === 0 && series.length - 1 - index >= step / 2) || index === series.length - 1
    ? `<text class="exam-chart__axis" x="${xAt(index, series.length, plotW).toFixed(1)}" y="${height - 7}" text-anchor="middle">${esc(point.label)}</text>`
    : '')).join('');
}

function totalChart(series) {
  const { plotW, plotH, height } = frame(170);
  const y = (value) => PAD.top + plotH - (value / TOTAL_MAX) * plotH;
  const points = series.map((point, index) => `${xAt(index, series.length, plotW).toFixed(1)},${y(point.total).toFixed(1)}`);
  const label = `Tổng điểm ước tính qua ${series.length} lần thi: ${series.map((point) => `${point.label} ${point.total}/180`).join(', ')}. Vạch đỗ 90.`;
  return `<svg class="exam-chart exam-chart--total" viewBox="0 0 ${WIDTH} ${height}" role="img" aria-label="${esc(label)}">
    ${[0, 90, 180].map((value) => `<line class="exam-chart__grid" x1="${PAD.left}" x2="${WIDTH - PAD.right}" y1="${y(value).toFixed(1)}" y2="${y(value).toFixed(1)}" /><text class="exam-chart__axis" x="${PAD.left - 5}" y="${(y(value) + 4).toFixed(1)}" text-anchor="end">${value}</text>`).join('')}
    <line class="exam-chart__pass" x1="${PAD.left}" x2="${WIDTH - PAD.right}" y1="${y(PASS_TOTAL).toFixed(1)}" y2="${y(PASS_TOTAL).toFixed(1)}" />
    <text class="exam-chart__pass-label" x="${WIDTH - PAD.right}" y="${(y(PASS_TOTAL) - 4).toFixed(1)}" text-anchor="end">Đỗ ≥ 90</text>
    ${series.length > 1 ? `<polyline class="exam-chart__line" points="${points.join(' ')}" />` : ''}
    ${series.map((point, index) => `<circle class="exam-chart__dot" data-pass="${point.pass ? 'yes' : 'no'}"${point.mode === 'practice' ? ' data-practice' : ''} cx="${xAt(index, series.length, plotW).toFixed(1)}" cy="${y(point.total).toFixed(1)}" r="${index === series.length - 1 ? 5 : 3.5}" />`).join('')}
    ${axisLabels(series, plotW, height)}
  </svg>`;
}

const SECTION_CLASS = { language: 'language', reading: 'reading', listening: 'listening' };
/**
 * v58: each section has its own marker shape (and line dash, in the CSS), so the three are
 * told apart without colour — also with a single attempt, which draws no line.
 */
const SECTION_MARK = { language: '●', reading: '■', listening: '▲' };
function marker(sectionId, cx, cy) {
  const x = Number(cx);
  const y = Number(cy);
  if (sectionId === 'reading') return `<rect x="${(x - 3).toFixed(1)}" y="${(y - 3).toFixed(1)}" width="6" height="6" />`;
  if (sectionId === 'listening') return `<polygon points="${x.toFixed(1)},${(y - 4).toFixed(1)} ${(x + 3.6).toFixed(1)},${(y + 2.6).toFixed(1)} ${(x - 3.6).toFixed(1)},${(y + 2.6).toFixed(1)}" />`;
  return `<circle cx="${cx}" cy="${cy}" r="3" />`;
}

function sectionChart(series) {
  const { plotW, plotH, height } = frame(150);
  const y = (value) => PAD.top + plotH - (value / SECTION_MAX) * plotH;
  const label = `Điểm ước tính từng phần (0–60): ${SCORED_SECTIONS.map((section) => `${section.label} ${series.map((point) => point.sections[section.id]).join(', ')}`).join('; ')}. Mỗi phần cần từ 19.`;
  return `<svg class="exam-chart exam-chart--sections" viewBox="0 0 ${WIDTH} ${height}" role="img" aria-label="${esc(label)}">
    ${[0, 30, 60].map((value) => `<line class="exam-chart__grid" x1="${PAD.left}" x2="${WIDTH - PAD.right}" y1="${y(value).toFixed(1)}" y2="${y(value).toFixed(1)}" /><text class="exam-chart__axis" x="${PAD.left - 5}" y="${(y(value) + 4).toFixed(1)}" text-anchor="end">${value}</text>`).join('')}
    <line class="exam-chart__floor" x1="${PAD.left}" x2="${WIDTH - PAD.right}" y1="${y(PASS_SECTION).toFixed(1)}" y2="${y(PASS_SECTION).toFixed(1)}" />
    <text class="exam-chart__pass-label" x="${WIDTH - PAD.right}" y="${(y(PASS_SECTION) - 4).toFixed(1)}" text-anchor="end">Tối thiểu 19</text>
    ${SCORED_SECTIONS.map((section) => {
      const coords = series.map((point, index) => `${xAt(index, series.length, plotW).toFixed(1)},${y(point.sections[section.id]).toFixed(1)}`);
      return `<g class="exam-chart__series exam-chart__series--${SECTION_CLASS[section.id]}">
        ${series.length > 1 ? `<polyline points="${coords.join(' ')}" />` : ''}
        ${coords.map((coord) => { const [cx, cy] = coord.split(','); return marker(section.id, cx, cy); }).join('')}
      </g>`;
    }).join('')}
    ${axisLabels(series, plotW, height)}
  </svg>`;
}

/** One sentence on how the attempts went, newest against the first. */
export function chartSummary(series) {
  if (!series.length) return 'Chưa có lần thi nào đủ ba phần để vẽ biểu đồ.';
  const latest = series.at(-1);
  const verdict = latest.pass ? 'trên ngưỡng đỗ' : 'dưới ngưỡng đỗ';
  if (series.length === 1) return `Lần thi gần nhất: ${latest.total}/180 (ước tính), ${verdict}.`;
  const first = series[0];
  const change = latest.total - first.total;
  return `Lần gần nhất ${latest.total}/180 (ước tính), ${verdict}; ${change === 0 ? 'bằng' : change > 0 ? `tăng ${change} điểm so với` : `giảm ${-change} điểm so với`} lần ${first.label}.`;
}

/**
 * The progress block: summary, both charts, legend and a data table.
 * @param {Array<object>} attempts history entries (newest first or any order)
 * @param {{ headingId?: string, headingLevel?: number, title?: string }} [options]
 */
export function renderExamProgress(attempts, { headingId = 'exam-progress-title', headingLevel = 3, title = 'Tiến bộ qua các lần thi' } = {}) {
  const series = chartSeries(attempts);
  const h = Math.min(6, Math.max(2, headingLevel));
  if (!series.length) {
    return `<section class="exam-progress" aria-labelledby="${esc(headingId)}">
      <h${h} class="exam-progress__title" id="${esc(headingId)}">${esc(title)}</h${h}>
      <p class="exam-progress__summary">Làm một đề thi thử đủ ba phần để thấy điểm ước tính và đường tiến bộ ở đây.</p>
    </section>`;
  }
  const rows = [...series].reverse().map((point) => `<tr><th scope="row">${esc(point.label)}${point.sitting ? ` · ${esc(point.sitting)}` : ''}${point.mode === 'practice' ? ' · luyện' : ''}</th>${SCORED_SECTIONS.map((section) => `<td>${point.sections[section.id]}</td>`).join('')}<td>${point.total}</td><td>${point.pass ? 'Đạt' : 'Chưa đạt'}</td></tr>`).join('');
  return `<section class="exam-progress" aria-labelledby="${esc(headingId)}">
    <h${h} class="exam-progress__title" id="${esc(headingId)}">${esc(title)}</h${h}>
    <p class="exam-progress__summary" data-exam-progress-summary>${esc(chartSummary(series))}</p>
    <div class="exam-progress__charts">
      <figure class="exam-progress__figure"><figcaption>Tổng điểm (0–180)</figcaption>${totalChart(series)}</figure>
      <figure class="exam-progress__figure"><figcaption>Từng phần (0–60)</figcaption>${sectionChart(series)}
        <ul class="exam-chart__legend" aria-hidden="true">${SCORED_SECTIONS.map((section) => `<li class="exam-chart__key exam-chart__key--${SECTION_CLASS[section.id]}"><span class="exam-chart__mark" aria-hidden="true">${SECTION_MARK[section.id]}</span>${esc(section.label)}</li>`).join('')}</ul>
      </figure>
    </div>
    <details class="stats-table exam-progress__table">
      <summary>Xem dạng bảng</summary>
      <div class="stats-table__scroll" tabindex="0" role="region" aria-label="Bảng điểm ước tính các lần thi">
        <table>
          <caption class="sr-only">Điểm ước tính từng lần thi thử, lần mới nhất trước</caption>
          <thead><tr><th scope="col">Lần thi</th>${SCORED_SECTIONS.map((section) => `<th scope="col">${esc(section.label)}</th>`).join('')}<th scope="col">Tổng</th><th scope="col">Ước tính</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    </details>
    <p class="exam-progress__note">Điểm là <strong>ước tính</strong>: mỗi phần quy đổi tỷ lệ câu đúng ra thang 0–60. JLPT thật dùng điểm quy đổi không công bố, nên điểm thật có thể lệch.</p>
  </section>`;
}
