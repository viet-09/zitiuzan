// js/shadowing.js — "Nhại theo": record yourself saying a segment of a listening track,
// then play your take next to the original (A–B), as shadowing apps do.
//   · The microphone is asked for only when the learner taps "Ghi âm", through the
//     browser's own prompt; it is released the moment a take ends.
//   · Takes stay on this device: IndexedDB for a signed-in learner (stamped with the
//     account, so another account on the same device never sees them), memory only in
//     preview (gone with the tab). Nothing is ever uploaded. The last MAX_TAKES takes of
//     each segment are kept; any take, or all of them, can be deleted.
//   · Without MediaRecorder or a microphone the record button is disabled with the reason,
//     and the rest (playing the original segment) still works.
// Loaded by js/listening-practice.js when its "Nhại theo" view first opens.

import { STORAGE_OWNER_KEY } from './account-storage.js';
import { isPreview } from './preview-mode.js';
import { formatClock, getLoop, playSegmentOnce, setLoop, LOOP_CHANGED_EVENT } from './listening-tools.js';
import { estimateBounds, trackTiming } from './dictation.js';
import { escapeHtml } from './html.js';

export const MAX_TAKES = 3;
export const MAX_RECORD_MS = 30_000;
export const TAKES_DB_NAME = 'n2-shadowing-v1';
const TAKES_STORE = 'takes';
const MIME_CANDIDATES = Object.freeze(['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus', 'audio/ogg']);


// --- what this browser can do ---

/** { ok, reason }: reason is '' or a sentence saying why recording cannot start here. */
export function recordingSupport(env = globalThis) {
  if (typeof env.MediaRecorder !== 'function') return { ok: false, reason: 'Trình duyệt này không ghi âm được (không có MediaRecorder). Bạn vẫn nghe bản gốc và dùng “Dừng để nhắc lại” được.' };
  if (!env.navigator?.mediaDevices?.getUserMedia) {
    return { ok: false, reason: env.isSecureContext === false ? 'Chỉ ghi âm được khi trang mở qua https.' : 'Trình duyệt này không cho trang dùng micro.' };
  }
  return { ok: true, reason: '' };
}

/** true / false when the device lists its audio inputs, null when it cannot tell. */
export async function microphonePresent(mediaDevices = globalThis.navigator?.mediaDevices) {
  if (!mediaDevices?.enumerateDevices) return null;
  try {
    const devices = await mediaDevices.enumerateDevices();
    return Array.isArray(devices) ? devices.some((device) => device.kind === 'audioinput') : null;
  } catch {
    return null;
  }
}

/** The first audio type the recorder can write, or '' for its default. */
export function pickMimeType(Recorder = globalThis.MediaRecorder) {
  if (typeof Recorder?.isTypeSupported !== 'function') return '';
  return MIME_CANDIDATES.find((type) => {
    try { return Recorder.isTypeSupported(type); } catch { return false; }
  }) || '';
}

/** Why getUserMedia failed, as the state the recorder moves to. */
export function failureState(error) {
  const name = error?.name || '';
  if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') return 'denied';
  if (name === 'NotFoundError' || name === 'OverconstrainedError' || name === 'DevicesNotFoundError') return 'nomic';
  if (name === 'NotReadableError' || name === 'AbortError' || name === 'TrackStartError') return 'busy';
  return 'error';
}

export const STATE_TEXT = Object.freeze({
  denied: 'Chưa có quyền dùng micro. Cho phép micro cho trang này trong cài đặt trình duyệt rồi bấm Ghi âm lần nữa.',
  nomic: 'Không tìm thấy micro trên máy này.',
  busy: 'Micro đang được ứng dụng khác dùng. Đóng ứng dụng đó rồi thử lại.',
  error: 'Không bắt đầu ghi âm được. Thử lại sau.',
});

// --- the recorder ---

/**
 * One recorder, as a small state machine:
 *   idle → requesting (the browser asks for the microphone) → recording → stopping → idle,
 *   with denied / nomic / busy / error after a failed request (a new start() tries again),
 *   and unsupported when the browser cannot record at all.
 * start() resolves with the take ({ blob, mime, ms }) when recording ends, or null when it
 * never started or was cancelled. Recording stops by itself after maxMs.
 */
export function createRecorder({
  mediaDevices = globalThis.navigator?.mediaDevices,
  Recorder = globalThis.MediaRecorder,
  maxMs = MAX_RECORD_MS,
  now = () => Date.now(),
  timers = { setTimeout: (...args) => setTimeout(...args), clearTimeout: (id) => clearTimeout(id) },
} = {}) {
  const supported = typeof Recorder === 'function' && typeof mediaDevices?.getUserMedia === 'function';
  let state = supported ? 'idle' : 'unsupported';
  let stream = null;
  let recorder = null;
  let chunks = [];
  let startedAt = 0;
  let limit = 0;
  let settle = null;
  let cancelled = false;
  const listeners = new Set();

  const set = (next) => {
    state = next;
    listeners.forEach((listener) => {
      try { listener(next); } catch { /* a listener's error is its own */ }
    });
  };
  const release = () => {
    timers.clearTimeout(limit);
    limit = 0;
    stream?.getTracks?.().forEach((track) => {
      try { track.stop(); } catch { /* already stopped */ }
    });
    stream = null;
  };
  const finish = (take) => {
    release();
    recorder = null;
    chunks = [];
    const done = settle;
    settle = null;
    if (state !== 'unsupported') set('idle');
    done?.(take);
  };

  return {
    get state() { return state; },
    get elapsedMs() { return state === 'recording' ? Math.max(0, now() - startedAt) : 0; },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async start() {
      if (state === 'unsupported' || state === 'requesting' || state === 'recording' || state === 'stopping') return null;
      cancelled = false;
      set('requesting');
      try {
        stream = await mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      } catch (error) {
        stream = null;
        set(failureState(error));
        return null;
      }
      if (cancelled) {
        release();
        set('idle');
        return null;
      }
      const mime = pickMimeType(Recorder);
      try {
        recorder = mime ? new Recorder(stream, { mimeType: mime }) : new Recorder(stream);
      } catch {
        release();
        set('error');
        return null;
      }
      chunks = [];
      return new Promise((resolve) => {
        settle = resolve;
        recorder.ondataavailable = (event) => { if (event.data && event.data.size > 0) chunks.push(event.data); };
        recorder.onstop = () => {
          if (cancelled || !chunks.length) return finish(null);
          const type = recorder?.mimeType || mime || chunks[0]?.type || 'audio/webm';
          return finish({ blob: new Blob(chunks, { type }), mime: type, ms: Math.max(0, now() - startedAt) });
        };
        recorder.onerror = () => finish(null);
        try {
          recorder.start();
        } catch {
          finish(null);
          set('error');
          return;
        }
        startedAt = now();
        set('recording');
        limit = timers.setTimeout(() => this.stop(), maxMs);
      });
    },
    /** Ends the take (it is kept). */
    stop() {
      if (state === 'requesting') {
        cancelled = true;
        return;
      }
      if (state !== 'recording' || !recorder) return;
      set('stopping');
      try {
        recorder.stop();
      } catch {
        finish(null);
      }
    },
    /** Ends the take and throws it away (leaving the page). */
    cancel() {
      cancelled = true;
      if (state === 'recording' && recorder) {
        set('stopping');
        try { recorder.stop(); } catch { finish(null); }
      } else if (state !== 'requesting') release();
    },
  };
}

// --- where takes are kept ---

/** The segment a take belongs to: the track and its A–B loop (to a tenth of a second), or the whole track. */
export function segmentKey(track, loop) {
  if (!loop || loop.b == null) return `${track}@all`;
  return `${track}@${Number(loop.a).toFixed(1)}-${Number(loop.b).toFixed(1)}`;
}

/** { track, a, b } of a segment key (a and b null for the whole track). */
export function parseSegmentKey(key) {
  const match = /^(.*)@(?:all|(\d+(?:\.\d)?)-(\d+(?:\.\d)?))$/.exec(String(key ?? ''));
  if (!match) return null;
  return { track: match[1], a: match[2] == null ? null : Number(match[2]), b: match[3] == null ? null : Number(match[3]) };
}

/** The newest `max` takes, newest first, and the ones to drop. */
export function keepLatest(takes, max = MAX_TAKES) {
  const sorted = [...(takes || [])].sort((x, y) => (y.at || 0) - (x.at || 0) || String(y.id).localeCompare(String(x.id)));
  return { kept: sorted.slice(0, max), dropped: sorted.slice(max) };
}

let counter = 0;
const newId = () => `${Date.now().toString(36)}-${(counter += 1).toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

/** Takes in memory: preview, or a browser without IndexedDB. Gone with the tab. */
export function createMemoryTakeStore() {
  const takes = new Map();
  const listFor = (filter) => [...takes.values()].filter(filter);
  return {
    kind: 'memory',
    async list(seg) { return keepLatest(listFor((take) => take.seg === seg)).kept; },
    async segments(track) { return groupSegments(listFor((take) => take.track === track)); },
    async add(seg, take) {
      const record = { ...take, id: take.id || newId(), seg, track: parseSegmentKey(seg)?.track || take.track || '', at: take.at || Date.now() };
      takes.set(record.id, record);
      const { kept, dropped } = keepLatest(listFor((entry) => entry.seg === seg));
      dropped.forEach((entry) => takes.delete(entry.id));
      return kept;
    },
    async remove(id) { takes.delete(id); },
    async clear() { takes.clear(); },
    async count() { return takes.size; },
  };
}

function groupSegments(takes) {
  const bySeg = new Map();
  for (const take of takes) {
    const entry = bySeg.get(take.seg) || { seg: take.seg, ...parseSegmentKey(take.seg), count: 0, at: 0 };
    entry.count += 1;
    entry.at = Math.max(entry.at, take.at || 0);
    bySeg.set(take.seg, entry);
  }
  return [...bySeg.values()].map((entry) => ({ ...entry, count: Math.min(entry.count, MAX_TAKES) })).sort((x, y) => (x.a ?? -1) - (y.a ?? -1));
}

const request = (req) => new Promise((resolve, reject) => {
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});
const transactionDone = (tx) => new Promise((resolve, reject) => {
  tx.oncomplete = () => resolve();
  tx.onerror = () => reject(tx.error);
  tx.onabort = () => reject(tx.error);
});

/**
 * Takes in IndexedDB, for one account (`owner`). Opening it deletes takes of any other
 * account, so a shared device never shows one learner's voice to the next.
 */
export function createIdbTakeStore({ indexedDB = globalThis.indexedDB, owner, dbName = TAKES_DB_NAME } = {}) {
  let opened = null;
  const open = () => {
    opened ||= (async () => {
      const req = indexedDB.open(dbName, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(TAKES_STORE)) {
          const store = db.createObjectStore(TAKES_STORE, { keyPath: 'id' });
          store.createIndex('seg', 'seg');
          store.createIndex('owner', 'owner');
        }
      };
      const db = await request(req);
      // A sign-out deletes the database (js/account-storage.js): let go so the delete runs now.
      db.onversionchange = () => {
        db.close();
        opened = null;
      };
      const tx = db.transaction(TAKES_STORE, 'readwrite');
      const all = await request(tx.objectStore(TAKES_STORE).getAll());
      all.filter((take) => take.owner !== owner).forEach((take) => tx.objectStore(TAKES_STORE).delete(take.id));
      await transactionDone(tx);
      return db;
    })();
    opened.catch(() => { opened = null; });
    return opened;
  };
  const mine = async (filter = () => true) => {
    const db = await open();
    const all = await request(db.transaction(TAKES_STORE).objectStore(TAKES_STORE).getAll());
    return all.filter((take) => take.owner === owner && filter(take));
  };
  return {
    kind: 'device',
    async list(seg) { return keepLatest(await mine((take) => take.seg === seg)).kept; },
    async segments(track) { return groupSegments(await mine((take) => take.track === track)); },
    async add(seg, take) {
      const db = await open();
      const record = { ...take, id: take.id || newId(), seg, owner, track: parseSegmentKey(seg)?.track || take.track || '', at: take.at || Date.now() };
      const tx = db.transaction(TAKES_STORE, 'readwrite');
      tx.objectStore(TAKES_STORE).put(record);
      await transactionDone(tx);
      const { kept, dropped } = keepLatest(await mine((entry) => entry.seg === seg));
      if (dropped.length) {
        const cleanup = db.transaction(TAKES_STORE, 'readwrite');
        dropped.forEach((entry) => cleanup.objectStore(TAKES_STORE).delete(entry.id));
        await transactionDone(cleanup);
      }
      return kept;
    },
    async remove(id) {
      const db = await open();
      const tx = db.transaction(TAKES_STORE, 'readwrite');
      tx.objectStore(TAKES_STORE).delete(id);
      await transactionDone(tx);
    },
    async clear() {
      const db = await open();
      const takes = await mine();
      const tx = db.transaction(TAKES_STORE, 'readwrite');
      takes.forEach((take) => tx.objectStore(TAKES_STORE).delete(take.id));
      await transactionDone(tx);
    },
    async count() { return (await mine()).length; },
  };
}

/**
 * A device store that falls back to memory for the rest of the visit when IndexedDB fails
 * (Firefox private browsing, a full or blocked disk): the take just recorded is kept in the
 * tab instead of being lost, and `kind` turns 'memory' so the view can say so.
 */
export function withMemoryFallback(primary) {
  let fallback = null;
  const use = (method) => async (...args) => {
    if (fallback) return fallback[method](...args);
    try {
      return await primary[method](...args);
    } catch {
      fallback ||= createMemoryTakeStore();
      return fallback[method](...args);
    }
  };
  return {
    get kind() { return fallback ? 'memory' : primary.kind; },
    list: use('list'),
    segments: use('segments'),
    add: use('add'),
    remove: use('remove'),
    clear: use('clear'),
    count: use('count'),
  };
}

let memoryStore = null;
let deviceStore = null;

/** The store for whoever is here now: memory in preview or without an account, IndexedDB otherwise. */
export function takeStore({ preview = isPreview(), storage = globalThis.localStorage, indexedDB = globalThis.indexedDB } = {}) {
  let owner = '';
  try { owner = storage?.getItem(STORAGE_OWNER_KEY) || ''; } catch { owner = ''; }
  if (preview || !owner || !indexedDB) return (memoryStore ||= createMemoryTakeStore());
  if (!deviceStore || deviceStore.owner !== owner) deviceStore = { owner, store: withMemoryFallback(createIdbTakeStore({ indexedDB, owner })) };
  return deviceStore.store;
}

// --- the view ---

const clock = (ms) => formatClock(Math.round((Number(ms) || 0) / 1000));
const timeOfDay = (at) => {
  const date = new Date(at || 0);
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
};
let mountCount = 0;
const segmentText = (loop) => (loop && loop.b != null
  ? `Đoạn ${formatClock(loop.a)} – ${formatClock(loop.b)}`
  : 'Chưa chọn đoạn: bản ghi gắn với cả track');

/**
 * Mounts the "Nhại theo" view in `host` for one track. `lines` are its dictation lines
 * (js/dictation.js) to pick a sentence from; `announce` speaks a short status.
 * Returns { destroy }.
 */
export function mountShadowing(host, { audio, track, lines = [], announce = () => {}, env = globalThis } = {}) {
  const support = recordingSupport(env);
  const recorder = createRecorder({ mediaDevices: env.navigator?.mediaDevices, Recorder: env.MediaRecorder });
  const store = takeStore();
  const startedOnDevice = store.kind !== 'memory';
  let toldTabOnly = false;
  const urls = new Set();
  let takes = [];
  let segments = [];
  let micReason = support.ok ? '' : support.reason;
  let tick = 0;
  let player = null;
  let destroyed = false;
  let playAlong = false;
  const uid = (mountCount += 1);

  host.innerHTML = `
    <div class="lp-sh" data-lp-view="shadow">
      <div data-lp-sh-session></div>
      <p class="lp-sh__lead">Chọn một câu (hoặc đặt A–B bằng nút <span aria-hidden="true">⟲</span>), nghe bản gốc, rồi ghi âm và nói theo đúng nhịp, ngữ điệu.</p>
      <div class="lp-sh__seg">
        <p class="lp-sh__segtext" data-lp-seg></p>
        ${lines.length ? `<label class="lp-field"><span>Câu</span><select data-lp-sh-line><option value="">— Chọn câu để lặp —</option>${lines.map((line, index) => `<option value="${escapeHtml(line.id)}">${index + 1}${line.speaker ? ` · ${escapeHtml(line.speaker)}` : ''} · ${escapeHtml(plainShort(line.text))}</option>`).join('')}</select></label>` : ''}
      </div>
      <div class="lp-sh__rec">
        <button type="button" class="lp-rec" data-lp-rec aria-pressed="false" aria-describedby="lp-rec-reason-${uid}"><span class="lp-rec__dot" aria-hidden="true"></span><span data-lp-rec-label>Ghi âm</span></button>
        <span class="lp-rec__time" data-lp-rec-time aria-hidden="true">0:00</span>
        <label class="listen-shadow lp-sh__along"><input type="checkbox" data-lp-sh-along> <span>Phát bản gốc khi ghi (nên đeo tai nghe)</span></label>
      </div>
      <p class="lp-sh__reason" id="lp-rec-reason-${uid}" data-lp-rec-reason role="status"></p>
      <div class="lp-sh__compare">
        <button type="button" class="listen-btn" data-lp-sh-orig><span aria-hidden="true">▶</span> Bản gốc</button>
        <button type="button" class="listen-btn" data-lp-sh-mine><span aria-hidden="true">▶</span> Bản của bạn</button>
        <button type="button" class="listen-btn" data-lp-sh-both><span aria-hidden="true">⇄</span> Gốc rồi bạn</button>
      </div>
      <ol class="lp-takes" data-lp-takes aria-label="Bản ghi của đoạn này"></ol>
      <div class="lp-sh__others" data-lp-sh-others></div>
      <p class="lp-privacy"><span aria-hidden="true">🔒</span> <span data-lp-privacy>${privacyText(store.kind)}</span>
        <button type="button" class="learn-link" data-lp-sh-clear>Xoá mọi bản ghi</button></p>
    </div>`;
  const $ = (selector) => host.querySelector(selector);

  const currentLoop = () => {
    const loop = getLoop(audio);
    return loop && loop.b != null ? loop : null;
  };
  const seg = () => segmentKey(track, currentLoop());

  const paintRecorder = () => {
    const state = recorder.state;
    const button = $('[data-lp-rec]');
    const recording = state === 'recording' || state === 'stopping';
    button.setAttribute('aria-pressed', String(recording));
    button.classList.toggle('is-recording', recording);
    $('[data-lp-rec-label]').textContent = state === 'requesting' ? 'Đang xin quyền micro…' : recording ? 'Dừng ghi' : 'Ghi âm';
    const reason = STATE_TEXT[state] || micReason;
    button.disabled = (Boolean(micReason) && !recording) || state === 'unsupported';
    const reasonBox = $('[data-lp-rec-reason]');
    reasonBox.textContent = reason || '';
    reasonBox.hidden = !reason;
    $('[data-lp-rec-time]').textContent = recording ? clock(recorder.elapsedMs) : '0:00';
    host.classList.toggle('is-recording', recording);
  };

  const paintSegment = () => {
    const loop = currentLoop();
    $('[data-lp-seg]').textContent = segmentText(loop);
    $('[data-lp-sh-orig]').disabled = !loop;
    $('[data-lp-sh-both]').disabled = !loop || !takes.length;
    $('[data-lp-sh-mine]').disabled = !takes.length;
    const select = $('[data-lp-sh-line]');
    if (select && !loop) select.value = '';
  };

  const paintTakes = () => {
    const list = $('[data-lp-takes]');
    list.innerHTML = takes.length ? takes.map((take, index) => `
      <li class="lp-take">
        <span class="lp-take__name">${index === 0 ? 'Bản mới nhất' : `Bản ${index + 1}`} · ${clock(take.ms)} · ${timeOfDay(take.at)}</span>
        <button type="button" class="listen-btn" data-lp-take-play="${escapeHtml(take.id)}" aria-label="Nghe bản ghi lúc ${timeOfDay(take.at)}"><span aria-hidden="true">▶</span></button>
        <button type="button" class="listen-btn lp-take__delete" data-lp-take-delete="${escapeHtml(take.id)}" aria-label="Xoá bản ghi lúc ${timeOfDay(take.at)}"><span aria-hidden="true">✕</span> Xoá</button>
      </li>`).join('') : '<li class="lp-take lp-take--empty">Chưa có bản ghi cho đoạn này.</li>';
    const others = segments.filter((entry) => entry.seg !== seg());
    $('[data-lp-sh-others]').innerHTML = others.length ? `
      <p class="lp-sh__otherhead">Đoạn khác đã ghi trong track này</p>
      <ul class="lp-sh__otherlist">${others.map((entry) => `<li><button type="button" class="learn-link" data-lp-sh-seg="${escapeHtml(entry.seg)}">${entry.a == null ? 'Cả track' : `${formatClock(entry.a)} – ${formatClock(entry.b)}`}</button> · ${entry.count} bản</li>`).join('')}</ul>` : '';
    paintSegment();
  };

  const refresh = async () => {
    try {
      [takes, segments] = await Promise.all([store.list(seg()), store.segments(track)]);
    } catch {
      takes = [];
      segments = [];
    }
    if (destroyed) return;
    paintPrivacy();
    paintTakes();
  };

  // The take playing now and how to end it: a take that is stopped (another one, recording,
  // leaving) lets go of its object URL and settles its promise like one that ended.
  let endPlayer = null;
  const stopPlayer = () => {
    if (player) {
      player.pause();
      player.onended = null;
      player.onerror = null;
      player.removeAttribute('src');
      player = null;
    }
    endPlayer?.(false);
  };
  const playTake = (take) => new Promise((resolve) => {
    stopPlayer();
    if (!take?.blob) return resolve(false);
    audio.pause();
    const url = URL.createObjectURL(take.blob);
    urls.add(url);
    const element = new Audio(url);
    player = element;
    let settled = false;
    const done = (ok) => {
      if (settled) return;
      settled = true;
      if (endPlayer === done) endPlayer = null;
      if (player === element) player = null;
      URL.revokeObjectURL(url);
      urls.delete(url);
      resolve(ok);
    };
    endPlayer = done;
    element.onended = () => done(true);
    element.onerror = () => done(false);
    element.play().catch(() => done(false));
    return undefined;
  });
  const paintPrivacy = () => {
    const text = privacyText(store.kind);
    const box = $('[data-lp-privacy]');
    if (box && box.textContent !== text) {
      box.textContent = text;
      return true;
    }
    return false;
  };

  const record = async () => {
    if (recorder.state === 'recording') {
      recorder.stop();
      return;
    }
    stopPlayer();
    const segAtStart = seg();
    const loop = currentLoop();
    const pending = recorder.start();
    const take = await pending;
    if (destroyed || !take) return;
    let note = '';
    try {
      takes = await store.add(segAtStart, { ...take, a: loop?.a ?? null, b: loop?.b ?? null });
      segments = await store.segments(track);
    } catch {
      note = ' Không lưu được bản ghi trên máy này.';
    }
    if (destroyed) return;
    // Private browsing: the take is kept in this tab only, and the line under it says so.
    paintPrivacy();
    if (store.kind === 'memory' && startedOnDevice && !toldTabOnly) {
      toldTabOnly = true;
      note = ' Trình duyệt không cho lưu (chế độ riêng tư?): bản ghi chỉ giữ trong tab này.';
    }
    paintTakes();
    announce(`Đã ghi xong ${clock(take.ms)}.${note} Bấm “Gốc rồi bạn” để so sánh.`);
    host.querySelector('[data-lp-sh-both]:not(:disabled), [data-lp-sh-mine]')?.focus({ preventScroll: true });
    // The new take and the buttons that compare it were below the fold on a phone.
    const compare = host.querySelector('.lp-sh__compare');
    if (compare?.scrollIntoView) {
      const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
      compare.scrollIntoView({ block: 'nearest', behavior: reduce ? 'auto' : 'smooth' });
    }
  };

  const unsubscribe = recorder.subscribe((state) => {
    clearInterval(tick);
    if (state === 'recording' && !host.isConnected) {
      // The microphone was granted after the view left the page: let go at once.
      recorder.cancel();
      return;
    }
    if (state === 'recording') {
      tick = setInterval(() => {
        // The view left the page (a re-render): stop and let go of the microphone.
        if (!host.isConnected) recorder.cancel();
        else paintRecorder();
      }, 250);
      announce('Đang ghi âm. Bấm Dừng ghi khi nói xong.');
      if (playAlong && currentLoop()) void playSegmentOnce(audio, currentLoop());
    }
    if (STATE_TEXT[state]) announce(STATE_TEXT[state]);
    paintRecorder();
  });

  const onClick = async (event) => {
    const target = event.target;
    if (target.closest('[data-lp-rec]')) return record();
    if (target.closest('[data-lp-sh-orig]')) {
      stopPlayer();
      if (currentLoop()) await playSegmentOnce(audio, currentLoop());
      return undefined;
    }
    if (target.closest('[data-lp-sh-mine]')) return playTake(takes[0]);
    if (target.closest('[data-lp-sh-both]')) {
      stopPlayer();
      announce('Bản gốc, rồi bản của bạn.');
      const reached = currentLoop() ? await playSegmentOnce(audio, currentLoop()) : false;
      if (reached && !destroyed) await playTake(takes[0]);
      return undefined;
    }
    const play = target.closest('[data-lp-take-play]');
    if (play) return playTake(takes.find((take) => take.id === play.dataset.lpTakePlay));
    const remove = target.closest('[data-lp-take-delete]');
    if (remove) {
      stopPlayer();
      await store.remove(remove.dataset.lpTakeDelete).catch(() => {});
      await refresh();
      announce('Đã xoá bản ghi.');
      $('[data-lp-takes] button, [data-lp-rec]')?.focus({ preventScroll: true });
      return undefined;
    }
    const other = target.closest('[data-lp-sh-seg]');
    if (other) {
      const parsed = parseSegmentKey(other.dataset.lpShSeg);
      setLoop(audio, parsed?.a == null ? null : { a: parsed.a, b: parsed.b });
      return undefined;
    }
    if (target.closest('[data-lp-sh-clear]')) {
      stopPlayer();
      await store.clear().catch(() => {});
      await refresh();
      announce('Đã xoá mọi bản ghi trên máy này.');
    }
    return undefined;
  };
  const onChange = (event) => {
    if (event.target.matches('[data-lp-sh-along]')) playAlong = event.target.checked;
    if (event.target.matches('[data-lp-sh-line]')) {
      const line = lines.find((entry) => entry.id === event.target.value);
      if (line && !pickLine(line)) announce('Chưa biết độ dài track: bấm phát một lần rồi chọn lại.');
      if (!line) setLoop(audio, null);
    }
  };
  const pickLine = (line) => {
    const bounds = line ? estimateBounds(line, audio.duration, { timing: trackTiming(track) }) : null;
    if (bounds) setLoop(audio, bounds);
    return bounds;
  };
  const onLoop = () => { void refresh(); };
  host.addEventListener('click', onClick);
  host.addEventListener('change', onChange);
  audio.addEventListener(LOOP_CHANGED_EVENT, onLoop);

  if (support.ok) {
    void microphonePresent(env.navigator?.mediaDevices).then((present) => {
      if (present === false && !destroyed) {
        micReason = STATE_TEXT.nomic;
        paintRecorder();
      }
    });
  }
  paintRecorder();
  paintSegment();
  void refresh();
  let session = null;
  if (lines.length) import('./shadowing-session.js').then((m) => {
    if (!destroyed) session = m.mountShadowingSession($('[data-lp-sh-session]'), { audio, track, lines, announce, pickLine });
  }).catch(() => {});

  return {
    recorder,
    destroy() {
      destroyed = true;
      session?.destroy();
      clearInterval(tick);
      unsubscribe();
      recorder.cancel();
      stopPlayer();
      urls.forEach((url) => URL.revokeObjectURL(url));
      urls.clear();
      host.removeEventListener('click', onClick);
      host.removeEventListener('change', onChange);
      audio.removeEventListener(LOOP_CHANGED_EVENT, onLoop);
    },
  };
}

function privacyText(kind) {
  return kind === 'memory'
    ? 'Bản ghi chỉ nằm trong tab này (không lưu, không tải lên đâu) và mất khi đóng tab.'
    : `Bản ghi chỉ lưu trên máy này (${MAX_TAKES} bản gần nhất mỗi đoạn) và không bao giờ được tải lên.`;
}

function plainShort(markup, max = 28) {
  const text = String(markup ?? '').replace(/\{([^{}|]+)\|[^{}]+\}/g, '$1');
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}
