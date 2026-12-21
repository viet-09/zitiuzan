// js/shadowing-session.js — v73: a short structured shadowing session over the
// transcript lines of one listening track, mounted above the existing recorder
// (js/shadowing.js). Five consecutive lines, transcript hidden until asked for,
// the track's own audio (the v65 offline copy when downloaded), and a guided
// self-rating after listening back. Nothing is scored automatically: speech
// recognition reliability for Vietnamese learners is unproven on real devices,
// and a wrong score teaches less than listening to yourself. Ratings and an
// unfinished session stay on this device, account-scoped, never synced, and
// never touch FSRS, the notebook or readiness. Optional shell: loaded when
// "Nhại theo" first opens.

import { escapeHtml } from './html.js';
import { renderFurigana } from './furigana.js';
import { playSegmentOnce, setLoop, setRate } from './listening-tools.js';

export const SHADOWING_SESSION_KEY = 'n2_shadowing_session_v1';
export const SESSION_SIZE = 5;
const MAX_TRACKS = 120;
export const RATINGS = Object.freeze([
  ['hard', 'Còn khó'],
  ['near', 'Gần được'],
  ['ok', 'Theo kịp'],
]);
const RATING_IDS = new Set(RATINGS.map(([id]) => id));

/** Five consecutive lines from the first not yet rated "Theo kịp" (all done: from the start). */
export function planSession(lines = [], ratings = {}) {
  const list = Array.isArray(lines) ? lines.filter((line) => line?.id) : [];
  if (!list.length) return [];
  const start = list.findIndex((line) => ratings?.[line.id]?.[0] !== 'ok');
  return list.slice(start < 0 ? 0 : start, (start < 0 ? 0 : start) + SESSION_SIZE);
}

export function sessionSummary(ids = [], ratings = {}) {
  const summary = { hard: 0, near: 0, ok: 0, unrated: 0 };
  for (const id of ids) {
    const rating = ratings?.[id]?.[0];
    summary[RATING_IDS.has(rating) ? rating : 'unrated'] += 1;
  }
  return summary;
}

function normalizeTrack(value) {
  const track = value && typeof value === 'object' ? value : {};
  const ratings = {};
  for (const [id, entry] of Object.entries(track.ratings && typeof track.ratings === 'object' ? track.ratings : {})) {
    if (Array.isArray(entry) && RATING_IDS.has(entry[0])) ratings[id] = [entry[0], Math.max(0, Number(entry[1]) || 0)];
  }
  const ids = Array.isArray(track.current?.ids) ? track.current.ids.filter((id) => typeof id === 'string').slice(0, SESSION_SIZE) : [];
  return {
    ratings,
    current: ids.length ? { ids, index: Math.min(ids.length - 1, Math.max(0, Number(track.current.index) || 0)) } : null,
    sessions: Math.max(0, Math.floor(Number(track.sessions) || 0)),
    at: Math.max(0, Number(track.at) || 0),
  };
}

export function normalizeShadowing(value) {
  const tracks = {};
  const source = value && typeof value === 'object' && value.tracks && typeof value.tracks === 'object' ? value.tracks : {};
  for (const [key, track] of Object.entries(source)) if (key) tracks[key] = normalizeTrack(track);
  return { v: 1, tracks };
}

export function createShadowingStore(storage = globalThis.localStorage) {
  let cache = null;
  const read = () => {
    if (cache) return cache;
    try { cache = normalizeShadowing(JSON.parse(storage?.getItem(SHADOWING_SESSION_KEY) || 'null')); }
    catch { cache = normalizeShadowing(null); }
    return cache;
  };
  const write = () => {
    const state = read();
    const keys = Object.keys(state.tracks);
    if (keys.length > MAX_TRACKS) {
      keys.sort((a, b) => state.tracks[a].at - state.tracks[b].at);
      for (const key of keys.slice(0, keys.length - MAX_TRACKS)) delete state.tracks[key];
    }
    try { storage?.setItem(SHADOWING_SESSION_KEY, JSON.stringify(state)); } catch { /* blocked storage: this tab still works */ }
  };
  const track = (key) => read().tracks[key] || normalizeTrack(null);
  const update = (key, change, at = Date.now()) => {
    if (!key) return track(key);
    const next = track(key);
    change(next);
    next.at = Math.max(next.at, Number(at) || 0);
    read().tracks[key] = next;
    write();
    return next;
  };
  return {
    read,
    track,
    rate: (key, lineId, rating, at = Date.now()) => (RATING_IDS.has(rating)
      ? update(key, (next) => { next.ratings[lineId] = [rating, Number(at) || 0]; }, at)
      : track(key)),
    saveProgress: (key, ids, index) => update(key, (next) => {
      next.current = ids.length ? { ids: [...ids], index: Math.min(ids.length - 1, Math.max(0, index)) } : null;
    }),
    finish: (key) => update(key, (next) => { next.current = null; next.sessions += 1; }),
    clearTrack: (key) => { delete read().tracks[key]; write(); },
  };
}

/**
 * Mounts the session in `host`. `pickLine(line)` sets the recorder's A–B segment
 * for that line and returns its bounds, or null while the track length is unknown.
 */
export function mountShadowingSession(host, { audio, track, lines = [], announce = () => {}, pickLine = () => null } = {}) {
  if (!host || !lines.length) return { destroy() {} };
  const store = createShadowingStore();
  let ids = [];
  let index = 0;
  let shown = false;
  let finished = null;

  const byId = (id) => lines.find((line) => line.id === id);
  const current = () => byId(ids[index]);

  const paint = () => {
    const saved = store.track(track);
    if (finished) {
      const s = finished;
      host.innerHTML = `
        <p class="lp-dict__count">Xong phiên nhại theo</p>
        <p class="lp-note" data-shs-summary>Theo kịp ${s.ok} · Gần được ${s.near} · Còn khó ${s.hard}${s.unrated ? ` · Chưa tự đánh giá ${s.unrated}` : ''}. Câu còn khó sẽ mở đầu phiên sau của track này.</p>
        <div class="lp-actions"><button type="button" class="study-btn" data-shs-start>Phiên nữa</button></div>`;
      return;
    }
    if (!ids.length) {
      const resume = saved.current && saved.current.ids.some(byId);
      host.innerHTML = `
        <p class="lp-dict__count">Phiên nhại theo ngắn</p>
        <p class="lp-note">Tối đa ${SESSION_SIZE} câu, lời thoại ẩn trước: nghe, nói theo, ghi âm ở dưới nếu muốn, rồi tự đánh giá. Không chấm tự động; tự đánh giá chỉ trên máy này, chưa đồng bộ.${saved.sessions ? ` Đã xong ${saved.sessions} phiên ở track này.` : ''}</p>
        <div class="lp-actions">
          <button type="button" class="study-btn" data-shs-start>${resume ? `Tiếp tục phiên dở (câu ${saved.current.index + 1}/${saved.current.ids.length})` : 'Bắt đầu phiên'}</button>
          ${Object.keys(saved.ratings).length ? '<button type="button" class="study-btn" data-shs-clear>Xóa tiến độ track này</button>' : ''}
        </div>`;
      return;
    }
    const line = current();
    const rating = saved.ratings[line.id]?.[0];
    host.innerHTML = `
      <p class="lp-dict__count" data-shs-count>Câu ${index + 1}/${ids.length}${line.speaker ? ` · ${escapeHtml(line.speaker)}` : ''}</p>
      ${shown
        ? `<p class="lp-reveal__text" lang="ja" data-shs-text>${renderFurigana(line.text)}</p>`
        : '<p class="lp-note" data-shs-hidden>Lời thoại đang ẩn. Nghe và nói theo trước, cần thì mới hiện.</p>'}
      <div class="lp-actions">
        <button type="button" class="study-btn" data-shs-play><span aria-hidden="true">▶</span> Nghe câu này</button>
        <button type="button" class="study-btn" data-shs-loop>Lặp đoạn</button>
        <button type="button" class="study-btn" data-shs-toggle aria-expanded="${shown}">${shown ? 'Ẩn lời thoại' : 'Hiện lời thoại'}</button>
        <label class="lp-field"><span>Tốc độ</span><select data-shs-rate>
          ${[0.75, 1, 1.25].map((rate) => `<option value="${rate}"${Math.abs((audio.playbackRate || 1) - rate) < 0.01 ? ' selected' : ''}>${String(rate).replace('.', ',')}×</option>`).join('')}
        </select></label>
      </div>
      <p class="lp-note">Nghe lại bản ghi ở dưới rồi tự đánh giá nhịp và chỗ nối âm, không cần đúng từng âm:</p>
      <div class="lp-actions" role="group" aria-label="Tự đánh giá câu này">
        ${RATINGS.map(([id, label]) => `<button type="button" class="study-btn" data-shs-rate-btn="${id}" aria-pressed="${rating === id}">${label}</button>`).join('')}
      </div>
      <div class="lp-actions">
        <button type="button" class="study-btn" data-shs-prev ${index ? '' : 'disabled'}>Câu trước</button>
        ${index < ids.length - 1
          ? '<button type="button" class="study-btn" data-shs-next>Câu tiếp</button>'
          : '<button type="button" class="study-btn" data-shs-finish>Kết thúc phiên</button>'}
        <button type="button" class="study-btn" data-shs-exit>Để sau</button>
      </div>`;
  };

  const go = (next) => {
    index = Math.min(ids.length - 1, Math.max(0, next));
    shown = false;
    store.saveProgress(track, ids, index);
    pickLine(current());
    paint();
  };
  const boundsOrTell = () => {
    const bounds = pickLine(current());
    if (!bounds) announce('Chưa biết độ dài track: bấm phát một lần rồi thử lại.');
    return bounds;
  };

  const onClick = (event) => {
    const target = event.target;
    if (target.closest('[data-shs-start]')) {
      finished = null;
      const saved = store.track(track);
      const resumeIds = saved.current?.ids.filter((id) => byId(id)) || [];
      ids = resumeIds.length ? resumeIds : planSession(lines, saved.ratings).map((line) => line.id);
      go(resumeIds.length ? saved.current.index : 0);
      announce(`Phiên nhại theo ${ids.length} câu. Lời thoại đang ẩn.`);
    } else if (target.closest('[data-shs-clear]')) {
      store.clearTrack(track);
      paint();
      announce('Đã xóa tiến độ shadowing của track này trên máy này.');
    } else if (target.closest('[data-shs-play]')) {
      const bounds = boundsOrTell();
      if (bounds) void playSegmentOnce(audio, bounds);
    } else if (target.closest('[data-shs-loop]')) {
      const bounds = boundsOrTell();
      if (bounds) setLoop(audio, bounds, { play: true });
    } else if (target.closest('[data-shs-toggle]')) {
      shown = !shown;
      paint();
      host.querySelector('[data-shs-toggle]')?.focus({ preventScroll: true });
    } else if (target.closest('[data-shs-rate-btn]')) {
      const rating = target.closest('[data-shs-rate-btn]').dataset.shsRateBtn;
      store.rate(track, current().id, rating);
      paint();
      announce(`Đã ghi tự đánh giá: ${RATINGS.find(([id]) => id === rating)?.[1]}.`);
      host.querySelector(`[data-shs-rate-btn="${rating}"]`)?.focus({ preventScroll: true });
    } else if (target.closest('[data-shs-prev]')) go(index - 1);
    else if (target.closest('[data-shs-next]')) go(index + 1);
    else if (target.closest('[data-shs-finish]')) {
      finished = sessionSummary(ids, store.track(track).ratings);
      store.finish(track);
      ids = [];
      paint();
      announce('Xong phiên nhại theo.');
    } else if (target.closest('[data-shs-exit]')) {
      ids = [];
      paint();
    }
  };
  const onChange = (event) => {
    if (event.target.matches('[data-shs-rate]')) setRate(audio, event.target.value);
  };
  host.addEventListener('click', onClick);
  host.addEventListener('change', onChange);
  paint();
  return {
    destroy() {
      host.removeEventListener('click', onClick);
      host.removeEventListener('change', onChange);
    },
  };
}
