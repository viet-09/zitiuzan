import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  buildAnswerExplanation, explanationNeedsTutor, explanationTutorContext,
  isSimpleRecognitionQuestion, renderAnswerExplanation, trimAutoExplanation,
} from '../js/answer-explanation.js';
import { buildModeRequest, sanitizeContext, PROMPT_VERSION } from '../supabase/functions/_shared/tutor-modes.js';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const options = ['こっきょう', 'こうきょ', 'こきょう', 'こうきょう'];

test('v95 simple recognition: short listening, kanji reading and vocab are simple', () => {
  assert.equal(isSimpleRecognitionQuestion({
    categoryId: 'listening', prompt: '質問1', options,
  }), true);
  assert.equal(isSimpleRecognitionQuestion({
    categoryId: 'kanji', prompt: '国境', options,
  }), true);
  assert.equal(isSimpleRecognitionQuestion({
    questionType: 'kanji-reading', prompt: '国境を越える。', options,
  }), true);
  assert.equal(isSimpleRecognitionQuestion({
    categoryId: 'vocabulary', kind: 'vocab-listen', prompt: 'Nghe từ và chọn nghĩa đúng', options: ['biên giới', 'cố hương', 'hoàng cư', 'công cộng'],
  }), true);
  assert.equal(isSimpleRecognitionQuestion({ prompt: '国境', options }), true, 'very short unknown metadata still recognises the screenshot shape');
});

test('v95 simple recognition: long listening, reading, grammar and contextual cloze are not simple', () => {
  assert.equal(isSimpleRecognitionQuestion({
    categoryId: 'listening', questionType: 'listening-task', prompt: '男の人は何をしますか。', options: ['行く', '買う', '電話する', '待つ'],
    passage: '男：明日は朝から会議があります。資料を先に読んで、質問があれば終わってから聞いてください。女：分かりました。では、今日のうちに準備しておきます。',
  }), false);
  assert.equal(isSimpleRecognitionQuestion({
    categoryId: 'listening', prompt: '質問です。', options, evidence: { kind: 'locator', text: 'あ'.repeat(400) },
  }), false, 'a long transcript locator means long listening');
  assert.equal(isSimpleRecognitionQuestion({ categoryId: 'reading', prompt: '筆者の考えはどれか。', options }), false);
  assert.equal(isSimpleRecognitionQuestion({ categoryId: 'grammar', prompt: '日本へ行く（　）勉強する。', options: ['ために', 'ように', 'ことに', 'ものに'] }), false);
  assert.equal(isSimpleRecognitionQuestion({ questionType: 'context', prompt: '彼は（　）な人だ。', options: ['真面目', '便利', '有名', '簡単'] }), false);
  assert.equal(isSimpleRecognitionQuestion({ categoryId: 'vocabulary', kind: 'vocab-cloze', prompt: '国境を（　）。', options: ['越える', '渡る', '通る', '進む'] }), false);
  assert.equal(isSimpleRecognitionQuestion({ categoryId: 'kanji', kind: 'order', prompt: '並べ替え', options }), false);
  assert.equal(isSimpleRecognitionQuestion({ prompt: '次の文を読んで、内容に合うものを選びなさい。'.repeat(4), options }), false);
});

test('v95 simple questions render no explanation block and never need tutor AI (correct only since v96 feedback #5)', () => {
  const input = {
    isCorrect: true, categoryId: 'listening', prompt: '質問1', options,
    correctAnswer: options[0], chosenAnswer: options[1], questionId: 'l1d1:q1', lessonId: 'l1d1',
    evidence: { kind: 'locator', text: '国境' },
  };
  const model = buildAnswerExplanation(input);
  assert.equal(model.simple, true);
  assert.equal(explanationNeedsTutor(model), false);
  const html = renderAnswerExplanation(input);
  assert.doesNotMatch(html, /data-answer-explanation|Vì sao|Chưa có giải thích sẵn|Nguồn trong bài|data-answer-explanation-ai|Báo câu này/);
});

test('v95 ready authored or derived explanation never calls tutor AI, even when thin or wrong', () => {
  for (const input of [
    { isCorrect: false, categoryId: 'grammar', prompt: '日本へ行く（　）勉強する。', options: ['ために', 'ように'], correctAnswer: 'ために', chosenAnswer: 'ように', explanation: 'Nguyên mẫu + ために.' },
    { isCorrect: true, categoryId: 'grammar', prompt: '日本へ行く（　）勉強する。', options: ['ために', 'ように'], correctAnswer: 'ために', chosenAnswer: 'ために', explanation: 'Mỏng.' },
    { isCorrect: false, categoryId: 'grammar', prompt: '日本へ行く（　）勉強する。', options: ['ために', 'ように'], correctAnswer: 'ために', chosenAnswer: 'ように', knowledge: { title: '〜ために', meaningVi: 'để' } },
  ]) {
    const model = buildAnswerExplanation(input);
    assert.equal(model.hasReadyExplanation, true);
    assert.equal(explanationNeedsTutor(model), false);
    assert.doesNotMatch(renderAnswerExplanation(input), /data-answer-explanation-ai|Gia sư đang phân tích/);
  }
});

test('v95 missing explanation fallback has no old copy or source block, only the ask-tutor region (v108: AI only when asked)', () => {
  const input = {
    isCorrect: true, categoryId: 'grammar', prompt: '日本へ行く（　）勉強する。',
    options: ['ために', 'ように', 'ことに', 'ものに'], correctAnswer: 'ために', chosenAnswer: 'ために',
    questionId: 'g1d1:q1', lessonId: 'g1d1',
    evidence: { kind: 'locator', text: '日本へ行くために勉強する。' },
  };
  const model = buildAnswerExplanation(input);
  assert.equal(model.hasReadyExplanation, false);
  assert.equal(explanationNeedsTutor(model), true);
  assert.equal(model.whyCorrect, '');
  const html = renderAnswerExplanation(input);
  assert.doesNotMatch(html, /Chưa có giải thích sẵn|Nguồn trong bài để đối chiếu|Vì sao đúng|Bạn chọn/);
  assert.match(html, /data-answer-explanation-ai/);
  assert.match(html, /data-answer-explanation-ask/, 'v108: ask button instead of auto analysis');
  assert.doesNotMatch(html, /Gia sư đang phân tích/);
  const context = explanationTutorContext(input, model);
  assert.equal(context.focus.explainFormat, 'distractors');
});

test('v95 anchor-only evidence is not a ready explanation', () => {
  const model = buildAnswerExplanation({
    isCorrect: false, categoryId: 'reading', prompt: '筆者の考えはどれか。', options,
    correctAnswer: options[0], chosenAnswer: options[1],
    evidence: { kind: 'anchor', text: '国境を越えて旅行する。', highlight: '国境' },
  });
  assert.equal(model.hasReadyExplanation, false);
  assert.equal(explanationNeedsTutor(model), true);
});

test('v95 auto explanation trim drops old sections 1 and 2, renumbers 3, 4 to 1, 2 (v96 feedback #4)', () => {
  const old = [
    '1. Vì sao đáp án đúng: căn cứ là こっきょう.',
    '2. Lựa chọn của tôi: bạn đã nhận ra đúng.',
    '3. Các đáp án còn lại: こうきょ là hoàng cư.',
    '4. Cách nhận ra lần sau: chú ý っ và trường âm.',
    'Ví dụ: 国境を越えて旅行する。',
    'Dịch: du lịch vượt biên giới.',
  ].join('\n');
  const trimmed = trimAutoExplanation(old);
  assert.doesNotMatch(trimmed, /Vì sao đáp án đúng|Lựa chọn của tôi/);
  assert.match(trimmed, /^1\. Các đáp án còn lại/);
  assert.match(trimmed, /2\. Cách nhận ra lần sau/);
  assert.match(trimmed, /Ví dụ:.*国境/);
});

test('v95 server prompt for auto brief asks only sections 1, 2 and example (renumbered in v96); manual keeps full analysis', () => {
  assert.notEqual(PROMPT_VERSION, 'v93.1');
  const base = {
    key: 'g1d1:q1', prompt: '日本へ行く（　）勉強する。', options: ['ために', 'ように'],
    chosen: 'ように', answer: 'ために', outcome: 'wrong', source: 'book',
  };
  const brief = buildModeRequest('tutor.explain', sanitizeContext({ focus: { ...base, explainFormat: 'distractors' } }));
  assert.match(brief.user, /1\. Các đáp án còn lại/);
  assert.match(brief.user, /2\. Cách nhận ra lần sau/);
  assert.match(brief.user, /Ví dụ:/);
  assert.doesNotMatch(brief.user, /Vì sao đáp án đúng|Lựa chọn của tôi/);

  const manual = buildModeRequest('tutor.explain', sanitizeContext({ focus: base }));
  assert.match(manual.user, /1\. Vì sao đáp án đúng/);
  assert.match(manual.user, /2\. Lựa chọn của tôi/);

  const bogus = sanitizeContext({ focus: { ...base, explainFormat: 'everything' } });
  assert.equal(bogus.focus.explainFormat, '');
});

test('v95 answering surfaces pass category/type metadata to the shared classifier', () => {
  for (const file of [
    'js/quiz-items.js', 'js/session-page.js', 'js/review.js', 'js/notebook-page.js',
    'js/exam.js', 'js/exam-results.js', 'js/exam-drill.js', 'js/grammar-drills.js',
    'js/kanji-drills.js', 'js/vocab-drills.js',
  ]) {
    assert.match(read(file), /categoryId|questionType/, file);
  }
});
