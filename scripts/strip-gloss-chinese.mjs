#!/usr/bin/env node
// scripts/strip-gloss-chinese.mjs — the book prints each word's English gloss
// with its Chinese (and Korean) translation beside it; the extraction kept the
// Chinese inside many `en` fields ("registration 登记"). The app shows the
// English and its own Vietnamese gloss, so the Chinese is dropped here.
//
// Only a run of Han characters and CJK punctuation with no kana in it, after
// English text, is removed; a line that is all Chinese is dropped when another
// line of the same gloss holds the English. A gloss with no English at all is
// left untouched and listed, because the English has to come from the page.
//
//   node scripts/strip-gloss-chinese.mjs [--dry-run]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HAN = '\\u3400-\\u4dbf\\u4e00-\\u9fff\\uf900-\\ufaff';
const CJK_PUNCT = '\\u3000-\\u3003\\u3008-\\u3011\\uff01-\\uff0f\\uff1a-\\uff1f\\uff5e';
const KANA = /[\u3040-\u30ff]/u;
const LATIN = /[A-Za-z]/u;
// From the first Han character to the end of the line: Han, CJK or ASCII punctuation, digits, spaces.
const CHINESE_TAIL = new RegExp(`\\s*[(（]?[${HAN}][${HAN}${CJK_PUNCT}\\s,.;:!?()/\\d·…-]*$`, 'u');
const CHINESE_ONLY = new RegExp(`^[${HAN}${CJK_PUNCT}\\s,.;:!?()/\\d·…-]+$`, 'u');

/** The English of one gloss with the Chinese translation removed; null when it has no English to keep. */
export function stripChineseGloss(value) {
  const text = String(value ?? '');
  if (!new RegExp(`[${HAN}]`, 'u').test(text)) return text;
  const lines = text.split('\n');
  const kept = [];
  for (const line of lines) {
    if (KANA.test(line)) return null; // Japanese, not a translation: needs a look at the page.
    if (CHINESE_ONLY.test(line)) continue;
    if (!LATIN.test(line)) return null;
    const cleaned = line.replace(CHINESE_TAIL, '').replace(/\s+$/u, '');
    if (new RegExp(`[${HAN}]`, 'u').test(cleaned)) return null; // Chinese in the middle of the English.
    kept.push(cleaned.trim());
  }
  return kept.length ? kept.join('\n') : null;
}

/** Applies stripChineseGloss to every words[].en of a book file; returns { changed, left }. */
export function cleanBook(book) {
  const changed = [];
  const left = [];
  for (const [lessonId, lesson] of Object.entries(book)) {
    const groups = [...(lesson.kanji || []), ...(lesson.sections || [])];
    groups.forEach((group) => (group.words || []).forEach((word) => {
      if (typeof word.en !== 'string') return;
      const next = stripChineseGloss(word.en);
      if (next === null) left.push({ lessonId, jp: word.jp, en: word.en });
      else if (next !== word.en) {
        changed.push({ lessonId, jp: word.jp, from: word.en, to: next });
        word.en = next;
      }
    }));
  }
  return { changed, left };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const dryRun = process.argv.includes('--dry-run');
  for (const name of ['kanji.json', 'vocabulary.json']) {
    const file = path.join(root, 'data/book', name);
    const book = JSON.parse(fs.readFileSync(file, 'utf8'));
    const { changed, left } = cleanBook(book);
    console.log(`${name}: ${changed.length} gloss(es) cleaned, ${left.length} left for a look at the page`);
    for (const item of left) console.log(`  left ${item.lessonId} ${item.jp}: ${JSON.stringify(item.en)}`);
    if (!dryRun && changed.length) fs.writeFileSync(file, `${JSON.stringify(book, null, 2)}\n`);
  }
}
