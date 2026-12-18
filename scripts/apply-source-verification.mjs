#!/usr/bin/env node
// Applies the page-evidenced source verification in data/book/verification/ to the
// canonical lesson data, then generates js/review-migrations.js so learner review
// records made against the old keys are re-graded, moved or retired.
//
// Nothing is solved here: every answer comes from an evidence file that names the
// printed answer and the PDF page it was read from (data/book/verification/README.md).
// Deterministic: every run rebuilds from the baseline data, so a re-run writes the same files.
//
//   node scripts/apply-source-verification.mjs [--dry-run]

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { applyReadingRebuild } from './lib/reading-rebuild.mjs';
import { reviewFingerprint } from '../js/learning-engine.js';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const BOOK = `${ROOT}data/book/`;
const EVIDENCE = `${BOOK}verification/`;
// Production data learners recorded their reviews against (v44 left data/book untouched).
const BASELINE_COMMIT = '0ede3b5';
const DRY_RUN = process.argv.includes('--dry-run');

const SOURCES = {
  kanji: ['kanji.json'],
  vocabulary: ['vocabulary.json'],
  grammar: ['grammar.json'],
  listening: ['listening-ch1-2.json', 'listening-ch3-5.json'],
};
const SUPPORTED_FIELD = /^(prompt|options|options\[\d+\])$/;

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
const questionsOf = (lesson) => lesson.practice || lesson.questions;
const log = [];
const unresolved = [];

function evidenceFor(category) {
  const files = SOURCES[category].filter((name) => existsSync(EVIDENCE + name)).map((name) => readJson(EVIDENCE + name));
  const maintainer = existsSync(`${EVIDENCE}maintainer.json`) ? readJson(`${EVIDENCE}maintainer.json`).categories?.[category] : null;
  if (maintainer) files.push(maintainer);
  // A maintainer entry that restates the whole question from the page replaces any
  // agent text correction for it (they would conflict once the question is rewritten).
  const restated = new Set(Object.entries(maintainer?.lessons || {}).flatMap(([lessonId, entry]) => (entry.questions || [])
    .filter((question) => question.type === 'order' || question.replaceWith)
    .map((question) => `${lessonId}:${question.index}`)));
  const lessons = {};
  const corrections = [];
  for (const file of files) {
    for (const correction of file.textCorrections || []) {
      if (file !== maintainer && restated.has(`${correction.lessonId}:${correction.index}`)) {
        log.push(`superseded correction ${correction.lessonId}[${correction.index}].${correction.field} (question restated by maintainer)`);
        continue;
      }
      corrections.push(correction);
    }
    for (const [lessonId, entry] of Object.entries(file.lessons || {})) {
      const target = lessons[lessonId] ||= { questions: new Map(), addQuestions: null, script: null, title: null, titleEn: null };
      // A later file (the maintainer's) overrides a whole question entry.
      for (const question of entry.questions || []) target.questions.set(question.index, question);
      if (entry.addQuestions) target.addQuestions = entry.addQuestions;
      if (entry.title) target.title = entry.title;
      if (entry.titleEn) target.titleEn = entry.titleEn;
      // unmappedScript is the transcript of the questions addQuestions appends after the printed script.
      if (['new', 'corrected'].includes(entry.scriptStatus) && entry.script) target.script = [entry.script, entry.unmappedScript].filter(Boolean).join('\n');
    }
  }
  return { lessons, corrections };
}

function fieldValue(question, field) {
  const option = /^options\[(\d+)\]$/.exec(field);
  if (option) return question.options?.[Number(option[1])];
  if (field === 'options') return JSON.stringify(question.options);
  return question[field];
}

function setField(question, field, value) {
  const option = /^options\[(\d+)\]$/.exec(field);
  if (option) question.options[Number(option[1])] = value;
  else if (field === 'options') question.options = JSON.parse(value);
  else question[field] = value;
}

function applyCorrection(book, entry) {
  const where = `${entry.lessonId}[${entry.index}].${entry.field}`;
  if (!SUPPORTED_FIELD.test(entry.field)) {
    log.push(`skipped correction ${where}: unsupported field (handled by a maintainer entry)`);
    return;
  }
  const question = questionsOf(book[entry.lessonId] || {})?.[entry.index];
  if (!question) throw new Error(`Text correction targets a missing question: ${where}`);
  const current = fieldValue(question, entry.field);
  if (current === entry.after) return;
  if (current !== entry.before) throw new Error(`Text correction conflict at ${where}: found ${JSON.stringify(current)}`);
  setField(question, entry.field, entry.after);
  log.push(`text ${where}: ${JSON.stringify(entry.before)} -> ${JSON.stringify(entry.after)} (PDF p.${entry.pdfPage})`);
}

// One printed word bank shared by several numbered blanks becomes one question per blank,
// each with the full bank (docs/EXTRACT_SPEC.md). The first blank keeps the original index.
const markBlank = (prompt, blank) => prompt
  .replace(/【(\d+)（　）】/g, '$1（ ）')
  .replace(new RegExp(`${blank}（\\s*）`), `【${blank}（　）】`);

function splitBlanks(lessonId, list, index, blanks) {
  const original = list[index];
  const base = original.prompt;
  blanks.forEach((blank, position) => {
    const mapped = Number.isInteger(blank.answerIndex);
    if (!mapped) unresolved.push(`${lessonId}[${index}] blank ${blank.blank}: ${blank.note || 'unmapped'}`);
    const question = {
      prompt: markBlank(base, blank.blank),
      options: [...original.options],
      answerIndex: mapped ? blank.answerIndex : -1,
      ...(mapped ? { answerSource: 'book-key' } : {}),
      ...(position ? { splitOf: index } : {}),
    };
    if (position === 0) {
      delete original.answerSource;
      Object.assign(original, question);
      return;
    }
    if (!list.some((item) => item.prompt === question.prompt)) {
      list.push(question);
      log.push(`split ${lessonId}[${index}] blank ${blank.blank} -> new question #${list.length - 1}`);
    }
  });
}

/** "4→1→2→3" (the printed key) → 0-based option indexes in answer order. */
function parseOrder(bookAnswer, size, where) {
  const order = String(bookAnswer).split(/\s*→\s*/).map(Number);
  const isPermutation = order.length === size && new Set(order).size === size && order.every((n) => Number.isInteger(n) && n >= 1 && n <= size);
  if (!isPermutation) throw new Error(`${where}: printed order "${bookAnswer}" is not a permutation of ${size} parts`);
  return order.map((n) => n - 1);
}

function checkIndex(value, size, where) {
  if (!Number.isInteger(value) || value < 0 || value >= size) throw new Error(`${where}: answer ${value} out of range`);
}

/** The question as printed, restated by the maintainer: one question per printed blank. */
function replaceQuestion(lessonId, list, entry) {
  entry.replaceWith.forEach((spec, position) => {
    const where = `${lessonId}[${entry.index}] part ${position + 1}`;
    checkIndex(spec.answerIndex, spec.options.length, where);
    const question = { prompt: spec.prompt, options: [...spec.options], answerIndex: spec.answerIndex, answerSource: 'book-key', ...(position ? { splitOf: entry.index } : {}) };
    if (position === 0) {
      if (JSON.stringify(list[entry.index]) !== JSON.stringify(question)) log.push(`restated ${lessonId}[${entry.index}] (printed "${entry.bookAnswer}", PDF p.${entry.pdfPage})`);
      list[entry.index] = question;
      return;
    }
    if (list.some((item) => item.prompt === question.prompt && JSON.stringify(item.options) === JSON.stringify(question.options))) return;
    list.push(question);
    log.push(`split ${lessonId}[${entry.index}] -> new question #${list.length - 1}`);
  });
}

function applyAnswer(lessonId, list, entry) {
  const question = list[entry.index];
  if (!question) throw new Error(`Evidence targets a missing question: ${lessonId}[${entry.index}]`);
  const where = `${lessonId}[${entry.index}]`;
  if (Array.isArray(entry.blanks) && entry.blanks.length) {
    splitBlanks(lessonId, list, entry.index, entry.blanks);
    return;
  }
  if (Array.isArray(entry.replaceWith) && entry.replaceWith.length) {
    replaceQuestion(lessonId, list, entry);
    return;
  }
  if (entry.type === 'order') {
    const order = { prompt: entry.prompt, options: [...entry.parts], type: 'order', answerOrder: parseOrder(entry.bookAnswer, entry.parts.length, where), answerIndex: -1, answerSource: 'book-key' };
    if (JSON.stringify(question) !== JSON.stringify(order)) log.push(`order ${where}: printed "${entry.bookAnswer}" (practice PDF p.${entry.practicePdfPage}, key p.${entry.pdfPage})`);
    list[entry.index] = order;
    return;
  }
  if (entry.type === 'multi') {
    entry.answerIndices.forEach((index) => checkIndex(index, question.options.length, where));
    if (question.type !== 'multi') log.push(`multi ${where}: printed "${entry.bookAnswer}" (PDF p.${entry.pdfPage})`);
    Object.assign(question, { type: 'multi', answerIndices: [...entry.answerIndices], answerIndex: -1, answerSource: 'book-key' });
    return;
  }
  if (entry.type === 'written') {
    Object.assign(question, { type: 'written', answerText: entry.bookAnswer, answerIndex: -1, answerSource: 'book-key' });
    return;
  }
  if (Number.isInteger(entry.answerIndex)) {
    if (question.answerIndex !== entry.answerIndex) {
      log.push(`answer ${lessonId}[${entry.index}]: ${question.answerIndex} -> ${entry.answerIndex} (printed "${entry.bookAnswer}", PDF p.${entry.pdfPage})`);
      question.answerIndex = entry.answerIndex;
    }
    question.answerSource = 'book-key';
    if (entry.explanation) question.explanation = entry.explanation;
    return;
  }
  // No printed key could be matched: keep the stored answer but never present it as the book's.
  if (question.answerIndex >= 0 && question.answerSource !== 'ai-solved') question.answerSource = 'unverified';
  unresolved.push(`${lessonId}[${entry.index}]: ${entry.note || 'no printed answer matched'}`);
}

function appendQuestions(lessonId, list, additions) {
  for (const addition of additions) {
    if (list.some((item) => item.prompt === addition.prompt && JSON.stringify(item.options) === JSON.stringify(addition.options))) continue;
    const mapped = Number.isInteger(addition.answerIndex);
    list.push({ prompt: addition.prompt, options: addition.options, answerIndex: mapped ? addition.answerIndex : -1, ...(mapped ? { answerSource: 'book-key' } : {}) });
    log.push(`added ${lessonId}[${list.length - 1}] (PDF p.${addition.pdfPage})`);
  }
}

function applyCategory(category, book) {
  const { lessons, corrections } = evidenceFor(category);
  corrections.forEach((entry) => applyCorrection(book, entry));
  for (const [lessonId, entry] of Object.entries(lessons)) {
    const lesson = book[lessonId];
    if (!lesson) throw new Error(`Evidence for unknown lesson ${lessonId}`);
    const list = questionsOf(lesson);
    for (const question of [...entry.questions.values()].sort((a, b) => a.index - b.index)) applyAnswer(lessonId, list, question);
    if (entry.addQuestions) appendQuestions(lessonId, list, entry.addQuestions);
    if (entry.script && lesson.script !== entry.script) {
      lesson.script = entry.script;
      log.push(`script ${lessonId} (${entry.script.length} chars)`);
    }
    if (entry.title && lesson.title !== entry.title) {
      lesson.title = entry.title;
      log.push(`title ${lessonId}`);
    }
    if (entry.titleEn && lesson.titleEn !== entry.titleEn) lesson.titleEn = entry.titleEn;
  }
}

const plainText = (value) => String(value ?? '').replace(/\{([^{}|]+)\|[^{}]+\}/g, '$1');

/**
 * Display furigana for the listening text (verification/listening-furigana.json). A string is
 * replaced only while its plain text is the one the furigana was made for.
 */
function applyListeningFurigana(book) {
  const path = `${EVIDENCE}listening-furigana.json`;
  if (!existsSync(path)) return;
  let stale = 0;
  const put = (holder, key, annotated) => {
    if (typeof annotated !== 'string' || typeof holder?.[key] !== 'string') return;
    if (plainText(holder[key]) === plainText(annotated)) holder[key] = annotated;
    else stale += 1;
  };
  for (const [lessonId, entry] of Object.entries(readJson(path).lessons)) {
    const lesson = book[lessonId];
    if (!lesson) throw new Error(`Furigana for unknown listening lesson ${lessonId}`);
    put(lesson, 'title', entry.title);
    put(lesson, 'script', entry.script);
    (entry.questions || []).forEach((annotated, index) => {
      const question = lesson.questions[index];
      if (!annotated || !question) return;
      put(question, 'prompt', annotated.prompt);
      put(question, 'answerText', annotated.answerText);
      (annotated.options || []).forEach((option, k) => put(question.options, k, option));
    });
  }
  if (stale) log.push(`listening furigana: ${stale} string(s) changed since it was made, left without it`);
}

const SLOT_SUFFIX = /\s*\(Chỗ trống thứ (\d)(?: \([^)]*\))?\)\s*$/;

/**
 * The first extraction stored a printed 並べ替え item as one question per blank
 * ("(Chỗ trống thứ N)"), each keyed with the part for that blank. The book prints one
 * ordering with one key (4→1→2→3), so each such group becomes one `order` question.
 * Returns the review-key moves this causes (a removed slot question's key maps to null).
 */
function mergeSlotGroups(lessonId, lesson) {
  const list = questionsOf(lesson);
  const groups = new Map();
  list.forEach((question, index) => {
    const match = SLOT_SUFFIX.exec(question.prompt);
    if (!match) return;
    const base = question.prompt.slice(0, match.index);
    groups.set(base, [...(groups.get(base) || []), [Number(match[1]), index]]);
  });
  const removed = new Set();
  for (const [base, found] of groups) {
    const slots = found.sort((a, b) => a[0] - b[0]).map(([, index]) => index);
    const parts = list[slots[0]].options;
    const order = slots.map((index) => list[index].answerIndex);
    const isComplete = slots.length === parts.length && new Set(order).size === parts.length
      && slots.every((index) => list[index].answerSource === 'book-key' && JSON.stringify(list[index].options) === JSON.stringify(parts));
    if (!isComplete) {
      unresolved.push(`${lessonId}[${slots.join(',')}]: per-blank ordering group is incomplete, left as is`);
      continue;
    }
    list[slots[0]] = {
      prompt: base.replace(/＿{2,}/g, '＿＿＿'),
      type: 'order',
      options: parts.map((part) => String(part).replace(/^\d\s+/, '')),
      answerOrder: order,
      answerIndex: -1,
      answerSource: 'book-key',
      slotsOf: slots,
    };
    slots.slice(1).forEach((index) => removed.add(index));
    log.push(`merged ${lessonId}[${slots.join(',')}] into one ordering question (${order.map((index) => index + 1).join('→')})`);
  }
  if (!removed.size) return {};
  const moves = {};
  const newIndex = new Map();
  list.forEach((question, index) => {
    if (removed.has(index)) moves[`${lessonId}:q${index}`] = null;
    else newIndex.set(index, newIndex.size);
  });
  for (const [from, to] of newIndex) {
    if (from !== to) moves[`${lessonId}:q${from}`] = `${lessonId}:q${to}`;
    if (list[from].type === 'order' && list[from].slotsOf) moves[`${lessonId}:q${from}`] = null;
  }
  const compact = list.filter((_, index) => !removed.has(index));
  for (const question of compact) if (Number.isInteger(question.splitOf)) question.splitOf = newIndex.get(question.splitOf);
  if (lesson.practice) lesson.practice = compact;
  else lesson.questions = compact;
  return moves;
}

function baseline(path, commit = BASELINE_COMMIT) {
  try {
    return JSON.parse(execFileSync('git', ['show', `${commit}:${path}`], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }));
  } catch (error) {
    throw new Error(`Cannot read ${path} at ${commit}: ${error.message}`);
  }
}

const isGradable = (question) => question?.answerSource === 'book-key' && question.answerIndex >= 0 && !question.type;
const snapshot = (lessonId, question) => ({ lessonId, prompt: question.prompt, options: question.options.map(String), correctIndex: question.answerIndex });

/** The last build learners used. Move it forward after deploying a build that fixed SAME_QUESTION texts. */
const DEPLOYED_COMMIT = '938ba01';

/**
 * Questions whose printed text was corrected after DEPLOYED_COMMIT while the question and its
 * answer stayed the same: records graded against the deployed wording stay valid.
 */
const SAME_QUESTION = new Set(['l4d2:q1', 'l4d4:q1', 'l5d1:q0']);
const deployed = {};
function deployedFingerprint(category, key) {
  deployed[category] ||= baseline(`data/book/${category}.json`, DEPLOYED_COMMIT);
  const [lessonId, index] = key.split(':q');
  const question = questionsOf(deployed[category][lessonId] || {})?.[Number(index)];
  if (!isGradable(question)) throw new Error(`SAME_QUESTION ${key} was not a graded question at ${DEPLOYED_COMMIT}`);
  return reviewFingerprint(snapshot(lessonId, question));
}

/**
 * Migration table for learner records keyed `${lessonId}:q${index}` (see applyAnswerKeyMigration
 * in js/learning-engine.js). Only answers the app ever graded left records: a book answer,
 * never an AI reference. Unchanged questions get no entry.
 */
function reviewMigrations(category, before, after, moves) {
  const table = {};
  for (const [lessonId, lesson] of Object.entries(before)) {
    (questionsOf(lesson) || []).forEach((old, index) => {
      if (!(old.answerIndex >= 0) || old.answerSource === 'ai-solved') return;
      const key = `${lessonId}:q${index}`;
      const targetKey = key in moves ? moves[key] : (category === 'reading' ? null : key);
      const [targetLesson, q] = String(targetKey).split(':q');
      const target = targetKey ? questionsOf(after[targetLesson] || {})?.[Number(q)] : null;
      const from = reviewFingerprint(snapshot(lessonId, old));
      const verified = isGradable(target) ? snapshot(targetLesson, target) : null;
      if (verified && targetKey === key && reviewFingerprint(verified) === from) return;
      const [nowLesson, nowIndex] = [lessonId, index];
      const current = questionsOf(after[nowLesson] || {})?.[nowIndex];
      // `now` is whatever gradable question sits at this key after the rebuild (often a different one).
      table[key] = {
        from,
        ...(isGradable(current) ? { now: reviewFingerprint(snapshot(nowLesson, current)) } : {}),
        ...(SAME_QUESTION.has(key) ? { same: deployedFingerprint(category, key) } : {}),
        ...(verified ? { to: targetKey, target: verified } : {}),
      };
    });
  }
  return table;
}

/** Lesson titles in the index follow the lessons themselves; page images follow reading. */
function syncReadingIndex(books, pages) {
  const lessonsPath = `${ROOT}data/lessons.json`;
  const index = readJson(lessonsPath);
  for (const category of index.categories) {
    for (const lesson of category.weeks.flatMap((week) => week.lessons)) {
      const content = books[category.id][lesson.id];
      lesson.title = content.title;
      lesson.titleEn = content.titleEn || '';
    }
  }
  const images = Object.values(baseline('data/book/reading.images.json')).flat();
  const byLesson = {};
  for (const [lessonId, list] of Object.entries(pages)) {
    const found = images.filter((image) => list.includes(image.page)).sort((a, b) => a.page - b.page || a.src.localeCompare(b.src));
    if (found.length) byLesson[lessonId] = found;
  }
  const missingPages = Object.values(pages).flat().filter((page) => !images.some((image) => image.page === page));
  if (missingPages.length) log.push(`reading: no extracted image for PDF page(s) ${missingPages.join(', ')}`);
  return { index, lessonsPath, images: byLesson };
}

const books = {};
for (const category of ['kanji', 'vocabulary', 'grammar', 'listening', 'reading']) books[category] = baseline(`data/book/${category}.json`);
for (const category of Object.keys(SOURCES)) applyCategory(category, books[category]);
applyListeningFurigana(books.listening);
const grammarMoves = Object.assign({}, ...Object.entries(books.grammar).map(([lessonId, lesson]) => mergeSlotGroups(lessonId, lesson)));
const readingBaseline = baseline('data/book/reading.json');
const reading = applyReadingRebuild({ root: ROOT, book: books.reading, baselineBook: readingBaseline, log, unresolved });

const migrations = {};
for (const [category, book] of Object.entries(books)) {
  const before = category === 'reading' ? readingBaseline : baseline(`data/book/${category}.json`);
  const categoryMoves = { reading: reading?.moves || {}, grammar: grammarMoves }[category] || {};
  Object.assign(migrations, reviewMigrations(category, before, book, categoryMoves));
}
const sortedTable = Object.fromEntries(Object.entries(migrations).sort(([a], [b]) => a.localeCompare(b)));
const moves = Object.values(sortedTable).filter((entry) => entry.target).length;

const moduleSource = `// Generated by scripts/apply-source-verification.mjs — do not edit by hand.
// Review records graded against questions the source verification changed, keyed by their
// review key; applied by applyAnswerKeyMigration (js/learning-engine.js).
export const REVIEW_KEY_MIGRATIONS = Object.freeze(${JSON.stringify(sortedTable)});
`;

if (!DRY_RUN) {
  for (const [category, book] of Object.entries(books)) writeFileSync(`${BOOK}${category}.json`, `${JSON.stringify(book, null, 2)}\n`);
  writeFileSync(`${ROOT}js/review-migrations.js`, moduleSource);
  if (reading) {
    const { index, lessonsPath, images } = syncReadingIndex(books, reading.pages);
    writeFileSync(lessonsPath, `${JSON.stringify(index, null, 2)}\n`);
    writeFileSync(`${BOOK}reading.images.json`, `${JSON.stringify(images, null, 2)}\n`);
    // The old reading type labels were model-assigned and do not fit the rebuilt questions
    // (a multi-statement 練習 item was labelled 主旨), so reading questions carry no label.
    writeFileSync(`${BOOK}reading.classification.json`, '{}\n');
  }
  // The grammar labels were model-assigned too, and wrong for about one question in six (a/b
  // items labelled 整序, orderings 表現, ○/× 文法形式); js/lesson.js labels them by their form.
  writeFileSync(`${BOOK}grammar.classification.json`, '{}\n');
}
console.log(log.join('\n'));
console.log(`\n${log.length} change(s); ${moves} review record update(s); ${Object.keys(sortedTable).length - moves} retired review key(s).`);
console.log(`Unresolved (${unresolved.length}):\n${unresolved.join('\n')}`);
