// js/data-transfer.js — v75: the learner's own learning data, out and back in.
// JSON with an explicit schema, plus a readable Markdown summary and a CSV of
// mined sentences. Never the book/exam corpus, an in-progress sitting, sync
// queues, sessions, tutor chats or recordings; exam-sourced FSRS records are
// stripped of prompt/options/answers. Import previews first, backs the current
// state up, restores sections on this device (mined cards merge by their v74
// identity) and can be undone. Server-synced data still follows the existing
// merge rules at the next sync — this never promises to overwrite the server.

import { escapeHtml } from './html.js';

export const BACKUP_KEY = 'n2_import_backup_v1';
export const EXPORT_SCHEMA = 1;
const MAX_FILE = 5_000_000;
const SECTIONS = Object.freeze([
  ['n2_progress_v2', 'Bài đã học', 'object'],
  ['n2_reviews_v1', 'Thẻ ôn FSRS', 'array'],
  ['n2_mistake_notebook_v1', 'Sổ lỗi sai', 'object'],
  ['n2_exam_history_cache_v1', 'Lượt thi thử (điểm)', 'array'],
  ['n2_mined_sentences_v1', 'Câu đã lưu', 'object'],
  ['n2_settings_v2', 'Cài đặt', 'object'],
  ['n2_streak_v2', 'Chuỗi ngày học', 'object'],
  ['n2_activity_log_v1', 'Hoạt động học', 'object'],
  ['n2_bookmarks_v1', 'Bài đã đánh dấu', 'array'],
  ['n2_learning_prefs_v1', 'Tùy chọn học', 'object'],
  ['n2_dictation_v1', 'Nghe chép', 'object'],
  ['n2_exam_drill_v1', 'Luyện theo dạng', 'object'],
  ['n2_learning_diagnostics_v1', 'Chẩn đoán học tập', 'object'],
  ['n2_leech_clinic_v1', 'Phiên sửa mục cứng đầu', 'object'],
  ['n2_confusable_evidence_v1', 'Cặp dễ nhầm', 'object'],
  ['n2_shadowing_session_v1', 'Tự đánh giá shadowing', 'object'],
]);
export const EXPORT_KEYS = Object.freeze(SECTIONS.map(([key]) => key));
const LABEL = Object.fromEntries(SECTIONS.map(([key, label]) => [key, label]));
const TYPE = Object.fromEntries(SECTIONS.map(([key, , type]) => [key, type]));

const readJson = (storage, key) => {
  try { const raw = storage?.getItem(key); return raw == null ? null : JSON.parse(raw); } catch { return null; }
};
const rightType = (key, value) => (TYPE[key] === 'array' ? Array.isArray(value) : Boolean(value) && typeof value === 'object' && !Array.isArray(value));

const isExamCard = (review) => String(review?.lessonId || review?.key || '').startsWith('exam:');

function stripExamContent(reviews) {
  return reviews.map((review) => {
    if (!isExamCard(review)) return review;
    const { prompt, options, correctAnswer, correctIndex, selectedAnswer, explanation, evidence, knowledge, ...schedule } = review;
    return schedule;
  });
}

export function buildExport(storage = globalThis.localStorage, now = new Date()) {
  const data = {};
  for (const key of EXPORT_KEYS) {
    const value = readJson(storage, key);
    if (value != null && rightType(key, value)) data[key] = key === 'n2_reviews_v1' ? stripExamContent(value) : value;
  }
  return { app: 'zitiuzan', schema: EXPORT_SCHEMA, exportedAt: now.toISOString(), data };
}

export function parseImport(text) {
  if (String(text ?? '').length > MAX_FILE) return { ok: false, error: 'File quá lớn (trên 5 MB).' };
  let parsed;
  try { parsed = JSON.parse(text); } catch { return { ok: false, error: 'File không phải JSON hợp lệ.' }; }
  if (!parsed || typeof parsed !== 'object' || !parsed.data || typeof parsed.data !== 'object') {
    return { ok: false, error: 'File không có mục dữ liệu của zitiuzan.' };
  }
  if (parsed.app != null && parsed.app !== 'zitiuzan') return { ok: false, error: 'File này không phải bản xuất của zitiuzan.' };
  const schema = parsed.schema == null ? 0 : Number(parsed.schema);
  if (!Number.isInteger(schema) || schema < 0) return { ok: false, error: 'Phiên bản định dạng không đọc được.' };
  if (schema > EXPORT_SCHEMA) return { ok: false, error: 'File từ bản zitiuzan mới hơn. Cập nhật ứng dụng rồi nhập lại.' };
  const data = {};
  for (const key of EXPORT_KEYS) {
    if (key in parsed.data && rightType(key, parsed.data[key])) {
      data[key] = key === 'n2_reviews_v1' ? stripExamContent(parsed.data[key]) : parsed.data[key];
    }
  }
  if (!Object.keys(data).length) return { ok: false, error: 'File không chứa mục dữ liệu nào nhận diện được.' };
  return { ok: true, schema, exportedAt: String(parsed.exportedAt || ''), data };
}

export function sectionCount(key, value) {
  if (value == null) return 0;
  if (Array.isArray(value)) return value.length;
  if (Array.isArray(value.items)) return value.items.length;
  if (value.items && typeof value.items === 'object') return Object.keys(value.items).length;
  if (value.days && typeof value.days === 'object') return Object.keys(value.days).length;
  return Object.keys(value).length;
}

export const previewImport = (data, storage = globalThis.localStorage) => Object.keys(data).map((key) => ({
  key, label: LABEL[key] || key, incoming: sectionCount(key, data[key]), current: sectionCount(key, readJson(storage, key)),
}));

function mergeMined(current, incoming) {
  const byId = new Map();
  for (const item of [...(current?.items || []), ...(incoming?.items || [])]) {
    if (!item?.id) continue;
    const prior = byId.get(item.id);
    if (!prior || (Number(item.reviews) || 0) > (Number(prior.reviews) || 0)) byId.set(item.id, item);
  }
  return { v: 1, items: [...byId.values()].slice(0, 500) };
}

/**
 * Exam cards travel without their question (stripExamContent): a file's schedule goes onto the
 * card this device has. Without one it is left out, for the account's own copy to arrive whole.
 */
function mergeReviews(current, incoming) {
  const known = new Map((Array.isArray(current) ? current : []).map((review) => [review?.key, review]));
  return incoming.map((review) => (isExamCard(review) ? { ...known.get(review.key), ...review } : review))
    .filter((review) => !isExamCard(review) || review.prompt);
}

/**
 * The value a section becomes here, or null to leave it alone. A study log that another device
 * of this account still writes already counts here: under its id, two devices would overwrite
 * each other's days.
 */
function sectionAfterImport(key, value, storage) {
  if (key === 'n2_mined_sentences_v1') return mergeMined(readJson(storage, key), value);
  if (key === 'n2_reviews_v1') return mergeReviews(readJson(storage, key), value);
  if (key === 'n2_activity_log_v1' && readJson(storage, 'n2_activity_remote_v1')?.logs?.[value.id]) return null;
  return value;
}

export function applyImport(data, storage = globalThis.localStorage) {
  const backup = {};
  for (const key of Object.keys(data)) backup[key] = storage.getItem(key);
  storage.setItem(BACKUP_KEY, JSON.stringify({ at: new Date().toISOString(), sections: backup }));
  for (const [key, value] of Object.entries(data)) {
    const next = sectionAfterImport(key, value, storage);
    if (next) storage.setItem(key, JSON.stringify(next));
  }
}

export function undoImport(storage = globalThis.localStorage) {
  const backup = readJson(storage, BACKUP_KEY);
  if (!backup?.sections) return false;
  for (const [key, raw] of Object.entries(backup.sections)) {
    if (raw == null) storage.removeItem(key);
    else storage.setItem(key, raw);
  }
  storage.removeItem(BACKUP_KEY);
  return true;
}

export function summaryMarkdown(file) {
  const lines = ['# Dữ liệu học zitiuzan', '', `Xuất lúc: ${file.exportedAt || ''} · Định dạng schema ${file.schema}`, ''];
  for (const [key, label] of SECTIONS) if (key in file.data) lines.push(`- ${label}: ${sectionCount(key, file.data[key])}`);
  const mined = file.data.n2_mined_sentences_v1?.items || [];
  if (mined.length) {
    lines.push('', '## Câu đã lưu', '');
    for (const item of mined) lines.push(`- ${item.word ? `**${item.word}** — ` : ''}${item.text} (${item.lessonId})`);
  }
  lines.push('', 'Bản đầy đủ để khôi phục là file JSON cùng lần xuất này.');
  return lines.join('\n');
}

export function minedCsv(file) {
  const cell = (value) => `"${String(value ?? '').replace(/"/g, '""')}"`;
  const rows = [['id', 'kind', 'text', 'word', 'reading', 'meaning', 'lessonId', 'track', 'dueDay', 'reviews']];
  for (const item of file.data.n2_mined_sentences_v1?.items || []) {
    rows.push([item.id, item.kind, item.text, item.word, item.reading, item.meaning, item.lessonId, item.track, item.dueDay, item.reviews]);
  }
  return rows.map((row) => row.map(cell).join(',')).join('\n');
}

function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Settings → "Dữ liệu của bạn". */
export function mountDataTransfer(host) {
  if (!host) return;
  let pending = null;
  const paint = (message = '') => {
    const hasBackup = Boolean(readJson(globalThis.localStorage, BACKUP_KEY));
    host.innerHTML = `
      <p class="settings-group__hint">Tiến độ, lịch ôn, sổ lỗi, điểm thi thử, cài đặt và câu đã lưu là của bạn. File xuất không chứa giáo trình, đề thi, mật khẩu hay bản ghi âm.</p>
      <div class="lp-actions">
        <button type="button" class="study-btn" data-data-export="json">Xuất JSON (đầy đủ)</button>
        <button type="button" class="study-btn" data-data-export="md">Markdown</button>
        <button type="button" class="study-btn" data-data-export="csv">CSV câu đã lưu</button>
      </div>
      <p class="settings-group__hint"><label>Nhập lại từ file JSON <input type="file" accept="application/json,.json" data-data-file></label></p>
      <div data-data-preview>${pending ? `
        <p class="settings-group__hint"><strong>Xem trước${pending.exportedAt ? ` · xuất lúc ${escapeHtml(pending.exportedAt.slice(0, 10))}` : ''}</strong> — áp dụng sẽ khôi phục các mục dưới đây trên máy này (câu đã lưu được gộp, không trùng). Trạng thái hiện tại được sao lưu để hoàn tác. Dữ liệu có đồng bộ vẫn theo quy tắc gộp hiện hành ở lần đồng bộ sau.</p>
        <ul class="nb-clinic-list">${previewImport(pending.data).map((row) => `<li>${escapeHtml(row.label)}<small>trong file ${row.incoming} · máy này ${row.current}</small></li>`).join('')}</ul>
        <div class="lp-actions"><button type="button" class="complete-modal-btn" data-data-apply>Áp dụng bản nhập</button>
        <button type="button" class="study-btn" data-data-cancel>Thôi</button></div>` : ''}</div>
      ${hasBackup ? '<div class="lp-actions"><button type="button" class="study-btn" data-data-undo>Hoàn tác lần nhập gần nhất</button></div>' : ''}
      <p class="settings-group__hint" role="status" data-data-status>${escapeHtml(message)}</p>`;
  };
  host.addEventListener('click', (event) => {
    const target = event.target;
    const kind = target.closest('[data-data-export]')?.dataset.dataExport;
    if (kind) {
      const file = buildExport();
      const day = file.exportedAt.slice(0, 10);
      if (kind === 'json') download(`zitiuzan-data-${day}.json`, JSON.stringify(file, null, 2), 'application/json');
      else if (kind === 'md') download(`zitiuzan-data-${day}.md`, summaryMarkdown(file), 'text/markdown');
      else download(`zitiuzan-mined-${day}.csv`, minedCsv(file), 'text/csv');
      paint('Đã tạo file xuất.');
    } else if (target.closest('[data-data-apply]') && pending) {
      try {
        applyImport(pending.data);
        pending = null;
        paint('Đã nhập xong. Tải lại trang để mọi phần học đọc dữ liệu mới.');
        host.querySelector('[data-data-status]').insertAdjacentHTML('afterend', '<div class="lp-actions"><button type="button" class="study-btn" data-data-reload>Tải lại trang</button></div>');
      } catch { paint('Không ghi được dữ liệu (bộ nhớ trình duyệt đầy hoặc bị chặn). Dữ liệu cũ còn trong bản sao lưu.'); }
    } else if (target.closest('[data-data-cancel]')) { pending = null; paint(); }
    else if (target.closest('[data-data-undo]')) paint(undoImport() ? 'Đã hoàn tác. Tải lại trang để áp dụng.' : 'Không có bản sao lưu để hoàn tác.');
    else if (target.closest('[data-data-reload]')) location.reload();
  });
  host.addEventListener('change', async (event) => {
    if (!event.target.matches('[data-data-file]')) return;
    const file = event.target.files?.[0];
    if (!file) return;
    const parsed = parseImport(await file.text().catch(() => ''));
    pending = parsed.ok ? parsed : null;
    paint(parsed.ok ? '' : `Không nhập được: ${parsed.error} Dữ liệu hiện tại không đổi.`);
  });
  paint();
}
