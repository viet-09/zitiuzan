// js/resume.js — "Học tiếp": where the learner left off.
//
// While a lesson is open this remembers which lesson it is and which part of
// it is on screen (the lesson's own sections — Nội dung, Luyện tập, Thẻ nhớ,
// Ôn AI — and the nearest heading inside them). The dashboard offers to go
// straight back there. The record lives in the account-scoped settings
// (n2_settings_v2), so it follows the account's storage rules: cleared on
// sign-out, never claimed by another account, held in memory during preview.
// Since v52 it also follows the account to the learner's other devices
// (js/study-state-sync.js), stamped with the device it was made on, so the
// card can say "… trên điện thoại" when the learner switches devices.

import { getSettings, setSettings, findLesson } from './store.js';
import { ROUTE_CHANGED_EVENT, navigate } from './router.js';
import { announceStudyStateChange } from './account-storage.js';

// --- this device -------------------------------------------------------------------

/** A random id for this browser (not account data: it names a device, nobody). */
export const DEVICE_ID_KEY = 'n2_device_id_v1';
const DEVICE_KINDS = Object.freeze({ phone: 'điện thoại', tablet: 'máy tính bảng', computer: 'máy tính' });
let memoryDeviceId = '';

/** 'phone' | 'tablet' | 'computer', from the browser's own description of itself. */
export function deviceKind(nav = globalThis.navigator) {
  const ua = String(nav?.userAgent || '');
  if (nav?.userAgentData?.mobile === true || /iPhone|iPod|Windows Phone|Android.*Mobile|Mobile.*Firefox/i.test(ua)) return 'phone';
  if (/iPad|Tablet|Android/i.test(ua) || (/Macintosh/.test(ua) && Number(nav?.maxTouchPoints) > 1)) return 'tablet';
  return 'computer';
}

/** This browser's id, made once. */
export function deviceId(storage = globalThis.localStorage) {
  try {
    const stored = storage?.getItem(DEVICE_ID_KEY);
    if (stored && /^[A-Za-z0-9-]{8,40}$/.test(stored)) return stored;
    const made = globalThis.crypto?.randomUUID?.() || `d-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    storage?.setItem(DEVICE_ID_KEY, made);
    return made;
  } catch {
    memoryDeviceId ||= `d-${Math.random().toString(36).slice(2, 12)}`;
    return memoryDeviceId;
  }
}

/** "trên điện thoại", when the resume point was made on another device; '' on this one. */
export function resumeDeviceNote(resume, here = { id: deviceId(), kind: deviceKind() }) {
  const device = normalizeResume(resume)?.device;
  if (!device || device.id === here?.id) return '';
  const label = DEVICE_KINDS[device.kind] || 'máy khác';
  return device.kind && device.kind === here?.kind ? `trên ${label} khác` : `trên ${label}`;
}

/** The lesson page's own landmarks, in page order (ids from js/lesson.js). */
export const LESSON_PARTS = Object.freeze({
  'lesson-content': 'Nội dung',
  'lesson-practice': 'Luyện tập',
  'lesson-recall': 'Thẻ nhớ',
  'lesson-revision': 'Ôn AI',
});
/** Older than this, "Học tiếp" is no longer the obvious next step. */
export const RESUME_MAX_AGE_DAYS = 30;
const SAVE_EVERY_MS = 1500;
const HEADINGS = '.section-heading, .subheading, .passage-title, .grammar-title, h2, h3';

/** A stored resume point made safe, or null. */
export function normalizeResume(value) {
  if (!value || typeof value !== 'object' || typeof value.lessonId !== 'string' || !value.lessonId) return null;
  const at = Date.parse(value.at);
  if (!Number.isFinite(at)) return null;
  const part = Object.hasOwn(LESSON_PARTS, value.part) ? value.part : 'lesson-content';
  const heading = typeof value.heading === 'string' ? value.heading.replace(/\s+/g, ' ').trim().slice(0, 120) : '';
  const ratio = Number(value.ratio);
  const device = value.device && typeof value.device === 'object'
    && typeof value.device.id === 'string' && /^[A-Za-z0-9-]{8,40}$/.test(value.device.id)
    ? { id: value.device.id, kind: Object.hasOwn(DEVICE_KINDS, value.device.kind) ? value.device.kind : '' }
    : null;
  return {
    lessonId: value.lessonId.slice(0, 64),
    part,
    heading,
    ratio: Number.isFinite(ratio) ? Math.min(1, Math.max(0, ratio)) : 0,
    at: new Date(at).toISOString(),
    ...(device ? { device } : {}),
  };
}

/** Whether the dashboard should offer the resume point now. */
export function isResumeFresh(resume, now = new Date()) {
  const safe = normalizeResume(resume);
  if (!safe) return false;
  const age = now.getTime() - Date.parse(safe.at);
  return age >= -60_000 && age <= RESUME_MAX_AGE_DAYS * 86_400_000;
}

/**
 * What "Học tiếp" offers (v54): the remembered place while its lesson is not done; once it is
 * (here, or on another device through sync), the next lesson of that skill not done yet, in
 * book order; nothing at the end of the skill or when the point is stale or unknown.
 * Returns { kind: 'resume', lessonId } | { kind: 'next', lessonId, after } | null.
 */
export function resumeTarget(resume, { lessons, isDone = () => false, now = new Date() } = {}) {
  const safe = normalizeResume(resume);
  if (!safe || !isResumeFresh(safe, now)) return null;
  for (const category of lessons?.categories || []) {
    const ordered = (category.weeks || []).flatMap((week) => week.lessons || []).map((lesson) => lesson.id);
    const index = ordered.indexOf(safe.lessonId);
    if (index < 0) continue;
    if (!isDone(safe.lessonId)) return { kind: 'resume', lessonId: safe.lessonId };
    const next = ordered.slice(index + 1).find((id) => !isDone(id));
    return next ? { kind: 'next', lessonId: next, after: safe.lessonId } : null;
  }
  return null;
}

/** "vừa xong" · "15 phút trước" · "3 giờ trước" · "hôm qua" · "4 ngày trước". */
export function relativeTimeVi(iso, now = new Date()) {
  const then = Date.parse(iso);
  if (!Number.isFinite(then)) return '';
  const minutes = Math.max(0, Math.round((now.getTime() - then) / 60_000));
  if (minutes < 2) return 'vừa xong';
  if (minutes < 60) return `${minutes} phút trước`;
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (then >= startOfToday) return `${Math.round(minutes / 60)} giờ trước`;
  const days = Math.ceil((startOfToday - then) / 86_400_000);
  return days <= 1 ? 'hôm qua' : `${days} ngày trước`;
}

/**
 * What the card says the learner stopped at; with the device when it was another one:
 * "Luyện tập · 文法 trên điện thoại".
 */
export function resumePlaceLabel(resume, here) {
  const safe = normalizeResume(resume);
  if (!safe) return '';
  const part = LESSON_PARTS[safe.part];
  const place = safe.heading && safe.heading !== part ? `${part} · ${safe.heading}` : part;
  const note = here === undefined ? resumeDeviceNote(safe) : resumeDeviceNote(safe, here);
  return note ? `${place} ${note}` : place;
}

export function getResume() {
  return normalizeResume(getSettings().resume);
}

export function clearResume() {
  setSettings({ resume: null });
  announceStudyStateChange({ key: 'resume' });
}

// --- tracking ------------------------------------------------------------------

function currentLessonId() {
  const match = /^#\/lesson\/([^/]+)/.exec(location.hash || '');
  if (!match) return '';
  try { return decodeURIComponent(match[1]); } catch { return match[1]; }
}

/** The lesson part and heading at the top of the viewport. */
function readPosition() {
  const probe = Math.min(160, window.innerHeight * 0.3);
  let part = 'lesson-content';
  for (const id of Object.keys(LESSON_PARTS)) {
    const element = document.getElementById(id);
    if (element && !element.hidden && element.getBoundingClientRect().top <= probe) part = id;
  }
  let heading = '';
  const container = document.getElementById(part);
  for (const element of container?.querySelectorAll(HEADINGS) || []) {
    if (element.getBoundingClientRect().top > probe) break;
    heading = element.textContent || '';
  }
  const page = document.querySelector('.lesson-page');
  const rect = page?.getBoundingClientRect();
  const ratio = rect && rect.height > window.innerHeight ? -rect.top / (rect.height - window.innerHeight) : 0;
  return { part, heading, ratio };
}

let tracking = false;
let lastSaved = '';
let timer = 0;
// While openResume() is scrolling back, the top of the lesson is not where the learner is.
let restoring = false;

function save() {
  timer = 0;
  if (restoring) {
    schedule();
    return;
  }
  const lessonId = currentLessonId();
  if (!lessonId || !document.querySelector('.lesson-page') || !findLesson(lessonId)) return;
  const position = readPosition();
  const record = normalizeResume({ lessonId, ...position, at: new Date().toISOString(), device: { id: deviceId(), kind: deviceKind() } });
  const signature = `${record.lessonId}|${record.part}|${record.heading}|${record.ratio.toFixed(2)}`;
  if (signature === lastSaved) return;
  lastSaved = signature;
  setSettings({ resume: record });
  announceStudyStateChange({ key: 'resume' });
}

function schedule() {
  if (!timer && currentLessonId()) timer = window.setTimeout(save, SAVE_EVERY_MS);
}

/** Start remembering the open lesson and position. Idempotent. */
export function installResumeTracking() {
  if (tracking || typeof window === 'undefined') return;
  tracking = true;
  window.addEventListener(ROUTE_CHANGED_EVENT, (event) => {
    if (event.detail?.route === 'lesson') schedule();
  });
  window.addEventListener('scroll', schedule, { passive: true, capture: true });
  window.addEventListener('pagehide', () => { if (currentLessonId()) save(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && currentLessonId()) save(); });
}

// --- resuming --------------------------------------------------------------------

function normalizedText(value) {
  return String(value || '').replace(/\s+/g, ' ').trim();
}

/** Scroll back to a saved position once the lesson has rendered (it loads its content on demand). */
function restorePosition(resume, deadline = Date.now() + 6000) {
  const page = document.querySelector('.lesson-page');
  const body = document.getElementById('lesson-content');
  const ready = page && body && body.childElementCount > 0 && currentLessonId() === resume.lessonId;
  if (!ready) {
    if (Date.now() < deadline && currentLessonId() === resume.lessonId) setTimeout(() => restorePosition(resume, deadline), 120);
    else restoring = false;
    return;
  }
  // Let the smooth scroll land before positions are recorded again.
  setTimeout(() => { restoring = false; }, 900);
  const container = document.getElementById(resume.part);
  let target = null;
  if (resume.heading) {
    target = [...(container || page).querySelectorAll(HEADINGS)].find((element) => normalizedText(element.textContent) === resume.heading) || null;
  }
  if (!target && container && !container.hidden && resume.part !== 'lesson-content') target = container;
  const behavior = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
  if (target) {
    target.scrollIntoView({ block: 'start', behavior });
  } else if (resume.ratio > 0.02) {
    const rect = page.getBoundingClientRect();
    window.scrollTo({ top: window.scrollY + rect.top + resume.ratio * Math.max(0, rect.height - window.innerHeight), behavior });
  }
}

/** Open the saved lesson and return to where the learner was. */
export function openResume(resume = getResume()) {
  if (!resume) return false;
  restoring = true;
  navigate(`#/lesson/${encodeURIComponent(resume.lessonId)}`);
  setTimeout(() => restorePosition(resume), 60);
  return true;
}
