// js/notices.js — v79: the dialog behind the masthead bell: what is new in the app, the form
// that sends a fault or an idea, and what became of the learner's earlier ones.
//
// A message goes straight into the app_feedback table with the learner's session. Column
// grants and row-level security let a browser write only its own message and context, and read
// only its own rows (supabase/migrations/20261222150000_feedback.sql). The maintainers read and
// answer them with scripts/feedback.mjs.

import { appVersion, isStandalone, lastErrorReport, routeLabel } from './app-health.js';
import { showSignInPrompt } from './auth-gate.js';
import { escapeHtml } from './html.js';
import { dayKey, shortDate } from './local-days.js';
import { activateModalDialog } from './modal-dialog.js';
import { FEEDBACK_WAITING_KEY, RELEASES, markReleasesSeen, paintBell } from './release-notes.js';
import { getClient, storedSessionUser } from './supabase.js';

const STATUS_LABELS = { new: 'Đã nhận', fixed: 'Đã sửa', wontfix: 'Không sửa' };

/** What is in the box, kept for when the dialog closes or the page reloads; it goes with the account's data. */
const DRAFT_KEY = 'n2_feedback_draft_v1';
const SEND_TIMEOUT_MS = 20_000;

let active = null;
let sending = false;

function keepDraft(text) {
  try { localStorage.setItem(DRAFT_KEY, text); } catch { /* storage full or blocked: the text stays in the box */ }
}

function readDraft() {
  try { return localStorage.getItem(DRAFT_KEY) || ''; } catch { return ''; }
}

const noteMarkup = ({ v, date, notes }) => `
  <article class="release-note">
    <h4>Bản v${v} <span>· ${shortDate(date)}</span></h4>
    <ul>${notes.map((note) => `<li>${escapeHtml(note)}</li>`).join('')}</ul>
  </article>`;

/** What goes along with a message, to find the fault: this copy of the app, the screen, the last error. */
function feedbackContext(error) {
  return {
    v: appVersion(),
    page: routeLabel(location.hash),
    screen: `${innerWidth}×${innerHeight}`,
    theme: document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light',
    installed: isStandalone(window),
    ua: navigator.userAgent.slice(0, 250),
    ...(error ? { error } : {}),
  };
}

function formMarkup(error) {
  return `
    <form class="settings-group feedback-form" aria-labelledby="notices-feedback" data-feedback-form>
      <h3 class="settings-group__title" id="notices-feedback"><span lang="ja">ご意見</span> · Báo lỗi / góp ý</h3>
      <label for="feedback-text">Bạn gặp lỗi gì, hay muốn app tốt hơn ở đâu?</label>
      <textarea id="feedback-text" rows="4" maxlength="2000" aria-describedby="feedback-context"></textarea>
      <p class="settings-group__hint" id="feedback-context">Gửi kèm để tìm lỗi: số bản v${escapeHtml(appVersion())}, trang đang mở, cỡ màn hình, giao diện, loại máy và trình duyệt, app đã cài hay chưa${error ? `, cùng lỗi vừa gặp (${escapeHtml(error)})` : ''}.</p>
      <div class="feedback-form__send">
        <button type="submit" class="complete-modal-btn">Gửi</button>
        <span class="settings-status" role="status" data-feedback-status></span>
      </div>
    </form>
    <section class="settings-group" aria-labelledby="notices-mine" data-feedback-mine hidden>
      <h3 class="settings-group__title" id="notices-mine"><span lang="ja">返信</span> · Góp ý của bạn</h3>
      <ul class="feedback-list"></ul>
    </section>`;
}

const guestMarkup = `
    <section class="settings-group" aria-labelledby="notices-feedback">
      <h3 class="settings-group__title" id="notices-feedback"><span lang="ja">ご意見</span> · Báo lỗi / góp ý</h3>
      <button type="button" class="study-btn" data-feedback-signin>Đăng nhập để gửi góp ý</button>
    </section>`;

const itemMarkup = ({ message, status, reply, created_at: sentAt }) => `
  <li class="feedback-item">
    <p>${escapeHtml(message)}</p>
    <p class="feedback-item__answer"><strong>${STATUS_LABELS[status] || STATUS_LABELS.new}</strong> · gửi ngày ${shortDate(dayKey(new Date(sentAt)))}${reply ? ` · ${escapeHtml(reply)}` : ''}</p>
  </li>`;

async function readMine() {
  const client = await getClient();
  const { data, error } = await client.from('app_feedback').select('id, message, status, reply, created_at').order('id', { ascending: false }).limit(10);
  if (error) throw error;
  return data;
}

const countWaiting = (rows) => rows.filter(({ status }) => status === 'new').length;

/** Lights the bell when a message that was waiting has been answered. js/app.js asks once, as the app starts. */
export async function checkReplies() {
  try {
    if (countWaiting(await readMine()) < Number(localStorage.getItem(FEEDBACK_WAITING_KEY))) paintBell({ replied: true });
  } catch (error) {
    console.warn('[feedback] could not look for answers:', error?.message || error);
  }
}

/** The learner's own messages and their answers; the section stays away when there are none to read. */
async function showMine() {
  try {
    const rows = await readMine();
    localStorage.setItem(FEEDBACK_WAITING_KEY, String(countWaiting(rows)));
    const section = active?.overlay.querySelector('[data-feedback-mine]');
    if (!section || !rows.length) return;
    section.querySelector('ul').innerHTML = rows.map(itemMarkup).join('');
    section.hidden = false;
  } catch (error) {
    console.warn('[feedback] could not read the answers:', error?.message || error);
  }
}

async function insertFeedback(row) {
  try {
    const client = await getClient();
    const { error } = await client.from('app_feedback').insert(row).abortSignal(AbortSignal.timeout?.(SEND_TIMEOUT_MS));
    if (error) throw error;
    return true;
  } catch (error) {
    console.warn('[feedback] not sent:', error?.message || error);
    return false;
  }
}

/** Writes the status line of the open form. */
function setStatus(text) {
  const form = active?.overlay.querySelector('[data-feedback-form]');
  if (!form) return;
  // Read-only, with the button left enabled: disabling it would drop the keyboard focus out of the dialog.
  form.querySelector('textarea').readOnly = sending;
  form.querySelector('[data-feedback-status]').textContent = sending ? 'Đang gửi…' : text;
}

/** Sends the message once, also when the dialog is closed or opened again meanwhile. */
async function sendMessage(box, error) {
  if (sending) return;
  const message = box.value.trim();
  if (!message) {
    setStatus('Viết vài chữ rồi bấm Gửi nhé.');
    box.focus();
    return;
  }
  sending = true;
  setStatus();
  const sent = await insertFeedback({ message, context: feedbackContext(error) });
  sending = false;
  if (!sent) {
    setStatus('Chưa gửi được. Kiểm tra mạng rồi bấm Gửi lại; chữ bạn gõ vẫn còn đây.');
    return;
  }
  keepDraft('');
  setStatus('Đã gửi, cảm ơn bạn! Trả lời sẽ hiện ở mục "Góp ý của bạn".');
  if (active) active.overlay.querySelector('textarea').value = '';
  void showMine();
}

function closeNotices({ restoreFocus = true } = {}) {
  if (!active) return;
  const { overlay, dialog } = active;
  active = null;
  dialog.release({ restoreFocus });
  overlay.remove();
}

/** Open "Thông báo". With `report` (the error toast, "Báo câu này") the form is ready to send and has the focus. */
export function openNotices({ trigger = null, report = '' } = {}) {
  if (active) return;
  const signedIn = Boolean(storedSessionUser());
  const error = lastErrorReport(); // the one the form names is the one it sends
  const [newest, ...earlier] = RELEASES;
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay notices active';
  overlay.innerHTML = `
    <section class="modal-card modal-card--compact" role="dialog" aria-modal="true" aria-labelledby="notices-title">
      <div class="modal-header">
        <h2 id="notices-title">Thông báo</h2>
        <button type="button" class="modal-close" data-notices-close aria-label="Đóng thông báo">&times;</button>
      </div>
      <div class="modal-body">
        <section class="settings-group" aria-labelledby="notices-new">
          <h3 class="settings-group__title" id="notices-new"><span lang="ja">お知らせ</span> · Có gì mới</h3>
          ${noteMarkup(newest)}
          <details class="release-earlier"><summary>Các bản trước</summary>${earlier.map(noteMarkup).join('')}</details>
        </section>
        ${signedIn ? formMarkup(error) : guestMarkup}
      </div>
    </section>`;
  overlay.addEventListener('input', (event) => keepDraft(event.target.value));
  overlay.addEventListener('submit', (event) => {
    event.preventDefault();
    void sendMessage(event.target.querySelector('textarea'), error);
  });
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay || event.target.closest('[data-notices-close]')) closeNotices();
    else if (event.target.closest('[data-feedback-signin]')) {
      closeNotices({ restoreFocus: false });
      showSignInPrompt('gửi góp ý');
    }
  });
  document.body.append(overlay);
  const box = overlay.querySelector('textarea');
  active = { overlay, dialog: activateModalDialog(overlay, { trigger, initialFocus: report ? box : null, onEscape: () => closeNotices() }) };
  if (signedIn) {
    const draft = readDraft();
    box.value = draft.includes(report) ? draft : `${draft}\n${report}`.trim();
    setStatus('');
    void showMine();
  }
  markReleasesSeen();
  paintBell();
}
