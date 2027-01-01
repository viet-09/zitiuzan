// v58: the tutor's structured context in the browser (js/tutor-context.js), the request
// body js/gemini.js sends for it, the remaining-uses line, and the AI practice store
// (js/ai-practice.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  CONTEXT_LIMITS, buildRequestContext, contextParts, contextSummary, focusFromExamRow, focusFromReview, mistakeFromEntry, normalizeFocus,
  readStoredContext, readTutorPrefs, tutorLinkMarkup, validatePracticeItems, withoutPart, writeTutorPrefs,
} from '../js/tutor-context.js';
import { aiBudgetLabel, proxyBody } from '../js/gemini.js';
import { createAiPracticeStore, aiPracticeSection } from '../js/ai-practice.js';
import { sanitizeContext, validatePracticeItems as serverValidate } from '../supabase/functions/_shared/tutor-modes.js';

function memoryStorage() {
  const map = new Map();
  return { getItem: (key) => (map.has(key) ? map.get(key) : null), setItem: (key, value) => map.set(key, String(value)), removeItem: (key) => map.delete(key) };
}

const review = {
  key: 'g1d1:q0', lessonId: 'g1d1', categoryId: 'grammar', source: 'lesson-book', lastResult: 'wrong', lapses: 3,
  prompt: '① この{牛乳|ぎゅうにゅう}は{水|みず} (a. っぽくて b. {気味|ぎみ}で)、おいしくない。',
  options: ['a. っぽくて', 'b. {気味|ぎみ}で'], correctAnswer: 'a. っぽくて', selectedAnswer: 'b. {気味|ぎみ}で',
};

test('a review entry becomes a bounded focus that keeps its book provenance and key', () => {
  const focus = focusFromReview(review, { explanation: 'x'.repeat(2000), gloss: 'có vẻ như' });
  assert.equal(focus.key, 'g1d1:q0');
  assert.equal(focus.source, 'book');
  assert.equal(focus.chosen, 'b. {気味|ぎみ}で');
  assert.equal(focus.answer, 'a. っぽくて');
  assert.equal(focus.lessonId, 'g1d1');
  assert.equal(focus.explanation.length, CONTEXT_LIMITS.explanation);
  assert.equal(focusFromReview({ ...review, source: 'flashcard' }).source, '');
  assert.equal(focusFromReview(null), null);
  assert.equal(normalizeFocus({ prompt: '', key: 'bad key with spaces' }), null);
  assert.equal(normalizeFocus({ prompt: 'p', options: Array.from({ length: 10 }, (_, i) => `o${i}`) }).options.length, 6);
});

test('an exam row becomes a focus with the learner\'s answer and the key the exam printed', () => {
  const focus = focusFromExamRow(
    { question_id: 'vocab_grammar:問題1:3', user_answer: 'b', correct_answer: 'a', explanation: 'vì…', remediation_rule: 'quy tắc' },
    { prompt: '次の言葉の読み方', options: ['a', 'b', 'c', 'd'] },
    '言語知識 問題1 · câu 3',
  );
  assert.equal(focus.key, 'exam:vocab_grammar:--1:3');
  assert.equal(focus.source, 'exam');
  assert.deepEqual([focus.chosen, focus.answer, focus.gloss, focus.label], ['b', 'a', 'quy tắc', '言語知識 問題1 · câu 3']);
  const audio = focusFromExamRow({ question_id: 'listening:問題2:1', user_answer: '2', correct_answer: '' }, { audioOnly: true, options: ['1', '2'] }, 'Nghe 問題2 · câu 1');
  assert.equal(audio.prompt, 'Nghe 問題2 · câu 1');
  assert.deepEqual(audio.options, []);
  assert.equal(audio.source, '', 'no printed answer: not stated as official');
});

test('the request context carries ids and bounded items only, and honours what was removed', () => {
  const stored = readStoredContext({ lessonId: 'g1d1', title: '{〜げ|げ}', focus: focusFromReview(review), origin: 'notebook' });
  const weakness = Array.from({ length: 9 }, (_, i) => ({ ...review, key: `g1d${(i % 7) + 1}:q${i}`, prompt: `p${i}` }));
  const context = buildRequestContext(stored, { weakness, memory: 'm'.repeat(900), prefs: { lang: 'ja', socratic: true }, detail: 'long' });
  assert.deepEqual(Object.keys(context).sort(), ['detail', 'focus', 'lang', 'lessonId', 'lessonTitle', 'level', 'memory', 'mistakes', 'socratic']);
  assert.equal(context.lessonTitle, '〜げ');
  assert.equal(context.memory.length, 600);
  assert.equal(context.mistakes.length, 5);
  assert.ok(context.mistakes.every((item) => item.key !== 'g1d1:q0'), 'the focus is not repeated as a mistake');
  assert.equal(context.socratic, true);
  assert.equal(context.detail, 'long');
  assert.ok(!('label' in context.focus) && !('lessonId' in context.focus));
  // The server accepts every field as sent.
  const server = sanitizeContext(context);
  assert.equal(server.focus.prompt, context.focus.prompt);
  assert.deepEqual(server.mistakes.map((item) => item.prompt), context.mistakes.map((item) => item.prompt));
  assert.equal(server.memory, context.memory);

  let trimmed = withoutPart(withoutPart({ lessonId: 'g1d1', focus: focusFromReview(review) }, 'memory'), 'focus');
  trimmed = readStoredContext(trimmed);
  const without = buildRequestContext(trimmed, { weakness, memory: 'note', prefs: { socratic: true } });
  assert.equal(without.focus, undefined);
  assert.equal(without.memory, undefined);
  assert.equal(without.socratic, false, 'hints need an item to hint at');
  assert.equal(without.lessonId, 'g1d1');
  const parts = contextParts(context, stored);
  assert.deepEqual(parts.map((part) => part.part), ['focus', 'lesson', 'mistakes', 'memory']);
  assert.match(contextSummary(parts), /^Câu bạn hỏi: ① この牛乳は水.* · \+3$/);
  assert.equal(contextSummary([]), 'Gia sư chưa xem gì của bạn');
});

test('a v57 stored context is read too', () => {
  const stored = readStoredContext({
    lessonId: 'k1d1', category: 'Hán tự', title: '禁止', content: '{"x":1}',
    focusedQuestion: { key: 'k1d1:q2', prompt: '問', options: ['a', 'b'], selectedAnswer: 'b', correctAnswer: 'a', source: 'book-key' },
  });
  assert.equal(stored.focus.key, 'k1d1:q2');
  assert.equal(stored.focus.source, 'book');
  assert.equal(stored.content, '{"x":1}');
  assert.equal(readStoredContext({ focusedQuestion: { prompt: 'p', source: 'ai-reference' } }).focus.source, 'ai');
  const session = readStoredContext({ mistakes: [{ key: 'v1d1:q0', prompt: 'p', correctAnswer: 'a', categoryId: 'vocabulary' }] });
  assert.deepEqual(session.mistakes, [{ key: 'v1d1:q0', category: 'vocabulary', prompt: 'p', answer: 'a', times: 1 }]);
  assert.equal(readStoredContext(null), null);
});

test('notebook entries become mistakes with how often they were missed', () => {
  assert.deepEqual(mistakeFromEntry({ review, categoryId: 'grammar', wrongTimes: 4 }), {
    key: 'g1d1:q0', category: 'grammar', prompt: review.prompt.slice(0, 160), answer: 'a. っぽくて', times: 4,
  });
  assert.equal(mistakeFromEntry({ review: { prompt: '' } }), null);
});

test('a tutor link carries its context as escaped data', () => {
  const html = tutorLinkMarkup({ focus: { prompt: '"><img src=x onerror=alert(1)>', options: ['<b>'] }, origin: 'exam' });
  assert.doesNotMatch(html, /<img|<b>/);
  const json = /data-tutor-link="([^"]*)"/.exec(html)[1].replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  assert.equal(JSON.parse(json).focus.prompt, '"><img src=x onerror=alert(1)>');
  assert.match(html, />Hỏi gia sư về lỗi này</);
});

test('preferences default to Vietnamese without hints and survive a round trip', () => {
  const storage = memoryStorage();
  assert.deepEqual(readTutorPrefs(storage), { lang: 'vi', socratic: false });
  writeTutorPrefs({ lang: 'ja', socratic: true, extra: 1 }, storage);
  assert.deepEqual(readTutorPrefs(storage), { lang: 'ja', socratic: true });
  storage.setItem('n2_tutor_prefs_v1', '{broken');
  assert.deepEqual(readTutorPrefs(storage), { lang: 'vi', socratic: false });
});

test('the browser checks generated practice exactly as the server does', () => {
  const good = { prompt: '疲れ（　）だ。', options: ['ぎみ', 'がち', 'っぽい', 'げ'], answerIndex: 0, explanationVi: '〜ぎみ gắn sau thân động từ để nói hơi có vẻ mệt; がち là thói quen hay xảy ra nên không hợp ở đây.' };
  const samples = [
    { items: [good] },
    { items: [good, good, { ...good, prompt: 'B', options: ['a', 'b', 'a', 'c'] }, { ...good, prompt: 'C', answerIndex: -1 }, { ...good, prompt: 'D', options: ['1. a', 'a', 'b', 'c'] }] },
    { items: [{ ...good, prompt: 'E', options: ['{気味|ぎみ}', '気味', 'x', 'y'] }, { ...good, prompt: 'F' }, { ...good, prompt: 'G' }, { ...good, prompt: 'H' }, { ...good, prompt: 'I' }] },
    [good], 'nope', null, { items: [{ prompt: 'x', options: 'abc', answerIndex: 0 }] },
  ];
  for (const sample of samples) assert.deepEqual(validatePracticeItems(sample), serverValidate(sample), JSON.stringify(sample).slice(0, 60));
  assert.deepEqual(validatePracticeItems(samples[2]).map((item) => item.prompt), ['F', 'G', 'H']);
});

test('the request body names the mode, and sends the v57 prompt only to a server not known to be new', () => {
  const legacy = { system: 'SYSTEM', schema: { type: 'OBJECT' }, user: 'opening' };
  const unknown = proxyBody({ mode: 'tutor.explain', context: { focus: { prompt: 'p' } }, legacy }, 'unknown');
  assert.deepEqual(unknown, { mode: 'tutor.explain', context: { focus: { prompt: 'p' } }, system: 'SYSTEM', schema: { type: 'OBJECT' }, user: 'opening' });
  const known = proxyBody({ mode: 'tutor.explain', context: {}, legacy }, 'new');
  assert.deepEqual(known, { mode: 'tutor.explain', context: {} });
  const chat = proxyBody({ mode: 'tutor.chat', context: {}, user: 'hỏi', history: Array.from({ length: 60 }, (_, i) => ({ role: 'user', text: `t${i}` })), legacy: { system: 'S', user: 'ignored' } }, 'old');
  assert.equal(chat.user, 'hỏi', 'the learner\'s own text wins over the legacy opening');
  assert.equal(chat.history.length, 40);
  assert.equal(chat.system, 'S');
});

test('the remaining-uses line is calm, and says so plainly when none are left', () => {
  assert.equal(aiBudgetLabel({ used: 222, limit: 240, remaining: 18 }), 'Còn 18 lượt hỏi AI hôm nay');
  assert.match(aiBudgetLabel({ used: 240, limit: 240, remaining: 0 }), /đã dùng hết lượt hỏi AI — ngày mai/);
  assert.equal(aiBudgetLabel(null), '');
  assert.equal(aiBudgetLabel({ remaining: 3 }), '');
});

test('kept AI practice syncs with the account, marked as AI, once per question', () => {
  const storage = memoryStorage();
  const store = createAiPracticeStore(storage);
  const item = { prompt: '疲れ（　）だ。', options: ['ぎみ', 'がち', 'っぽい', 'げ'], answerIndex: 0, explanationVi: '〜ぎみ gắn sau thân động từ để nói hơi có vẻ mệt; がち là thói quen hay xảy ra nên không hợp ở đây.' };
  const first = store.add(item, { lessonId: 'g1d1', about: 'Mẫu 〜ぎみ', now: Date.UTC(2026, 11, 19) });
  assert.equal(first.source, 'ai');
  assert.equal(store.add({ ...item }).id, first.id, 'the same question is kept once');
  assert.equal(store.add({ prompt: 'x' }), null);
  assert.equal(store.list().length, 1);
  const html = aiPracticeSection(store.list());
  assert.match(html, /Câu luyện do AI tạo/);
  assert.match(html, /đồng bộ theo tài khoản/);
  assert.match(html, /nb-badge--ai">AI tạo/);
  store.remove(first.id);
  assert.equal(aiPracticeSection(store.list()), '');
  for (let i = 0; i < 70; i += 1) store.add({ ...item, prompt: `q${i}` }, { now: i });
  assert.equal(store.list().length, 60);
  assert.equal(store.list()[0].prompt, 'q69');
});

test('the practice store and the tutor preferences are cleared with the account', () => {
  const source = readFileSync(new URL('../js/account-storage.js', import.meta.url), 'utf8');
  for (const key of ['n2_ai_practice_v1', 'n2_tutor_prefs_v1']) assert.match(source, new RegExp(`'${key}'`));
});

