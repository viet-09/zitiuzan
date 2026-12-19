// js/leaderboard.js — public leaderboard page: top 50 theo % hoàn thành/streak.
// Read-only page (no router cleanup needed) mirroring dashboard.js/tutor.js
// conventions. Sign-in here is a single Google button, no modal — the
// first-visit choice (Google vs. offline) lives in js/auth.js instead.

import { fetchLeaderboard, fetchLeaderboardAvatar, currentUser, signInWithGoogle, ready as supabaseReady } from './supabase.js';
import { renderAvatar, isSafeImageDataUrl } from './profile-avatar.js';
import { getProfile } from './profile.js';

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]));
}

function formatHours(ms) {
  const value = Number(ms) || 0;
  const hours = value / 3_600_000;
  if (hours < 1) return `${Math.round(value / 60_000)} phút`;
  return `${hours.toFixed(1)}h`;
}

function formatToday(ms) {
  const value = Number(ms) || 0;
  if (value <= 0) return '—';
  const minutes = Math.round(value / 60_000);
  if (minutes < 60) return `${Math.max(1, minutes)} phút`;
  return `${(value / 3_600_000).toFixed(1)}h`;
}

// Uploaded photos no longer ride along with the board (100 rows of up to
// 200 KB each made one load tens of megabytes). A row says has_avatar_photo
// and the photo is fetched on its own, only once the row is on screen, a few
// at a time, and kept for the rest of the browser session. Until it arrives
// the row shows the default pet.
const AVATAR_CACHE_PREFIX = 'n2_lb_avatar_v1:';
const AVATAR_FETCH_CONCURRENCY = 3;

/**
 * A lazy, deduplicated, concurrency-limited photo loader with an in-memory and
 * sessionStorage cache. `fetchAvatar(userId)` resolves `{avatarType, avatarData}`.
 */
export function createAvatarLoader({ fetchAvatar, storage = globalThis.sessionStorage, concurrency = AVATAR_FETCH_CONCURRENCY } = {}) {
  const memory = new Map();
  const inflight = new Map();
  const waiting = [];
  let active = 0;

  const fromStorage = (userId) => {
    try {
      const value = JSON.parse(storage?.getItem(AVATAR_CACHE_PREFIX + userId) || 'null');
      return value && value.avatarType === 'upload' && isSafeImageDataUrl(value.avatarData) ? value : null;
    } catch {
      return null;
    }
  };

  const pump = () => {
    while (active < concurrency && waiting.length) {
      const { userId, resolve } = waiting.shift();
      active += 1;
      Promise.resolve()
        .then(() => fetchAvatar(userId))
        .then((avatar) => {
          const value = avatar && avatar.avatarType === 'upload' && isSafeImageDataUrl(avatar.avatarData)
            ? { avatarType: 'upload', avatarData: avatar.avatarData }
            : null;
          memory.set(userId, value);
          inflight.delete(userId);
          if (value) {
            try { storage?.setItem(AVATAR_CACHE_PREFIX + userId, JSON.stringify(value)); } catch { /* quota: memory cache still holds it */ }
          }
          resolve(value);
        })
        .catch(() => {
          inflight.delete(userId); // not cached: a later visit may try again
          resolve(null);
        })
        .finally(() => {
          active -= 1;
          pump();
        });
    }
  };

  return {
    /** A cached photo, or undefined when it has not been fetched yet. */
    peek(userId) {
      if (memory.has(userId)) return memory.get(userId);
      const stored = fromStorage(userId);
      if (stored) memory.set(userId, stored);
      return stored || undefined;
    },
    load(userId) {
      if (!userId) return Promise.resolve(null);
      const cached = this.peek(userId);
      if (cached !== undefined) return Promise.resolve(cached);
      if (inflight.has(userId)) return inflight.get(userId);
      const promise = new Promise((resolve) => { waiting.push({ userId, resolve }); });
      inflight.set(userId, promise);
      pump();
      return promise;
    },
  };
}

const avatarLoader = createAvatarLoader({ fetchAvatar: fetchLeaderboardAvatar });

// The same renderer as the account button and the profile page, so a learner's
// row on the board shows exactly the pet they picked. Your own row reads the
// local profile, so it matches the account button the moment you change it.
function avatarCell(row, selfId) {
  const isSelf = selfId && row?.user_id === selfId;
  if (isSelf) return renderAvatar(getProfile(), { className: 'lb-avatar' });
  if (row?.has_avatar_photo) {
    const photo = avatarLoader.peek(row.user_id);
    const source = photo || { avatarType: 'preset', avatarData: row?.avatar_data };
    return `<span class="lb-avatar-slot" data-lb-avatar="${escapeHtml(row.user_id)}"${photo ? ' data-loaded="true"' : ''}>${renderAvatar(source, { className: 'lb-avatar' })}</span>`;
  }
  return renderAvatar({ avatarType: row?.avatar_type, avatarData: row?.avatar_data }, { className: 'lb-avatar' });
}

/** Fetch the photos of rows that scroll into view (all of them without IntersectionObserver). */
let avatarObserver = null;
function hydrateAvatars(el) {
  avatarObserver?.disconnect(); // the previous board's rows are gone
  avatarObserver = null;
  const slots = [...el.querySelectorAll('[data-lb-avatar]:not([data-loaded])')];
  if (!slots.length) return;
  const fill = (slot) => {
    const userId = slot.dataset.lbAvatar;
    avatarLoader.load(userId).then((photo) => {
      if (!photo || !slot.isConnected) return;
      slot.innerHTML = renderAvatar(photo, { className: 'lb-avatar' });
      slot.dataset.loaded = 'true';
    });
  };
  if (typeof IntersectionObserver !== 'function') {
    slots.forEach(fill);
    return;
  }
  const observer = avatarObserver = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      observer.unobserve(entry.target);
      fill(entry.target);
    }
  }, { rootMargin: '200px 0px' });
  slots.forEach((slot) => observer.observe(slot));
}

// Last standings this session, so returning to the page — or any re-render
// the shell triggers — paints the board immediately and refreshes underneath,
// instead of blinking through "Đang tải…" while the same request runs again.
let cachedBoard = null;

function boardTemplate({ user, rows }) {
  const authBlock = user
    ? `<p class="lb-signedin">Đã đăng nhập: <strong>${escapeHtml(user.email || user.id)}</strong></p>`
    : `<button type="button" class="auth-pill" data-action="sign-in-google">Đăng nhập bằng Google để đồng bộ</button>`;

  const body = !user
    ? '<tr><td colspan="6" class="lb-empty">Đăng nhập để xem bảng xếp hạng cùng bạn bè.</td></tr>'
    : rows.length === 0
    ? '<tr><td colspan="6" class="lb-empty">Chưa có ai trên bảng xếp hạng — hoàn thành bài học đầu tiên để lên hạng!</td></tr>'
    : rows.map((row) => `
        <tr${row.user_id === user.id ? ' class="lb-self"' : ''}>
          <td class="lb-rank">${escapeHtml(String(row.rank ?? '—'))}</td>
          <td class="lb-id">
            <div class="lb-id-cell">${avatarCell(row, user.id)}<span>${escapeHtml(row.display_name || 'Học viên')}</span></div>
          </td>
          <td class="lb-completion">${escapeHtml(String(row.completion_percent ?? 0))}%</td>
          <td class="lb-hours">${escapeHtml(formatHours(row.total_study_ms))}</td>
          <td class="lb-today">${escapeHtml(formatToday(row.today_study_ms))}</td>
          <td class="lb-streak">${escapeHtml(String(row.streak ?? 0))} 🔥</td>
        </tr>
      `).join('');

  return `
    <header class="lb-head">
      <h3 class="subheading">Bảng xếp hạng</h3>
      <div class="lb-auth">${authBlock}</div>
    </header>
    <div class="lb-table-wrap" tabindex="0" role="region" aria-label="Bảng xếp hạng, cuộn ngang để xem đủ cột">
      <table class="lb-table">
        <thead>
          <tr><th>#</th><th>Học viên</th><th>Hoàn thành</th><th>Tổng giờ học</th><th>Hôm nay</th><th>Streak</th></tr>
        </thead>
        <tbody>${body}</tbody>
      </table>
    </div>
  `;
}

function bindAuthButton(el) {
  const btn = el.querySelector('[data-action="sign-in-google"]');
  if (!btn) return;
  btn.addEventListener('click', () => {
    btn.disabled = true;
    signInWithGoogle().catch((err) => {
      console.warn('[leaderboard] sign-in failed:', err);
      btn.disabled = false;
    });
  });
}

/** Render the leaderboard page into `root`. */
export function renderLeaderboard(root) {
  root.innerHTML = `
    <h2 class="sr-only" data-route-heading>Bảng xếp hạng</h2>
    <section class="leaderboard leaderboard-page" id="leaderboard-page" aria-label="Bảng xếp hạng">
      ${cachedBoard ? boardTemplate(cachedBoard) : '<p class="dash-empty-state">Đang tải…</p>'}
    </section>
  `;
  const el = root.querySelector('#leaderboard-page');
  if (cachedBoard) {
    bindAuthButton(el);
    hydrateAvatars(el);
  }
  paint(el);
  return { preserveScroll: false };
}

async function paint(el) {
  if (!el) return;
  await supabaseReady();  // let config fetch settle so the auth button renders
  const user = await currentUser();
  // Anonymous reads are rejected by RLS (leaderboard is authenticated-only) —
  // skip the doomed request instead of showing a misleading "no one yet".
  const rows = user ? await fetchLeaderboard(50) : [];
  // The learner may have left while those two round trips were in flight;
  // writing into a detached node would only resurrect a stale board.
  if (!el.isConnected) return;
  cachedBoard = { user, rows };
  el.innerHTML = boardTemplate(cachedBoard);
  bindAuthButton(el);
  hydrateAvatars(el);
}
