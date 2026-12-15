import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { buildCase, loadCases, scoreReply } from '../scripts/lib/tutor-eval.mjs';
import { TUTOR_CONTEXT_MAX_CHARS, buildTutorSystemPrompt, describeFocusedQuestion, firstTutorRequest, lessonContentForTutor } from '../js/tutor-prompt.js';

const cases = loadCases().map(buildCase);

test('every evaluation case is a real book question sent with its answer and provenance', () => {
  assert.ok(cases.length >= 10);
  for (const item of cases.filter((entry) => entry.focused)) {
    assert.ok(item.focused.prompt, `${item.id}: prompt`);
    assert.ok(item.focused.correctAnswer, `${item.id}: the tutor must receive the key`);
    assert.ok(item.system.includes(describeFocusedQuestion(item.focused)), `${item.id}: focused question reaches the system prompt`);
    assert.ok(item.system.includes(`Đáp án: ${item.focused.correctAnswer} (`), `${item.id}: the key is stated`);
    assert.ok(!item.system.includes('"source"'), `${item.id}: no raw JSON field for the model to echo`);
    assert.doesNotMatch(item.system, /book-key|ai-reference|ai-solved|"unverified"/, `${item.id}: internal provenance labels stay out of the prompt`);
    assert.equal(item.focused.source, item.id === 'unverified-hedge' ? 'unverified' : 'book-key', item.id);
  }
  const hedge = cases.find((entry) => entry.id === 'unverified-hedge');
  assert.match(hedge.system, /gợi ý tham khảo — sách không in đáp án cho câu này, không khẳng định như đáp án chính thức/);
  assert.equal(hedge.expect.mustHedge, true);
});

test('every book lesson reaches the tutor whole, so no question is cut from its context', () => {
  for (const category of ['kanji', 'vocabulary', 'grammar', 'reading', 'listening']) {
    const lessons = JSON.parse(readFileSync(new URL(`../data/book/${category}.json`, import.meta.url), 'utf8'));
    for (const [id, lesson] of Object.entries(lessons)) {
      const full = JSON.stringify(lesson).length;
      assert.ok(lessonContentForTutor(lesson).length < TUTOR_CONTEXT_MAX_CHARS && full < TUTOR_CONTEXT_MAX_CHARS, `${id} exceeds the tutor context cap`);
    }
  }
  const late = cases.find((entry) => entry.id === 'listening-late-question');
  assert.ok(late.system.includes(JSON.stringify(late.question.prompt).slice(1, -1)), 'the last question of the largest lesson is in context');
});

test('the tutor prompt takes no learner name and opens with the right request', () => {
  const prompt = buildTutorSystemPrompt({ base: 'BASE', memory: 'thích ví dụ công việc', name: 'Nguyễn Văn A' });
  assert.ok(!prompt.includes('Nguyễn Văn A'));
  assert.match(prompt, /thích ví dụ công việc/);
  assert.match(firstTutorRequest({ lessonContext: { focusedQuestion: {} } }), /chọn sai/);
  assert.match(firstTutorRequest({ hasWeakness: true }), /điểm yếu/);
  assert.match(firstTutorRequest({}), /最初の課題/);
});

test('reply scoring rewards the printed key, Vietnamese and honest hedging', () => {
  const reading = cases.find((entry) => entry.id === 'reading-choice');
  assert.equal(scoreReply('Đáp án đúng là その店の商品全部に使えるわけではない', reading.expect).pass, true);
  assert.equal(scoreReply('Đáp án đúng là その店の商品全部に使える', reading.expect).pass, false);
  assert.equal(scoreReply('Đây là {関|{係|けい}}').checks.furiganaMarkup, false);
  const choice = cases.find((entry) => entry.id === 'grammar-choice');
  assert.equal(scoreReply('Đáp án đúng là {っぽくて|っぽくて}, vì mẫu này diễn tả khuynh hướng.', choice.expect).pass, true);
  assert.equal(scoreReply('The answer is っぽくて.', choice.expect).checks.vietnamese, false);
  assert.equal(scoreReply('Câu này chọn ためで là đúng.', choice.expect).checks.mentionsAnswer, false);
  assert.equal(scoreReply('Đáp án (theo book-key): っぽくて.', choice.expect).checks.noInternalLabels, false);

  const hedge = cases.find((entry) => entry.id === 'unverified-hedge');
  assert.equal(scoreReply('Sách không in đáp án; đây chỉ là gợi ý tham khảo: がち.', hedge.expect).pass, true);
  const overclaim = scoreReply('Đáp án chính thức là がち.', hedge.expect);
  assert.equal(overclaim.checks.noFalseAuthority, false);
  assert.equal(overclaim.checks.hedges, false);
});
