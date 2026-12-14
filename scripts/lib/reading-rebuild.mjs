// Rebuilds data/book/reading.json from the page-evidenced weekly files
// data/book/verification/reading-w*.json, where lesson rWdD is the book's 第W週 D日目.
// The original extraction skipped days and slid later content into earlier IDs, so the
// rebuild always starts from the production baseline (never the current file), which keeps
// it idempotent. Returns the old→new question key moves for learner review records.
import { existsSync, readFileSync } from 'node:fs';

const WEEK_FILES = ['reading-w1-2.json', 'reading-w3-4.json', 'reading-w5-6.json'];

/** 練習 items list several correct statements; the key prints them like "1・2・5". */
export function multiAnswerIndexes(question) {
  const listed = question.answerIndices || question.answerIndexes;
  if (Array.isArray(listed) && listed.length > 1) return [...listed].sort((a, b) => a - b);
  const numbers = String(question.bookAnswer || '').split(/[・,、\s]+/).filter(Boolean);
  if (numbers.length > 1 && numbers.every((value) => /^[1-9]$/.test(value))) return numbers.map((value) => Number(value) - 1);
  return null;
}

function rebuildQuestion(question, where, unresolved) {
  const multi = multiAnswerIndexes(question);
  const out = { prompt: question.prompt, options: question.options, answerIndex: -1 };
  if (multi) {
    if (multi.some((index) => !Number.isInteger(index) || index < 0 || index >= question.options.length)) {
      throw new Error(`${where}: multi-answer out of range`);
    }
    return { ...out, type: 'multi', answerIndices: multi, answerSource: 'book-key' };
  }
  if (Number.isInteger(question.answerIndex)) return { ...out, answerIndex: question.answerIndex, answerSource: 'book-key' };
  unresolved.push(`${where}: ${question.note || 'no printed answer'}`);
  return out;
}

export function applyReadingRebuild({ root, book, baselineBook, log, unresolved }) {
  const paths = WEEK_FILES.map((name) => `${root}data/book/verification/${name}`);
  if (!paths.every((path) => existsSync(path))) {
    log.push('reading: weekly evidence incomplete — rebuild skipped');
    return null;
  }
  const moves = {};
  const pages = {};
  for (const path of paths) {
    const file = JSON.parse(readFileSync(path, 'utf8'));
    for (const [lessonId, entry] of Object.entries(file.lessons)) {
      const holder = entry.currentHolder ? baselineBook[entry.currentHolder] : null;
      const reuse = entry.passagesStatus === 'reuse';
      if (reuse && !holder) throw new Error(`${lessonId}: "reuse" needs a current holder`);
      const questions = entry.questions.map((question, index) => {
        const from = question.fromExisting;
        if (from) {
          if (!baselineBook[from.lessonId]?.questions?.[from.index]) throw new Error(`${lessonId}[${index}]: fromExisting points nowhere`);
          moves[`${from.lessonId}:q${from.index}`] = `${lessonId}:q${index}`;
        }
        return rebuildQuestion(question, `${lessonId}[${index}]`, unresolved);
      });
      const rebuilt = {
        title: entry.title,
        titleEn: entry.titleEn || '',
        intro: reuse ? holder.intro || '' : entry.intro || '',
        passages: reuse ? holder.passages : entry.passages || [],
        questions,
      };
      if (JSON.stringify(book[lessonId]) !== JSON.stringify(rebuilt)) log.push(`reading ${lessonId} rebuilt from ${entry.bookDay} (PDF ${entry.pdfPages.join(',')})`);
      book[lessonId] = rebuilt;
      pages[lessonId] = entry.pdfPages;
    }
  }
  return { moves, pages };
}
