import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildAnswerExplanation, renderAnswerExplanation } from '../js/answer-explanation.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

test('v61: authored explanation wins and keeps chosen/correct answers', () => {
  const model = buildAnswerExplanation({
    isCorrect: false,
    correctAnswer: '行きながら',
    chosenAnswer: '行ったながら',
    explanation: 'ながら nối sau thể ます bỏ ます: 行きながら。',
    knowledge: { title: '〜ながら', meaningVi: 'vừa… vừa…' },
  });
  assert.equal(model.source, 'authored');
  assert.equal(model.whyCorrect, 'ながら nối sau thể ます bỏ ます: 行きながら。');
  assert.equal(model.correctAnswer, '行きながら');
  assert.equal(model.chosenAnswer, '行ったながら');
});

test('v61: derived explanation uses knowledge and evidence without inventing a reason', () => {
  const model = buildAnswerExplanation({
    isCorrect: false,
    correctAnswer: '7,000円',
    chosenAnswer: '8,000円',
    evidence: { text: '学割は30％引きです。', highlight: '30％引き', lang: 'ja' },
    knowledge: { type: 'reading', title: '学割', reading: 'がくわり', meaningVi: 'giảm giá học sinh' },
  });
  assert.equal(model.source, 'derived');
  assert.match(model.whyCorrect, /学割/);
  assert.match(model.whyCorrect, /giảm giá học sinh/);
  assert.equal(model.evidence.highlight, '30％引き');
});

test('v61/v93: missing explanation is an honest fallback, correct answers carry a reason', () => {
  const wrong = buildAnswerExplanation({ isCorrect: false, correctAnswer: 'A', chosenAnswer: 'B' });
  assert.equal(wrong.source, 'none');
  assert.equal(wrong.whyCorrect, 'Chưa có giải thích sẵn cho câu này.');
  assert.equal(buildAnswerExplanation({ isCorrect: true, correctAnswer: 'A', explanation: 'vì A' }).whyCorrect, 'vì A');
  assert.match(renderAnswerExplanation({ isCorrect: true, correctAnswer: 'A', explanation: 'vì A' }), /Vì sao đúng\?/);
  assert.equal(buildAnswerExplanation({ isCorrect: null, correctAnswer: 'A' }), null, 'ungraded stays hidden');
});

test('v61: rendered explanation escapes HTML and never leaks furigana markup', () => {
  const html = renderAnswerExplanation({
    isCorrect: false,
    correctAnswer: '{漢字|かんじ}',
    chosenAnswer: '<script>alert(1)</script>',
    explanation: '<img src=x onerror=alert(1)> {読|よ}む',
    evidence: { text: '<b>{証拠|しょうこ}</b>', highlight: '{証拠|しょうこ}', lang: 'ja' },
  });
  assert.doesNotMatch(html, /<script|<img|<[^>]*\sonerror=|\{[^{}|]+\|/);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /<ruby>証拠<rt>しょうこ<\/rt><\/ruby>/);
  assert.match(html, /data-answer-explanation/);
  assert.match(html, /lang="ja"/);
});

test('v61: session, review, lesson quiz and exam review share the explanation layer', () => {
  for (const file of ['js/session-page.js', 'js/review.js', 'js/quiz-items.js', 'js/exam-results.js']) {
    assert.match(read(file), /answer-explanation\.js/, `${file} imports the shared explanation layer`);
    assert.match(read(file), /renderAnswerExplanation/, `${file} renders the shared explanation layer`);
  }
  assert.match(read('js/learning-features.js'), /hydrateAnswerExplanations/, 'v93 tutor analysis hydrates lazily');
  assert.doesNotMatch(read('js/review.js'), /askText|gemini-proxy/, 'review page itself makes no direct AI call');
});

test('v61 patch: locator is labelled as source text, not proof', () => {
  const html = renderAnswerExplanation({
    isCorrect: false,
    correctAnswer: 'A',
    chosenAnswer: 'B',
    evidence: { text: '会話の本文です。', lang: 'ja', kind: 'locator' },
  });
  assert.match(html, /data-explanation-source="locator"/);
  assert.match(html, /Nguồn trong bài để đối chiếu/);
  assert.doesNotMatch(html, /Căn cứ nằm trong đoạn/);
  assert.match(html, /<details/);
});

test('v61 patch: notebook and exam practice share the explanation layer without fallback spam', async () => {
  const { renderReviewExplanation } = await import('../js/answer-explanation.js');
  assert.equal(renderReviewExplanation({ correctAnswer: 'A', selectedAnswer: 'B' }), '');
  assert.match(renderReviewExplanation({ correctAnswer: 'A', selectedAnswer: 'B', explanation: 'Vì A.' }), /Vì A/);
  for (const file of ['js/notebook-page.js', 'js/exam.js']) {
    assert.match(read(file), /answer-explanation\.js/, `${file} imports shared explanation layer`);
    assert.match(read(file), /renderAnswerExplanation|renderReviewExplanation/, `${file} renders shared explanation layer`);
  }
  assert.match(read('js/notebook-page.js'), /explanation: entry\?\.explanation/);
  assert.match(read('js/exam.js'), /check\.e/);
});
