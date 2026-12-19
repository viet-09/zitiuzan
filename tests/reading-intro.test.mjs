// The reading unit's motto: the book's Japanese line and its English line are
// split so the English gets its own lang="en" "EN ·" line (js/book-layout.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { readingIntro, splitBilingualIntro } from '../js/book-layout.js';

test('splits the first line at the English sentence and keeps the rest', () => {
  assert.deepEqual(splitBilingualIntro('{家賃|やちん}は{考|かんが}えよう You should include the rent'), {
    ja: '{家賃|やちん}は{考|かんが}えよう', en: 'You should include the rent', rest: '',
  });
  assert.deepEqual(splitBilingualIntro('{慣|な}れよう① Try to get used to it! ①\n{例|たと}えば… is not necessarily the case'), {
    ja: '{慣|な}れよう①', en: 'Try to get used to it! ①', rest: '{例|たと}えば… is not necessarily the case',
  });
  assert.equal(splitBilingualIntro("{答|こた}えを{見|み}つけよう Let's focus on it!").en, "Let's focus on it!");
});

test('a Japanese-only or English-only line is left whole', () => {
  assert.deepEqual(splitBilingualIntro('{注意|ちゅうい}しよう'), { ja: '{注意|ちゅうい}しよう', en: '', rest: '' });
  assert.equal(splitBilingualIntro('Read This First please').en, '');
  assert.equal(splitBilingualIntro('').en, '');
});

test('every reading intro with an English motto splits, and the Japanese half keeps no Latin sentence', () => {
  const book = JSON.parse(fs.readFileSync('data/book/reading.json', 'utf8'));
  let bilingual = 0;
  for (const [id, content] of Object.entries(book)) {
    const intro = readingIntro(content);
    if (!intro) continue;
    const first = intro.split('\n')[0];
    if (!/[A-Za-z]{3,}/.test(first)) continue;
    const { ja, en } = splitBilingualIntro(intro);
    assert.ok(en, `${id}: no English motto found in ${first}`);
    assert.doesNotMatch(ja, /[A-Za-z]{3,}/, `${id}: English left in the Japanese half`);
    bilingual += 1;
  }
  assert.ok(bilingual >= 30, `only ${bilingual} reading mottos found`);
});
