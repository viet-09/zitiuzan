// js/exam-session.js — persists an in-progress mock exam (never content/key)
// so a refresh/crash does not cost the sit. Owner-stamped; same-tab refresh
// resumes at once, a new visit asks first (tab-scoped live marker).

import { writeDurably } from './account-storage.js';
import { cleanSectionMs } from './exam-score.js';

export const EXAM_SESSION_STORAGE_KEY = 'n2_exam_session_v1';
/** sessionStorage: which sitting this very tab was taking (refresh = resume). */
export const EXAM_SESSION_LIVE_KEY = 'n2_exam_session_live_v1';

const defaultStorage = () => globalThis.localStorage;
const tabStorage = () => globalThis.sessionStorage;

const MAX_ANSWERS = 400;
/** v60: the id exam-fetch issued for a real sitting (exam-review stores "real" only with it). */
const SITTING_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A sitting id as the server issued it, or ''. */
export function cleanSittingId(value) {
  return typeof value === 'string' && SITTING_ID.test(value) ? value.toLowerCase() : '';
}

function cleanRemaining(value) {
  if (!Array.isArray(value)) return null;
  const out = value.slice(0, 2).map((ms) => Math.max(0, Math.round(Number(ms) || 0)));
  return out.length === 2 ? out : null;
}

/** Practice checks kept with the sitting: [key, { c: right?, i: right option }] — the learner's own, after each check. */
function cleanFlags(value) {
  const source = value instanceof Set ? [...value] : Array.isArray(value) ? value : [];
  return [...new Set(source.filter((key) => typeof key === 'string' && key.length <= 120))].slice(0, MAX_ANSWERS);
}

function cleanChecks(value) {
  if (!Array.isArray(value)) return [];
  return value.filter((entry) => Array.isArray(entry) && typeof entry[0] === 'string' && entry[1] && typeof entry[1] === 'object'
    && Number.isInteger(entry[1].i) && entry[1].i >= 0)
    .slice(0, MAX_ANSWERS)
    .map(([key, check]) => [key, { c: check.c === true, i: check.i, ...(check.c !== true && typeof check.e === 'string' && check.e.trim() ? { e: check.e.slice(0, 1200) } : {}), ...(check.c !== true && typeof check.n === 'string' && check.n.trim() ? { n: check.n.slice(0, 600) } : {}) }]);
}

// Signed-in account, as module state (set by js/app.js auth wiring) so the
// exam route decides synchronously; without it the next learner on this
// device would be offered the previous one's sitting.
let ownerId = '';
const ownerListeners = new Set();

/** Record which account is signed in; '' when signed out. */
export function setExamSessionOwner(userId) {
  const next = String(userId || '');
  if (next === ownerId) return;
  ownerId = next;
  for (const listener of [...ownerListeners]) {
    try { listener(ownerId); } catch { /* a listener must not break auth wiring */ }
  }
}

/** The account the exam snapshot is currently written for ('' = none). */
export function getExamSessionOwner() {
  return ownerId;
}

/** Be told when the signed-in owner changes. Returns an unsubscribe. */
export function onExamSessionOwnerChange(listener) {
  ownerListeners.add(listener);
  return () => ownerListeners.delete(listener);
}

/** Serializable snapshot of `state`, or null if not resumable. */
export function toSessionSnapshot(state) {
  if (!state || !state.level || !state.sitting) return null;
  if (!String(state.userId ?? ownerId)) return null;
  const answers = state.answers instanceof Map
    ? [...state.answers.entries()]
    : Array.isArray(state.answers) ? state.answers : [];
  const flags = cleanFlags(state.flags);
  if (!answers.length && !flags.length && !state.submitPending) return null;
  return {
    // No owner: drop the snapshot rather than anonymise it.
    userId: String(state.userId ?? ownerId) || '',
    level: String(state.level),
    sitting: String(state.sitting),
    phaseIndex: Math.max(0, Number(state.phaseIndex) || 0),
    phaseDeadline: Number(state.phaseDeadline) || 0,
    activeSectionId: String(state.activeSectionId || ''),
    answers: answers.slice(0, MAX_ANSWERS),
    ...(flags.length ? { flags } : {}),
    audioPartIndex: Math.max(0, Number(state.audioPartIndex) || 0),
    // v57: practice mode keeps its own clock per phase (it stops while paused or away),
    // the checks it showed, and both modes the time spent per section.
    ...(state.mode === 'practice' ? {
      mode: 'practice',
      phaseRemaining: cleanRemaining(state.phaseRemaining) || [0, 0],
      checks: cleanChecks(state.checks instanceof Map ? [...state.checks.entries()] : state.checks),
    } : {}),
    ...(Object.keys(cleanSectionMs(state.sectionMs)).length ? { sectionMs: cleanSectionMs(state.sectionMs) } : {}),
    // v58: how far listening played, so a reload resumes there.
    ...(state.mode !== 'practice' && cleanAudioTime(state.audioTime) > 0 ? { audioTime: cleanAudioTime(state.audioTime) } : {}),
    // v60: a sitting keeps its id across a reload (a real one's comes from the server).
    ...(cleanSittingId(state.sittingId) ? { sittingId: cleanSittingId(state.sittingId) } : {}),
    // Set when a submission failed (offline, 429): the answers wait here,
    // past the deadline if need be, until they are submitted.
    ...(state.submitPending ? { submitPending: true } : {}),
  };
}

/** Stored snapshot for `userId` (default: signed-in owner), else null. */
export function readExamSession(userId = ownerId, storage = defaultStorage()) {
  try {
    let raw = storage?.getItem(EXAM_SESSION_STORAGE_KEY);
    // A sitting saved by the previous version lives in sessionStorage.
    if (raw == null && storage === globalThis.localStorage) raw = tabStorage()?.getItem(EXAM_SESSION_STORAGE_KEY);
    const parsed = JSON.parse(raw || 'null');
    if (!parsed || typeof parsed !== 'object') return null;
    if (!parsed.level || !parsed.sitting) return null;
    if (!Array.isArray(parsed.answers) || (!parsed.answers.length && !cleanFlags(parsed.flags).length && !parsed.submitPending)) return null;
    parsed.flags = cleanFlags(parsed.flags);
    // Only the named account is offered the snapshot.
    if (!userId || parsed.userId !== userId) return null;
    return parsed;
  } catch {
    return null;
  }
}

const liveId = (snapshot) => [snapshot?.userId, snapshot?.level, snapshot?.sitting].join('|');

/** Persist a snapshot. Silently does nothing when storage is unavailable. */
export function writeExamSession(snapshot, storage = defaultStorage()) {
  if (!snapshot) return false;
  try {
    // Full storage gives up caches first (js/account-storage.js).
    if (!writeDurably(storage, EXAM_SESSION_STORAGE_KEY, JSON.stringify(snapshot))) return false;
    if (storage === globalThis.localStorage) tabStorage()?.setItem(EXAM_SESSION_LIVE_KEY, liveId(snapshot));
    return true;
  } catch {
    return false;
  }
}

/** Drop the stored snapshot — called once the exam has been submitted. */
export function clearExamSession(storage = defaultStorage()) {
  try {
    storage?.removeItem(EXAM_SESSION_STORAGE_KEY);
  } catch {
    /* storage may be blocked */
  }
  try {
    tabStorage()?.removeItem(EXAM_SESSION_LIVE_KEY);
    tabStorage()?.removeItem(EXAM_SESSION_STORAGE_KEY); // the previous version's copy
  } catch {
    /* storage may be blocked */
  }
}

/** Was this sitting being taken in this very tab (reload = resume)? */
export function isExamSessionLive(snapshot, storage = tabStorage()) {
  if (!snapshot) return false;
  try {
    return storage?.getItem(EXAM_SESSION_LIVE_KEY) === liveId(snapshot);
  } catch {
    return false;
  }
}

/** Timed out/failed submission: submitted as it stands, never reopened. */
export function isSessionSubmittable(snapshot, now = Date.now()) {
  if (!snapshot || !Array.isArray(snapshot.answers)) return false;
  if (snapshot.submitPending) return true;
  return snapshot.answers.length > 0 && !isSessionResumable(snapshot, now);
}

/** Resumable only while the phase deadline is still ahead. */
export function isSessionResumable(snapshot, now = Date.now()) {
  if (!snapshot || snapshot.submitPending) return false;
  // A practice sitting has no hard deadline: its clock stops while the learner is away.
  if (snapshot.mode === 'practice') return true;
  const deadline = Number(snapshot.phaseDeadline) || 0;
  if (!deadline) return false;
  return deadline > now;
}

/** v107: ask before leaving only a real sitting being taken with time left
 * (practice pauses as before; time up belongs to the hand-in flow). Live
 * state, so a reset (sign-out/switch) lets navigation through. */
export function shouldConfirmExamLeave(state, now = Date.now()) {
  return Boolean(state && state.view === 'taking' && state.mode !== 'practice'
    && !state.submitting && !state.submitPending && Number(state.phaseDeadline) > now);
}

/** v107: Hôm nay's unfinished real sitting from its snapshot: `resume`
 * while the deadline is ahead, `submit` once time is up/a submission failed.
 * Practice, blank and malformed snapshots get no card. */
export function examTodayCard(snapshot, now = Date.now()) {
  if (!snapshot || snapshot.mode === 'practice' || !snapshot.level || !snapshot.sitting) return null;
  if (!Array.isArray(snapshot.answers)) return null;
  const answered = snapshot.answers.length;
  if (!answered && !cleanFlags(snapshot.flags).length && !snapshot.submitPending) return null;
  const remainingMs = Math.max(0, (Number(snapshot.phaseDeadline) || 0) - now);
  return {
    kind: isSessionResumable(snapshot, now) ? 'resume' : 'submit',
    level: String(snapshot.level),
    sitting: String(snapshot.sitting),
    phaseIndex: Math.min(1, Math.max(0, Number(snapshot.phaseIndex) || 0)),
    answered,
    remainingMs,
  };
}

/** Claim a stored sitting for this tab, as writeExamSession does while taking it. */
export function markExamSessionLive(snapshot, storage = tabStorage()) {
  if (!snapshot?.userId || !snapshot?.level || !snapshot?.sitting) return false;
  try {
    storage?.setItem(EXAM_SESSION_LIVE_KEY, liveId(snapshot));
    return true;
  } catch {
    return false;
  }
}

/** The v57 fields of a stored snapshot, cleaned: mode, per-phase clock, checks, section times. */
export function practiceFromSnapshot(snapshot) {
  const mode = snapshot?.mode === 'practice' ? 'practice' : 'real';
  return {
    mode,
    phaseRemaining: cleanRemaining(snapshot?.phaseRemaining),
    checks: new Map(cleanChecks(snapshot?.checks)),
    sectionMs: cleanSectionMs(snapshot?.sectionMs),
    audioTime: mode === 'practice' ? 0 : cleanAudioTime(snapshot?.audioTime),
    sittingId: cleanSittingId(snapshot?.sittingId),
  };
}

/** Seconds into a listening part: 0–6 h, to a tenth, anything else 0. */
function cleanAudioTime(value) {
  const seconds = Number(value);
  if (!Number.isFinite(seconds) || seconds <= 0) return 0;
  return Math.floor(Math.min(6 * 3600, seconds) * 10) / 10;
}

/** Rebuild the answers map from a stored snapshot. */
export function answersFromSnapshot(snapshot) {
  const map = new Map();
  if (!snapshot || !Array.isArray(snapshot.answers)) return map;
  for (const entry of snapshot.answers) {
    if (!Array.isArray(entry) || entry.length < 2) continue;
    const [key, value] = entry;
    if (typeof key !== 'string' || !key) continue;
    const index = Number(value);
    if (!Number.isInteger(index) || index < 0) continue;
    map.set(key, index);
  }
  return map;
}

/** Sitting being taken in this page now (live timer, or exam route with a
 * stored sitting still in time)? The update prompt waits while one is. */
export function isExamSittingActive({
  doc = globalThis.document,
  hash = globalThis.location?.hash ?? '',
  storage = defaultStorage(),
  now = Date.now(),
} = {}) {
  try {
    if (doc?.querySelector?.('.exam-page [data-timer]')) return true;
  } catch { /* no DOM */ }
  if (!/^#\/exam(?:[/?]|$)/.test(String(hash))) return false;
  try {
    const parsed = JSON.parse(storage?.getItem(EXAM_SESSION_STORAGE_KEY) || 'null');
    return Boolean(parsed && Array.isArray(parsed.answers) && isSessionResumable(parsed, now));
  } catch {
    return false;
  }
}

/** BroadcastChannel name the exam tabs talk on. */
export const EXAM_TAB_CHANNEL = 'n2-exam-tab-v1';

/** One sitting, one tab: claiming pauses other tabs via `onElsewhere`;
 * newest tab wins. No-op without BroadcastChannel. */
export function watchExamTabs({ onElsewhere = () => {}, tabId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}` } = {}) {
  let channel = null;
  try { channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel(EXAM_TAB_CHANNEL) : null; } catch { channel = null; }
  let claimed = '';
  if (channel) {
    channel.onmessage = (event) => {
      const message = event?.data;
      if (!message || message.type !== 'claim' || message.tab === tabId) return;
      if (claimed && message.account === claimed) {
        claimed = '';
        onElsewhere();
      }
    };
  }
  return {
    claim(accountId) {
      claimed = String(accountId || '');
      if (claimed) {
        try { channel?.postMessage({ type: 'claim', account: claimed, tab: tabId }); } catch { /* channel closed */ }
      }
    },
    release() { claimed = ''; },
    close() {
      claimed = '';
      if (channel) channel.onmessage = null; // with a listener left, Node (the tests) may never exit
      try { channel?.close(); } catch { /* already closed */ }
      channel = null;
    },
  };
}
