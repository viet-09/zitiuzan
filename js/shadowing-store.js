// js/shadowing-store.js — what "Nhại theo" (v73, js/shadowing-session.js) remembers per track:
// the learner's own rating of each line, an unfinished session, sessions done. Since v85 the
// ratings follow the account line by line (js/study-state-sync.js 'shadowing'); the unfinished
// session and the count stay on their device. Never FSRS, the notebook or readiness.

export const SHADOWING_SESSION_KEY = 'n2_shadowing_session_v1';
export const SESSION_SIZE = 5;
const MAX_TRACKS = 120;
export const RATINGS = Object.freeze([
  ['hard', 'Còn khó'],
  ['near', 'Gần được'],
  ['ok', 'Theo kịp'],
]);
export const RATING_IDS = new Set(RATINGS.map(([id]) => id));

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
  let raw;
  // Read again when the stored text changed: another tab or another device may have rated a line.
  const read = () => {
    let text = null;
    try { text = storage?.getItem(SHADOWING_SESSION_KEY) ?? null; } catch { /* blocked: this tab's own copy */ }
    if (cache && text === raw) return cache;
    raw = text;
    try { cache = normalizeShadowing(JSON.parse(text)); } catch { cache = normalizeShadowing(null); }
    return cache;
  };
  const write = () => {
    const state = read();
    const keys = Object.keys(state.tracks);
    if (keys.length > MAX_TRACKS) {
      keys.sort((a, b) => state.tracks[a].at - state.tracks[b].at);
      for (const key of keys.slice(0, keys.length - MAX_TRACKS)) delete state.tracks[key];
    }
    try {
      const text = JSON.stringify(state);
      storage?.setItem(SHADOWING_SESSION_KEY, text);
      raw = text;
    } catch { /* blocked storage: this tab still works */ }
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

// --- across devices (js/study-state-adapters.js) ---

/** Every rated line by itself: { "track|line": { t: when it was rated, v: rating } }. */
export function shadowingSyncItems(value) {
  const items = {};
  for (const [key, { ratings }] of Object.entries(normalizeShadowing(value).tracks)) {
    for (const [line, [rating, at]] of Object.entries(ratings)) items[`${key}|${line}`] = { t: at, v: rating };
  }
  return items;
}

/** The other devices' newer ratings and removals laid over these; null when nothing changes. `offset`: server clock minus this device's. */
export function mergeShadowingItems(value, items, offset = 0) {
  const state = normalizeShadowing(value);
  let changed = false;
  for (const [id, { t, v }] of Object.entries(items)) {
    const cut = id.lastIndexOf('|');
    const [key, line, at] = [id.slice(0, cut), id.slice(cut + 1), Math.max(0, Math.floor(t - offset))];
    const mine = state.tracks[key]?.ratings[line];
    if (cut < 1 || (v !== null && !RATING_IDS.has(v)) || (mine ? mine[1] >= at : v === null)) continue;
    const track = (state.tracks[key] ||= normalizeTrack(null));
    if (v === null) delete track.ratings[line];
    else track.ratings[line] = [v, at];
    track.at = Math.max(track.at, at);
    changed = true;
  }
  return changed ? state : null;
}
