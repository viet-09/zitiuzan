// js/preview-mode.js — "Xem thử không đăng nhập".
//
// A newcomer may look around before signing in: browse the dashboard and the
// curriculum, read lessons and try their questions. Nothing they do may outlive
// the tab, though — progress, reviews, activity and settings written in preview
// would otherwise sit in localStorage unowned, and claimUserScopedStorage()
// hands unowned data to whichever account signs in next on this device.
//
// So while preview is on, every account-scoped key (USER_SCOPED_STORAGE_KEYS)
// is served from an in-memory shadow instead of localStorage: the modules that
// write progress keep working for the visit (answers are graded, a bookmark
// shows as saved) and the page reload that follows a Google sign-in forgets it
// all. The shadow starts empty rather than from localStorage, because a session
// that expired while the app was closed leaves the previous learner's data
// there, and a preview visitor must not see it.
//
// The choice to preview is kept for the tab only (sessionStorage), so a reload
// does not throw the visitor back to the sign-in gate. The legacy
// 'n2_guest_mode_v1' flag is never read: preview grants no account action.

import { USER_SCOPED_STORAGE_KEYS } from './account-storage.js';

export const PREVIEW_SESSION_KEY = 'n2_preview_v1';
export const LEGACY_GUEST_KEY = 'n2_guest_mode_v1';
export const PREVIEW_CHANGED_EVENT = 'n2:preview-changed';

let active = false;

/**
 * Route reads and writes of `keys` on `target` (a Storage) to an in-memory map.
 * `proto` is the object whose getItem/setItem/removeItem are replaced —
 * Storage.prototype in the browser, so references captured before preview
 * started (`const storage = localStorage`) are covered too. Other keys and
 * other Storage objects (sessionStorage) pass through untouched.
 * Returns `{ restore, snapshot }`.
 */
export function installStorageShadow(target, keys, proto = Object.getPrototypeOf(target)) {
  const scoped = new Set(keys);
  const shadow = new Map();
  const real = { getItem: proto.getItem, setItem: proto.setItem, removeItem: proto.removeItem };
  const isScoped = (storage, key) => storage === target && scoped.has(String(key));

  proto.getItem = function getItem(key) {
    if (!isScoped(this, key)) return real.getItem.call(this, key);
    return shadow.has(String(key)) ? shadow.get(String(key)) : null;
  };
  proto.setItem = function setItem(key, value) {
    if (!isScoped(this, key)) return real.setItem.call(this, key, value);
    shadow.set(String(key), String(value));
    return undefined;
  };
  proto.removeItem = function removeItem(key) {
    if (!isScoped(this, key)) return real.removeItem.call(this, key);
    shadow.delete(String(key));
    return undefined;
  };

  return {
    snapshot: () => Object.fromEntries(shadow),
    restore() {
      proto.getItem = real.getItem;
      proto.setItem = real.setItem;
      proto.removeItem = real.removeItem;
      shadow.clear();
    },
  };
}

function sessionStore() {
  try { return globalThis.sessionStorage || null; } catch { return null; }
}

/** True while the visitor is previewing without an account. */
export function isPreview() { return active; }

/** Whether this tab already chose to preview (survives a reload, not a new tab). */
export function wasPreviewChosen() {
  try { return sessionStore()?.getItem(PREVIEW_SESSION_KEY) === '1'; } catch { return false; }
}

/** Forget the tab's preview choice — before a sign-in redirect, so a cancelled sign-in shows the gate again. */
export function forgetPreviewChoice() {
  try { sessionStore()?.removeItem(PREVIEW_SESSION_KEY); } catch { /* storage blocked */ }
}

/** Start preview: shadow the account-scoped storage and tell the page. Idempotent. */
export function enterPreview() {
  if (active) return false;
  active = true;
  try { sessionStore()?.setItem(PREVIEW_SESSION_KEY, '1'); } catch { /* storage blocked: preview lasts until reload */ }
  try {
    const storage = globalThis.localStorage;
    // A pre-preview "guest mode" flag meant something else; it is never honoured.
    storage?.removeItem(LEGACY_GUEST_KEY);
    if (storage && typeof Storage !== 'undefined') {
      // Until the tab reloads: a sign-in always leaves preview through a page load.
      installStorageShadow(storage, USER_SCOPED_STORAGE_KEYS, Storage.prototype);
    }
  } catch { /* no storage: nothing could be persisted anyway */ }
  if (typeof document !== 'undefined') document.documentElement.dataset.preview = 'true';
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(PREVIEW_CHANGED_EVENT, { detail: { active: true } }));
  return true;
}

/**
 * A reload in a tab that chose preview: enter it before the first route renders, so
 * the page never paints from the device's real storage first (a previous learner's
 * data, left by a session that expired). Only when the tab holds no session: one that
 * signed in meanwhile (in another tab) is checked by the app as usual.
 * Returns true when preview was entered.
 */
export function resumeChosenPreview() {
  if (active || !wasPreviewChosen()) return false;
  try {
    if (globalThis.localStorage?.getItem('n2_sb_session')) return false;
  } catch { /* storage blocked: nothing stored to flash */ }
  return enterPreview();
}
