// v83 pace per 問題: what is kept with an attempt, how it compares with the pace to hold, and what the
// results page says about it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanSectionMs, SECTION_MS_MAX } from '../js/exam-score.js';
import { practiceFromSnapshot } from '../js/exam-session.js';
import { renderResults } from '../js/exam-results.js';

const MONDAI = Array.from({ length: 14 }, (_, i) => `m${i + 1}`);

test('the time of 問題1–14 is kept beside the sections, nothing else is', () => {
  const kept = { vocab_grammar: 90_000, m1: 60_000, m14: 30_000 };
  assert.deepEqual(cleanSectionMs({ ...kept, m0: 5, m15: 5, m01: 5, ' m2': 5, mx: 5, m3: 'x', m4: -1 }), kept);
  assert.deepEqual(practiceFromSnapshot({ sectionMs: kept }).sectionMs, kept, 'a reload keeps it');
});

test('the longest record still fits the 512 bytes the attempts table allows', () => {
  const full = cleanSectionMs(Object.fromEntries(['vocab_grammar', 'reading', 'listening', ...MONDAI].map((id) => [id, 9e9])));
  assert.equal(Object.keys(full).length, 17);
  assert.ok(Object.values(full).every((ms) => ms === SECTION_MS_MAX));
  // Postgres prints jsonb with a space after each colon and comma.
  const stored = JSON.stringify(full).replace(/([:,])/g, '$1 ');
  assert.ok(Buffer.byteLength(stored) <= 512, `${Buffer.byteLength(stored)} bytes`);
});

/** `right` right, `wrong` wrong and `blank` blank answers of one 問題. */
const rows = (section, part, right, wrong = 0, blank = 0) => Array.from({ length: right + wrong + blank }, (_, i) => ({
  question_id: `${section}:問題${part}:${i + 1}`, is_correct: i < right, answered: i < right + wrong,
  user_answer: i < right + wrong ? 'a' : '(không trả lời)', correct_answer: '', explanation: '', remediation_rule: '',
}));
const page = (section_ms, extra = {}) => renderResults({
  review: {
    score: { total: 1, max: 2, percentage: '50%', bySection: {} }, section_ms, ...extra,
    detailed_review: [...rows('vocab_grammar', 1, 5), ...rows('vocab_grammar', 7, 9, 1, 2), ...rows('reading', 11, 9), ...rows('listening', 1, 5)],
  },
  meta: { level: 'N2', sitting: '2019-12' },
});
const row = (html, section, part) => html.match(new RegExp(`<tr[^>]*>\\s*<th scope="row"><span lang="ja">問題${part}</span><small lang="ja">${section}</small>[\\s\\S]*?</tr>`))[0];

test('each written 問題 shows its time for a question answered against the pace to hold', () => {
  const html = page({ m1: 5 * 16_000, m7: 10 * 42_000, m11: 9 * 150_000 });
  assert.match(row(html, '言語知識', 1), /16 giây\/câu · nên 15 giây/);
  assert.doesNotMatch(row(html, '言語知識', 1), /chậm/);
  // Ten of the twelve were answered: 42 seconds each, two minutes more than the pace.
  assert.match(row(html, '言語知識', 7), /42 giây\/câu · nên 30 giây · <strong>chậm<\/strong>/);
  assert.match(row(html, '言語知識', 7), /href="#\/exam\/drill\/grammar-form"/, 'slow is worth a drill, even with 9 right');
  // Seven per cent over is not slow.
  assert.match(row(html, '読解', 11), /2 phút 30 giây\/câu · nên 2 phút 20 giây(?! · <strong>)/);
  assert.doesNotMatch(row(html, '聴解', 1), /giây/);
  assert.match(html, /Bạn mất thêm nhiều thời gian nhất ở <span lang="ja">問題7<\/span>: khoảng 2 phút so với nhịp nên giữ/);
});

test('nothing slow says so; an attempt without times says nothing', () => {
  assert.match(page({ m1: 5 * 15_000, m7: 10 * 30_000 }), /Bạn giữ được nhịp ở các dạng đã làm/);
  const old = page({ vocab_grammar: 2_400_000 });
  assert.doesNotMatch(old, /nhịp|\/câu/);
  assert.match(old, /⏱ 40 phút/);
});
