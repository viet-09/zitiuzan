// js/settings-dialog.js — "Cài đặt": the app's own settings.
// Appearance (Sáng / Tối / Theo hệ thống), the first-run guide, and the way
// into the AI settings, which js/gemini.js owns and loads only when asked for.

import { activateModalDialog } from './modal-dialog.js';
import { getThemeChoice, setThemeChoice } from './theme.js';
import { isPreview } from './preview-mode.js';
import { restartOnboarding } from './onboarding.js';

const THEME_OPTIONS = Object.freeze([
  { value: 'light', label: 'Sáng', jp: '昼' },
  { value: 'dark', label: 'Tối', jp: '夜' },
  { value: 'system', label: 'Theo hệ thống', jp: '自動' },
]);

let active = null;

export function closeAppSettings({ restoreFocus = true } = {}) {
  if (!active) return;
  const { overlay, dialog } = active;
  active = null;
  dialog.release({ restoreFocus });
  overlay.remove();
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
                <input type="radio" name="app-theme" value="${option.value}"${choice === option.value ? ' checked' : ''} data-theme-choice>
                <span class="theme-option__swatch theme-option__swatch--${option.value}" aria-hidden="true"><span lang="ja">${option.jp}</span></span>
                <span class="theme-option__label">${option.label}</span>
              </label>`).join('')}
          </div>
          <p class="settings-group__hint">“Theo hệ thống” tự đổi sáng/tối theo điện thoại hoặc máy tính của bạn.</p>
        </fieldset>
        ${isPreview() ? '' : `
        <section class="settings-group" aria-labelledby="app-settings-start">
          <h3 class="settings-group__title" id="app-settings-start"><span lang="ja">はじめに</span> · Bắt đầu</h3>
          <p class="settings-group__hint">Chọn lại kỳ thi, thời gian mỗi ngày và cách bắt đầu.</p>
          <button type="button" class="study-btn" data-settings-onboarding>Xem lại hướng dẫn bắt đầu</button>
        </section>`}
        <section class="settings-group" aria-labelledby="app-settings-ai">
          <h3 class="settings-group__title" id="app-settings-ai"><span lang="ja">AI</span> · Trợ lý AI</h3>
          <p class="settings-group__hint">Model cho hội thoại trực tiếp của gia sư và luyện nói.</p>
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
  active = { overlay, dialog };
  return overlay;
}
