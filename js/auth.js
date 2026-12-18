// js/auth.js
// The Google sign-in gate. A newcomer may also choose to look around first
// ("Xem thử không đăng nhập", js/preview-mode.js): preview saves nothing, and
// every account action asks for sign-in through js/auth-gate.js instead.

import { activateModalDialog } from './modal-dialog.js';
import { enterPreview, isPreview, wasPreviewChosen } from './preview-mode.js';
import { mountPreviewBar, showSignInPrompt, startGoogleSignIn } from './auth-gate.js';
import { navigate } from './router.js';

let activeDialog = null;
let dialogSequence = 0;
let previewBarMounted = false;

/** Switch this tab to preview and re-render the page from the empty preview state. */
function startPreview() {
  enterPreview();
  if (!previewBarMounted) {
    previewBarMounted = true;
    mountPreviewBar();
  }
  // The route on screen was rendered from localStorage before preview began.
  navigate(location.hash || '#/');
}

/**
 * Ask for sign-in. Signed out, this opens the gate (Google, or preview); in
 * preview it shows the compact prompt instead, because the visitor already
 * chose to look around. `options.reason` completes "Đăng nhập để …".
 * Returns `{ close(), element }`.
 */
export function openSignInGate(options = {}) {
  if (typeof document === 'undefined') return null;
  if (isPreview()) {
    const element = showSignInPrompt(options.reason || 'lưu tiến độ');
    return { close() { element?.remove(); }, element };
  }
  // A reload in a tab that chose preview stays in preview.
  if (wasPreviewChosen()) {
    startPreview();
    return { close() {}, element: null };
  }
  if (activeDialog) return activeDialog;

  const sequence = ++dialogSequence;
  const titleId = `signin-gate-title-${sequence}`;
  const isIphoneSafari = /iPhone|iPad|iPod/.test(navigator.userAgent) &&
    /Safari/.test(navigator.userAgent) && !/CriOS|FxiOS|EdgiOS/.test(navigator.userAgent);
  const isInstalled = window.matchMedia?.('(display-mode: standalone)').matches ||
    navigator.standalone === true;
  const installHint = isIphoneSafari && !isInstalled
    ? '<p class="auth-modal__install-hint">Muốn dùng như app trên iPhone? Trong Safari, bấm Chia sẻ → Thêm vào Màn hình chính.</p>'
    : '';

  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay auth-modal active';
  overlay.innerHTML = `
    <section class="modal-card auth-modal__card" role="dialog" aria-modal="true" aria-labelledby="${titleId}" aria-describedby="${titleId}-text">
      <header class="auth-modal__head">
        <p class="eyebrow"><span lang="ja">日本語総まとめ</span> · N2</p>
        <h2 id="${titleId}">Bắt đầu học N2</h2>
      </header>
      <div class="modal-body">
        <p id="${titleId}-text" class="auth-modal__lede">Lộ trình theo bộ sách 総まとめ: bài học mỗi ngày, ôn lỗi sai đúng lúc và thi thử JLPT.</p>
        <button type="button" class="auth-pill auth-modal__google" data-gate-action="google">
          <span class="auth-modal__g" aria-hidden="true">G</span> Đăng nhập bằng Google
        </button>
        <p class="auth-modal__fine">Lưu tiến độ, đồng bộ giữa các thiết bị và dùng gia sư AI.</p>
        <div class="auth-modal__divider" aria-hidden="true"><span>hoặc</span></div>
        <button type="button" class="auth-modal__link-btn" data-gate-action="preview">Xem thử không đăng nhập</button>
        <p class="auth-modal__fine">Xem giáo trình, đọc bài và thử làm câu hỏi. Bản xem thử không lưu lại gì.</p>
        ${installHint}
        <p class="profile-status" data-gate-status role="status" aria-live="polite"></p>
      </div>
    </section>`;

  document.body.appendChild(overlay);
  const status = overlay.querySelector('[data-gate-status]');
  const googleBtn = overlay.querySelector('[data-gate-action="google"]');
  const previewBtn = overlay.querySelector('[data-gate-action="preview"]');
  let modalDialog = null;
  let closed = false;

  function closeDialog({ restoreFocus = false } = {}) {
    if (closed) return;
    closed = true;
    modalDialog?.release({ restoreFocus });
    overlay.remove();
    activeDialog = null;
  }

  googleBtn.addEventListener('click', () => startGoogleSignIn({ button: googleBtn, status }));
  previewBtn.addEventListener('click', () => {
    closeDialog();
    startPreview();
  });

  // Escape is contained; leaving the gate is an explicit choice of one of its two buttons.
  modalDialog = activateModalDialog(overlay, { initialFocus: googleBtn });
  activeDialog = { close: closeDialog, element: overlay };
  return activeDialog;
}
