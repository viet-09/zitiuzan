// js/dictation.js — the data side of "Nghe chép" (dictation), with no DOM:
//   · the lines of a listening transcript worth writing down, cleaned of speaker names,
//     printed notes and numbering, long monologue lines cut into sentences;
//   · where a line sits in its track: measured (data/book/listening.timings.json) or, without
//     that file, estimated from how long each line takes to say, in kana;
//   · the lines a session step asks for.
// What it remembers is js/dictation-records.js; the comparison itself is js/jp-compare.js; the
// screens are js/listening-practice.js.

import { comparableChars, readingOf } from './jp-compare.js';
import { listeningBlocks } from './book-layout.js';
import { asRecords, dayNumber, emptyRecords, trackKey } from './dictation-records.js';

export * from './dictation-records.js';

export const SPLIT_OVER = 44;
const MIN_PIECE = 8;

// Mirrors js/quiz-items.js: a speaker name (with furigana or a footnote mark) and a colon.
const SPEAKER_LINE = /^((?:\{[^{}|]+\|[^{}]+\}|[^\s：:{}（(※《「]){1,10}(?:（(?:\{注\|[^{}]+\}|注)\d*）)?)[：:]\s*/;
const plain = (text) => String(text ?? '').replace(/\{([^{}|]+)\|[^{}]+\}/g, '$1');
const isNoteLine = (line) => /^(?:[（(](?:注|選択肢)\d*[）)]|＊|（.*）$|質問\d・)/.test(plain(line).trim());
const isStageLine = (line) => /^《.+》$/.test(String(line).trim());

export function lineHash(text) {
  let hash = 0x811c9dc5;
  for (const ch of plain(text)) {
    hash ^= ch.codePointAt(0);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(36).padStart(7, '0').slice(-6);
}

export function cleanLine(line) {
  let text = String(line ?? '');
  let speaker = '';
  const match = text.match(SPEAKER_LINE);
  if (match) {
    speaker = plain(match[1]).replace(/（.*）/, '');
    text = text.slice(match[0].length);
  }
  text = text
    // From ＊ on, the book adds the other options or an explanation that nobody says.
    .replace(/\s*＊.*$/, '')
    .replace(/^\s*(?:\{例題\|[^{}]+\}|例題)[）)]\s*/, '')
    .replace(/^\s*[①-⑳]\s*/, '')
    // A written form or note in brackets is printed for the reader, not said.
    .replace(/[（(][^（）()]*[）)]/g, '')
    .replace(/※\d*/g, '')
    .replace(/[\u3000\s]+/g, ' ')
    .trim();
  return { speaker, text };
}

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

export const spokenLength = (markup) => Math.max(1, comparableChars(readingOf(markup)).length);

export function dictationLines(transcript) {
  const pieces = [];
  (Array.isArray(transcript) ? transcript : []).forEach((raw, line) => {
    if (!String(raw ?? '').trim() || isNoteLine(raw) || isStageLine(raw)) return;
    const { speaker, text } = cleanLine(raw);
    if (!text) return;
    splitSentences(text).forEach((piece, part) => {
      const length = spokenLength(piece);
      pieces.push({ id: `${line}.${part}`, at: pieces.length, line, part, text: piece, speaker: part === 0 ? speaker : speaker, length, usable: length >= 2 });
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

// --- where the recording says each line (v113, scripts/align-listening-lines.py) ---

export const TIMINGS_URL = 'data/book/listening.timings.json';
let timingsPromise = null;
let timings = null;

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

export function trackTiming(src) {
  const timing = timings?.[src];
  return Array.isArray(timing?.t) ? timing : null;
}

// timing.t: start and end of every sentence of the track in order, in tenths of a second.
function heardSpan(line, total, timing) {
  if (!timing || Math.abs(timing.d / 10 - total) > 1.5) return null;
  const start = timing.t[line.at * 2] / 10;
  const end = timing.t[(line.at + (line.parts?.length || 1)) * 2 - 1] / 10;
  return end > start ? { start, end } : null;
}

const tenth = (seconds) => Math.round(seconds * 10) / 10;

export function estimateBounds(line, duration, { pad = 1.2, timing = null } = {}) {
  const total = Number(duration);
  if (!line || !Number.isFinite(total) || total <= 0) return null;
  const heard = heardSpan(line, total, timing);
  const a = Math.max(0, heard ? heard.start - 0.3 : line.start * total - pad);
  const b = Math.min(total, heard ? heard.end + 0.4 : line.end * total + pad * 0.6);
  return { a: tenth(a), b: tenth(Math.max(b, a + 1)) };
}

export function transcriptBounds(lines, duration, { timing = null } = {}) {
  const total = Number(duration);
  const list = (Array.isArray(lines) ? lines : []).filter((line) => line && (line.length || plain(line.text).trim()));
  if (!list.length || !Number.isFinite(total) || total <= 0) return [];
  const chars = list.reduce((sum, line) => sum + (line.length || plain(line.text).replace(/\s/g, '').length), 0);
  const rate = chars / total;
  const guess = rate >= 1 && rate <= 14 ? 'medium' : 'low';
  const bounds = [];
  let previous = 0;
  list.forEach((line, index) => {
    const heard = heardSpan(line, total, timing);
    const share = Number.isFinite(line.start) ? line.start : index / list.length;
    const a = Math.min(total, Math.max(previous, heard ? heard.start : share * total));
    bounds.push({ id: line.id, a: tenth(a), b: total, confidence: heard ? 'high' : guess });
    previous = a;
  });
  bounds.forEach((bound, index) => { bound.b = index + 1 < bounds.length ? bounds[index + 1].a : total; });
  return bounds;
}

export function findTrackBlock(lessonId, content, trackSrc) {
  if (!content || !trackSrc) return null;
  const blocks = listeningBlocks(lessonId, content);
  const index = blocks.findIndex((block) => block.track?.src === trackSrc);
  if (index < 0) return null;
  const block = blocks[index];
  return { lessonId, block, index, lines: dictationLines(block.transcript || []), turns: dictationTurns(block.transcript || []) };
}

export function dictationTurns(transcript) {
  const turns = [];
  let at = 0;
  (Array.isArray(transcript) ? transcript : []).forEach((raw, line) => {
    if (!String(raw ?? '').trim() || isNoteLine(raw) || isStageLine(raw)) return;
    const { speaker, text } = cleanLine(raw);
    if (!text) return;
    const parts = splitSentences(text).map((piece, part) => ({ id: `${line}.${part}`, line, part, text: piece, speaker }));
    turns.push({ id: `${line}.0`, at, line, part: 0, text, speaker, length: spokenLength(text), parts });
    at += parts.length;
  });
  const total = turns.reduce((sum, turn) => sum + turn.length, 0) || 1;
  let before = 0;
  return turns.map((turn) => {
    const start = before / total;
    before += turn.length;
    return { ...turn, start, end: before / total };
  });
}

export function pickSessionDialogue(lessonId, content, records = emptyRecords(), { day = '' } = {}) {
  const safe = asRecords(records);
  const candidates = [];
  for (const block of listeningBlocks(lessonId, content)) {
    const track = block.track?.src;
    if (!track) continue;
    const turns = dictationTurns(block.transcript || []);
    if (!turns.length) continue;
    const item = safe.items[trackKey(lessonId, track)];
    const windows = [];
    for (let start = 0; start < turns.length; start += 1) {
      let length = 0;
      for (let end = start; end < turns.length && end - start < 14; end += 1) {
        length += turns[end].length;
        if (length > 220 && end > start) break;
        windows.push({ start, turns: turns.slice(start, end + 1), length });
        if (length > 220) break;
      }
    }
    const whole = windows.find((window) => window.start === 0 && window.turns.length === turns.length);
    const pool = whole ? [whole] : windows;
    for (const window of pool) {
      const weak = window.turns.filter((turn) => (item?.lines?.[turn.id]?.[0] ?? 0) < 90).length;
      candidates.push({
        lessonId, block, track, turns: window.turns,
        score: weak * 1000 - Math.abs(window.length - 150) - (item?.n || 0) * 10,
      });
    }
  }
  if (!candidates.length) return null;
  candidates.sort((a, b) => b.score - a.score || a.track.localeCompare(b.track));
  const best = candidates[0].score;
  const top = candidates.filter((candidate) => candidate.score >= best - 1);
  const picked = top[Math.abs(dayNumber(day)) % top.length];
  return { lessonId, block: picked.block, track: picked.track, turns: picked.turns };
}
