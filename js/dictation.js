// js/dictation.js — the data side of "Nghe chép" (dictation), with no DOM:
//   · the lines of a listening transcript worth writing down, cleaned of speaker names,
//     printed notes and numbering, long monologue lines cut into sentences;
//   · where a line roughly sits in its track (the transcripts carry no timings, so the
//     estimate is proportional to how long each line takes to say, in kana);
//   · a small record per track: attempts and the best score of each line (n2_dictation_v1,
//     account-scoped like the rest of the study state: preview keeps nothing, a sign-out
//     clears it). Since v54 each track's best score, attempts and last practice follow the
//     account to the learner's other devices (js/study-state-sync.js 'dictation'); the
//     per-line scores stay on the device that made them;
//   · the optional 3-minute dictation step of the daily session.
// The comparison itself is js/jp-compare.js; the screens are js/listening-practice.js.

import { comparableChars, readingOf } from './jp-compare.js';
import { listeningBlocks } from './book-layout.js';

export const DICTATION_STORAGE_KEY = 'n2_dictation_v1';
export const DICTATION_CHANGED_EVENT = 'n2:dictation-changed';
/** Tracks kept at most (the oldest go first). */
export const DICTATION_CAPACITY = 300;
/** A line longer than this (in printed characters) is cut at its sentence ends. */
export const SPLIT_OVER = 44;
/** A cut piece shorter than this goes with the piece before it. */
const MIN_PIECE = 8;
/** The session step: this many lines, about three minutes. */
export const SESSION_LINES = 3;
export const SESSION_MINUTES = 3;

// Mirrors js/quiz-items.js: a speaker name (with furigana or a footnote mark) and a colon.
const SPEAKER_LINE = /^((?:\{[^{}|]+\|[^{}]+\}|[^\s：:{}（(※《「]){1,10}(?:（(?:\{注\|[^{}]+\}|注)\d*）)?)[：:]\s*/;
const plain = (text) => String(text ?? '').replace(/\{([^{}|]+)\|[^{}]+\}/g, '$1');
const isNoteLine = (line) => /^(?:[（(]注\d*[）)]|＊|（.*）$)/.test(plain(line).trim());
const isStageLine = (line) => /^《.+》$/.test(String(line).trim());

/** A short stable fingerprint of a line (FNV-1a), so a mark notices when the text changed. */
export function lineHash(text) {
  let hash = 0x811c9dc5;
  for (const ch of plain(text)) {
    hash ^= ch.codePointAt(0);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(36).padStart(7, '0').slice(-6);
}

/** A transcript line as it is dictated: no speaker, numbering, notes in brackets or ※. */
export function cleanLine(line) {
  let text = String(line ?? '');
  let speaker = '';
  const match = text.match(SPEAKER_LINE);
  if (match) {
    speaker = plain(match[1]).replace(/（.*）/, '');
    text = text.slice(match[0].length);
  }
  text = text
    .replace(/^\s*(?:\{例題\|[^{}]+\}|例題)[）)]\s*/, '')
    .replace(/^\s*[①-⑳]\s*/, '')
    // A written form or note in brackets is printed for the reader, not said.
    .replace(/[（(][^（）()]*[）)]/g, '')
    .replace(/※\d*/g, '')
    .replace(/[\u3000\s]+/g, ' ')
    .trim();
  return { speaker, text };
}

/** Cuts a long line after 。！？, never leaving a piece shorter than MIN_PIECE. */
export function splitSentences(text) {
  if (plain(text).length <= SPLIT_OVER) return [text];
  const pieces = String(text).match(/[^。！？!?]+[。！？!?」』]*|[。！？!?」』]+/g) || [text];
  const merged = [];
  for (const piece of pieces) {
    if (merged.length && plain(piece).trim().length < MIN_PIECE) merged[merged.length - 1] += piece;
    else merged.push(piece);
  }
  if (merged.length > 1 && plain(merged[0]).trim().length < MIN_PIECE) merged.splice(0, 2, merged[0] + merged[1]);
  return merged.map((piece) => piece.trim()).filter(Boolean);
}

/** How long a piece takes to say, in kana of its reading (at least 1). */
export const spokenLength = (markup) => Math.max(1, comparableChars(readingOf(markup)).length);

/**
 * The dictation lines of one transcript: [{ id, line, part, text, speaker, start, end }],
 * `start`/`end` the share of the track (0–1) the line roughly takes. Every transcript line
 * counts toward the timing, also the ones not offered for dictation (notes aside).
 */
export function dictationLines(transcript) {
  const pieces = [];
  (Array.isArray(transcript) ? transcript : []).forEach((raw, line) => {
    if (!String(raw ?? '').trim() || isNoteLine(raw) || isStageLine(raw)) return;
    const { speaker, text } = cleanLine(raw);
    if (!text) return;
    splitSentences(text).forEach((piece, part) => {
      const length = spokenLength(piece);
      pieces.push({ id: `${line}.${part}`, line, part, text: piece, speaker: part === 0 ? speaker : speaker, length, usable: length >= 2 });
    });
  });
  const total = pieces.reduce((sum, piece) => sum + piece.length, 0) || 1;
  let before = 0;
  return pieces.map((piece) => {
    const start = before / total;
    before += piece.length;
    return { ...piece, start, end: before / total };
  }).filter((piece) => piece.usable).map(({ usable, ...piece }) => piece);
}

// --- the track's own pauses (v54) --------------------------------------------------------

/**
 * Each track's speech segments, measured once from the recordings (ffmpeg silencedetect,
 * -35 dB, pauses of 0.4 s or more): { tracks: { src: { d: duration, s: [[start, end], …] } } }
 * in tenths of a second. The answer pauses of the exam-style tracks (often 3–7 s) are
 * where a line placed by its share of the transcript drifted furthest.
 */
export const TIMINGS_URL = 'data/book/listening.timings.json';
let timingsPromise = null;
let timings = null;

/** Loads the measured segments once (a failure leaves the estimate as it was). */
export function loadTrackTimings({ fetchImpl = null } = {}) {
  if (timingsPromise) return timingsPromise;
  if (!fetchImpl && typeof globalThis.fetch !== 'function') return Promise.resolve(null);
  // The literal path lets tests/vercelignore.test.mjs see that this file is loaded.
  const request = fetchImpl ? fetchImpl(TIMINGS_URL) : fetch('data/book/listening.timings.json');
  timingsPromise = request.then((response) => (response.ok ? response.json() : null)).then((value) => {
    timings = value && typeof value.tracks === 'object' ? value.tracks : null;
    return timings;
  }).catch(() => {
    timingsPromise = null;
    return null;
  });
  return timingsPromise;
}

/** The measured segments of a track, once loaded; null otherwise. */
export function trackTiming(src) {
  const timing = timings?.[src];
  return timing && Array.isArray(timing.s) && timing.s.length && Number(timing.d) > 0 ? timing : null;
}

/**
 * The second at which share `f` (0–1) of the track's speech has been said. Exactly between
 * two segments it is where the next one starts, or with `ending` where the last one ended.
 */
export function speechTimeAt(timing, f, { ending = false } = {}) {
  const segments = timing.s;
  const total = segments.reduce((sum, [a, b]) => sum + (b - a), 0);
  const target = Math.min(1, Math.max(0, f)) * total;
  let spoken = 0;
  for (const [a, b] of segments) {
    // Exactly at the end of a segment, the next one is where speech goes on.
    if (spoken + (b - a) > target || (ending && spoken + (b - a) >= target)) return (a + (target - spoken)) / 10;
    spoken += b - a;
  }
  return segments.at(-1)[1] / 10;
}

/** Where speech starts at or around `t` (seconds): the segment start just before or after, when close. */
function snapStart(timing, t, reach = 1.2) {
  let best = t;
  let distance = Infinity;
  for (const [a] of timing.s) {
    const start = a / 10;
    const gap = start <= t ? t - start : (start - t) * 2; // prefer the start just before
    if (gap < distance && (start <= t ? t - start <= reach : start - t <= reach / 2)) {
      best = start;
      distance = gap;
    }
  }
  return best;
}

/** Where the speech around `t` ends: the end of its segment, when close. */
function snapEnd(timing, t, reach = 1.2) {
  for (const [a, b] of timing.s) {
    const start = a / 10;
    const end = b / 10;
    if (t >= start - 0.05 && t <= end) return end - t <= reach ? end : t;
  }
  return t;
}

/**
 * Where a line roughly is, in seconds, given the track's duration, padded so its start is
 * not cut off. With the track's measured speech (`timing`, see TIMINGS_URL) the line is
 * placed by its share of the speech, not of the whole track, and its ends move to the
 * nearest pause. Returns null while the duration is unknown.
 */
export function estimateBounds(line, duration, { pad = 1.2, timing = null } = {}) {
  const total = Number(duration);
  if (!line || !Number.isFinite(total) || total <= 0) return null;
  if (timing && Math.abs(timing.d / 10 - total) <= 1.5) {
    const start = snapStart(timing, speechTimeAt(timing, line.start));
    const end = snapEnd(timing, speechTimeAt(timing, line.end, { ending: true }));
    const a = Math.max(0, start - 0.3);
    const b = Math.min(total, end + 0.4);
    return { a: Math.round(a * 10) / 10, b: Math.round(Math.max(b, a + 1) * 10) / 10 };
  }
  const a = Math.max(0, line.start * total - pad);
  const b = Math.min(total, line.end * total + pad * 0.6);
  return { a: Math.round(a * 10) / 10, b: Math.round(Math.max(b, a + 1) * 10) / 10 };
}

/** Identity of a track in the records: lesson and CD track. */
export const trackKey = (lessonId, track) => `${lessonId}|${track}`;

/**
 * The listening block of a lesson that plays `trackSrc`, with its dictation lines:
 * { lessonId, block, index, lines } or null.
 */
export function findTrackBlock(lessonId, content, trackSrc) {
  if (!content || !trackSrc) return null;
  const blocks = listeningBlocks(lessonId, content);
  const index = blocks.findIndex((block) => block.track?.src === trackSrc);
  if (index < 0) return null;
  const block = blocks[index];
  return { lessonId, block, index, lines: dictationLines(block.transcript || []) };
}

/** The line a listening mark key (js/mistake-notebook.js) points at, or null. */
export function lineForMark({ lessonId, track, line, hash }, content) {
  const found = findTrackBlock(lessonId, content, track);
  const entry = found?.lines.find((candidate) => candidate.id === line);
  if (!entry) return null;
  return { ...entry, label: found.block.track?.label || '', stale: Boolean(hash) && lineHash(entry.text) !== hash };
}

// --- records ---------------------------------------------------------------------

export function emptyRecords() {
  return { v: 1, items: {} };
}

const clampScore = (value) => Math.max(0, Math.min(100, Math.round(Number(value) || 0)));

/** Records already made safe by createDictationStore().read() (frozen): read as they are. */
const SAFE = new WeakSet();
const asRecords = (value) => (SAFE.has(value) ? value : normalizeRecords(value));

function deepFreeze(records) {
  for (const item of Object.values(records.items)) {
    for (const row of Object.values(item.lines)) Object.freeze(row);
    Object.freeze(item.lines);
    Object.freeze(item);
  }
  Object.freeze(records.items);
  SAFE.add(Object.freeze(records));
  return records;
}

/** A stored record made safe to read (a new object): { items: { track: { t, n, best, lines: { id: [best, attempts, last] } } } }. */
export function normalizeRecords(value) {
  const records = emptyRecords();
  if (!value || typeof value !== 'object' || !value.items || typeof value.items !== 'object') return records;
  for (const [key, item] of Object.entries(value.items)) {
    if (!key.includes('|') || !item || typeof item !== 'object') continue;
    const lines = {};
    for (const [id, row] of Object.entries(item.lines || {})) {
      if (!/^\d+\.\d+$/.test(id) || !Array.isArray(row)) continue;
      lines[id] = [clampScore(row[0]), Math.max(0, Math.floor(Number(row[1]) || 0)), clampScore(row[2])];
    }
    const t = Date.parse(item.t);
    records.items[key] = {
      t: Number.isFinite(t) ? new Date(t).toISOString() : new Date(0).toISOString(),
      n: Math.max(0, Math.floor(Number(item.n) || 0)),
      best: clampScore(item.best),
      lines,
    };
  }
  return records;
}

/** One checked dictation into the records (a new object). */
export function recordAttempt(records, { lessonId, track, line, score }, now = new Date()) {
  const next = normalizeRecords(records);
  const key = trackKey(lessonId, track);
  const item = next.items[key] || { t: '', n: 0, best: 0, lines: {} };
  const value = clampScore(score);
  const [best = 0, attempts = 0] = item.lines[line] || [];
  item.lines[line] = [Math.max(best, value), attempts + 1, value];
  item.n += 1;
  item.best = Math.max(item.best, value);
  item.t = (now instanceof Date ? now : new Date(now)).toISOString();
  next.items[key] = item;
  const keys = Object.keys(next.items);
  if (keys.length > DICTATION_CAPACITY) {
    keys.sort((a, b) => Date.parse(next.items[b].t) - Date.parse(next.items[a].t))
      .slice(DICTATION_CAPACITY).forEach((old) => { delete next.items[old]; });
  }
  return next;
}

/** What the records say of one track: { attempts, best, average (of lines tried), tried, lines }. */
export function trackSummary(records, lessonId, track, lineCount = 0) {
  const item = asRecords(records).items[trackKey(lessonId, track)];
  if (!item) return { attempts: 0, best: 0, average: 0, tried: 0, lines: {}, lineCount };
  const bests = Object.values(item.lines).map((row) => row[0]);
  return {
    attempts: item.n,
    best: item.best,
    average: bests.length ? Math.round(bests.reduce((sum, value) => sum + value, 0) / bests.length) : 0,
    tried: bests.length,
    lines: item.lines,
    lineCount,
    at: item.t,
  };
}

export function createDictationStore(storage = globalThis.localStorage, { notify = defaultNotify } = {}) {
  // A transcript paints a chip per line from these records: the stored text is parsed again
  // only when it changed, and what is read is frozen so every caller can share it.
  const memo = { raw: undefined, records: null };
  const read = () => {
    let raw = null;
    try { raw = storage?.getItem(DICTATION_STORAGE_KEY) ?? null; } catch { raw = null; }
    if (memo.records && memo.raw === raw) return memo.records;
    let records;
    try { records = normalizeRecords(JSON.parse(raw || 'null')); } catch { records = emptyRecords(); }
    Object.assign(memo, { raw, records: deepFreeze(records) });
    return memo.records;
  };
  return {
    read,
    record(attempt, now = new Date()) {
      const next = recordAttempt(read(), attempt, now);
      try { storage?.setItem(DICTATION_STORAGE_KEY, JSON.stringify(next)); } catch { /* storage full or blocked: the score still shows */ }
      notify({ key: trackKey(attempt.lessonId, attempt.track), line: attempt.line, score: clampScore(attempt.score) });
      return next;
    },
  };
}

function defaultNotify(detail) {
  if (typeof window === 'undefined' || typeof CustomEvent !== 'function') return;
  window.dispatchEvent(new CustomEvent(DICTATION_CHANGED_EVENT, { detail }));
}

export const dictationStore = createDictationStore();

// --- the session step ------------------------------------------------------------

const dayNumber = (day) => [...String(day)].reduce((sum, ch) => (sum * 31 + ch.charCodeAt(0)) >>> 0, 7);

/** Listening lessons the learner has finished, in curriculum order. */
export function doneListeningLessons(lessons, progress = {}) {
  const category = lessons?.categories?.find((item) => item.id === 'listening');
  return (category?.weeks || []).flatMap((week) => week.lessons || []).map((lesson) => lesson.id).filter((id) => progress?.[id]);
}

/**
 * Adds the 3-minute "Nghe chép" step before the summary, when the learner has finished at
 * least one listening lesson. The lesson is the one dictated least recently (never first),
 * the day decides among equals. The plan is returned as it was otherwise.
 */
export function addDictationStep(plan, { lessons, progress, records = emptyRecords() } = {}) {
  if (!plan || !Array.isArray(plan.steps) || plan.steps.some((step) => step.kind === 'dictation')) return plan;
  const done = doneListeningLessons(lessons, progress);
  if (!done.length) return plan;
  const items = asRecords(records).items;
  const last = (lessonId) => Math.max(0, ...Object.entries(items)
    .filter(([key]) => key.startsWith(`${lessonId}|`)).map(([, item]) => Date.parse(item.t) || 0));
  const offset = dayNumber(plan.day) % done.length;
  const rotated = [...done.slice(offset), ...done.slice(0, offset)];
  const lessonId = rotated.reduce((best, id) => (last(id) < last(best) ? id : best), rotated[0]);
  const step = { kind: 'dictation', phase: 'dictation', title: 'Nghe chép', minutes: SESSION_MINUTES, lessonId };
  const summaryAt = plan.steps.findIndex((entry) => entry.kind === 'summary');
  const steps = [...plan.steps];
  steps.splice(summaryAt < 0 ? steps.length : summaryAt, 0, step);
  return { ...plan, steps };
}

/**
 * The track and lines a session step dictates: the lesson's track practised least (never
 * first), then its lines not yet heard right, shortest-first among the not too short.
 * Returns { lessonId, block, lines } or null when the lesson has no transcript.
 */
export function pickSessionLines(lessonId, content, records = emptyRecords(), { count = SESSION_LINES, day = '' } = {}) {
  const blocks = listeningBlocks(lessonId, content)
    .map((block) => ({ block, lines: dictationLines(block.transcript || []) }))
    .filter((entry) => entry.block.track?.src && entry.lines.length);
  if (!blocks.length) return null;
  const items = asRecords(records).items;
  const usedAt = (entry) => Date.parse(items[trackKey(lessonId, entry.block.track.src)]?.t || '') || 0;
  const offset = dayNumber(day) % blocks.length;
  const rotated = [...blocks.slice(offset), ...blocks.slice(0, offset)];
  const chosen = rotated.reduce((best, entry) => (usedAt(entry) < usedAt(best) ? entry : best), rotated[0]);
  const scores = items[trackKey(lessonId, chosen.block.track.src)]?.lines || {};
  const fit = (line) => (line.length >= 6 && line.length <= 40 ? 0 : 1);
  const lines = [...chosen.lines]
    .sort((a, b) => Number((scores[a.id]?.[0] ?? 0) >= 90) - Number((scores[b.id]?.[0] ?? 0) >= 90)
      || fit(a) - fit(b) || (scores[a.id]?.[0] ?? -1) - (scores[b.id]?.[0] ?? -1) || a.start - b.start)
    .slice(0, Math.max(1, count))
    .sort((a, b) => a.start - b.start);
  return { lessonId, block: chosen.block, lines };
}
