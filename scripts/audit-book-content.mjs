// Reproducible semantic checks of the curriculum. No answer rewriting.
// Answer provenance follows js/quiz-items.js: 'book' = read from the printed key,
// 'ai-solved' = a model's reference answer, 'unverified' = no printed key matched.
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildKnowledgeItems } from '../js/knowledge-items.js';
import { answerProvenance, quizItemKind } from '../js/quiz-items.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = (name) => JSON.parse(readFileSync(root + 'data/book/' + name + '.json', 'utf8'));
const categories = ['kanji', 'vocabulary', 'grammar', 'reading', 'listening'];
const report = [];
const issues = [];
for (const category of categories) {
  const book = read(category);
  const images = read(category + '.images');
  const totals = { category, lessons: 0, questions: 0, bookKey: 0, typed: 0, unverified: 0, aiReference: 0, numericOnly: 0, duplicateOptions: 0, dayMismatch: 0, missingAudioTracks: 0, missingImages: 0, recallCards: 0 };
  for (const [lessonId, lesson] of Object.entries(book)) {
    totals.lessons++;
    const day = /([0-9]+)日目/.exec(lesson.title || '');
    const expectedDay = /d([0-9]+)$/.exec(lessonId)?.[1];
    if (day && day[1] !== expectedDay) {
      totals.dayMismatch++;
      issues.push({ lessonId, issue: 'title-day-mismatch', observed: day[1], expected: expectedDay });
    }
    for (const [index, q] of (lesson.practice || lesson.questions || []).entries()) {
      totals.questions++;
      const options = Array.isArray(q.options) ? q.options : [];
      const provenance = answerProvenance(q);
      const reasons = [];
      if (quizItemKind(q) !== 'choice') totals.typed++;
      if (provenance === 'book') totals.bookKey++;
      else if (provenance === 'ai-solved') { totals.aiReference++; reasons.push('AI-reference'); }
      else { totals.unverified++; reasons.push('no-printed-key'); }
      // Listening prints only 1-4 because its choices are spoken; a verified reading item points at
      // printed figures. An unverified reading item with bare numbers lost its choices.
      if (category === 'reading' && q.answerSource !== 'book-key' && quizItemKind(q) === 'choice' && options.length > 2 && options.every((value, i) => String(value).trim() === String(i + 1))) {
        totals.numericOnly++; reasons.push('numeric-only-options-review-source');
      }
      if (new Set(options.map((option) => String(option).normalize('NFC').trim())).size !== options.length) {
        totals.duplicateOptions++; reasons.push('duplicate-options');
      }
      if (reasons.length) issues.push({ lessonId, question: index, issues: reasons });
    }
    const cards = buildKnowledgeItems(lessonId, category, lesson);
    if (new Set(cards.map((card) => card.key)).size !== cards.length) throw new Error('Duplicate recall key: ' + lessonId);
    totals.recallCards += cards.length;
    totals.missingAudioTracks += Number(lesson.audioCoverage?.missing) || 0;
    for (const image of images[lessonId] || []) {
      if (!existsSync(root + 'data/book/' + image.src)) { totals.missingImages++; issues.push({ lessonId, issue: 'missing-image', src: image.src }); }
    }
  }
  report.push(totals);
}
if (process.argv.includes('--json')) console.log(JSON.stringify({ report, issues }, null, 2));
else {
  console.table(report);
  console.log('Flagged records:', issues.length, '(questions without a printed key and data issues; locations with --json).');
}
