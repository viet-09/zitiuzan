// js/data-transfer.js — v75: the learner's own learning data, out and back in.
// JSON with an explicit schema, plus a readable Markdown summary and a CSV of
// mined sentences. Never the book/exam corpus, an in-progress sitting, sync
// queues, sessions, tutor chats or recordings; exam-sourced FSRS records are
// stripped of prompt/options/answers. Import previews first, then adds the file to
// what this device has (v90: it replaced it, and what an older file lacked was then
// removed from the whole account); where both have an entry, the later one stands.
// Undoing takes back what the import wrote, entry by entry, never what was studied
// since. Server-synced data still follows the existing merge rules at the next sync —
// this never promises to overwrite the server.

import { escapeHtml } from './html.js';
import { normalizeRecords } from './dictation-records.js';
import { hash } from './fsrs.js';
import { mergeNotebookItems, notebookSyncItems } from './mistake-notebook.js';
import { mergeReviewCollections } from './review-sync.js';
import { mergeShadowingItems, shadowingSyncItems } from './shadowing-store.js';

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
  ['n2_ai_practice_v1', 'Câu luyện do AI tạo', 'array'],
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
  return { v: 1, items: [...byId.values()] };
}

/**
 * Exam cards travel without their question (stripExamContent): a file's schedule goes onto the
 * card this device has. Without one it is left out, for the account's own copy to arrive whole.
 */
function mergeReviews(current, incoming) {
  const known = new Map((Array.isArray(current) ? current : []).map((review) => [review?.key, review]));
  return incoming.map((review) => (isExamCard(review) ? { ...known.get(review.key), guessed: undefined, ...review } : review))
    .filter((review) => !isExamCard(review) || review.prompt);
}

const listName = (value) => ['items', 'tracks', 'pairs', 'days'].find((name) => value?.[name] && typeof value[name] === 'object');
/** Sections that mean something only as a whole. */
const IN_ONE_PIECE = new Set(['n2_streak_v2', 'n2_learning_diagnostics_v1']);

/** A section as entries by id (a card, a lesson, a setting…), and entries as that section again. */
function entriesOf(key, value) {
  if (value == null) return {};
  if (IN_ONE_PIECE.has(key)) return { all: value };
  const list = value[listName(value)] || value;
  return Array.isArray(list) ? Object.fromEntries(list.map((item) => [item?.key || item?.id || JSON.stringify(item), item])) : list;
}
function withEntries(key, value, entries) {
  if (IN_ONE_PIECE.has(key)) return entries.all;
  const name = listName(value);
  const list = Array.isArray(name ? value[name] : value) ? Object.values(entries) : entries;
  return name ? { ...value, [name]: list } : list;
}

/** Both sides' entries by id; where both have one, the one with the greater `by` (its time, its score…) stands. */
function greater(mine, file, by) {
  const next = { ...mine };
  for (const [id, item] of Object.entries(file || {})) if (!next[id] || by(item) > by(next[id])) next[id] = item;
  return next;
}

/** As between devices (js/study-state-adapters.js): a later practice never lowers the best score of a track. */
function mergeDictation(mine, file) {
  const theirs = normalizeRecords(file).items;
  const items = greater(mine.items, theirs, (item) => Date.parse(item.t));
  for (const [id, b] of Object.entries(theirs)) {
    const a = mine.items?.[id];
    if (a) items[id] = { ...items[id], n: Math.max(a.n, b.n), best: Math.max(a.best, b.best), lines: greater(a.lines, b.lines, (row) => row?.[0]) };
  }
  return { ...mine, items };
}

/** Kept AI questions (v99): newest first, once per question, the store's cap of 60. */
function mergeAiPractice(mine, file) {
  const byId = new Map();
  for (const item of [...mine, ...file]) {
    if (!item?.id || typeof item.prompt !== 'string' || !Array.isArray(item.options)) continue;
    if (Date.parse(item.addedAt) > Date.parse(byId.get(item.id)?.addedAt) || !byId.has(item.id)) byId.set(item.id, item);
  }
  const questions = new Set();
  return [...byId.values()].sort((a, b) => (Date.parse(b.addedAt) || 0) - (Date.parse(a.addedAt) || 0))
    .filter((item) => {
      const question = `${item.prompt}\u0000${item.options.join('\u0000')}`;
      if (questions.has(question)) return false;
      questions.add(question);
      return true;
    }).slice(0, 60);
}

/** The sections where one of two copies of an entry is known to be the better one. */
const MERGES = {
  n2_mistake_notebook_v1: (mine, file) => ({
    ...mergeNotebookItems(mine, notebookSyncItems(file)).notebook,
    ...(file.marks && { marks: { ...file.marks, ...mine.marks } }), // the text of the lines marked hard to hear
  }),
  n2_mined_sentences_v1: mergeMined,
  n2_dictation_v1: mergeDictation,
  n2_exam_drill_v1: (mine, file) => greater(mine, file, (item) => item?.t),
  n2_activity_log_v1: (mine, file) => ({ ...mine, days: greater(mine.days, file.days, (day) => day?.s) }),
  n2_leech_clinic_v1: (mine, file) => ({ ...mine, items: greater(mine.items, file.items, (item) => item?.until) }),
  n2_confusable_evidence_v1: (mine, file) => ({ ...mine, pairs: greater(mine.pairs, file.pairs, (pair) => pair?.n) }),
  n2_shadowing_session_v1: (mine, file) => mergeShadowingItems(mine, shadowingSyncItems(file)) || mine,
  n2_ai_practice_v1: mergeAiPractice,
};

function afterImport(key, file, mine, storage) {
  if (key === 'n2_reviews_v1') return mergeReviewCollections(mine, mergeReviews(mine, file));
  // The study log of another device of this account counts here already.
  if (key === 'n2_activity_log_v1' && readJson(storage, 'n2_activity_remote_v1')?.logs?.[file.id]) return mine;
  if (mine == null) return file;
  if (MERGES[key]) return MERGES[key](mine, file);
  return withEntries(key, file, { ...entriesOf(key, mine), ...entriesOf(key, file) });
}

const stamp = (value) => (value === undefined ? '' : hash(JSON.stringify(value)));

/** The backup is what the import changed: { section: { entry id: [stamp of what it wrote, what was there, if anything] } }. */
export function applyImport(data, storage = globalThis.localStorage) {
  const changes = {};
  const texts = {};
  for (const [key, file] of Object.entries(data)) {
    const stored = readJson(storage, key);
    const mine = rightType(key, stored) ? stored : null;
    const next = afterImport(key, file, mine, storage);
    const [before, after] = [entriesOf(key, mine), entriesOf(key, next)];
    const ids = Object.keys({ ...before, ...after }).filter((id) => stamp(before[id]) !== stamp(after[id]));
    if (!ids.length) continue;
    changes[key] = Object.fromEntries(ids.map((id) => [id, [stamp(after[id]), ...(id in before ? [before[id]] : [])]]));
    texts[key] = JSON.stringify(next);
  }
  if (!Object.keys(texts).length) return; // the same file again: the first time can still be undone
  storage.setItem(BACKUP_KEY, JSON.stringify({ at: new Date().toISOString(), changes }));
  for (const [key, text] of Object.entries(texts)) storage.setItem(key, text);
}

/** A backup from before v90 holds whole sections: undoing with it would take newer things along. */
export const canUndoImport = (storage = globalThis.localStorage) => Boolean(readJson(storage, BACKUP_KEY)?.changes);

export function undoImport(storage = globalThis.localStorage) {
  if (!canUndoImport(storage)) return false;
  for (const [key, changed] of Object.entries(readJson(storage, BACKUP_KEY).changes)) {
    const now = readJson(storage, key);
    if (now == null) continue;
    const entries = { ...entriesOf(key, now) };
    for (const [id, [written, ...former]] of Object.entries(changed)) {
      if (stamp(entries[id]) !== written) continue; // used since
      if (former.length) [entries[id]] = former;
      else delete entries[id];
    }
    if (Object.keys(entries).length) storage.setItem(key, JSON.stringify(withEntries(key, now, entries)));
    else storage.removeItem(key);
  }
  storage.removeItem(BACKUP_KEY);
  return true;
}

export function summaryMarkdown(file) {
  const lines = ['# Dữ liệu học zitiuzan', '', `Xuất lúc: ${file.exportedAt || ''} · Phiên bản dữ liệu ${file.schema}`, ''];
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
    host.innerHTML = `
      <p class="settings-group__hint">Tiến độ, lịch ôn, sổ lỗi, điểm thi thử, cài đặt và câu đã lưu là của bạn. File xuất không chứa giáo trình, đề thi, mật khẩu hay bản ghi âm.</p>
      <div class="lp-actions">
        <button type="button" class="study-btn" data-data-export="json">Xuất JSON (đầy đủ)</button>
        <button type="button" class="study-btn" data-data-export="md">Markdown</button>
        <button type="button" class="study-btn" data-data-export="csv">CSV câu đã lưu</button>
      </div>
      <p class="settings-group__hint"><label>Nhập lại từ file JSON <input type="file" accept="application/json,.json" data-data-file></label></p>
      <div data-data-preview>${pending ? `
        <p class="settings-group__hint"><strong>Xem trước${pending.exportedAt ? ` · xuất lúc ${escapeHtml(pending.exportedAt.slice(0, 10))}` : ''}</strong> — áp dụng sẽ gộp các mục dưới đây vào máy này: mục có ở cả hai nơi giữ bản mới hơn, riêng cài đặt và số thống kê lấy theo file. Bạn hoàn tác được, và những gì học sau đó vẫn còn. Dữ liệu có đồng bộ vẫn theo quy tắc gộp hiện hành ở lần đồng bộ sau.</p>
        <ul class="nb-clinic-list">${previewImport(pending.data).map((row) => `<li>${escapeHtml(row.label)}<small>trong file ${row.incoming} · máy này ${row.current}</small></li>`).join('')}</ul>
        <div class="lp-actions"><button type="button" class="complete-modal-btn" data-data-apply>Áp dụng bản nhập</button>
        <button type="button" class="study-btn" data-data-cancel>Thôi</button></div>` : ''}</div>
      ${canUndoImport() ? '<div class="lp-actions"><button type="button" class="study-btn" data-data-undo>Hoàn tác lần nhập gần nhất</button></div>' : ''}
      <p class="settings-group__hint" role="status" data-data-status>${escapeHtml(message)}</p>`;
  };
  /** Every part of the app reads the new data after a reload, and an installed app has no reload button of its own. */
  const paintDone = (message) => {
    paint(`${message} Tải lại trang để mọi phần học đọc dữ liệu mới.`);
    host.querySelector('[data-data-status]').insertAdjacentHTML('afterend', '<div class="lp-actions"><button type="button" class="study-btn" data-data-reload>Tải lại trang</button></div>');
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
        paintDone('Đã nhập xong.');
      } catch { paint('Không ghi được dữ liệu (bộ nhớ trình duyệt đầy hoặc bị chặn). Dữ liệu cũ còn trong bản sao lưu.'); }
    } else if (target.closest('[data-data-cancel]')) { pending = null; paint(); }
    else if (target.closest('[data-data-undo]')) {
      if (undoImport()) paintDone('Đã hoàn tác. Những gì bạn học sau lần nhập vẫn giữ nguyên.');
      else paint('Không có bản sao lưu để hoàn tác.');
    }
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
