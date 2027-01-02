// js/settings-dialog.js — "Cài đặt": the app's own settings.
// Appearance (Sáng / Tối / Theo hệ thống), text size, Lịch ôn, the sync line with "Đồng bộ ngay"
// (also on the profile page: syncStatusMarkup / wireSyncStatus), the first-run guide,
// and the way into the AI settings, which js/gemini.js owns and loads only when asked for.

import { activateModalDialog } from './modal-dialog.js';
import { getTextSize, getThemeChoice, setTextSize, setThemeChoice } from './theme.js';
import { isPreview } from './preview-mode.js';
import { restartOnboarding } from './onboarding.js';
import { getSettings, setSettings } from './store.js';
import { BACKLOG_DAY_OPTIONS, NEW_LESSON_OPTIONS, RETENTION_OPTIONS, REVIEW_CAP_OPTIONS, normalizeScheduler } from './review-load.js';
import { announceStudyStateChange } from './account-storage.js';
import { STUDY_SYNC_STATUS_EVENT, getStudySyncStatus, redrawIfIdle, syncStatusText } from './study-state-sync.js';
import { queuedSyncCount, syncNow } from './sync.js';
import { SPEAK_LABEL_NOTE, getSpeech } from './speech.js';

const THEME_OPTIONS = Object.freeze([
  { value: 'light', label: 'Sáng', jp: '昼' },
  { value: 'dark', label: 'Tối', jp: '夜' },
  { value: 'system', label: 'Theo hệ thống', jp: '自動' },
]);
const TEXT_SIZES = Object.freeze({ normal: 'Vừa', large: 'Lớn', larger: 'Rất lớn' });

let active = null;

// --- v56 "Phát âm": what the 🔊 buttons read with, said once, here ---

/** The short line under the closed "Phát âm" section. */
export function speechSummaryText(status, voice = null) {
  if (status === 'yes') return `Giọng máy của thiết bị${voice?.name ? ` · ${voice.name}` : ''}`;
  if (status === 'no') return 'Thiết bị chưa có giọng tiếng Nhật';
  return 'Đang kiểm tra…';
}

/** What the 🔊 buttons read with, said once (js/speech.js). */
export function speechStatusText(status) {
  if (status === 'yes') {
    return `Nút 🔊 cạnh từ vựng và câu ví dụ đọc bằng giọng tiếng Nhật của thiết bị: ${SPEAK_LABEL_NOTE}. Tốc độ đọc theo tốc độ nghe bạn chọn ở bài nghe.`;
  }
  if (status === 'no') {
    return 'Thiết bị này chưa có giọng đọc tiếng Nhật, nên nút 🔊 và kiểu luyện “Nghe → chọn nghĩa” được ẩn. Có thể thêm giọng đọc tiếng Nhật: Windows — Cài đặt › Thời gian và ngôn ngữ › Giọng nói; iPhone, iPad, Mac — Trợ năng › Nội dung được đọc › Giọng nói; Android — Cài đặt › Chuyển văn bản thành giọng nói (tải dữ liệu tiếng Nhật). Sau đó tải lại trang.';
  }
  return 'Đang kiểm tra giọng đọc tiếng Nhật của thiết bị…';
}

/** "Phát âm", closed like "Lịch ôn": one line says whether the device can read Japanese. */
function speechMarkup() {
  const speech = getSpeech();
  return `
        <details class="settings-group settings-speech" data-settings-speech-group>
          <summary class="settings-group__title"><span lang="ja">発音</span> · Phát âm <span class="settings-summary__hint" data-settings-speech-summary>${speechSummaryText(speech.status, speech.voice())}</span></summary>
          <p class="settings-group__hint" data-settings-speech>${speechStatusText(speech.status)}</p>
          <button type="button" class="study-btn speak-btn speak-btn--text" data-speak="日本語の勉強、一緒にがんばりましょう。" aria-label="Nghe thử giọng đọc (${SPEAK_LABEL_NOTE})"><span aria-hidden="true">🔊</span> Nghe thử</button>
          <button type="button" class="study-btn" data-settings-speech-refresh>Kiểm tra lại giọng tiếng Nhật</button>
        </details>`;
}

// --- "Đồng bộ": one calm line, a manual button, and plain words when it cannot sync ---

const SYNC_HINT = 'Dấu trang, Sổ lỗi sai, câu đã lưu, chỗ đang học dở, thời gian học trong Thống kê, tốc độ nghe và cài đặt học tập theo tài khoản sang mọi máy. Giao diện và cỡ chữ giữ riêng từng máy.';
const SYNC_HINT_LOCAL = 'Bài đã học và lịch ôn đã theo tài khoản. Dấu trang, Sổ lỗi sai và cài đặt học tập hiện được lưu trên máy này.';

/** The sync panel (closed, its summary says where the sync stands), or '' in preview or signed out. */
export function syncStatusMarkup(status = getStudySyncStatus()) {
  if (!status || ['preview', 'signed-out'].includes(status.state)) return '';
  return `
        <details class="settings-group settings-sync" data-sync-panel>
          <summary class="settings-group__title"><span lang="ja">同期</span> · Đồng bộ <span class="settings-summary__hint" data-sync-status>${syncStatusText(status, { queued: queuedSyncCount(status.userId) })}</span></summary>
          <p class="settings-group__hint" data-sync-hint>${status.serverSupportsState === false ? SYNC_HINT_LOCAL : SYNC_HINT}</p>
          <button type="button" class="study-btn" data-sync-now>Đồng bộ ngay</button>
          <p class="settings-group__hint" role="status" aria-live="polite" data-sync-result></p>
        </details>`;
}

function syncResultText(result, status) {
  if (result.offline || status.state === 'offline') return 'Không có mạng. Thay đổi vẫn được giữ trên máy này và sẽ tự đồng bộ khi có mạng.';
  if (status.state === 'error') return 'Chưa đồng bộ được. Hãy thử lại sau ít phút.';
  if (result.pending > 0) return `Còn ${result.pending} thay đổi chưa đồng bộ. Ứng dụng sẽ tự thử lại.`;
  return 'Đã đồng bộ.';
}

/** Keeps the panel inside `root` current and wires its button; returns a cleanup. */
export function wireSyncStatus(root) {
  const panel = root?.querySelector?.('[data-sync-panel]');
  if (!panel) return () => {};
  const line = panel.querySelector('[data-sync-status]');
  const hint = panel.querySelector('[data-sync-hint]');
  const result = panel.querySelector('[data-sync-result]');
  const button = panel.querySelector('[data-sync-now]');
  const paint = () => {
    const status = getStudySyncStatus();
    if (['preview', 'signed-out'].includes(status.state)) {
      panel.hidden = true;
      return;
    }
    line.textContent = syncStatusText(status, { queued: queuedSyncCount(status.userId) });
    hint.textContent = status.serverSupportsState === false ? SYNC_HINT_LOCAL : SYNC_HINT;
  };
  // Busy is aria-disabled, not disabled: a disabled button drops the focus to the page,
  // where Escape and Tab no longer reach the dialog.
  let busy = false;
  const onClick = async () => {
    const { userId } = getStudySyncStatus();
    if (!userId || busy) return;
    busy = true;
    button.setAttribute('aria-disabled', 'true');
    result.textContent = '';
    line.textContent = 'Đang đồng bộ…';
    try {
      const outcome = await syncNow(userId);
      if (panel.isConnected) result.textContent = syncResultText(outcome, getStudySyncStatus());
    } finally {
      busy = false;
      button.removeAttribute('aria-disabled');
      paint();
    }
  };
  button.addEventListener('click', onClick);
  window.addEventListener(STUDY_SYNC_STATUS_EVENT, paint);
  window.addEventListener('online', paint);
  window.addEventListener('offline', paint);
  const timer = setInterval(paint, 30_000);
  return () => {
    clearInterval(timer);
    window.removeEventListener(STUDY_SYNC_STATUS_EVENT, paint);
    window.removeEventListener('online', paint);
    window.removeEventListener('offline', paint);
  };
}

const percent = (value) => `${Math.round(value * 100)}%`;
const selectMarkup = (options, current, label = (value) => String(value)) => options
  .map((value) => `<option value="${value}"${value === current ? ' selected' : ''}>${label(value)}</option>`).join('');

/** One short line under the closed section: "FSRS 90% · 100 mục/ngày". */
const schedulerSummary = (scheduler) => `${scheduler.fsrs ? `FSRS ${percent(scheduler.retention)}` : 'Cách cũ'} · ${scheduler.reviewsPerDay} mục/ngày`;

/** "Lịch ôn": the scheduler and the daily load (js/review-load.js). */
function schedulerMarkup(scheduler) {
  return `
        <details class="settings-group settings-scheduler" data-scheduler>
          <summary class="settings-group__title"><span lang="ja">復習</span> · Lịch ôn <span class="settings-summary__hint">${schedulerSummary(scheduler)}</span></summary>
          <label class="settings-check">
            <input type="checkbox" data-scheduler-field="fsrs"${scheduler.fsrs ? ' checked' : ''}>
            <span>Lịch ôn thông minh (FSRS)</span>
          </label>
          <p class="settings-group__hint" id="settings-fsrs-hint">Ước tính độ nhớ của từng mục để hẹn ôn đúng lúc sắp quên. Tắt để dùng cách cũ: mỗi lần đúng, khoảng ôn dài gấp 2,2 lần (tối đa 60 ngày).</p>
          <div class="settings-row">
            <label for="settings-retention">Mức nhớ mong muốn</label>
            <select id="settings-retention" data-scheduler-field="retention" aria-describedby="settings-retention-hint"${scheduler.fsrs ? '' : ' disabled'}>
              ${selectMarkup(RETENTION_OPTIONS, scheduler.retention, percent)}
            </select>
          </div>
          <p class="settings-group__hint" id="settings-retention-hint">Cao hơn thì nhớ chắc hơn nhưng phải ôn nhiều hơn. 90% là mức cân bằng.</p>
          <div class="settings-row">
            <label for="settings-review-cap">Ôn tối đa mỗi ngày</label>
            <select id="settings-review-cap" data-scheduler-field="reviewsPerDay">
              ${selectMarkup(REVIEW_CAP_OPTIONS, scheduler.reviewsPerDay, (value) => `${value} mục`)}
            </select>
          </div>
          <div class="settings-row">
            <label for="settings-new-cap">Bài mới tối đa mỗi ngày</label>
            <select id="settings-new-cap" data-scheduler-field="newLessonsPerDay">
              ${selectMarkup(NEW_LESSON_OPTIONS, scheduler.newLessonsPerDay, (value) => `${value} bài`)}
            </select>
          </div>
          <label class="settings-check">
            <input type="checkbox" data-scheduler-field="spreadBacklog"${scheduler.spreadBacklog ? ' checked' : ''}>
            <span>Chia đều phần ôn còn tồn sau những ngày nghỉ</span>
          </label>
          <div class="settings-row">
            <label for="settings-backlog-days">Chia trong</label>
            <select id="settings-backlog-days" data-scheduler-field="backlogDays"${scheduler.spreadBacklog ? '' : ' disabled'}>
              ${selectMarkup(BACKLOG_DAY_OPTIONS, scheduler.backlogDays, (value) => `${value} ngày`)}
            </select>
          </div>
          <p class="settings-group__hint">Ví dụ: 300 mục tồn chia trong 7 ngày thành khoảng 43 mục mỗi ngày, cùng với các mục đến hạn của ngày đó. Lịch ôn của từng mục không đổi.</p>
        </details>`;
}

/** Saves one changed scheduler control; returns the status line to announce. */
function saveSchedulerField(field, control) {
  const current = normalizeScheduler(getSettings().scheduler);
  const value = control.type === 'checkbox' ? control.checked : Number(control.value);
  const next = normalizeScheduler({ ...current, [field]: value });
  setSettings({ scheduler: next });
  announceStudyStateChange({ key: 'scheduler' });
  const messages = {
    fsrs: next.fsrs ? 'Đã bật lịch ôn thông minh (FSRS).' : 'Đã chuyển về lịch ôn cũ.',
    retention: `Mức nhớ mong muốn: ${percent(next.retention)}.`,
    reviewsPerDay: `Ôn tối đa ${next.reviewsPerDay} mục mỗi ngày.`,
    newLessonsPerDay: `Tối đa ${next.newLessonsPerDay} bài mới mỗi ngày.`,
    spreadBacklog: next.spreadBacklog ? 'Phần ôn còn tồn sẽ được chia đều.' : 'Phần ôn còn tồn không chia, chỉ theo giới hạn mỗi ngày.',
    backlogDays: `Chia phần ôn còn tồn trong ${next.backlogDays} ngày.`,
  };
  return { next, message: messages[field] || 'Đã lưu.' };
}

export function closeAppSettings({ restoreFocus = true } = {}) {
  if (!active) return;
  const { overlay, dialog, stopSync, planChanged } = active;
  active = null;
  stopSync?.();
  dialog.release({ restoreFocus });
  overlay.remove();
  if (planChanged) void redrawIfIdle(); // today's plan on the page under it follows
}

/** Open "Cài đặt". Returns the overlay element. */
export function openAppSettings() {
  if (typeof document === 'undefined') return null;
  if (active) return active.overlay;
  const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const choice = getThemeChoice();
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay app-settings active';
  overlay.innerHTML = `
    <section class="modal-card modal-card--compact" role="dialog" aria-modal="true" aria-labelledby="app-settings-title">
      <div class="modal-header">
        <h2 id="app-settings-title">Cài đặt</h2>
        <button type="button" class="modal-close" data-settings-close aria-label="Đóng cài đặt">&times;</button>
      </div>
      <div class="modal-body">
        <fieldset class="settings-group">
          <legend class="settings-group__title"><span lang="ja">表示</span> · Giao diện</legend>
          <div class="theme-options">
            ${THEME_OPTIONS.map((option) => `
              <label class="theme-option">
                <input type="radio" name="app-theme" value="${option.value}"${choice === option.value ? ' checked' : ''}${option.value === 'system' ? ' aria-describedby="app-settings-theme-hint"' : ''} data-theme-choice>
                <span class="theme-option__swatch theme-option__swatch--${option.value}" aria-hidden="true"><span lang="ja">${option.jp}</span></span>
                <span class="theme-option__label">${option.label}</span>
              </label>`).join('')}
          </div>
          <span class="sr-only" id="app-settings-theme-hint">Tự đổi sáng hoặc tối theo điện thoại hay máy tính của bạn.</span>
        </fieldset>
        <fieldset class="settings-group">
          <legend class="settings-group__title"><span lang="ja">文字</span> · Cỡ chữ</legend>
          <div class="theme-options">
            ${Object.entries(TEXT_SIZES).map(([value, label]) => `
              <label class="theme-option">
                <input type="radio" name="app-text-size" value="${value}"${getTextSize() === value ? ' checked' : ''} data-text-size>
                <span class="theme-option__sample" lang="ja" aria-hidden="true">あ</span>
                <span class="theme-option__label">${label}</span>
              </label>`).join('')}
          </div>
        </fieldset>
        ${schedulerMarkup(normalizeScheduler(getSettings().scheduler))}
        ${syncStatusMarkup()}
        ${speechMarkup()}
        <section class="settings-group" aria-labelledby="app-settings-offline">
          <h3 class="settings-group__title" id="app-settings-offline"><span lang="ja">オフライン</span> · Học ngoại tuyến</h3>
          <p class="settings-group__hint">Phần học cốt lõi đã sẵn sàng ngoại tuyến sau lần vào mạng đầu tiên. Thi thử, gia sư và luyện nói sẽ tải khi mạng tốt hoặc khi bạn mở lần đầu, để không tốn dữ liệu di động.</p>
          <div data-settings-packs></div>
        </section>
        ${isPreview() ? '' : `
        <section class="settings-group" aria-labelledby="app-settings-start">
          <h3 class="settings-group__title" id="app-settings-start"><span lang="ja">はじめに</span> · Bắt đầu</h3>
          <button type="button" class="study-btn" data-settings-onboarding aria-describedby="app-settings-start-hint">Xem lại hướng dẫn bắt đầu</button>
          <span class="sr-only" id="app-settings-start-hint">Chọn lại kỳ thi, thời gian mỗi ngày và cách bắt đầu.</span>
        </section>`}
        <section class="settings-group" aria-labelledby="app-settings-data">
          <h3 class="settings-group__title" id="app-settings-data"><span lang="ja">記録</span> · Dữ liệu của bạn</h3>
          <div data-settings-data></div>
        </section>
        <section class="settings-group" aria-labelledby="app-settings-ai">
          <h3 class="settings-group__title" id="app-settings-ai"><span lang="ja">AI</span> · Trợ lý AI</h3>
          <p class="settings-group__hint">Chọn phiên bản AI cho trò chuyện trực tiếp khi luyện nói.</p>
          <button type="button" class="study-btn" data-settings-ai>Cài đặt AI <span aria-hidden="true">→</span></button>
        </section>
      </div>
      <div class="modal-footer">
        <span class="settings-status" role="status" aria-live="polite" data-settings-live></span>
        <button type="button" class="complete-modal-btn" data-settings-close>Xong</button>
      </div>
    </section>`;
  document.body.append(overlay);
  const live = overlay.querySelector('[data-settings-live]');

  overlay.addEventListener('change', (event) => {
    const schedulerField = event.target.dataset?.schedulerField;
    if (schedulerField) {
      const { next, message } = saveSchedulerField(schedulerField, event.target);
      active.planChanged = true;
      overlay.querySelector('[data-scheduler-field="retention"]').disabled = !next.fsrs;
      overlay.querySelector('[data-scheduler-field="backlogDays"]').disabled = !next.spreadBacklog;
      live.textContent = message;
      const hint = overlay.querySelector('.settings-summary__hint');
      if (hint) hint.textContent = schedulerSummary(next);
      return;
    }
    if (event.target.matches('[data-text-size]')) {
      setTextSize(event.target.value);
      live.textContent = `Cỡ chữ: ${TEXT_SIZES[event.target.value]}`;
      return;
    }
    if (!event.target.matches('[data-theme-choice]')) return;
    const theme = setThemeChoice(event.target.value);
    live.textContent = event.target.value === 'system'
      ? `Theo hệ thống · đang ${theme === 'dark' ? 'tối' : 'sáng'}`
      : `Đã chuyển sang giao diện ${theme === 'dark' ? 'tối' : 'sáng'}`;
  });
  overlay.addEventListener('click', async (event) => {
    if (event.target === overlay || event.target.closest('[data-settings-close]')) {
      closeAppSettings();
      return;
    }
    if (event.target.closest('[data-settings-onboarding]')) {
      closeAppSettings({ restoreFocus: false });
      restartOnboarding();
      return;
    }
    if (event.target.closest('[data-settings-ai]')) {
      const button = event.target.closest('[data-settings-ai]');
      button.disabled = true;
      try {
        const { openSettings } = await import('./gemini.js');
        // Focus goes back to the masthead button first, so the AI dialog returns there too.
        closeAppSettings();
        openSettings();
      } catch {
        button.disabled = false;
        live.textContent = 'Chưa tải được phần cài đặt AI. Kiểm tra kết nối rồi thử lại.';
      }
    }
  });

  const dialog = activateModalDialog(overlay, {
    trigger,
    initialFocus: overlay.querySelector('[data-theme-choice]:checked'),
    onEscape: () => closeAppSettings(),
  });
  overlay.querySelector('[data-settings-speech-refresh]')?.addEventListener('click', () => {
    getSpeech().refresh({ final: true });
  });
  const stopVoice = getSpeech().onChange((status, voice) => {
    const line = overlay.querySelector('[data-settings-speech]');
    const summary = overlay.querySelector('[data-settings-speech-summary]');
    if (line) line.textContent = speechStatusText(status);
    if (summary) summary.textContent = speechSummaryText(status, voice);
  });
  const stopSyncStatus = wireSyncStatus(overlay);
  void import('./offline-packs.js').then((m) => m.mountOfflinePacks(overlay.querySelector('[data-settings-packs]'))).catch(() => {});
  void import('./data-transfer.js').then((m) => m.mountDataTransfer(overlay.querySelector('[data-settings-data]'))).catch(() => {});
  active = { overlay, dialog, stopSync: () => { stopVoice(); stopSyncStatus?.(); } };
  return overlay;
}
