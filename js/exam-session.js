// js/exam-session.js
// Persists an in-progress mock exam so a refresh, a crashed tab, or a phone
// that reclaims memory does not cost the learner the whole 155-minute sit.
//
// What is saved: the sitting identity, which phase the learner is in, the
// absolute phase deadline (so the clock keeps running across the reload
// instead of restarting), the answers given so far, and the listening part
// index.
//
// What is NOT saved: the exam content itself. It is re-fetched from the
// exam-fetch Edge Function on resume, which keeps the answer key on the
// server exactly where it was.
//
// Where: localStorage, stamped with the owner's account id (and listed in
// USER_SCOPED_STORAGE_KEYS, so a sign-out or another account clears it).
// sessionStorage died with the tab, so a phone that killed the tab in the
// background — the case this exists for — lost the sitting anyway. A refresh
// in the same tab resumes at once; a new visit asks first ("Tiếp tục bài thi
// đang làm"), which the tab-scoped live marker below tells apart.

import { writeDurably } from './account-storage.js';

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
const SECTION_IDS = ['vocab_grammar', 'reading', 'listening'];

/** v57: how the sitting is taken. 'practice' pauses, goes back and shows answers; 'real' does none of it. */
export const EXAM_MODES = Object.freeze(['real', 'practice']);

function cleanRemaining(value) {
  if (!Array.isArray(value)) return null;
  const out = value.slice(0, 2).map((ms) => Math.max(0, Math.round(Number(ms) || 0)));
  return out.length === 2 ? out : null;
}

function cleanSectionMs(value) {
  const out = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
  for (const id of SECTION_IDS) {
    const ms = Number(value[id]);
    if (Number.isFinite(ms) && ms > 0) out[id] = Math.min(4 * 3_600_000, Math.round(ms));
  }
  return out;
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

// The account the app currently considers signed in. The snapshot lives in
// sessionStorage, which outlives a sign-out/sign-in in the same tab, so
// without this the next learner on the device would be offered the previous
// one's sitting. Kept as module state (set once by the auth wiring in
// js/app.js) so the exam route can decide synchronously instead of awaiting
// `currentUser()` before its first paint.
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

/** Be told when the signed-in owner changes (the exam route repaints its
 *  resume prompt once the account is known). Returns an unsubscribe. */
export function onExamSessionOwnerChange(listener) {
  ownerListeners.add(listener);
  return () => ownerListeners.delete(listener);
}

/**
 * @param {{userId?:string, level?:string, sitting?:string, phaseIndex?:number, phaseDeadline?:number,
 *   activeSectionId?:string, answers?:Map<string,number>|Array<[string,number]>,
 *   audioPartIndex?:number}} state
 * @returns {object|null} the serializable snapshot, or null if not resumable
 */
export function toSessionSnapshot(state) {
  if (!state || !state.level || !state.sitting) return null;
  if (!String(state.userId ?? ownerId)) return null;
  const answers = state.answers instanceof Map
    ? [...state.answers.entries()]
    : Array.isArray(state.answers) ? state.answers : [];
  const flags = cleanFlags(state.flags);
  if (!answers.length && !flags.length && !state.submitPending) return null;
  return {
    // A snapshot with no owner is nobody's: it can be resumed by whoever
    // signs in next. When the account is unknown the snapshot is dropped
    // instead of being anonymised.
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
    // v58: a real sitting's listening plays once — how far the current part has played
    // (seconds), so a reload resumes there instead of replaying the part from its start.
    ...(state.mode !== 'practice' && cleanAudioTime(state.audioTime) > 0 ? { audioTime: cleanAudioTime(state.audioTime) } : {}),
    // v60: a real sitting keeps the id the server started it with across a reload.
    ...(state.mode !== 'practice' && cleanSittingId(state.sittingId) ? { sittingId: cleanSittingId(state.sittingId) } : {}),
    // Set when a submission failed (offline, 429): the answers wait here,
    // past the deadline if need be, until they are submitted.
    ...(state.submitPending ? { submitPending: true } : {}),
  };
}

/**
 * Read the stored snapshot, ignoring anything malformed or issued for a
 * different account.
 *
 * @param {string} [userId] defaults to the signed-in owner; a snapshot
 *   belonging to another account is discarded (treated as absent).
 */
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
    // A snapshot belongs to the account it names, and to no one else. With no
    // signed-in account there is nobody to attribute it to, so it is not
    // offered at all.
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
    // A full storage first gives up its caches; if even that is not enough the
    // learner is told (js/app-health.js) while the answers stay in the page.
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

/** Was this sitting being taken in this very tab (so a reload resumes it at
 *  once), rather than left in an earlier visit (so the learner is asked)? */
export function isExamSessionLive(snapshot, storage = tabStorage()) {
  if (!snapshot) return false;
  try {
    return storage?.getItem(EXAM_SESSION_LIVE_KEY) === liveId(snapshot);
  } catch {
    return false;
  }
}

/**
 * A sitting that can no longer be answered but still holds the learner's
 * answers: its clock ran out while the app was closed, or its submission
 * failed. It is submitted as it stands — never reopened for answering.
 */
export function isSessionSubmittable(snapshot, now = Date.now()) {
  if (!snapshot || !Array.isArray(snapshot.answers)) return false;
  if (snapshot.submitPending) return true;
  return snapshot.answers.length > 0 && !isSessionResumable(snapshot, now);
}

/**
 * A snapshot is only worth resuming while its phase deadline is still in the
 * future. Once the clock has run out the exam is over; resuming it would let
 * a learner keep answering after their time.
 */
export function isSessionResumable(snapshot, now = Date.now()) {
  if (!snapshot || snapshot.submitPending) return false;
  // A practice sitting has no hard deadline: its clock stops while the learner is away.
  if (snapshot.mode === 'practice') return true;
  const deadline = Number(snapshot.phaseDeadline) || 0;
  if (!deadline) return false;
  return deadline > now;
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
    sittingId: mode === 'practice' ? '' : cleanSittingId(snapshot?.sittingId),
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

/**
 * Is a mock-exam sitting being taken in this page right now? The update prompt
 * (js/app-health.js) waits while one is: a reload mid-sitting would cost the
 * learner their place on the page, even though the answers survive it.
 *
 * True when the exam's live timer is on screen (that covers a sitting with no
 * answer yet, which has no snapshot), or when the exam route is open and a
 * sitting in storage still has time on its clock.
 *
 * @param {{ doc?: Document, hash?: string, storage?: Storage, now?: number }} [options]
 */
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

/**
 * One sitting, one tab. Every tab saves the sitting under the same key, so two tabs
 * taking it would overwrite each other's answers (last write wins). A tab that starts
 * or resumes a sitting claims it for the account; a tab already taking it hears the
 * claim and is told through `onElsewhere` (js/exam.js pauses it). The newest tab wins:
 * a learner who comes back to the older tab takes it back from there.
 * Returns `{ claim(accountId), release(), close() }`; a no-op where BroadcastChannel is missing.
 */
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
      try { channel?.close(); } catch { /* already closed */ }
      channel = null;
    },
  };
}
