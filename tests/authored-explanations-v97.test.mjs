// v97 (feedback #7, issue #11): authored explanations for every verified book
// question, so touching an answer never waits on or spends an AI turn in the
// book flow. Spec: docs/V97_SPEC.md.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { explainBookQuestion } from '../js/answer-explanation-producer.js';
import { buildAnswerExplanation, renderAnswerExplanation } from '../js/answer-explanation.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const load = (name) => JSON.parse(fs.readFileSync(path.join(root, 'data/book', name), 'utf8'));
const CATEGORIES = ['kanji', 'vocabulary', 'grammar', 'reading', 'listening'];

function realData() {
  const vi = {
    kanji: load('kanji.vietnamese.json'),
    kanjiWords: load('kanji-words.vietnamese.json'),
    vocabulary: load('vocabulary.vietnamese.json'),
    grammar: load('grammar.vietnamese.json'),
  };
  return CATEGORIES.map((categoryId) => {
    const book = load(`${categoryId}.json`);
    const lessons = Object.entries(book).map(([lessonId, raw]) => ({
      lessonId,
      content: {
        ...raw,
        ...(vi[categoryId]?.[lessonId] ? { vietnamese: vi[categoryId][lessonId] } : {}),
        ...(categoryId === 'kanji' && vi.kanjiWords[lessonId]
          ? { kanjiWordVietnamese: vi.kanjiWords[lessonId] }
          : {}),
      },
    }));
    return { categoryId, lessons, byId: new Map(lessons.map((l) => [l.lessonId, l])) };
  });
}

const weekOf = (byId, lessonId) =>
  /d7$/.test(lessonId)
    ? [1, 2, 3, 4, 5, 6]
        .map((d) => byId.get(`${lessonId.slice(0, -1)}${d}`))
        .filter(Boolean)
        .map((l) => ({
          lessonId: l.lessonId,
          content: l.content,
          vietnamese: l.content.vietnamese,
          kanjiWordVietnamese: l.content.kanjiWordVietnamese,
        }))
    : undefined;

test('v97: manifest declares explanations enrichment for all five categories', () => {
  const manifest = load('manifest.json');
  for (const cat of CATEGORIES) {
    assert.ok(
      manifest.categories[cat].enrichmentFiles.includes('explanations.json'),
      `${cat} declares explanations.json`,
    );
  }
});

test('v97: every verified book question has a ready explanation, unverified has none', () => {
  let verified = 0;
  let unverified = 0;
  let authoredTotal = 0;
  const notReady = [];
  for (const { categoryId, lessons, byId } of realData()) {
    const authored = load(`${categoryId}.explanations.json`);
    for (const { lessonId, content } of lessons) {
      const questions = content.practice || content.questions || [];
      const list = authored[lessonId];
      assert.ok(Array.isArray(list), `${lessonId} has an explanations array`);
      assert.equal(list.length, questions.length, `${lessonId} aligned to questions`);
      const weekContents = weekOf(byId, lessonId);
      questions.forEach((question, questionIndex) => {
        const text = list[questionIndex];
        if (text != null) {
          authoredTotal += 1;
          assert.equal(typeof text, 'string', `${lessonId} q${questionIndex}`);
          assert.ok(text.trim().length >= 30, `${lessonId} q${questionIndex} substantive`);
          assert.ok(text.length <= 420, `${lessonId} q${questionIndex} short`);
          assert.doesNotMatch(text, /\{[^{}|]*$|\{\||<script/i, `${lessonId} q${questionIndex} markup clean`);
        }
        if (question.answerSource === 'unverified') {
          unverified += 1;
          assert.equal(text, null, `${lessonId} q${questionIndex} unverified never authored`);
          assert.equal(
            explainBookQuestion({ categoryId, lessonId, questionIndex, question, content, weekContents, authoredExplanation: text || '' }),
            null,
            `${lessonId} q${questionIndex} unverified stays unexplained`,
          );
          return;
        }
        verified += 1;
        const out = explainBookQuestion({
          categoryId, lessonId, questionIndex, question, content, weekContents,
          authoredExplanation: text || '',
        });
        const model = buildAnswerExplanation({
          isCorrect: false,
          explanation: out?.explanation,
          knowledge: out?.knowledge,
          evidence: out?.evidence,
          categoryId,
          lessonId,
          prompt: question.prompt,
          options: question.options,
          passage: question.passage || question.context,
        });
        if (!model.hasReadyExplanation) notReady.push(`${lessonId}:q${questionIndex}`);
      });
    }
  }
  console.log(`v97 authored entries ${authoredTotal}, verified ${verified}, unverified ${unverified}, notReady ${notReady.length}`);
  assert.equal(verified, 1814);
  assert.equal(unverified, 160);
  assert.deepEqual(notReady, [], 'no verified book question may wait on the AI tutor');
});

test('v97: a question that used to wait on AI now renders its authored explanation', () => {
  // v1d1 q6 (ながめ) was locator-only on v96.
  const book = load('vocabulary.json');
  const authored = load('vocabulary.explanations.json');
  const content = { ...book.v1d1, vietnamese: load('vocabulary.vietnamese.json').v1d1 };
  const question = content.practice[6];
  const out = explainBookQuestion({
    categoryId: 'vocabulary', lessonId: 'v1d1', questionIndex: 6, question, content,
    authoredExplanation: authored.v1d1[6] || '',
  });
  assert.equal(out.source, 'authored');
  const html = renderAnswerExplanation({
    isCorrect: false, correctAnswer: 'ながめ', chosenAnswer: '辺り',
    explanation: out.explanation, categoryId: 'vocabulary', lessonId: 'v1d1',
    prompt: question.prompt, options: question.options,
  });
  assert.match(html, /answer-explanation__why/);
  assert.doesNotMatch(html, /data-answer-explanation-ai/, 'no AI region, no waiting, no AI turn');
});
