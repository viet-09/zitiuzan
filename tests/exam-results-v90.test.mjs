// v90: the results list tells right from wrong for every filter, and the review-card line says what happened.
import test from 'node:test';
import assert from 'node:assert/strict';

const { renderResults } = await import('../js/exam-results.js');

const question = (number, prompt, options) => ({ number, prompt, options });
const content = { level: 'N2', sitting: 'x', sections: [{ id: 'vocab_grammar', parts: [{ part: '問題1', questions: [
  question(1, '規則を覚える。', ['きそく', 'きぞく', 'ぎそく', 'ぎぞく']),
  question(2, '湿気が多い。', ['しっけ', 'しつけ', 'しっき', 'しつき']),
  question(3, '拡張工事。', ['かくちょう', 'かくちょ', 'こうちょう', 'こうちょ']),
] }] }] };
// As the server sends them: no key for a right answer or a blank one.
const right = { question_id: 'vocab_grammar:問題1:1', is_correct: true, answered: true, user_answer: 'きそく', correct_answer: '' };
const wrong = { question_id: 'vocab_grammar:問題1:2', is_correct: false, answered: true, user_answer: 'しつけ', correct_answer: 'しっけ' };
const blank = { question_id: 'vocab_grammar:問題1:3', is_correct: false, answered: false, user_answer: '(không trả lời)', correct_answer: '' };
const flag = (row) => row.question_id;
const listOf = (rows, extra = {}) => {
  const html = renderResults({ review: { score: { total: 1, max: 3, bySection: {} }, detailed_review: rows }, content, meta: { level: 'N2', sitting: 'x', mode: 'real' }, ...extra });
  return { html, list: html.slice(html.indexOf('exam-review-list'), html.indexOf('exam-results__progress')) };
};

test('a flagged question answered right is shown as right, never as a mistake', () => {
  const { list } = listOf([right, wrong], { flaggedKeys: [flag(right)], resultFilter: 'flagged' });
  assert.match(list, /class="is-correct" lang="ja">[^/]*✓<\/span>きそく/);
  assert.doesNotMatch(list, /✗<\/span>|is-incorrect|Hỏi gia sư/);
  assert.match(list, /Bạn trả lời đúng/);
  // Before the paper is loaded too.
  const plain = listOf([right], { content: null, flaggedKeys: [flag(right)], resultFilter: 'flagged' }).list;
  assert.match(plain, /Bạn trả lời đúng/);
  assert.doesNotMatch(plain, /Đáp án đúng:/);
});

test('a long flagged list with right answers in it is not counted as wrong ones', () => {
  const rows = Array.from({ length: 10 }, (_, i) => ({ ...(i % 2 ? wrong : right), question_id: `vocab_grammar:問題1:${i + 1}` }));
  const { list } = listOf(rows, { flaggedKeys: rows.map(flag), resultFilter: 'flagged' });
  assert.match(list, /· 10 câu<\/summary>/);
  assert.doesNotMatch(list, /10 câu sai/);
  assert.match(listOf(rows.map((row) => ({ ...row, is_correct: false, correct_answer: 'しっけ' }))).list, /· 10 câu sai<\/summary>/);
});

test('a flagged question left blank is listed with the blank ones', () => {
  const { list } = listOf([right, blank], { flaggedKeys: [flag(blank)], resultFilter: 'flagged' });
  assert.match(list, /Câu bỏ trống \(1\)/);
  assert.doesNotMatch(list, /Không có câu nào|Làm đúng hết/);
});

test('only a paper with nothing wrong is praised; an empty filter just says so', () => {
  assert.match(listOf([right]).list, /Làm đúng hết/);
  const { list } = listOf([right, wrong], { flaggedKeys: [flag(right)], resultFilter: 'wrong-flagged' });
  assert.match(list, /Không có câu nào trong bộ lọc này/);
  assert.doesNotMatch(list, /Làm đúng hết/);
});

test('without flags (a past attempt) there is nothing to filter by, and the wrong answers show', () => {
  const { html, list } = listOf([right, wrong], { flaggedKeys: [], resultFilter: 'flagged' });
  assert.doesNotMatch(html, /data-result-filter/);
  assert.match(list, /湿気が多い/);
});

test('"Ôn lại các câu sai" says cards exist only when they do', () => {
  const line = (reviewAdded) => /exam-review-added" role="status">([^<]*)/.exec(listOf([wrong], { ui: { reviewAdded } }).html)[1];
  assert.match(line({ count: 2, skippedAudio: 0, existing: 1 }), /Đã thêm 2 câu/);
  assert.match(line({ count: 0, skippedAudio: 0, existing: 3 }), /đã có trong Ôn tập/);
  const audioOnly = line({ count: 0, skippedAudio: 4, existing: 0 });
  assert.doesNotMatch(audioOnly, /đã có trong Ôn tập/);
  assert.match(audioOnly, /4 câu nghe không in trên đề/);
});
