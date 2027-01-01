import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  buildAnswerExplanation, explanationNeedsTutor, renderAnswerExplanation, trimAutoExplanation,
} from '../js/answer-explanation.js';
import {
  buildModeRequest, sanitizeContext, PROMPT_VERSION, EXPLANATION_CACHE_TTL_SECONDS,
} from '../supabase/functions/_shared/tutor-modes.js';
import { explanationCacheKey } from '../supabase/functions/_shared/ai-cache.js';
import {
  AI_AUTO_DAILY_CALLS, AI_AUTO_RESERVE_CALLS, AI_AUTO_RESERVE_MESSAGE, AI_DAILY_CALLS, chargeAiBudget,
} from '../supabase/functions/_shared/ai-budget.js';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const USER = '0f8fad5b-d9cb-469f-a165-70867728950e';
const client = (answer) => ({
  calls: [],
  rpc(fn, args) { this.calls.push([fn, args]); return Promise.resolve(answer); },
});

// Feedback #5, verbatim shape: 外国【為替】の窓口は2階です。 answered wrong,
// only the printed answer かわせ was shown.
const kawase = {
  isCorrect: false, categoryId: 'kanji', lessonId: 'k1d5', questionId: 'k1d5:q7',
  prompt: '外国【為替】の窓口は2階です。',
  options: ['きがえ', 'ためせ', 'かわせ', 'りょうがえ'],
  correctAnswer: 'かわせ', chosenAnswer: 'りょうがえ',
};

test('v96 feedback #5 + v108: a wrong simple question with only the printed answer may ask the tutor', () => {
  const model = buildAnswerExplanation(kawase);
  assert.equal(model.simple, true, 'kanji reading recognition is still classified simple');
  assert.equal(model.hasReadyExplanation, false);
  assert.equal(explanationNeedsTutor(model), true, 'wrong + nothing but the printed answer may ask');
  const html = renderAnswerExplanation(kawase);
  assert.match(html, /data-answer-explanation-ai/);
  // v108 policy (QUANG 2027-01-01): AI runs only when asked — an ask button,
  // not an auto-loading analysis. This supersedes the v96 auto-analysis.
  assert.match(html, /data-answer-explanation-ask/);
  assert.doesNotMatch(html, /Gia sư đang phân tích/);
  assert.match(html, /Báo câu này/);
});

test('v96: a correct simple question still shows no explanation and never calls AI', () => {
  const input = { ...kawase, isCorrect: true, chosenAnswer: 'かわせ' };
  const model = buildAnswerExplanation(input);
  assert.equal(explanationNeedsTutor(model), false);
  assert.doesNotMatch(renderAnswerExplanation(input), /data-answer-explanation|Gia sư/);
});

test('v96: a wrong simple question with a ready explanation shows it without AI', () => {
  const input = { ...kawase, explanation: '為替 đọc là かわせ trong ngữ cảnh hối đoái; りょうがえ là 両替.' };
  const model = buildAnswerExplanation(input);
  assert.equal(model.hasReadyExplanation, true);
  assert.equal(explanationNeedsTutor(model), false);
  const html = renderAnswerExplanation(input);
  assert.match(html, /為替/);
  assert.doesNotMatch(html, /data-answer-explanation-ai/);
});

test('v96 feedback #4: auto analysis is numbered 1, 2 — old 3, 4 output is renumbered', () => {
  const fresh = [
    '1. Các đáp án còn lại: りょうがえ là 両替.',
    '2. Cách nhận ra lần sau: 為替 đọc là かわせ.',
    'Ví dụ: 外国為替の窓口は2階です。',
  ].join('\n');
  assert.equal(trimAutoExplanation(fresh), fresh);

  const oldBrief = fresh.replace('1. Các', '3. Các').replace('2. Cách', '4. Cách');
  const renumbered = trimAutoExplanation(oldBrief);
  assert.match(renumbered, /^1\. Các đáp án còn lại/);
  assert.match(renumbered, /\n2\. Cách nhận ra lần sau/);
  assert.doesNotMatch(renumbered, /^[34][.．、)]/m);

  const oldFull = [
    '1. Vì sao đáp án đúng: căn cứ là かわせ.',
    '2. Lựa chọn của tôi: bạn chọn りょうがえ.',
    '3. Các đáp án còn lại: りょうがえ là 両替.',
    '4. Cách nhận ra lần sau: 為替 đọc là かわせ.',
    'Ví dụ: 外国為替の窓口は2階です。',
  ].join('\n');
  const trimmed = trimAutoExplanation(oldFull);
  assert.doesNotMatch(trimmed, /Vì sao đáp án đúng|Lựa chọn của tôi/);
  assert.match(trimmed, /^1\. Các đáp án còn lại/);
  assert.match(trimmed, /\n2\. Cách nhận ra lần sau/);
  assert.match(trimmed, /Ví dụ:/);
});

test('v96 server prompt: auto brief asks only sections 1, 2 and example; manual keeps four', () => {
  assert.notEqual(PROMPT_VERSION, 'v95.1');
  const base = {
    key: 'k1d5:q7', prompt: kawase.prompt, options: kawase.options,
    chosen: 'りょうがえ', answer: 'かわせ', outcome: 'wrong', source: 'book',
  };
  const brief = buildModeRequest('tutor.explain', sanitizeContext({ focus: { ...base, explainFormat: 'distractors' } }));
  assert.match(brief.user, /1\. Các đáp án còn lại/);
  assert.match(brief.user, /2\. Cách nhận ra lần sau/);
  assert.doesNotMatch(brief.user, /3\. Các đáp án còn lại|4\. Cách nhận ra lần sau/);
  assert.match(brief.user, /Ví dụ:/);

  const manual = buildModeRequest('tutor.explain', sanitizeContext({ focus: base }));
  assert.match(manual.user, /1\. Vì sao đáp án đúng/);
  assert.match(manual.user, /4\. Cách nhận ra lần sau/);
});

test('v96 quota reserve: auto analysis stops 30 calls short of the daily cap', async () => {
  assert.equal(AI_AUTO_RESERVE_CALLS, 30);
  assert.equal(AI_AUTO_DAILY_CALLS, AI_DAILY_CALLS - 30);

  const auto = client({ data: -1, error: null });
  assert.deepEqual(await chargeAiBudget(auto, USER, { globalMax: 2000, auto: true }),
    { ok: false, reason: 'reserve', status: 429, message: AI_AUTO_RESERVE_MESSAGE });
  assert.equal(auto.calls[0][1].p_user_max, AI_AUTO_DAILY_CALLS);

  const manual = client({ data: 235, error: null });
  assert.deepEqual(await chargeAiBudget(manual, USER, { globalMax: 2000 }), { ok: true, count: 235 },
    'manual tutor still spends into the reserve');
  assert.equal(manual.calls[0][1].p_user_max, AI_DAILY_CALLS);

  const global = client({ data: -2, error: null });
  assert.equal((await chargeAiBudget(global, USER, { auto: true })).reason, 'global',
    'the shared ceiling still refuses auto calls as global, not reserve');
});

test('v96 cache: explanation TTL is a week and the key follows the question, not the surface', async () => {
  assert.equal(EXPLANATION_CACHE_TTL_SECONDS, 7 * 24 * 60 * 60);
  const focus = {
    key: 'k1d5:q7', prompt: kawase.prompt, options: kawase.options,
    chosen: 'りょうがえ', answer: 'かわせ', outcome: 'wrong', explainFormat: 'distractors',
  };
  const inSession = buildModeRequest('tutor.explain',
    sanitizeContext({ lessonId: 'k1d5', focus: { ...focus, source: 'book', gloss: 'hối đoái' } }));
  const inReview = buildModeRequest('tutor.explain',
    sanitizeContext({ focus: { ...focus, source: 'exam' } }));
  assert.equal(await explanationCacheKey('tutor.explain', inSession),
    await explanationCacheKey('tutor.explain', inReview),
    'same question and chosen answer share one cache entry across surfaces');

  const otherChosen = buildModeRequest('tutor.explain',
    sanitizeContext({ focus: { ...focus, chosen: 'きがえ', source: 'book' } }));
  assert.notEqual(await explanationCacheKey('tutor.explain', otherChosen),
    await explanationCacheKey('tutor.explain', inSession),
    'a different chosen answer is a different analysis');

  const manual = buildModeRequest('tutor.explain',
    sanitizeContext({ focus: { ...focus, explainFormat: '', source: 'book' } }));
  assert.notEqual(await explanationCacheKey('tutor.explain', manual),
    await explanationCacheKey('tutor.explain', inSession),
    'manual four-section analysis never collides with the auto brief');
});

test('v96 feedback #6: flashcards flip with motion and the next button runs wide', () => {
  const css = read('css/styles.css');
  assert.match(css, /\.flashcard\[aria-pressed=true\]\s*\{[^}]*animation:[^}]*flip/);
  assert.match(css, /@keyframes [a-z-]*flip[a-z-]*\s*\{[^}]*rotateY/);
  assert.match(css, /prefers-reduced-motion:reduce\)\s*\{[^}]*\.flashcard\[aria-pressed=true\]\s*\{[^}]*animation:none/);
  assert.match(css, /\.review-next\s*\{[^}]*width:\s*100%[^}]*min-height:\s*52px/);
  for (const file of ['js/session-page.js', 'js/lesson.js', 'js/notebook-page.js']) {
    assert.match(read(file), /flashcard/, `${file} renders a flippable card`);
  }
});
