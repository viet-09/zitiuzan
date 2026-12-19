// v55: a dictation typed with the IME's kanji is scored by the kanji's reading, from a
// dictionary built out of the book's own furigana (data/jp-readings.json), loaded only when
// a line is checked.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const { compareDictation, loadReadings, readingsFromJson, READINGS_URL } = await import('../js/jp-compare.js');
const { alignReading, buildJpReadings, serializeJpReadings, OUTPUT } = await import('../scripts/build-jp-readings.mjs');

const committedText = readFileSync(new URL(`../${OUTPUT}`, import.meta.url), 'utf8');
const committed = JSON.parse(committedText);
const readings = readingsFromJson(committed);
const score = (target, input, options = { readings }) => compareDictation(target, input, options).score;

test('the committed dictionary is exactly what scripts/build-jp-readings.mjs builds from the book', () => {
  const built = buildJpReadings();
  assert.deepEqual(built, committed);
  assert.equal(serializeJpReadings(built), committedText);
});

test('the dictionary stays small: a few thousand keys, under 40 KB gzipped', async () => {
  const { gzipSync } = await import('node:zlib');
  const keys = Object.keys(committed.words).length;
  assert.ok(keys > 3000 && keys < 8000, `${keys} keys`);
  assert.ok(gzipSync(committedText).length < 40_000);
  // Every key holds a kanji and every reading is hiragana.
  for (const [key, value] of Object.entries(committed.words)) {
    assert.match(key, /\p{Script=Han}/u, key);
    for (const reading of value.split('|')) assert.match(reading, /^[\u3041-\u3096ー]+$/u, `${key}: ${reading}`);
  }
});

test('alignment: a word splits where its kana fall, and only when there is one way to split it', () => {
  assert.deepEqual(alignReading('引っ越し', 'ひっこし'), [['引', 'ひ'], ['越', 'こ']]);
  assert.deepEqual(alignReading('事件', 'じけん'), [['事件', 'じけん']]);
  assert.deepEqual(alignReading('静か', 'しずか'), [['静', 'しず']]);
  assert.deepEqual(alignReading('お願い', 'おねがい'), [['願', 'ねが']]);
  assert.deepEqual(alignReading('チラシ', 'チラシ'), []);
  // Two kanji runs separated by one kana that the reading holds twice: ambiguous, skipped.
  assert.deepEqual(alignReading('取り扱い', 'とりりあつかい'), []);
});

test('a word printed in kana and typed in kanji by the IME is heard right', () => {
  const line = 'できるかどうか、やってみなけりゃ、わかんない。';
  assert.ok(score(line, 'できるかどうか、やってみなけりゃ、分かんない', { readings: null }) < 100, 'without the dictionary it was an error');
  assert.equal(score(line, 'できるかどうか、やってみなけりゃ、分かんない'), 100);
  assert.equal(score('また　じけんだ。', 'また事件だ'), 100);
});

test('a homophone kanji for a word printed with furigana counts by its reading', () => {
  assert.equal(score('{友達|ともだち}に{会|あ}う', '友達に合う'), 100);
  assert.equal(score('{子|こ}どもが{二人|ふたり}', '子供が二人'), 100);
  // The reading still has to be the one heard.
  assert.ok(score('{友達|ともだち}に{会|あ}う', '友達に買う') < 100);
  const marked = compareDictation('また　じけんだ。', 'また事件だ', { readings });
  assert.ok(marked.perfect);
  assert.deepEqual(marked.issues, []);
});

test('a kanji the book prints without furigana may be typed in kana', () => {
  assert.equal(score('また事件だ', 'またじけんだ'), 100);
  assert.ok(score('また事件だ', 'またじっけんだ') < 100);
});

test('loadReadings fetches the file once, lazily, and a failed fetch scores as before', async () => {
  const calls = [];
  const fetch = async (url) => { calls.push(url); return { ok: true, json: async () => committed }; };
  const first = loadReadings({ fetch, fresh: true });
  const second = loadReadings({ fetch });
  assert.equal(await first, await second);
  assert.deepEqual(calls, [READINGS_URL]);
  // Once loaded, a plain compareDictation uses it.
  assert.equal(compareDictation('また　じけんだ。', 'また事件だ').score, 100);
  const failed = await loadReadings({ fetch: async () => { throw new Error('offline'); }, fresh: true });
  assert.equal(failed, null);
  assert.ok(compareDictation('また　じけんだ。', 'また事件だ').score < 100);
  // A later call tries again.
  assert.ok(await loadReadings({ fetch }));
});
