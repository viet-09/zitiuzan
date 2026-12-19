#!/usr/bin/env node
// scripts/check-vietnamese-glosses.mjs — are the Vietnamese explanations in
// data/book/*.vietnamese.json still about the item they sit beside?
//
// The files are index-aligned lists (one entry per kanji card, kanji word,
// vocabulary word or grammar pattern), so one dropped or extra entry shifts
// every explanation after it onto the wrong item. This reports:
// - count: a list longer or shorter than the items it explains;
// - empty / untranslated: an entry with no text, or with kana in it (vocabulary
//   and kanji only — grammar explanations quote their pattern on purpose);
// - shifted: a run of three or more items whose Hán-Việt syllables show up in
//   the neighbour's explanation and not in their own (data/kanji-hanviet.json);
// - repeated: two different neighbouring items with the very same explanation.
// Prints a summary and exits 1 when anything but "repeated" is found.
//
//   node scripts/check-vietnamese-glosses.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8'));
const plain = (value) => String(value ?? '').replace(/\{([^{}|]+)\|[^{}]+\}/g, '$1');

/** Items and their explanations, per file, in the order the lesson page pairs them. */
export function glossLists(book) {
  const lists = [];
  for (const [id, lesson] of Object.entries(book.kanji)) {
    if (book.kanjiVi[id]) lists.push({ file: 'kanji.vietnamese.json', id, items: (lesson.kanji || []).map((card) => card.char), glosses: book.kanjiVi[id] });
    const words = (lesson.kanji || []).flatMap((card) => card.words || []).map((word) => plain(word.jp));
    if (book.wordsVi[id] || words.length) lists.push({ file: 'kanji-words.vietnamese.json', id, items: words, glosses: book.wordsVi[id] || [] });
  }
  for (const [id, lesson] of Object.entries(book.vocabulary)) {
    lists.push({ file: 'vocabulary.vietnamese.json', id, items: (lesson.sections || []).flatMap((section) => section.words).map((word) => plain(word.jp)), glosses: book.vocabularyVi[id] || [] });
  }
  for (const [id, lesson] of Object.entries(book.grammar)) {
    if (lesson.patterns?.length) lists.push({ file: 'grammar.vietnamese.json', id, items: lesson.patterns.map((pattern) => plain(pattern.form)), glosses: book.grammarVi[id] || [], quotes: true });
  }
  return lists;
}

/** Share of an item's Hán-Việt syllables that its explanation contains (0–1), or null without any. */
export function hanVietScore(item, gloss, readings) {
  const syllables = [...String(item)].map((char) => readings[char]).filter(Boolean)
    .flatMap((reading) => reading.split(/[,、\s]+/)).filter((syllable) => syllable.length > 1);
  if (!syllables.length || gloss == null) return null;
  const words = ` ${String(gloss).toLowerCase().normalize('NFC').replace(/[^\p{L}]+/gu, ' ')} `;
  return syllables.filter((syllable) => words.includes(` ${syllable.toLowerCase()} `)).length / syllables.length;
}

/** Problems in one list: { kind, index, item, gloss }. */
export function listProblems({ items, glosses, quotes = false }, readings = {}) {
  const problems = [];
  if (items.length !== glosses.length) problems.push({ kind: 'count', index: -1, item: `${items.length} items`, gloss: `${glosses.length} explanations` });
  glosses.forEach((gloss, index) => {
    if (!String(gloss ?? '').trim()) problems.push({ kind: 'empty', index, item: items[index], gloss });
    else if (!quotes && /[\u3040-\u30ff]/.test(gloss)) problems.push({ kind: 'untranslated', index, item: items[index], gloss });
    if (index && gloss === glosses[index - 1] && items[index] !== items[index - 1]) problems.push({ kind: 'repeated', index, item: `${items[index - 1]} / ${items[index]}`, gloss });
  });
  for (const shift of [1, -1]) {
    let run = [];
    const flush = () => {
      if (run.length >= 3) for (const index of run) problems.push({ kind: 'shifted', index, item: items[index], gloss: glosses[index] });
      run = [];
    };
    items.forEach((item, index) => {
      const own = hanVietScore(item, glosses[index], readings) || 0;
      const neighbour = hanVietScore(item, glosses[index + shift], readings) || 0;
      if (neighbour > own) run.push(index); else flush();
    });
    flush();
  }
  return problems;
}

function main() {
  const book = {
    kanji: read('data/book/kanji.json'),
    vocabulary: read('data/book/vocabulary.json'),
    grammar: read('data/book/grammar.json'),
    kanjiVi: read('data/book/kanji.vietnamese.json'),
    wordsVi: read('data/book/kanji-words.vietnamese.json'),
    vocabularyVi: read('data/book/vocabulary.vietnamese.json'),
    grammarVi: read('data/book/grammar.vietnamese.json'),
  };
  const readings = read('data/kanji-hanviet.json').readings || {};
  const counts = {};
  let failing = 0;
  for (const list of glossLists(book)) {
    for (const problem of listProblems(list, readings)) {
      counts[problem.kind] = (counts[problem.kind] || 0) + 1;
      if (problem.kind !== 'repeated') failing += 1;
      console.log(`${problem.kind.padEnd(12)} ${list.file} ${list.id}[${problem.index}] ${problem.item} → ${String(problem.gloss).split('\n')[0].slice(0, 80)}`);
    }
  }
  console.log(`\n${Object.entries(counts).map(([kind, count]) => `${kind}: ${count}`).join(', ') || 'no problems found'}`);
  process.exitCode = failing ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
