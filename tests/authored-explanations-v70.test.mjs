// v70: authored explanations for reading/listening from optional enrichment
// files. Spec: docs/V70_SPEC.md — authored wins over locator, unverified stays
// unexplained, book data (prompt/options/answer/identity) never changes.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { explainBookQuestion } from '../js/answer-explanation-producer.js';
import { getAuthoredExplanation, setAuthoredExplanations, resetBookContent } from '../js/store.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const load = (name) => JSON.parse(fs.readFileSync(path.join(root, 'data/book', name), 'utf8'));

const readingContent = {
  passages: [{ heading: '', text: '明日は雨のため、試合は中止です。' }],
  questions: [{ prompt: '試合はどうなりますか。', options: ['行われる', '中止になる'], answerIndex: 1, answerSource: 'book-key' }],
};

test('v70: enrichment authored explanation wins over locator and keeps evidence', () => {
  const out = explainBookQuestion({
    categoryId: 'reading', lessonId: 'r1d1', questionIndex: 0,
    content: readingContent, question: readingContent.questions[0],
    authoredExplanation: 'Vì mưa nên trận đấu bị hủy (中止).',
  });
  assert.equal(out.source, 'authored');
  assert.equal(out.tier, 'authored');
  assert.match(out.explanation, /bị hủy/);
  assert.ok(out.evidence?.text.includes('中止'), 'evidence stays for cross-checking');
  assert.equal(out.knowledge, undefined, 'no invented gloss');
});

test('v107: authored enrichment beats short inline; unverified is never explained', () => {
  const base = { categoryId: 'reading', lessonId: 'r1d1', questionIndex: 0, content: readingContent, authoredExplanation: 'enrichment' };
  assert.equal(
    explainBookQuestion({ ...base, question: { ...readingContent.questions[0], explanation: 'trong sách' } }).explanation,
    'enrichment',
  );
  assert.equal(
    explainBookQuestion({ ...base, question: { ...readingContent.questions[0], answerSource: 'unverified' } }),
    null,
  );
  // Blank enrichment falls back to the v61 locator/anchor, never to empty authored.
  const fallback = explainBookQuestion({ ...base, question: readingContent.questions[0], authoredExplanation: '  ' });
  assert.notEqual(fallback?.source, 'authored');
});

test('v70: store keeps authored explanations per lesson and clears on reset', () => {
  resetBookContent();
  setAuthoredExplanations('r1d1', [null, 'giải thích']);
  assert.equal(getAuthoredExplanation('r1d1', 0), null);
  assert.equal(getAuthoredExplanation('r1d1', 1), 'giải thích');
  assert.equal(getAuthoredExplanation('r1d1', 9), null);
  setAuthoredExplanations('r1d1', 'not-an-array');
  assert.equal(getAuthoredExplanation('r1d1', 1), 'giải thích', 'malformed enrichment never wipes good data');
  resetBookContent();
  assert.equal(getAuthoredExplanation('r1d1', 1), null);
});

test('v70/v97: manifest declares explanations enrichment for every category', () => {
  const manifest = load('manifest.json');
  for (const cat of ['kanji', 'vocabulary', 'grammar', 'reading', 'listening']) {
    assert.ok(manifest.categories[cat].enrichmentFiles.includes('explanations.json'), cat);
  }
});

test('v70/v97: authored coverage is complete and aligned for reading/listening', () => {
  // v70 floors were 40%/35% locator-first; v97 (feedback #7) authored the rest,
  // including anchor-only questions, so coverage is now every question.
  const floors = { reading: 1, listening: 1 };
  for (const cat of ['reading', 'listening']) {
    const book = load(`${cat}.json`);
    const authored = load(`${cat}.explanations.json`);
    let total = 0; let covered = 0; let upgraded = 0;
    for (const [lessonId, list] of Object.entries(authored)) {
      assert.ok(book[lessonId], `${cat} ${lessonId} exists`);
      assert.equal(list.length, (book[lessonId].questions || []).length, `${lessonId} aligned to questions`);
    }
    for (const [lessonId, lesson] of Object.entries(book)) {
      (lesson.questions || []).forEach((question, questionIndex) => {
        total += 1;
        const text = authored[lessonId]?.[questionIndex];
        const before = explainBookQuestion({ categoryId: cat, lessonId, questionIndex, question, content: lesson });
        if (text == null) {
          // No authored note: the v61 result is exactly what it was.
          const after = explainBookQuestion({ categoryId: cat, lessonId, questionIndex, question, content: lesson, authoredExplanation: text || '' });
          assert.deepEqual(after, before, `${lessonId} q${questionIndex} unchanged without authored`);
          return;
        }
        assert.equal(typeof text, 'string', `${lessonId} q${questionIndex}`);
        assert.ok(text.trim().length >= 30, `${lessonId} q${questionIndex} substantive`);
        assert.ok(text.length <= 420, `${lessonId} q${questionIndex} short`);
        assert.doesNotMatch(text, /\{[^{}|]*$|\{\||<script/i, `${lessonId} q${questionIndex} markup clean`);
        assert.notEqual(question.answerSource, 'unverified', `${lessonId} q${questionIndex} verified key`);
        covered += 1;
        if (!before || before.tier === 'locator') upgraded += 1;
        const after = explainBookQuestion({ categoryId: cat, lessonId, questionIndex, question, content: lesson, authoredExplanation: text });
        assert.equal(after.source, 'authored', `${lessonId} q${questionIndex}`);
        assert.equal(after.explanation, text.trim());
      });
    }
    console.log(`v70 authored ${cat}: ${covered}/${total} (${Math.round((covered / total) * 100)}%), upgraded locator/none ${upgraded}`);
    assert.ok(covered / total >= floors[cat], `${cat} authored ${covered}/${total} >= ${floors[cat] * 100}%`);
    assert.ok(upgraded > 0, `${cat} authored upgrades locator/none (${upgraded}/${covered})`);
  }
});
