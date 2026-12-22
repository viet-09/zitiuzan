// js/study-state-sync.js — the learner's study state follows them to every device, through
// one small document per learner (public.user_study_state, migration 20261219150000):
// bookmarks and Sổ lỗi sai progress (sets, merged item by item), "Học tiếp" (with the device
// it was made on), Lịch ôn settings, session length/focus/placement, the first-run guide's
// answer, the companion, listening speed and recent searches (js/study-state-adapters.js has
// one adapter per key). Sets that can outgrow that document — saved sentences, shadowing
// ratings — have a row an item instead (public.user_study_items, migration 20261223090000).
// Not synced, on purpose: the theme and reminders (per device), the AI model, kanji ink
// sheets, today's session and an exam in progress, caches and AI histories. No secrets.
//
// A key is a value {t, v} or a set {t, s: {id: {t, v}}} (v null = removed). The server
// merges newest-t-first and clamps future times to its clock; mergeEntry mirrors it. Modules
// keep writing their usual stores: changes are found by comparing each store with what was
// last seen, wait in n2_study_state_v1 (per learner, like the offline queues) and go out a
// few seconds later, on tab hide/close (keepalive) and on every pull. Times use the offset
// to the server clock. Preview syncs nothing; every step re-checks that the same account is
// signed in and owns the storage; a database without the RPC keeps everything local, quietly.

import { CONFIG_CACHE_KEY, SESSION_STORAGE_KEY, getClient, storedSessionUser } from './supabase.js';
import { getSettings, setSettings } from './store.js';
import { isPreview } from './preview-mode.js';
import { STORAGE_OWNER_KEY, STUDY_STATE_CHANGED_EVENT, STUDY_STATE_STORAGE_KEY, onBeforeAccountClear, writeDurably } from './account-storage.js';
import { ADAPTERS, dispatch, isPlainObject, jsonText, readStoredJSON } from './study-state-adapters.js';
import { NOTEBOOK_CHANGED_EVENT } from './mistake-notebook.js';
import { DICTATION_CHANGED_EVENT } from './dictation-records.js';
import { relativeTimeVi } from './resume.js';
import { navigate } from './router.js';
import {
  ACTIVITY_CHANGED_EVENT, ACTIVITY_STORAGE_KEY, LOG_ID_PATTERN, activityLog as defaultActivityLog, newLogId, normalizeDay, normalizeLog,
} from './activity-log.js';
import { addDays, dayKey } from './local-days.js';
import { goalProgress } from './daily-goal.js';

export { ADAPTERS, DICTATION_SYNC_LIMIT, SYNCED_KEYS, readExamDrills } from './study-state-adapters.js';

export const STUDY_SYNC_STATUS_EVENT = 'n2:study-sync-status';
/** Dispatched after state from another device was written to this one ({ keys }). */
export const STUDY_STATE_APPLIED_EVENT = 'n2:study-state-applied';
/** Bytes of one key in a request (the server allows 40,000) and of a whole request. */
export const KEY_BYTES_LIMIT = 36_000;
export const REQUEST_BYTES_LIMIT = 60_000;
const CHECK_DELAY_MS = 1500;
const PUSH_DELAY_MS = 3000;
const VISIBLE_PULL_EVERY_MS = 60_000;
const RETRY_DELAYS_MS = [30_000, 60_000, 120_000, 300_000, 600_000];
const MISSING_RETRY_MS = 10 * 60_000;
const KEEPALIVE_REPEAT_MS = 10_000;
/** Activity: days per request (the server takes 62), days fetched back, how often it goes out. */
export const ACTIVITY_DAYS_PER_REQUEST = 62;
export const ACTIVITY_FETCH_DAYS = 125;
const ACTIVITY_PUSH_DELAY_MS = 60_000;
const ACTIVITY_PULL_EVERY_MS = 10 * 60_000;
const KEEPALIVE_ACTIVITY_DAYS = 7;
/** Requests one sync may take to send a large first upload of the sets kept a row an item. */
const ROW_ROUNDS = 50;

// --- the merge (mirrors public.study_state_merge) ---

const KEY_PATTERN = /^[a-z][A-Za-z0-9]{0,31}$/;
const clampTime = (value, now) => Math.min(Math.max(Math.floor(Number(value)) || 0, 0), now);
const isEntry = (entry) => isPlainObject(entry) && Number.isFinite(Number(entry.t)) && typeof entry.t === 'number';
const encoder = typeof TextEncoder === 'function' ? new TextEncoder() : null;
const byteLength = (value) => (encoder ? encoder.encode(value).length : String(value).length);

/** A number as Postgres prints a numeric: never in exponent notation. */
function numericText(number) {
  if (!Number.isFinite(number)) return 'null';
  const text = String(number);
  const match = /^(-?)(\d)(?:\.(\d+))?e([+-]\d+)$/.exec(text);
  if (!match) return text;
  const [, sign, head, tail = '', exponentText] = match;
  const digits = head + tail;
  const point = 1 + Number(exponentText);
  if (point <= 0) return `${sign}0.${'0'.repeat(-point)}${digits}`;
  if (point >= digits.length) return sign + digits + '0'.repeat(point - digits.length);
  return `${sign}${digits.slice(0, point)}.${digits.slice(point)}`;
}

function compareBytes(a, b) {
  if (!encoder) return a < b ? -1 : a > b ? 1 : 0;
  const x = encoder.encode(a);
  const y = encoder.encode(b);
  for (let i = 0; i < Math.min(x.length, y.length); i += 1) if (x[i] !== y[i]) return x[i] - y[i];
  return x.length - y.length;
}

/**
 * A JSON value as Postgres prints jsonb (keys by length, then bytes; ", " and ": "), which
 * is what public.study_state_merge compares on a tie, so both sides keep the same value.
 */
export function jsonbText(value) {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'number') return numericText(value);
  if (typeof value === 'boolean') return String(value);
  if (typeof value === 'string') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => (item === undefined ? 'null' : jsonbText(item))).join(', ')}]`;
  if (typeof value === 'object') {
    const keys = Object.keys(value).filter((key) => value[key] !== undefined)
      .sort((a, b) => byteLength(a) - byteLength(b) || compareBytes(a, b));
    return `{${keys.map((key) => `${JSON.stringify(key)}: ${jsonbText(value[key])}`).join(', ')}}`;
  }
  return 'null';
}

/** True when `a` wins a tie against `b` (the larger jsonb text, compared byte by byte). */
const winsTie = (a, b) => compareBytes(jsonbText(a), jsonbText(b)) > 0;

/**
 * One key merged: values by newest t (a tie goes to the larger jsonb text), sets item by
 * item the same way. `now` clamps every t (the server passes its clock). A removal stays
 * until the set runs out of room (the server's size cap), so a device that comes back
 * after months cannot bring a removed item back.
 */
export function mergeEntry(current, incoming, now = Number.MAX_SAFE_INTEGER) {
  if (!isEntry(incoming)) return current;
  const t = clampTime(incoming.t, now);
  const currentT = isEntry(current) ? Math.floor(current.t) : null;
  if (isPlainObject(incoming.s)) {
    const items = isPlainObject(current?.s) ? { ...current.s } : {};
    for (const [id, item] of Object.entries(incoming.s)) {
      if (!id || !isEntry(item)) continue;
      const itemT = clampTime(item.t, now);
      const value = item.v ?? null;
      const previous = items[id];
      if (!previous || itemT > previous.t || (itemT === previous.t && winsTie(value, previous.v))) {
        items[id] = { t: itemT, v: value };
      }
    }
    return { t: Math.max(t, currentT ?? 0), s: items };
  }
  const value = incoming.v ?? null;
  if (!isEntry(current) || isPlainObject(current.s) || t > currentT || (t === currentT && winsTie(value, current.v))) {
    return { t, v: value };
  }
  return current;
}

/** A whole document merged with changes, key by key. Unknown or malformed keys are skipped. */
export function mergeDocs(doc, changes, now) {
  const next = isPlainObject(doc) ? { ...doc } : {};
  for (const [key, entry] of Object.entries(isPlainObject(changes) ? changes : {})) {
    if (!KEY_PATTERN.test(key)) continue;
    const merged = mergeEntry(next[key], entry, now);
    if (merged) next[key] = merged;
  }
  return next;
}

/**
 * The changes as one request may carry them: a set over KEY_BYTES_LIMIT keeps its newest
 * items, a value over it waits (it is reported and never sent), and keys are added while
 * the request stays under REQUEST_BYTES_LIMIT. Returns { changes, skipped }.
 */
export function boundChanges(pending, { keyLimit = KEY_BYTES_LIMIT, requestLimit = REQUEST_BYTES_LIMIT } = {}) {
  const changes = {};
  const skipped = [];
  let total = 2;
  for (const [key, entry] of Object.entries(isPlainObject(pending) ? pending : {})) {
    let bounded = entry;
    if (isPlainObject(entry?.s) && byteLength(JSON.stringify(entry)) > keyLimit) {
      const items = {};
      let size = 40;
      const newest = Object.entries(entry.s).sort(([a, x], [b, y]) => y.t - x.t || (a < b ? -1 : 1));
      for (const [id, item] of newest) {
        const cost = byteLength(JSON.stringify(id)) + byteLength(JSON.stringify(item)) + 2;
        if (size + cost > keyLimit) break;
        items[id] = item;
        size += cost;
      }
      bounded = { t: entry.t, s: items };
    }
    const cost = byteLength(JSON.stringify(key)) + byteLength(JSON.stringify(bounded)) + 1;
    if (cost > keyLimit + 64 || total + cost > requestLimit) {
      skipped.push(key);
      continue;
    }
    changes[key] = bounded;
    total += cost;
  }
  return { changes, skipped };
}

/** Pending changes left after the server confirmed `sent`: whatever changed again since stays. */
export function withoutAcknowledged(pending, sent) {
  const next = {};
  for (const [key, entry] of Object.entries(isPlainObject(pending) ? pending : {})) {
    const done = sent?.[key];
    if (!done) {
      next[key] = entry;
    } else if (isPlainObject(entry.s)) {
      const items = {};
      for (const [id, item] of Object.entries(entry.s)) {
        if (!done.s || jsonText(done.s[id]) !== jsonText(item)) items[id] = item;
      }
      if (Object.keys(items).length) next[key] = { t: entry.t, s: items };
    } else if (jsonText(done) !== jsonText(entry)) {
      next[key] = entry;
    }
  }
  return next;
}

// --- finding and applying changes ---

const ROW_KEYS = new Set(ADAPTERS.filter((adapter) => adapter.rows).map((adapter) => adapter.key));
const keysWhere = (entries, isRow) => Object.fromEntries(Object.entries(entries || {}).filter(([key]) => ROW_KEYS.has(key) === isRow));
/** A learner's unsent changes to the one document, and to the sets kept a row an item. */
const docPending = (slot) => keysWhere(slot?.pending, false);
const rowPending = (slot) => keysWhere(slot?.pending, true);

function itemSignature(adapter, item) {
  if (item.sig) return item.sig;
  return adapter.intrinsicTimes ? jsonText([item.t, item.v]) : jsonText(item.v);
}

/**
 * How `seen` is written. Raise it whenever an adapter reads its store differently (a new
 * normalisation, another signature): a slot written by an older app is then re-read as it
 * stands instead of every difference being sent as an edit made "now", which would beat a
 * newer choice made on another device.
 */
export const SLOT_FORMAT = 2;

function sameSignatures(a, b) {
  if (typeof a === 'string' || typeof b === 'string') return a === b;
  if (!isPlainObject(a) || !isPlainObject(b)) return false;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((key) => a[key] === b[key]);
}

/**
 * Compares every synced store with what was last seen and records the differences in
 * slot.pending (stamped `now`, on the server's clock). A key seen for the first time on
 * this device seeds what it holds with an old time (1, or its own time), so it fills the
 * account's document without overriding a choice another device made. Returns the keys
 * that changed; `report.dirty` tells whether the slot changed at all (worth writing), and
 * `report.read` holds the sets that were compared: given back as ctx.settled with the same
 * slot, one that is still the same object is not compared again.
 */
export function captureChanges(slot, ctx, now, report = {}) {
  const changedKeys = [];
  slot.pending ||= {};
  slot.seen ||= {};
  report.dirty = false;
  report.read = new Map();
  // v86: the notebook left the document for rows of its own, so every device sends it whole once.
  if (!slot.notebookRows) {
    slot.notebookRows = true;
    delete slot.seen.notebook;
    report.dirty = true;
  }
  const rebaseline = slot.format !== SLOT_FORMAT && Object.keys(slot.seen).length > 0;
  if (slot.format !== SLOT_FORMAT) {
    slot.format = SLOT_FORMAT;
    report.dirty = true;
  }
  const see = (key, signature) => {
    if (!sameSignatures(slot.seen[key], signature)) report.dirty = true;
    slot.seen[key] = signature;
  };
  for (const adapter of ctx.adapters) {
    const { key } = adapter;
    try {
      if (rebaseline && key in slot.seen) {
        if (adapter.kind === 'value') see(key, jsonText(adapter.read(ctx)));
        else see(key, Object.fromEntries(Object.entries(adapter.readItems(ctx)).map(([id, item]) => [id, itemSignature(adapter, item)])));
        continue;
      }
      if (adapter.kind === 'value') {
        const value = adapter.read(ctx);
        const signature = jsonText(value);
        const previous = slot.seen[key];
        if (typeof previous !== 'string') {
          if (value !== undefined) {
            slot.pending[key] = mergeEntry(slot.pending[key], { t: adapter.seedTime?.(value) ?? 1, v: value });
            changedKeys.push(key);
          }
        } else if (previous !== signature && !(adapter.sticky && value === undefined)) {
          slot.pending[key] = mergeEntry(slot.pending[key], { t: now, v: value ?? null });
          changedKeys.push(key);
        }
        see(key, signature);
        continue;
      }
      const items = adapter.readItems(ctx);
      if (ctx.settled?.get(key) === items) {
        report.read.set(key, items);
        continue;
      }
      const signatures = {};
      for (const [id, item] of Object.entries(items)) signatures[id] = itemSignature(adapter, item);
      const previous = isPlainObject(slot.seen[key]) ? slot.seen[key] : null;
      const changes = {};
      for (const [id, item] of Object.entries(items)) {
        if (previous && previous[id] === signatures[id]) continue;
        const t = adapter.intrinsicTimes ? item.t + ctx.offset : (previous ? now : 1);
        changes[id] = { t: Math.max(0, Math.floor(t)), v: item.v };
      }
      if (previous && adapter.tombstones) {
        for (const id of Object.keys(previous)) if (!(id in items)) changes[id] = { t: now, v: null };
      }
      if (Object.keys(changes).length) {
        const t = Math.max(...Object.values(changes).map((item) => item.t));
        slot.pending[key] = mergeEntry(slot.pending[key], { t, s: changes });
        changedKeys.push(key);
      }
      see(key, signatures);
      report.read.set(key, items);
    } catch (error) {
      console.warn(`[study-state] ${key} not read:`, error?.message || error);
    }
  }
  if (changedKeys.length) report.dirty = true;
  return changedKeys;
}

/**
 * Writes the merged document into this device's stores (each value checked as the app
 * would store it) and records what is there now as seen. Returns the keys that changed.
 */
export function applyDocument(doc, slot, ctx) {
  const changedKeys = [];
  slot.seen ||= {};
  for (const adapter of ctx.adapters) {
    const entry = doc?.[adapter.key];
    if (!isEntry(entry)) continue;
    try {
      if (adapter.kind === 'value') {
        if (isPlainObject(entry.s)) continue;
        const before = jsonText(adapter.read(ctx));
        const target = entry.v ?? null;
        if (adapter.fillOnly?.(ctx) && target !== null) {
          // Kept as this device has it; nothing to note as seen beyond the current value.
        } else if (jsonText(target === null ? undefined : target) !== before) {
          adapter.apply(ctx, target);
        }
        const after = jsonText(adapter.read(ctx));
        if (after !== before) changedKeys.push(adapter.key);
        slot.seen[adapter.key] = after;
        continue;
      }
      if (!isPlainObject(entry.s)) continue;
      if (adapter.applyItems(ctx, entry.s)) changedKeys.push(adapter.key);
      const signatures = {};
      for (const [id, item] of Object.entries(adapter.readItems(ctx))) {
        // What is better here than in the account stays unseen, so it goes out next.
        if (!adapter.ahead?.(item, entry.s[id])) signatures[id] = itemSignature(adapter, item);
      }
      slot.seen[adapter.key] = signatures;
    } catch (error) {
      ctx.failed = true;
      console.warn(`[study-state] ${adapter.key} not applied:`, error?.message || error);
    }
  }
  return changedKeys;
}

// --- the per-learner record (n2_study_state_v1) ---

export function readStudyStateStore(storage = globalThis.localStorage) {
  const value = readStoredJSON(storage, STUDY_STATE_STORAGE_KEY, null);
  return isPlainObject(value) && isPlainObject(value.users) ? { v: 1, users: value.users } : { v: 1, users: {} };
}

/**
 * The record as this tab knows it. When storage was full the last write failed and the
 * record lives on in memory, for as long as nobody else has changed the stored one (a
 * sign-out clears it): read back from storage, what this device just applied would look
 * like fresh edits of its own.
 */
const unsaved = { storage: null, raw: undefined, store: null };
function recordText(storage) {
  try { return storage?.getItem(STUDY_STATE_STORAGE_KEY) ?? null; } catch { return null; /* blocked */ }
}
function loadStore(storage) {
  if (unsaved.store && unsaved.storage === storage) {
    if (recordText(storage) === unsaved.raw) return unsaved.store;
    Object.assign(unsaved, { storage: null, raw: undefined, store: null });
  }
  return readStudyStateStore(storage);
}

/** This learner's slot; other learners keep only their unsent changes. */
function slotFor(store, userId) {
  for (const [id, slot] of Object.entries(store.users)) {
    if (id === userId) continue;
    const kept = {};
    if (isPlainObject(slot?.pending) && Object.keys(slot.pending).length) kept.pending = slot.pending;
    if (isPlainObject(slot?.activityPending) && Object.keys(slot.activityPending).length) kept.activityPending = slot.activityPending;
    if (Object.keys(kept).length) store.users[id] = kept;
    else delete store.users[id];
  }
  const slot = isPlainObject(store.users[userId]) ? store.users[userId] : {};
  slot.pending = isPlainObject(slot.pending) ? slot.pending : {};
  slot.seen = isPlainObject(slot.seen) ? slot.seen : {};
  store.users[userId] = slot;
  return slot;
}

function writeStore(storage, store) {
  const before = recordText(storage);
  if (writeDurably(storage, STUDY_STATE_STORAGE_KEY, JSON.stringify(store))) {
    Object.assign(unsaved, { storage: null, raw: undefined, store: null });
    return true;
  }
  Object.assign(unsaved, { storage, raw: unsaved.store && unsaved.storage === storage ? unsaved.raw : before, store });
  return false;
}

// --- the runtime ---

const runtime = {
  storage: null,
  settings: { get: getSettings, set: setSettings },
  adapters: ADAPTERS,
  activeUserId: '',
  offset: 0,
  offsetKnown: false,
  cycle: null,
  status: { state: 'idle', syncedAt: 0, cloudSyncedAt: 0, error: '' },
  missingUntil: 0,
  missing: false,
  failures: 0,
  timers: { check: 0, push: 0, retry: 0, activity: 0 },
  lastCycleAt: 0,
  lastKeepalive: { body: '', at: 0 },
  lastActivityKeepalive: { body: '', at: 0 },
  activityLog: defaultActivityLog,
  activityMissing: false,
  activityMissingUntil: 0,
  activityPulledAt: 0,
  lastRowsKeepalive: { body: '', at: 0 },
  rowsMissing: false,
  rowsMissingUntil: 0,
  rowsPulledAt: 0,
  installed: false,
};

const storageOf = () => runtime.storage || globalThis.localStorage;
const isOffline = () => globalThis.navigator?.onLine === false;
const nowOnServerClock = () => Date.now() + runtime.offset;
/** A timer that never keeps a process (tests, Node) alive on its own. */
function later(fn, delay) {
  const timer = setTimeout(fn, delay);
  timer?.unref?.();
  return timer;
}

function context() {
  return { storage: storageOf(), settings: runtime.settings, adapters: runtime.adapters, offset: runtime.offset };
}

/** The account may sync: not preview, signed in here, and the owner of this device's storage. */
export function canSyncFor(userId, storage = storageOf()) {
  if (!userId || isPreview()) return false;
  let owner = null;
  try { owner = storage?.getItem(STORAGE_OWNER_KEY); } catch { return false; }
  return owner === userId && storedSessionUser(storage)?.id === userId;
}

function setStatus(patch) {
  runtime.status = { ...runtime.status, ...patch };
  dispatch(STUDY_SYNC_STATUS_EVENT, getStudySyncStatus());
}

/** For the settings and profile pages: where the sync stands now. */
export function getStudySyncStatus() {
  const userId = runtime.activeUserId;
  if (isPreview()) return { state: 'preview', syncedAt: 0, pending: 0 };
  if (!userId || !canSyncFor(userId)) return { state: 'signed-out', syncedAt: 0, pending: 0 };
  const slot = loadStore(storageOf()).users[userId];
  const pending = studyStatePendingCount(userId);
  const syncedAt = Math.max(Number(slot?.syncedAt) || 0, runtime.status.cloudSyncedAt || 0);
  let state = runtime.status.state;
  if (state !== 'syncing' && isOffline()) state = 'offline';
  return { state, syncedAt, pending, serverSupportsState: !runtime.missing, userId };
}

/** Unsent study state changes of this learner (0 while the server cannot take them). */
export function studyStatePendingCount(userId) {
  if (!userId || runtime.missing) return 0;
  const slot = loadStore(storageOf()).users[userId];
  const rows = runtime.rowsMissing ? 0 : Object.keys(rowPending(slot)).length;
  return Object.keys(docPending(slot)).length + rows + activityUnsentCount(slot);
}

/**
 * The record as the last check left it, and the sets it read. While neither text changes there
 * is nothing to compare: a check runs after every click, and the notebook can hold 3,000 entries.
 */
let lastCheck = null;

/** Records the other changes as they stand now; returns the keys that changed. */
export function captureStudyState(userId = runtime.activeUserId) {
  if (!canSyncFor(userId)) return [];
  const storage = storageOf();
  const again = !unsaved.store && lastCheck?.storage === storage && lastCheck.userId === userId
    && lastCheck.raw === recordText(storage) ? lastCheck : null;
  const store = again ? again.store : loadStore(storage);
  const others = JSON.stringify(Object.keys(store.users));
  const slot = slotFor(store, userId);
  adoptStoredOffset(slot);
  const report = {};
  const changed = captureChanges(slot, { ...context(), settled: again?.read }, nowOnServerClock(), report);
  // Nothing new (the usual case after a click): no write of the whole record.
  const kept = !(report.dirty || others !== JSON.stringify(Object.keys(store.users))) || writeStore(storage, store);
  lastCheck = kept && !unsaved.store ? { storage, userId, raw: recordText(storage), store, read: report.read } : null;
  return changed;
}

/**
 * Before this tab has heard the server, it stamps changes with the offset an earlier visit
 * learnt, so a device whose clock is off and that starts offline is still corrected.
 */
function adoptStoredOffset(slot) {
  if (runtime.offsetKnown) return;
  const stored = Number(slot?.offset);
  if (Number.isFinite(stored) && Math.abs(stored) < 365 * 86_400_000) runtime.offset = Math.round(stored);
}

/** Now on the server's clock, as far as this device has learnt it (js/sync.js). */
export function serverNow(userId) {
  if (!runtime.offsetKnown) adoptStoredOffset(loadStore(storageOf()).users[userId]);
  return nowOnServerClock();
}

function isMissingRpc(error, status) {
  const code = String(error?.code || '');
  const message = String(error?.message || '');
  return status === 404 || ['PGRST202', 'PGRST205', '42883', '42P01'].includes(code)
    || (/merge_study_state|user_study_state/.test(message) && /find|exist|schema cache/i.test(message));
}
const isRefusal = (error) => ['22023', '54000'].includes(String(error?.code || '')) || /study_state_(invalid|too_large)/.test(String(error?.message || ''));
const isNetworkFailure = (error, status) => !status || error instanceof TypeError || /fetch|network/i.test(String(error?.message || ''));

async function callRpc(sb, name, args) {
  try {
    const { data, error, status } = await sb.rpc(name, args);
    return { data, error, status };
  } catch (error) {
    return { data: null, error, status: 0 };
  }
}

const callMerge = (sb, changes) => callRpc(sb, 'merge_study_state', { p_changes: changes });

function scheduleRetry() {
  clearTimeout(runtime.timers.retry);
  const delay = runtime.missing ? MISSING_RETRY_MS : RETRY_DELAYS_MS[Math.min(runtime.failures, RETRY_DELAYS_MS.length) - 1] || RETRY_DELAYS_MS[0];
  runtime.timers.retry = later(() => { void syncStudyState(runtime.activeUserId, { reason: 'retry' }); }, delay);
}

/**
 * Re-renders the dashboard or the curriculum after another device's changes arrived on
 * their own (the sign-in pull's caller re-renders already), unless the learner is busy.
 */
function refreshQuietly(keys, reason) {
  if (reason === 'cloud-pull' || typeof document === 'undefined' || typeof location === 'undefined') return;
  if (!keys.some((key) => ['bookmarks', 'resume', 'scheduler', 'studyMinutes', 'studyFocus', 'startWeeks', 'onboarding', 'activity'].includes(key))) return;
  void redrawIfIdle();
}

/** A learner busy on the page: a dialog open, or focus in a field. */
function learnerBusy() {
  const active = document.activeElement;
  return Boolean(document.querySelector('.modal-overlay') || (active && active !== document.body && active.matches?.('input, select, textarea')));
}

/**
 * A redraw held back while the learner was busy: { route, options }. It runs once focus leaves
 * the field or the dialog closes (focus moves), if the page is still the one it was held on;
 * a later held redraw replaces it, and going to another page drops it (that page is drawn fresh).
 */
let heldRedraw = null;
function holdRedraw(route, options) {
  const first = !heldRedraw;
  heldRedraw = { route, options };
  if (!first) return;
  const retry = () => setTimeout(() => {
    const held = heldRedraw;
    if (!held) return;
    if ((location.hash || '#/') !== held.route) {
      release();
      return;
    }
    if (learnerBusy()) return;
    release();
    void redrawIfIdle(held.options);
  }, 0);
  const release = () => {
    heldRedraw = null;
    document.removeEventListener('focusout', retry, true);
    document.removeEventListener('focusin', retry, true);
    window.removeEventListener('hashchange', retry);
  };
  document.addEventListener('focusout', retry, true);
  document.addEventListener('focusin', retry, true);
  window.addEventListener('hashchange', retry);
}

/**
 * Draws the page again after data arrived on its own. While the learner is busy (a dialog, a
 * field being typed in) the redraw waits until they leave it, so what arrived is never lost
 * and nothing moves under their fingers. The dashboard and the curriculum keep their scroll
 * position and focus; `when` adds pages that are safe to draw again in their current state.
 */
export async function redrawIfIdle(options = {}) {
  const { routes = ['#/', '#/curriculum'], when = () => false } = options;
  if (typeof document === 'undefined' || typeof location === 'undefined') return false;
  const route = location.hash || '#/';
  const keepsPlace = routes.includes(route);
  if (!keepsPlace && !when(route)) return false;
  if (learnerBusy()) {
    holdRedraw(route, options);
    return false;
  }
  if (keepsPlace) {
    try { (await import('./dashboard.js')).captureDashboardState(); } catch { /* drawn from the top instead */ }
  }
  if ((location.hash || '#/') !== route) return false;
  navigate(route);
  return true;
}

/**
 * Coming back to the app after a while (RETURN_REFRESH_AFTER_MS hidden): js/sync.js fetches
 * what the other devices did — lessons and answers too, not only the study state.
 */
const RETURN_REFRESH_AFTER_MS = 10 * 60_000;
let returnHandler = null;
export function onAppReturn(handler) { returnHandler = typeof handler === 'function' ? handler : null; }

/** What coming back to the tab calls for: 'full' (everything), 'state' (the study state), or ''. */
export function returnAction(awayMs, sinceCycleMs, { full = Boolean(returnHandler) } = {}) {
  if (full && awayMs >= RETURN_REFRESH_AFTER_MS) return 'full';
  return sinceCycleMs > VISIBLE_PULL_EVERY_MS ? 'state' : '';
}

function onReturn(awayMs) {
  const userId = runtime.activeUserId;
  if (!userId || !canSyncFor(userId)) return;
  const action = returnAction(awayMs, Date.now() - runtime.lastCycleAt);
  if (action === 'full') {
    runtime.lastCycleAt = Date.now();
    Promise.resolve().then(() => returnHandler(userId)).catch((error) => console.warn('[sync] refresh on return failed:', error?.message || error));
  } else if (action === 'state') {
    void syncStudyState(userId, { reason: 'visible' });
  }
}

async function runCycle(userId, { reason = 'sync', force = false } = {}) {
  if (!canSyncFor(userId)) return getStudySyncStatus();
  const storage = storageOf();
  captureStudyState(userId);
  if (runtime.missing && !force && Date.now() < runtime.missingUntil) return getStudySyncStatus();
  if (isOffline()) {
    setStatus({ state: 'offline' });
    return getStudySyncStatus();
  }
  const sb = await getClient();
  if (!sb || !canSyncFor(userId)) return getStudySyncStatus();

  let store = loadStore(storage);
  let slot = slotFor(store, userId);
  if (reason === 'activity' && !Object.keys(slot.pending).length && !runtime.missing) {
    // Only the activity changed: no need to read the whole study state back.
    await syncActivity(sb, userId, { reason, force });
    setStatus({ state: studyStatePendingCount(userId) ? 'pending' : 'synced', error: '' });
    return getStudySyncStatus();
  }
  const { changes, skipped } = boundChanges(docPending(slot));
  for (const key of skipped) console.warn(`[study-state] ${key} is too large to sync; it stays on this device`);
  setStatus({ state: 'syncing' });
  const started = Date.now();
  let { data, error, status } = await callMerge(sb, changes);
  let sent = changes;

  if (error && isRefusal(error) && Object.keys(changes).length > 1) {
    // One key the server refuses must not hold the others back: send them one by one.
    sent = {};
    for (const [key, entry] of Object.entries(changes)) {
      if (!canSyncFor(userId)) return getStudySyncStatus();
      const one = await callMerge(sb, { [key]: entry });
      if (!one.error) {
        sent[key] = entry;
        ({ data, error, status } = one);
      } else if (isRefusal(one.error)) {
        sent[key] = entry; // dropped: it would be refused every time
        console.warn(`[study-state] ${key} refused by the server:`, one.error.message);
      } else {
        ({ data, error, status } = one);
        break;
      }
    }
    if (!error || isRefusal(error)) ({ data, error, status } = await callMerge(sb, {}));
  } else if (error && isRefusal(error)) {
    console.warn('[study-state] change refused by the server:', error.message);
    ({ data, error, status } = await callMerge(sb, {}));
  }

  if (!canSyncFor(userId)) return getStudySyncStatus();
  runtime.lastCycleAt = Date.now();
  if (error) {
    if (isMissingRpc(error, status)) {
      runtime.missing = true;
      runtime.missingUntil = Date.now() + MISSING_RETRY_MS;
      setStatus({ state: 'local' });
    } else {
      runtime.failures += 1;
      setStatus({ state: isOffline() || isNetworkFailure(error, status) ? 'offline' : 'error', error: String(error?.message || error) });
      if (!(isNetworkFailure(error, status) && !isOffline())) console.warn('[study-state] sync failed:', error?.message || error);
    }
    scheduleRetry();
    return getStudySyncStatus();
  }

  runtime.missing = false;
  runtime.failures = 0;
  const serverNow = Number(data?.now);
  if (Number.isFinite(serverNow) && serverNow > 0) {
    runtime.offset = Math.round(serverNow - (started + Date.now()) / 2);
    runtime.offsetKnown = true;
  }
  const doc = isPlainObject(data?.doc) ? data.doc : {};

  store = loadStore(storage);
  slot = slotFor(store, userId);
  if (runtime.offsetKnown) slot.offset = runtime.offset;
  // Whatever changed while the request was out is captured first, so it is laid over
  // the server's answer and sent next time instead of being overwritten.
  captureChanges(slot, context(), nowOnServerClock());
  slot.pending = withoutAcknowledged(slot.pending, sent);
  const changedKeys = applyDocument(keysWhere(mergeDocs(doc, docPending(slot)), false), slot, context());
  slot.syncedAt = Date.now();
  writeStore(storage, store);
  setStatus({ state: Object.keys(docPending(slot)).length ? 'pending' : 'synced', error: '' });
  if (changedKeys.length) {
    dispatch(STUDY_STATE_APPLIED_EVENT, { keys: changedKeys, reason });
    refreshQuietly(changedKeys, reason);
  }
  await syncRows(sb, userId, { reason, force });
  if (!canSyncFor(userId)) return getStudySyncStatus();
  if (Object.keys(docPending(loadStore(storage).users[userId])).length) schedulePush();
  await syncActivity(sb, userId, { reason, force });
  if (!canSyncFor(userId)) return getStudySyncStatus();
  if (runtime.status.state === 'synced' && studyStatePendingCount(userId)) setStatus({ state: 'pending' });
  return getStudySyncStatus();
}

// --- the sets kept a row an item (public.user_study_items) ---

/**
 * Sends what changed in them and takes what other devices changed since this one last asked
 * (slot.rowsSince, the server's own stamp). A database without merge_study_items leaves them
 * on each device.
 */
async function syncRows(sb, userId, { reason = 'sync', force = false } = {}) {
  if (runtime.rowsMissing && !force && Date.now() < runtime.rowsMissingUntil) return;
  const storage = storageOf();
  let slot = slotFor(loadStore(storage), userId);
  let { changes } = boundChanges(rowPending(slot));
  const quick = reason === 'push' || reason === 'activity';
  if (quick && !Object.keys(changes).length && Date.now() - runtime.rowsPulledAt < VISIBLE_PULL_EVERY_MS) return;
  const arrived = new Set();
  for (let round = 0; round < ROW_ROUNDS; round += 1) {
    const since = Number(slot.rowsSince) || 0;
    let { data, error, status } = await callRpc(sb, 'merge_study_items', { p_changes: changes, p_since: since });
    if (error && isRefusal(error)) {
      // A full account: what it refused stays on this device, what the others have still arrives.
      console.warn('[study-state] saved items refused by the server:', error.message);
      ({ data, error, status } = await callRpc(sb, 'merge_study_items', { p_changes: {}, p_since: since }));
    }
    if (!canSyncFor(userId)) return;
    if (error) {
      runtime.rowsMissing = isMissingRpc(error, status);
      runtime.rowsMissingUntil = Date.now() + MISSING_RETRY_MS;
      if (!runtime.rowsMissing) console.warn('[study-state] saved items not synced:', error?.message || error);
      break;
    }
    runtime.rowsMissing = false;
    runtime.rowsPulledAt = Date.now();
    const store = loadStore(storage);
    slot = slotFor(store, userId);
    const ctx = context();
    captureChanges(slot, ctx, nowOnServerClock());
    slot.pending = withoutAcknowledged(slot.pending, changes);
    // What was just sent is laid down too: after a session that ended, only the queue still had it.
    const news = mergeDocs(mergeDocs(changes, data?.doc), rowPending(slot));
    for (const key of applyDocument(news, slot, ctx)) arrived.add(key);
    // What did not fit in the browser's storage is asked for again next time.
    if (!ctx.failed) slot.rowsSince = Math.max(since, Number(data?.cursor) || 0);
    writeStore(storage, store);
    ({ changes } = boundChanges(rowPending(slot)));
    if (!Object.keys(changes).length) break;
  }
  if (arrived.size) dispatch(STUDY_STATE_APPLIED_EVENT, { keys: [...arrived], reason });
}

// --- every device's activity (public.user_activity_days) ---

const daySignature = (entry) => jsonText(normalizeDay(entry));

/** This slot's record of what the server holds of this log: { log, sent: { day: signature } }. */
function activityRecord(slot, logId) {
  if (!isPlainObject(slot.activity) || slot.activity.log !== logId || !isPlainObject(slot.activity.sent)) {
    slot.activity = { log: logId, sent: {} };
  }
  return slot.activity;
}

/** This log's days the server does not hold as they are now, newest first: [[day, entry], …]. */
export function unsentActivityDays(local, record) {
  if (!local?.id || !record || record.log !== local.id) return Object.entries(local?.days || {}).sort(([a], [b]) => (a < b ? 1 : -1));
  return Object.entries(local.days)
    .filter(([day, entry]) => record.sent[day] !== daySignature(entry))
    .sort(([a], [b]) => (a < b ? 1 : -1));
}

function activityUnsentCount(slot) {
  if (runtime.activityMissing || runtime.missing) return 0;
  if (isPlainObject(slot?.activityPending) && Object.keys(slot.activityPending).length) return 1;
  try {
    const local = runtime.activityLog.readLocal();
    if (!Object.keys(local.days).length) return 0;
    const record = isPlainObject(slot?.activity) && slot.activity.log === local.id ? slot.activity : null;
    return unsentActivityDays(local, record).length ? 1 : 0;
  } catch {
    return 0;
  }
}

/** Logs kept for later, days kept of each: a cleared log's unsent study time (see below). */
const STASH_LOGS = 4;
const STASH_DAYS = ACTIVITY_DAYS_PER_REQUEST;

/**
 * A session that ends on its own (an expired or revoked sign-in, another account signing in)
 * clears the activity log with the rest of the account's data, and its last minute or so has
 * often not gone out yet (pushes wait ACTIVITY_PUSH_DELAY_MS). Those days join the offline
 * queues in the learner's slot (`activityPending`: { logId: { day: DayEntry } }, kept by
 * stripStudyStateToPending) and go out under their own log's id when the owner is back.
 * An explicit sign-out drops them: the learner was told what had not synced and chose to go.
 */
export function stashUnsentActivity({ storage = storageOf(), keepQueues = false } = {}) {
  if (!keepQueues || isPreview()) return false;
  let owner = '';
  try { owner = storage?.getItem(STORAGE_OWNER_KEY) || ''; } catch { return false; }
  if (!owner) return false;
  const local = normalizeLog(readStoredJSON(storage, ACTIVITY_STORAGE_KEY, null));
  if (!Object.keys(local.days).length) return false;
  const id = LOG_ID_PATTERN.test(local.id || '') ? local.id : newLogId();
  const store = loadStore(storage);
  const slot = isPlainObject(store.users[owner]) ? store.users[owner] : {};
  const record = isPlainObject(slot.activity) && slot.activity.log === id && isPlainObject(slot.activity.sent) ? slot.activity : null;
  const unsent = unsentActivityDays({ ...local, id }, record).slice(0, STASH_DAYS);
  if (!unsent.length) return false;
  const stash = isPlainObject(slot.activityPending) ? { ...slot.activityPending } : {};
  stash[id] = { ...(isPlainObject(stash[id]) ? stash[id] : {}), ...Object.fromEntries(unsent.map(([day, entry]) => [day, normalizeDay(entry)])) };
  // The newest logs stay when there are too many.
  const newest = (days) => Object.keys(days).sort().at(-1) || '';
  const logs = Object.keys(stash).sort((a, b) => (newest(stash[a]) < newest(stash[b]) ? 1 : -1)).slice(0, STASH_LOGS);
  slot.activityPending = Object.fromEntries(logs.map((log) => [log, stash[log]]));
  store.users[owner] = slot;
  writeStore(storage, store);
  return true;
}
onBeforeAccountClear(stashUnsentActivity);

/** Sends the stashed days of cleared logs (see stashUnsentActivity); false when the server cannot take them yet. */
async function sendStashedActivity(sb, userId, storage) {
  const stash = loadStore(storage).users[userId]?.activityPending;
  if (!isPlainObject(stash)) return true;
  for (const [log, days] of Object.entries(stash)) {
    const entries = LOG_ID_PATTERN.test(log) && isPlainObject(days) ? Object.entries(days).filter(([day]) => /^\d{4}-\d{2}-\d{2}$/.test(day)) : [];
    if (entries.length) {
      const t = nowOnServerClock();
      const payload = Object.fromEntries(entries.slice(0, ACTIVITY_DAYS_PER_REQUEST).map(([day, entry]) => [day, { t, v: normalizeDay(entry) }]));
      const { error, status } = await sb.rpc('merge_activity_days', { p_log: log, p_days: payload });
      if (!canSyncFor(userId)) return false;
      if (error && isMissingRpc(error, status)) {
        markActivityMissing();
        return false;
      }
      if (error && !isRefusal(error) && !/activity_(invalid|too_large)/.test(String(error.message || ''))) {
        console.warn('[study-state] earlier activity not sent:', error?.message || error);
        return false;
      }
      if (error) console.warn('[study-state] earlier activity refused by the server:', error.message);
    }
    const store = loadStore(storage);
    const slot = slotFor(store, userId);
    if (isPlainObject(slot.activityPending)) {
      delete slot.activityPending[log];
      if (!Object.keys(slot.activityPending).length) delete slot.activityPending;
    }
    writeStore(storage, store);
  }
  return true;
}

/**
 * Sends this log's changed days (62 at most a request; the rest go next time) and, unless
 * this is a quick push, fetches the other logs' days of the last ACTIVITY_FETCH_DAYS days.
 * A database without merge_activity_days leaves each device with its own activity.
 */
async function syncActivity(sb, userId, { reason = 'sync', force = false } = {}) {
  if (runtime.activityMissing && !force && Date.now() < runtime.activityMissingUntil) return;
  const log = runtime.activityLog;
  const storage = storageOf();
  try {
    if (!(await sendStashedActivity(sb, userId, storage))) return;
    const local = log.readLocal();
    if (Object.keys(local.days).length) {
      const id = log.ensureId();
      let store = loadStore(storage);
      let slot = slotFor(store, userId);
      const batch = unsentActivityDays({ ...local, id }, activityRecord(slot, id)).slice(0, ACTIVITY_DAYS_PER_REQUEST);
      if (batch.length) {
        const t = nowOnServerClock();
        const payload = Object.fromEntries(batch.map(([day, entry]) => [day, { t, v: normalizeDay(entry) }]));
        const { error, status } = await sb.rpc('merge_activity_days', { p_log: id, p_days: payload });
        if (!canSyncFor(userId)) return;
        if (error && isMissingRpc(error, status)) {
          markActivityMissing();
          return;
        }
        if (error && !isRefusal(error) && !/activity_(invalid|too_large)/.test(String(error.message || ''))) {
          console.warn('[study-state] activity not sent:', error?.message || error);
          return;
        }
        if (error) console.warn('[study-state] activity refused by the server:', error.message);
        store = loadStore(storage);
        slot = slotFor(store, userId);
        const record = activityRecord(slot, id);
        for (const [day, entry] of batch) record.sent[day] = daySignature(entry);
        // Days this log no longer holds (older than its 400) need no record.
        for (const day of Object.keys(record.sent)) if (!(day in local.days)) delete record.sent[day];
        writeStore(storage, store);
        runtime.activityMissing = false;
        if (unsentActivityDays({ ...log.readLocal(), id }, record).length) scheduleActivityPush(PUSH_DELAY_MS);
      }
    }
    const quick = reason === 'push' || reason === 'activity';
    if (quick && Date.now() - runtime.activityPulledAt < ACTIVITY_PULL_EVERY_MS) return;
    await pullActivity(sb, userId, reason);
  } catch (error) {
    console.warn('[study-state] activity sync failed:', error?.message || error);
  }
}

function markActivityMissing() {
  const first = !runtime.activityMissing;
  runtime.activityMissing = true;
  runtime.activityMissingUntil = Date.now() + MISSING_RETRY_MS;
  // Thống kê says it shows this device alone.
  if (first) dispatch(ACTIVITY_CHANGED_EVENT, { kind: 'remote', day: dayKey() });
}

async function pullActivity(sb, userId, reason) {
  const log = runtime.activityLog;
  const since = addDays(dayKey(), -ACTIVITY_FETCH_DAYS);
  let result;
  try {
    result = await sb.from('user_activity_days').select('log_id,day,data').gte('day', since).order('day', { ascending: true }).limit(2000);
  } catch (error) {
    result = { data: null, error, status: 0 };
  }
  if (!canSyncFor(userId)) return;
  const { data, error, status } = result || {};
  if (error) {
    if (isMissingRpc(error, status)) markActivityMissing();
    else console.warn('[study-state] activity not read:', error?.message || error);
    return;
  }
  runtime.activityMissing = false;
  runtime.activityPulledAt = Date.now();
  const own = log.readLocal().id;
  const logs = {};
  for (const row of Array.isArray(data) ? data : []) {
    if (!row || row.log_id === own || typeof row.day !== 'string') continue;
    (logs[row.log_id] ||= {})[row.day.slice(0, 10)] = row.data;
  }
  if (!log.writeRemote(logs)) return;
  // A goal met with another device's minutes is not celebrated here as if it just happened.
  try {
    const today = dayKey();
    const settings = runtime.settings.get();
    if (goalProgress(settings.dailyGoal, log.today()).met && log.getMeta('celebrated') !== today) log.setMeta('celebrated', today);
  } catch { /* the goal is best effort */ }
  dispatch(ACTIVITY_CHANGED_EVENT, { kind: 'remote', day: dayKey() });
  refreshQuietly(['activity'], reason);
}

function scheduleActivityPush(delay = ACTIVITY_PUSH_DELAY_MS) {
  if (runtime.timers.activity) return;
  runtime.timers.activity = later(() => {
    runtime.timers.activity = 0;
    const userId = runtime.activeUserId || storedSessionUser(storageOf())?.id;
    if (userId && canSyncFor(userId)) void syncStudyState(userId, { reason: 'activity' });
  }, delay);
}

/** True unless the account's database cannot hold every device's activity (shown on Thống kê). */
export function activitySyncAvailable() {
  return !runtime.activityMissing && !runtime.missing;
}

/**
 * Send this learner's changes and take the account's document (one request, plus one per
 * refused key). Runs one at a time; a call made meanwhile runs after it. Never throws.
 */
export async function syncStudyState(userId = runtime.activeUserId, options = {}) {
  if (userId) runtime.activeUserId = userId;
  while (runtime.cycle) await runtime.cycle.catch(() => {});
  runtime.cycle = runCycle(userId, options).catch((error) => {
    console.warn('[study-state] sync failed:', error?.message || error);
    setStatus({ state: 'error', error: String(error?.message || error) });
    return getStudySyncStatus();
  });
  try {
    return await runtime.cycle;
  } finally {
    runtime.cycle = null;
  }
}

/** The sign-in / back-online pull (js/sync.js pullFromCloud). */
export function pullStudyState(userId) {
  return syncStudyState(userId, { reason: 'cloud-pull' });
}

/** "Đồng bộ ngay" and the last push before a sign-out: ignores the old-schema back-off. */
export function flushStudyState(userId = runtime.activeUserId) {
  return syncStudyState(userId, { reason: 'manual', force: true });
}

/** js/sync.js tells when the rest of the account last synced (lessons, reviews, profile). */
export function noteCloudSync(userId) {
  if (userId && userId === runtime.activeUserId) setStatus({ cloudSyncedAt: Date.now() });
}

export function schedulePush(delay = PUSH_DELAY_MS) {
  clearTimeout(runtime.timers.push);
  runtime.timers.push = later(() => { void syncStudyState(runtime.activeUserId, { reason: 'push' }); }, delay);
}

function scheduleCheck() {
  clearTimeout(runtime.timers.check);
  runtime.timers.check = later(() => {
    if (captureStudyState().length) {
      setStatus({ state: runtime.missing ? 'local' : 'pending' });
      if (!runtime.missing) schedulePush();
    }
  }, CHECK_DELAY_MS);
}

/**
 * The tab is being hidden or closed: what changed goes out in a keepalive request, which
 * the browser finishes after the page is gone. Its answer is never read, so the changes
 * stay pending and the next sync sends them again (merging them twice changes nothing).
 */
export function flushWithKeepalive(userId = runtime.activeUserId || storedSessionUser(storageOf())?.id, { fetchImpl = globalThis.fetch } = {}) {
  if (!canSyncFor(userId) || runtime.missing || isOffline() || typeof fetchImpl !== 'function') return false;
  captureStudyState(userId);
  const storage = storageOf();
  const config = readStoredJSON(storage, CONFIG_CACHE_KEY, null);
  const session = readStoredJSON(storage, SESSION_STORAGE_KEY, null);
  if (!config?.url || !config?.anonKey || typeof session?.access_token !== 'string') return false;
  if (Number(session.expires_at) && Number(session.expires_at) * 1000 < Date.now()) return false;
  const post = (rpc, body, last, same = body) => {
    if (byteLength(body) > REQUEST_BYTES_LIMIT) return false;
    // Closing a page fires visibilitychange and then pagehide: the same changes go out once.
    if (last.body === same && Date.now() - last.at < KEEPALIVE_REPEAT_MS) return true;
    Object.assign(last, { body: same, at: Date.now() });
    try {
      const request = fetchImpl(`${config.url.replace(/\/$/, '')}/rest/v1/rpc/${rpc}`, {
        method: 'POST',
        keepalive: true,
        headers: { apikey: config.anonKey, Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/json' },
        body,
      });
      request?.catch?.(() => {});
      return true;
    } catch {
      return false;
    }
  };
  const slot = loadStore(storage).users[userId];
  const { changes } = boundChanges(docPending(slot));
  const sentState = Object.keys(changes).length ? post('merge_study_state', JSON.stringify({ p_changes: changes }), runtime.lastKeepalive) : false;
  const { changes: rows } = boundChanges(runtime.rowsMissing ? {} : rowPending(slot));
  const sentRows = Object.keys(rows).length
    ? post('merge_study_items', JSON.stringify({ p_changes: rows, p_since: Number(slot.rowsSince) || 0 }), runtime.lastRowsKeepalive) : false;
  // Today's study time is what a closing page most often has not sent yet.
  let sentActivity = false;
  if (!runtime.activityMissing) {
    try {
      let local = runtime.activityLog.readLocal();
      // A log kept from before v53 gets its id here, so its days can go out.
      if (!local.id && Object.keys(local.days).length) local = { ...local, id: runtime.activityLog.ensureId() };
      const record = isPlainObject(slot?.activity) && slot.activity.log === local.id ? slot.activity : null;
      const days = local.id ? unsentActivityDays(local, record).slice(0, KEEPALIVE_ACTIVITY_DAYS) : [];
      if (days.length) {
        const t = nowOnServerClock();
        const body = JSON.stringify({ p_log: local.id, p_days: Object.fromEntries(days.map(([day, entry]) => [day, { t, v: normalizeDay(entry) }])) });
        // The same days again within seconds (only the time stamp differs) go out once.
        sentActivity = post('merge_activity_days', body, runtime.lastActivityKeepalive, JSON.stringify([local.id, days]));
      }
    } catch { /* best effort */ }
  }
  return sentState || sentRows || sentActivity;
}

/**
 * Start following this device's study state. Idempotent. Changes are noticed after the
 * learner's own actions (and the modules' announcements), sent a few seconds later or when
 * the tab is hidden, and the account's document is read again when the tab comes back.
 */
export function installStudyStateSync({ storage } = {}) {
  if (storage) runtime.storage = storage;
  if (runtime.installed || typeof window === 'undefined') return;
  runtime.installed = true;
  const signedIn = storedSessionUser(storageOf());
  if (signedIn?.id && canSyncFor(signedIn.id)) runtime.activeUserId = signedIn.id;
  window.addEventListener(STUDY_STATE_CHANGED_EVENT, scheduleCheck);
  window.addEventListener(NOTEBOOK_CHANGED_EVENT, (event) => { if (!event.detail?.synced) scheduleCheck(); });
  window.addEventListener(DICTATION_CHANGED_EVENT, (event) => { if (!event.detail?.synced) scheduleCheck(); });
  // Study time and answers go out at most once a minute (and when the page is hidden).
  window.addEventListener(ACTIVITY_CHANGED_EVENT, (event) => {
    if (event.detail?.kind !== 'remote' && !runtime.activityMissing) scheduleActivityPush();
  });
  document.addEventListener('click', scheduleCheck, { capture: true, passive: true });
  document.addEventListener('change', scheduleCheck, { capture: true, passive: true });
  window.addEventListener('pagehide', () => { flushWithKeepalive(); });
  let hiddenAt = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      hiddenAt = Date.now();
      flushWithKeepalive();
    } else {
      onReturn(hiddenAt ? Date.now() - hiddenAt : 0);
      hiddenAt = 0;
    }
  });
  // A computer's window often stays visible behind another one: coming back to it is a focus.
  window.addEventListener('focus', () => { if (document.visibilityState === 'visible') onReturn(0); });
}

/** For tests: a fresh runtime (storage, settings and adapters may be replaced). */
export function resetStudyStateSync({ storage = null, settings = null, adapters = null, activityLog = null } = {}) {
  for (const timer of Object.values(runtime.timers)) clearTimeout(timer);
  Object.assign(runtime, {
    storage,
    settings: settings || { get: getSettings, set: setSettings },
    adapters: adapters || ADAPTERS,
    activeUserId: '',
    offset: 0,
    offsetKnown: false,
    cycle: null,
    status: { state: 'idle', syncedAt: 0, cloudSyncedAt: 0, error: '' },
    missingUntil: 0,
    missing: false,
    failures: 0,
    timers: { check: 0, push: 0, retry: 0, activity: 0 },
    lastCycleAt: 0,
    lastKeepalive: { body: '', at: 0 },
    lastActivityKeepalive: { body: '', at: 0 },
    activityLog: activityLog || defaultActivityLog,
    activityMissing: false,
    activityMissingUntil: 0,
    activityPulledAt: 0,
    lastRowsKeepalive: { body: '', at: 0 },
    rowsMissing: false,
    rowsMissingUntil: 0,
    rowsPulledAt: 0,
  });
  Object.assign(unsaved, { storage: null, raw: undefined, store: null });
}

/** For tests: the offset to the server clock this tab has learnt. */
export function serverClockOffset() { return runtime.offset; }

// --- what the settings and profile pages say ---

/**
 * One calm line: "Đã đồng bộ · 2 phút trước", "Còn 3 thay đổi chờ đồng bộ", "Ngoại tuyến · …".
 * `queued` adds the lesson and review queues (js/sync.js pendingSyncCount).
 */
export function syncStatusText(status, { queued = 0, now = new Date() } = {}) {
  const waiting = (status?.pending || 0) + (queued || 0);
  switch (status?.state) {
    case 'preview':
    case 'signed-out':
      return '';
    case 'syncing':
      return 'Đang đồng bộ…';
    case 'offline':
      return waiting
        ? `Ngoại tuyến · ${waiting} thay đổi được giữ trên máy này và tự đồng bộ khi có mạng`
        : 'Ngoại tuyến · thay đổi mới sẽ tự đồng bộ khi có mạng';
    case 'error':
      return waiting ? `Chưa đồng bộ được ${waiting} thay đổi · sẽ tự thử lại` : 'Chưa đồng bộ được · sẽ tự thử lại';
    default:
      if (waiting) return `Còn ${waiting} thay đổi chờ đồng bộ`;
      return status?.syncedAt ? `Đã đồng bộ · ${relativeTimeVi(new Date(status.syncedAt).toISOString(), now)}` : 'Chưa đồng bộ trên máy này';
  }
}
