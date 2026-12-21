import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const { searchCurriculum, searchTermMatches } = await import('../js/learning-engine.js');
const { findLessons } = await import('../js/dashboard.js');

const index = [
  { lessonId: 'a', title: 'An toàn', titleEn: '', searchText: 'an toan thang may' },
  { lessonId: 'b', title: 'Thang máy', titleEn: '', searchText: 'thang may an toan' },
  { lessonId: 'c', title: 'Khác', titleEn: '', searchText: 'thang' },
];

test('v66: short Vietnamese terms match tokens, not substrings inside other words', () => {
  assert.equal(searchTermMatches('thang may', 'an'), false);
  assert.equal(searchTermMatches('an toan', 'an'), true);
  assert.deepEqual(findLessons(index, 'an', 12).map((item) => item.lessonId), ['a', 'b']);
});

test('v66: exact-token and title matches rank above substring matches', () => {
  const ranked = searchCurriculum([
    { lessonId: 'substring', title: 'Khác', titleEn: '', searchText: 'xuong' },
    { lessonId: 'token', title: 'Khác', titleEn: '', searchText: 'uong nuoc' },
    { lessonId: 'title', title: 'Uống nước', titleEn: '', searchText: 'uong nuoc' },
  ], 'uong', 12);
  assert.deepEqual(ranked.map((item) => item.lessonId), ['title', 'token', 'substring']);
});

test('v66: search copy and quick-search learning context are honest', () => {
  assert.match(read('js/dashboard.js'), /kết quả phù hợp nhất/);
  assert.doesNotMatch(read('js/dashboard.js'), /kết quả gần nhất/);
  const quick = read('js/quick-search.js');
  assert.match(quick, /mục đến hạn trong bài/);
  assert.match(quick, /từng sai trong bài/);
});

test('v66: content audit reports gloss and markup quality', () => {
  const output = execFileSync(process.execPath, ['scripts/audit-book-content.mjs', '--json'], { cwd: root, encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 });
  const parsed = JSON.parse(output);
  for (const row of parsed.report) {
    assert.equal(typeof row.malformedFurigana, 'number');
    assert.equal(typeof row.englishGlossCjk, 'number');
    assert.equal(typeof row.vietnameseGlossIssues, 'number');
  }
});
