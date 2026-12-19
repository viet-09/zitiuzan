// js/auth-gate.js — what an account unlocks, asked for at the moment it matters.
//
// In preview (js/preview-mode.js) the learner browses freely; anything that
// would save to an account asks them to sign in instead:
//   · requireAccount(label) — call before an account action; false means a
//     compact sign-in prompt is now showing and the action must not run.
//   · accountRoute(name, render) — wraps a route renderer so preview shows a
//     short "this needs an account" page instead of the feature.
//   · mountPreviewBar() — the persistent "Đang xem thử" strip.

import { signInWithGoogle } from './supabase.js';
import { forgetPreviewChoice, isPreview, PREVIEW_CHANGED_EVENT } from './preview-mode.js';

/** Per-route copy for the preview placeholder pages. */
export const ACCOUNT_ROUTES = Object.freeze({
  review: { jp: '復習', title: 'Ôn tập theo lịch', text: 'Lịch ôn được tạo từ chính những câu bạn từng làm sai và lưu theo tài khoản, để mỗi ngày bạn ôn đúng chỗ cần ôn.' },
  session: { jp: '今日の学習', title: 'Phiên học hôm nay', text: 'Phiên học trộn bài mới với các câu đến hạn ôn của riêng bạn, nên cần tài khoản để ghi lại kết quả.' },
  exam: { jp: '模試', title: 'Thi thử JLPT N2', text: 'Đề thi thử được tải từ máy chủ, chấm điểm theo tài khoản và góp vào mức sẵn sàng JLPT của bạn.' },
  tutor: { jp: '教師AI', title: 'Gia sư AI', text: 'Gia sư AI chạy qua máy chủ và dựa trên các lỗi sai của bạn để giải thích, nên chỉ dùng được khi đã đăng nhập.' },
  voice: { jp: '会話', title: 'Luyện nói', text: 'Luyện hội thoại với AI chạy qua máy chủ và lưu bản ghi theo tài khoản, nên cần đăng nhập.' },
  leaderboard: { jp: 'ランキング', title: 'Bảng xếp hạng', text: 'Bảng xếp hạng so chuỗi ngày học giữa những người học có tài khoản.' },
  profile: { jp: 'プロフィール', title: 'Hồ sơ cá nhân', text: 'Hồ sơ, ảnh đại diện và thú cưng học tập gắn với tài khoản Google của bạn.' },
  mistakes: { jp: '間違いノート', title: 'Sổ lỗi sai', text: 'Sổ lỗi sai gom mọi câu bạn từng làm sai và theo dõi đến khi bạn trả lời đúng ba lần liên tiếp, nên cần tài khoản để lưu.' },
  stats: { jp: '統計', title: 'Thống kê học tập', text: 'Thống kê được tính từ thời gian học và các câu trả lời đã lưu trong tài khoản của bạn.' },
});

const BENEFITS = [
  'Lưu tiến độ và đồng bộ giữa điện thoại, máy tính',
  'Lịch ôn lỗi sai tự động, đúng lúc sắp quên',
  'Gia sư AI, luyện nói và thi thử JLPT',
];

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]));
}

/** Leave preview for Google. The tab forgets preview first, so a cancelled sign-in shows the gate again. */
export async function startGoogleSignIn({ button = null, status = null } = {}) {
  if (button) button.disabled = true;
  if (status) {
    status.textContent = 'Đang chuyển tới Google…';
    status.classList.remove('is-error');
  }
  forgetPreviewChoice();
  try {
    await signInWithGoogle();
  } catch (error) {
    if (status) {
      status.textContent = error instanceof Error && error.message ? error.message : 'Không mở được đăng nhập Google. Thử lại sau nhé.';
      status.classList.add('is-error');
    }
    if (button) button.disabled = false;
  }
}

// --- compact prompt ------------------------------------------------------------

let activePrompt = null;

export function closeSignInPrompt({ restoreFocus = true } = {}) {
  if (!activePrompt) return;
  const { element, returnFocus, onKey } = activePrompt;
  activePrompt = null;
  document.removeEventListener('keydown', onKey, true);
  element.remove();
  if (restoreFocus && returnFocus instanceof HTMLElement && returnFocus.isConnected) returnFocus.focus({ preventScroll: true });
}

/**
 * A small, non-blocking card above the tab bar: "Đăng nhập để …".
 * `label` completes the sentence, e.g. 'đánh dấu bài đã học'.
 */
export function showSignInPrompt(label = 'lưu tiến độ') {
  if (typeof document === 'undefined') return null;
  const returnFocus = activePrompt?.returnFocus || document.activeElement;
  closeSignInPrompt({ restoreFocus: false });
  const element = document.createElement('section');
  element.className = 'signin-nudge';
  element.setAttribute('role', 'dialog');
  element.setAttribute('aria-modal', 'false');
  element.setAttribute('aria-labelledby', 'signin-nudge-title');
  element.setAttribute('aria-describedby', 'signin-nudge-text');
  element.innerHTML = `
    <span class="signin-nudge__seal" lang="ja" aria-hidden="true">保存</span>
    <div class="signin-nudge__copy">
      <h2 id="signin-nudge-title">Đăng nhập để ${escapeHtml(label)}</h2>
      <p id="signin-nudge-text">Bản xem thử không lưu lại gì. Đăng nhập Google để giữ tiến độ, lịch ôn và mở gia sư AI.</p>
      <p class="signin-nudge__status" data-nudge-status role="status" aria-live="polite"></p>
    </div>
    <div class="signin-nudge__actions">
      <button type="button" class="complete-modal-btn" data-nudge-google>Đăng nhập bằng Google</button>
      <button type="button" class="signin-nudge__later" data-nudge-close>Để sau</button>
    </div>`;
  document.body.append(element);
  const google = element.querySelector('[data-nudge-google]');
  google.addEventListener('click', () => startGoogleSignIn({ button: google, status: element.querySelector('[data-nudge-status]') }));
  element.querySelector('[data-nudge-close]').addEventListener('click', () => closeSignInPrompt());
  const onKey = (event) => {
    if (event.key === 'Escape' && activePrompt?.element.contains(document.activeElement)) {
      event.preventDefault();
      closeSignInPrompt();
    }
  };
  document.addEventListener('keydown', onKey, true);
  activePrompt = { element, returnFocus, onKey };
  // Next frame: the click that asked must not land on the new button.
  requestAnimationFrame(() => google.focus({ preventScroll: true }));
  return element;
}

/**
 * Guard for an account action. Returns true when it may run; in preview it
 * shows the sign-in prompt and returns false.
 */
export function requireAccount(label) {
  if (!isPreview()) return true;
  showSignInPrompt(label);
  return false;
}

// --- placeholder page for account routes -----------------------------------------

export function renderAccountRequired(root, routeName) {
  const copy = ACCOUNT_ROUTES[routeName] || ACCOUNT_ROUTES.profile;
  root.innerHTML = `
    <section class="account-required" aria-labelledby="account-required-title">
      <p class="eyebrow"><span lang="ja">${escapeHtml(copy.jp)}</span> · Cần tài khoản</p>
      <h1 id="account-required-title" class="account-required__title" data-route-heading>${escapeHtml(copy.title)}</h1>
      <p class="account-required__text">${escapeHtml(copy.text)}</p>
      <ul class="account-required__benefits">${BENEFITS.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul>
      <div class="account-required__actions">
        <button type="button" class="complete-modal-btn" data-account-google>Đăng nhập bằng Google</button>
        <a class="study-btn" href="#/curriculum">Tiếp tục xem giáo trình</a>
      </div>
      <p class="profile-status" data-account-status role="status" aria-live="polite"></p>
      <p class="account-required__note">Miễn phí. Chỉ dùng tên và ảnh Google để hiện trên hồ sơ của bạn.</p>
    </section>`;
  const button = root.querySelector('[data-account-google]');
  button.addEventListener('click', () => startGoogleSignIn({ button, status: root.querySelector('[data-account-status]') }));
  return { preserveScroll: false };
}

/** Wrap a route renderer: preview shows the placeholder instead. */
export function accountRoute(routeName, render) {
  return (root, ...args) => (isPreview() ? renderAccountRequired(root, routeName) : render(root, ...args));
}

// --- persistent preview bar ---------------------------------------------------------

export function mountPreviewBar() {
  if (typeof document === 'undefined') return null;
  const sync = () => {
    let bar = document.querySelector('.preview-bar');
    if (!isPreview()) {
      bar?.remove();
      return bar;
    }
    if (bar) return bar;
    bar = document.createElement('aside');
    bar.className = 'preview-bar';
    bar.setAttribute('aria-label', 'Chế độ xem thử');
    bar.innerHTML = `
      <p class="preview-bar__text"><strong>Đang xem thử</strong><span aria-hidden="true"> · </span><span>Đăng nhập để lưu tiến độ</span></p>
      <button type="button" class="preview-bar__btn" data-preview-signin>Đăng nhập</button>
      <span class="sr-only" data-preview-status role="status" aria-live="polite"></span>`;
    const button = bar.querySelector('[data-preview-signin]');
    button.addEventListener('click', () => startGoogleSignIn({ button, status: bar.querySelector('[data-preview-status]') }));
    document.body.prepend(bar);
    return bar;
  };
  window.addEventListener(PREVIEW_CHANGED_EVENT, sync);
  return sync();
}
