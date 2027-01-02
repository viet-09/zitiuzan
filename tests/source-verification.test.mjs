import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { applyAnswerKeyMigration, reviewFingerprint } from '../js/learning-engine.js';
import { answerProvenance, quizItemKind, renderQuizItem } from '../js/quiz-items.js';
import { REVIEW_KEY_MIGRATIONS } from '../js/review-migrations.js';
import { multiAnswerIndexes } from '../scripts/lib/reading-rebuild.mjs';
import { migrationModule } from '../scripts/lib/review-migrations.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readJson = (file) => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
const book = (category) => readJson(`data/book/${category}.json`);
const questionsOf = (lesson) => lesson.practice || lesson.questions || [];
// Furigana is display only (verification/listening-furigana.json): evidence is matched on plain text.
const plain = (value) => String(value ?? '').replace(/\{([^{}|]+)\|[^{}]+\}/g, '$1');
const addedKey = (lessonId, item) => `${lessonId}:${plain(item.prompt)}:${JSON.stringify((item.options || []).map(plain))}`;

// ---------------------------------------------------------------- answer-key migration

const NOW = new Date('2026-12-14T09:00:00Z');
const question = (prompt, options, correctIndex) => ({ prompt, options, correctIndex });
const record = (key, snapshot, extra = {}) => ({
  key, lessonId: key.split(':')[0], categoryId: 'grammar', source: 'lesson-book',
  ...snapshot, correctAnswer: snapshot.options[snapshot.correctIndex], selectedAnswer: snapshot.options[0],
  attempts: 3, correctAttempts: 2, lapses: 1, intervalDays: 6, lastResult: 'correct',
  lastReviewedAt: '2026-12-01T00:00:00.000Z', dueAt: '2026-12-07T00:00:00.000Z', ...extra,
});
const entry = (from, now, to, target) => ({ from: reviewFingerprint(from), ...(now ? { now: reviewFingerprint(now) } : {}), ...(to ? { to, target } : {}) });

test('a corrected answer re-points the record and resets its unearned progress', () => {
  const old = question('A（ ）', ['x', 'y'], 0);
  const fixed = { lessonId: 'g1d1', ...question('A（ ）', ['x', 'y'], 1) };
  const table = { 'g1d1:q0': entry(old, fixed, 'g1d1:q0', fixed) };
  const { reviews, changed } = applyAnswerKeyMigration([record('g1d1:q0', old)], table, NOW);
  assert.equal(changed.length, 1);
  assert.deepEqual(
    { ...reviews[0] },
    { ...record('g1d1:q0', old), correctIndex: 1, correctAnswer: 'y', attempts: 0, correctAttempts: 0, lapses: 0, intervalDays: 0, selectedAnswer: '', dueAt: NOW.toISOString() },
  );
});

test('a text-only fix keeps the learner\'s schedule when the correct answer is unchanged', () => {
  const old = question('健全な議論', ['a. 活発な', 'b. 健全な'], 0);
  const fixed = { lessonId: 'k4d3', ...question('健在な議論', ['a. 活発な', 'b. 健在な'], 0) };
  const table = { 'k4d3:q7': entry(old, fixed, 'k4d3:q7', fixed) };
  const [migrated] = applyAnswerKeyMigration([record('k4d3:q7', old)], table, NOW).reviews;
  assert.equal(migrated.prompt, '健在な議論');
  assert.equal(migrated.attempts, 3);
  assert.equal(migrated.dueAt, '2026-12-07T00:00:00.000Z');
});

test('moves follow chains once, and running the migration again changes nothing', () => {
  // r2d1:q0 moved to r1d3:q0, whose old question moved on to r1d5:q1.
  const a = question('A', ['1', '2', '3'], 0);
  const b = question('B', ['1', '2', '3'], 2);
  const aNow = { lessonId: 'r1d3', ...a };
  const bNow = { lessonId: 'r1d5', ...b };
  const table = {
    'r2d1:q0': entry(a, null, 'r1d3:q0', aNow),
    'r1d3:q0': entry(b, aNow, 'r1d5:q1', bNow),
  };
  const first = applyAnswerKeyMigration([record('r2d1:q0', a), record('r1d3:q0', b, { lastReviewedAt: '2026-12-02T00:00:00.000Z' })], table, NOW);
  const byKey = Object.fromEntries(first.reviews.map((review) => [review.key, review]));
  assert.deepEqual(Object.keys(byKey).sort(), ['r1d3:q0', 'r1d5:q1']);
  assert.equal(byKey['r1d3:q0'].prompt, 'A');
  assert.equal(byKey['r1d5:q1'].prompt, 'B');
  const second = applyAnswerKeyMigration(first.reviews, table, new Date('2026-12-20T00:00:00Z'));
  assert.equal(second.changed.length, 0);
  // An old cloud row of the moved key, pulled again, merges without churn.
  const third = applyAnswerKeyMigration([...first.reviews, record('r2d1:q0', a)], table, new Date('2026-12-21T00:00:00Z'));
  assert.equal(third.changed.length, 0);
});

test('records graded against an unconfirmed key are retired, not deleted', () => {
  const old = question('実戦', ['1', '2', '3', '4'], 2);
  const table = { 'g1d7:q0': entry(old, null, null, null) };
  const { reviews, changed } = applyAnswerKeyMigration([record('g1d7:q0', old)], table, NOW);
  assert.equal(changed.length, 1);
  assert.equal(reviews[0].source, 'retired');
  assert.equal(applyAnswerKeyMigration(reviews, table, NOW).changed.length, 0);
});

test('a record matching neither the old nor the current question is retired', () => {
  const old = question('Q', ['a', 'b'], 0);
  const now = { lessonId: 'g1d1', ...question('Q', ['a', 'b'], 1) };
  const table = { 'g1d1:q0': entry(old, now, 'g1d1:q0', now) };
  const stray = record('g1d1:q0', question('older wording', ['a', 'b'], 0));
  assert.equal(applyAnswerKeyMigration([stray], table, NOW).reviews[0].source, 'retired');
});

test('flashcards and untouched keys are never migrated', () => {
  const card = { ...record('k1d1:f:kanji:abc', question('漢', ['x', 'y'], 0)), source: 'flashcard' };
  const other = record('k1d1:q0', question('Q', ['a', 'b'], 0));
  const { changed } = applyAnswerKeyMigration([card, other], REVIEW_KEY_MIGRATIONS, NOW);
  assert.equal(changed.length, 0);
});

test('every generated migration target is the verified question now stored at that key', () => {
  for (const [key, item] of Object.entries(REVIEW_KEY_MIGRATIONS)) {
    assert.match(item.from, /^[0-9a-f]{8}$/, key);
    if (!item.target) continue;
    const [lessonId, index] = item.to.split(':q');
    const category = { k: 'kanji', v: 'vocabulary', g: 'grammar', r: 'reading', l: 'listening' }[lessonId[0]];
    const stored = questionsOf(book(category)[lessonId])[Number(index)];
    assert.equal(stored.answerSource, 'book-key', item.to);
    assert.deepEqual(item.target, { lessonId, prompt: stored.prompt, options: stored.options.map(String), correctIndex: stored.answerIndex }, item.to);
  }
});

test('the migration table ships packed, and unpacks to the entries learners\' records were built with', async () => {
  const file = path.join(root, 'js/review-migrations.js');
  assert.ok(fs.statSync(file).size < 42_000, `${fs.statSync(file).size} bytes`);
  // Furigana and wording of a target follow the book; where a record comes from and goes to never changes.
  const routes = Object.keys(REVIEW_KEY_MIGRATIONS).sort().map((key) => {
    const { from, now, same, to, target } = REVIEW_KEY_MIGRATIONS[key];
    return [key, from, now ?? null, same ?? null, to ?? null, target?.lessonId ?? null, target?.correctIndex ?? null];
  });
  assert.equal(routes.length, 432);
  assert.equal(createHash('sha256').update(JSON.stringify(routes)).digest('hex'), 'f9255edba295a3d00500ceb4df3b914526482d2964df4fcc7df38b1743b492e4');
  assert.equal(fs.readFileSync(file, 'utf8'), migrationModule(REVIEW_KEY_MIGRATIONS), 'written by scripts/lib/review-migrations.mjs');
});

// ---------------------------------------------------------------- question forms and provenance

test('provenance never presents an AI or unmatched key as the book\'s', () => {
  const options = ['a', 'b'];
  assert.equal(answerProvenance({ options, answerIndex: 1, answerSource: 'book-key' }), 'book');
  assert.equal(answerProvenance({ options, answerIndex: 1 }), 'book');
  assert.equal(answerProvenance({ options, answerIndex: 1, answerSource: 'ai-solved' }), 'ai-solved');
  assert.equal(answerProvenance({ options, answerIndex: 1, answerSource: 'unverified' }), 'unverified');
  assert.equal(answerProvenance({ options, answerIndex: -1 }), 'unverified');
  assert.equal(answerProvenance({ type: 'order', options: ['p', 'q', 'r'], answerOrder: [2, 0, 1], answerIndex: -1, answerSource: 'book-key' }), 'book');
  assert.equal(answerProvenance({ type: 'order', options: ['p', 'q', 'r'], answerOrder: [2, 0], answerIndex: -1, answerSource: 'book-key' }), 'unverified');
  assert.equal(answerProvenance({ type: 'multi', options, answerIndices: [0, 1], answerIndex: -1, answerSource: 'book-key' }), 'book');
  assert.equal(answerProvenance({ type: 'written', options, answerText: '猫', answerIndex: -1, answerSource: 'book-key' }), 'book');
  assert.equal(quizItemKind({ type: 'surprise' }), 'choice');
});

test('rendered questions carry their key and provenance for grading', () => {
  const order = renderQuizItem({ prompt: '学生 ＿＿＿', type: 'order', options: ['教師も', 'とともに'], answerOrder: [1, 0], answerIndex: -1, answerSource: 'book-key' }, { reviewKey: 'g2d6:q5' });
  assert.match(order, /data-kind="order"/);
  assert.match(order, /data-answer-order="1,0"/);
  assert.match(order, /data-answer-source="book"/);
  assert.match(order, /data-action="order-place"/);
  const unverified = renderQuizItem({ prompt: 'Q', options: ['1', '2', '3', '4'], answerIndex: 2, answerSource: 'unverified' }, { reviewKey: 'g1d7:q0' });
  assert.match(unverified, /data-answer-source="unverified"/);
  assert.match(unverified, /data-correct-idx="2"/);
  assert.match(unverified, /Chưa có đáp án in trong sách/);
  const figures = renderQuizItem({ prompt: 'グラフ', options: ['1', '2', '3', '4'], answerIndex: 1, answerSource: 'book-key' }, { categoryId: 'reading' });
  assert.match(figures, /data-correct-idx="1"/);
  assert.match(figures, /Xem sách/);
  assert.doesNotMatch(renderQuizItem({ prompt: '<img src=x>', options: ['<b>', 'b'], answerIndex: 0 }), /<img|<b>/);
});

// ---------------------------------------------------------------- traceability of every book key

const SOURCES = { kanji: ['kanji.json'], vocabulary: ['vocabulary.json'], grammar: ['grammar.json'], listening: ['listening-ch1-2.json', 'listening-ch3-5.json'] };

function evidenceFor(category) {
  const files = SOURCES[category].map((name) => readJson(`data/book/verification/${name}`));
  const maintainer = readJson('data/book/verification/maintainer.json').categories[category];
  if (maintainer) files.push(maintainer);
  const entries = new Map();
  const added = new Map();
  for (const file of files) {
    for (const [lessonId, lesson] of Object.entries(file.lessons || {})) {
      for (const item of lesson.questions || []) entries.set(`${lessonId}:${item.index}`, item);
      // Added listening items repeat prompts like "1"; the options tell them apart.
      for (const item of lesson.addQuestions || []) added.set(addedKey(lessonId, item), item);
    }
  }
  return { entries, added };
}

for (const category of Object.keys(SOURCES)) {
  test(`every ${category} book key equals a page-evidenced printed answer`, () => {
    const { entries, added } = evidenceFor(category);
    for (const [lessonId, lesson] of Object.entries(book(category))) {
      questionsOf(lesson).forEach((item, index) => {
        if (item.answerSource !== 'book-key') return;
        const where = `${lessonId}[${index}]`;
        const source = entries.get(`${lessonId}:${item.slotsOf?.[0] ?? (Number.isInteger(item.splitOf) ? item.splitOf : index)}`) || added.get(addedKey(lessonId, item));
        assert.ok(source, `${where} has no evidence entry`);
        assert.equal(typeof (source.pdfPage ?? source.keyPdfPage), 'number', `${where} evidence names no PDF page`);
        if (item.slotsOf) {
          // One printed ordering that the first extraction stored as one question per blank.
          assert.deepEqual(item.answerOrder, item.slotsOf.map((slot) => entries.get(`${lessonId}:${slot}`)?.answerIndex), where);
        } else if (source.blanks || source.replaceWith || Number.isInteger(item.splitOf)) {
          const parts = source.replaceWith || source.blanks;
          assert.ok(parts.some((part) => part.answerIndex === item.answerIndex), `${where} matches no printed blank`);
        } else if (item.type === 'order') {
          assert.deepEqual(item.answerOrder, source.bookAnswer.split(/\s*→\s*/).map((n) => Number(n) - 1), where);
        } else if (item.type === 'multi') {
          assert.deepEqual(item.answerIndices, source.answerIndices, where);
        } else if (item.type === 'written') {
          assert.equal(plain(item.answerText), source.bookAnswer, where);
        } else {
          assert.equal(item.answerIndex, source.answerIndex, where);
        }
      });
    }
  });
}

test('every reading key equals the weekly page evidence it was rebuilt from', () => {
  const reading = book('reading');
  for (const name of ['reading-w1-2.json', 'reading-w3-4.json', 'reading-w5-6.json']) {
    for (const [lessonId, lesson] of Object.entries(readJson(`data/book/verification/${name}`).lessons)) {
      lesson.questions.forEach((source, index) => {
        const item = reading[lessonId].questions[index];
        const multi = multiAnswerIndexes(source);
        if (multi) assert.deepEqual(item.answerIndices, multi, `${lessonId}[${index}]`);
        else assert.equal(item.answerIndex, Number.isInteger(source.answerIndex) ? source.answerIndex : -1, `${lessonId}[${index}]`);
      });
      assert.equal(reading[lessonId].questions.length, lesson.questions.length, lessonId);
    }
  }
});

test('no AI-solved answer remains, and only the unscanned 実戦 key is unverified', () => {
  for (const category of ['kanji', 'vocabulary', 'grammar', 'reading', 'listening']) {
    for (const [lessonId, lesson] of Object.entries(book(category))) {
      questionsOf(lesson).forEach((item, index) => {
        const provenance = answerProvenance(item);
        assert.notEqual(provenance, 'ai-solved', `${lessonId}[${index}]`);
        if (provenance === 'unverified') assert.match(lessonId, /^g\dd7$/, `${lessonId}[${index}] has no printed key`);
      });
    }
  }
});
