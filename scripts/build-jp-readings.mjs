#!/usr/bin/env node
// Builds data/jp-readings.json: how the book itself reads each run of kanji it prints,
// so a dictation typed with the IME's kanji (分かんない for わかんない, 事件 for じけん,
// 合う for 会う) is scored by its reading (js/jp-compare.js loads it when a line is checked).
//
// Every entry comes from the repo's own book data (data/book/*.json), never a dictionary:
//   · each furigana group {漢字|かんじ} of every text, title, question and option;
//   · each word of the vocabulary and kanji lessons ({ jp, reading });
//   · each kanji's on and kun readings in the kanji lessons (キン → きん, しず-か → しず).
// A word or group with kana in it (引っ越し / ひっこし) is split where its kana fall, and only
// when that split is the one possible split: 引 → ひ, 越 → こ.
//
// Keys and readings are folded the way js/jp-compare.js compares text (foldText: katakana as
// hiragana, kanji digits as digits). The file is { version, source, words: { key: "r1|r2" } }.
// Run: node scripts/build-jp-readings.mjs        (tests/jp-readings.test.mjs checks the
// committed file is exactly what this builds)

import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { foldText } from '../js/jp-compare.js';
import { splitKanjiReadings } from '../js/kanji-readings.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
export const OUTPUT = 'data/jp-readings.json';
export const VERSION = 1;
/** Longest key kept: longer runs are compounds the shorter keys already cover. */
export const MAX_KEY = 6;
const MAX_READING = 12;

const HAN = /\p{Script=Han}/u;
const KANA = /^[\u3041-\u3096ー]$/u;
const GROUP = /\{([^{}|]+)\|([^{}|]+)\}/g;

/** A character that stands in a kanji run once folded: a kanji, or a digit folded from 一二三. */
const isKanjiLike = (ch) => HAN.test(ch) || /^[0-9]$/.test(ch);
const isReading = (chars) => chars.length > 0 && chars.length <= MAX_READING && chars.every((ch) => KANA.test(ch));

/**
 * The kanji runs of a written form with their readings, when the form and its reading line
 * up one way only: [[run, reading], …], or [] (no kanji, two ways to split, or no way).
 */
export function alignReading(surface, reading) {
  const written = [...foldText(surface)].filter((ch) => !/[\s・、。（）()「」〜～~＿_?？!！]/u.test(ch));
  const read = [...foldText(reading)].filter((ch) => !/[\s・、。]/u.test(ch));
  if (!written.length || !read.length || !read.every((ch) => KANA.test(ch))) return [];
  // Segments: kanji runs (to be read) and kana (to be matched as they are).
  const segments = [];
  for (const ch of written) {
    if (isKanjiLike(ch)) {
      const last = segments.at(-1);
      if (last?.run !== undefined) last.run += ch;
      else segments.push({ run: ch });
    } else if (KANA.test(ch)) segments.push({ kana: ch });
    else return [];
  }
  if (!segments.some((segment) => segment.run !== undefined)) return [];
  const found = [];
  const walk = (at, position, taken) => {
    if (found.length > 1) return;
    if (at === segments.length) {
      if (position === read.length) found.push(taken.slice());
      return;
    }
    const segment = segments[at];
    if (segment.kana !== undefined) {
      if (read[position] === segment.kana) walk(at + 1, position + 1, taken);
      return;
    }
    const runLength = [...segment.run].length;
    // A kanji is read with one kana at least and four at most (承る うけたまわ is the longest).
    for (let size = runLength; size <= runLength * 4 && position + size <= read.length; size += 1) {
      taken.push([segment.run, read.slice(position, position + size).join('')]);
      walk(at + 1, position + size, taken);
      taken.pop();
    }
  };
  walk(0, 0, []);
  return found.length === 1 ? found[0] : [];
}

/** Every string and every { jp, reading } in a JSON value. */
function visit(value, onText, onWord) {
  if (typeof value === 'string') onText(value);
  else if (Array.isArray(value)) value.forEach((entry) => visit(entry, onText, onWord));
  else if (value && typeof value === 'object') {
    if (typeof value.jp === 'string' && typeof value.reading === 'string') onWord(value.jp, value.reading);
    if (typeof value.char === 'string' && (typeof value.on === 'string' || typeof value.kun === 'string')) onWord.kanji?.(value);
    Object.values(value).forEach((entry) => visit(entry, onText, onWord));
  }
}

/** Alternatives the book writes in one field: 無料／ただ, 子供/子ども. */
const alternatives = (text) => String(text).split(/[／/\n]/).map((part) => part.replace(/[(（][^()（）]*[)）]/g, '').trim()).filter(Boolean);

/** The dictionary built from the book data under `dir` (the repo root by default). */
export function buildJpReadings(dir = root) {
  const readings = new Map();
  const add = (run, reading) => {
    const key = [...run];
    if (!key.length || key.length > MAX_KEY || key.every((ch) => /^[0-9]$/.test(ch))) return;
    if (!key.some((ch) => HAN.test(ch))) return;
    if (!isReading([...reading])) return;
    if (!readings.has(run)) readings.set(run, new Set());
    readings.get(run).add(reading);
  };
  const pair = (surface, reading) => {
    for (const [run, read] of alignReading(surface, reading)) add(run, read);
  };
  const onWord = (jp, reading) => {
    const forms = alternatives(jp);
    const reads = alternatives(reading);
    if (forms.length === reads.length) forms.forEach((form, index) => pair(form, reads[index]));
    else if (reads.length === 1) forms.forEach((form) => pair(form, reads[0]));
    // One form the book reads two ways (その他 そのた／そのほか, 得る える／うる): each reading.
    else if (forms.length === 1) reads.forEach((read) => pair(forms[0], read));
  };
  onWord.kanji = (card) => {
    const char = [...String(card.char || '')][0] || '';
    if (!HAN.test(char)) return;
    for (const raw of [...splitKanjiReadings(card.on), ...splitKanjiReadings(card.kun)]) {
      // しず-か / う・ける: the part before the mark is read with the kanji; -ぶり is a suffix.
      const stem = raw.replace(/^[-‐・]+/, '').split(/[-‐・.]/)[0];
      const read = [...foldText(stem)];
      if (isReading(read)) add(foldText(char), read.join(''));
    }
  };
  const onText = (text) => {
    for (const match of text.matchAll(GROUP)) pair(match[1], match[2]);
  };
  const bookDir = join(dir, 'data', 'book');
  // v109 example enrichment is derived reuse, not a book source for readings.
  for (const file of readdirSync(bookDir).filter((name) => name.endsWith('.json') && !name.endsWith('.examples.json')).sort()) {
    visit(JSON.parse(readFileSync(join(bookDir, file), 'utf8')), onText, onWord);
  }
  const words = {};
  for (const key of [...readings.keys()].sort()) words[key] = [...readings.get(key)].sort().join('|');
  return { version: VERSION, source: 'Cách đọc lấy từ furigana và danh sách từ của chính sách (data/book). Tạo bằng scripts/build-jp-readings.mjs.', words };
}

/** The file as written: one entry per line, so a change to the book shows as a small diff. */
export function serializeJpReadings(data) {
  const lines = Object.entries(data.words).map(([key, value]) => `${JSON.stringify(key)}:${JSON.stringify(value)}`);
  return `{"version":${data.version},"source":${JSON.stringify(data.source)},"words":{\n${lines.join(',\n')}\n}}\n`;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const data = buildJpReadings();
  const text = serializeJpReadings(data);
  writeFileSync(join(root, OUTPUT), text);
  console.log(`${OUTPUT}: ${Object.keys(data.words).length} keys, ${Buffer.byteLength(text)} bytes`);
}
