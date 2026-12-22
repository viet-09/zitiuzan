import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { cellRole, SHEET_LAYOUT } from '../js/kanji-sheet.js';
import { formatHanViet, hanVietOf, loadHanViet } from '../js/kanji-hanviet.js';
import { loadStrokes } from '../js/kanji-strokes.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const hanviet = JSON.parse(read('data/kanji-hanviet.json'));

test('a row is a model square, a few checked squares, tracing, then blanks', () => {
  const roles = Array.from({ length: SHEET_LAYOUT.cells }, (_, index) => cellRole(index));
  assert.equal(roles[0], 'model');
  // Only the first few are checked; the rest is unaided drilling, and arguing
  // with a wobbly stroke fourteen times a row would make the sheet unusable.
  assert.equal(roles.filter((role) => role === 'guided').length, SHEET_LAYOUT.guided);
  assert.equal(SHEET_LAYOUT.guided, 3);
  assert.ok(roles.filter((role) => role === 'blank').length >= 4, 'needs room to write unaided');
  assert.deepEqual(roles.slice(0, 5), ['model', 'guided', 'guided', 'guided', 'traced']);
});

test('every square is its own canvas so page zoom keeps ink under the pen', () => {
  const sheet = read('js/kanji-sheet.js');
  // Coordinates are scaled by the live bounding box rather than assumed, which
  // is what makes writing work at any magnification.
  assert.match(sheet, /canvas\.width \/ rect\.width/);
  assert.match(sheet, /canvas\.height \/ rect\.height/);
});

test('a failing pointer capture cannot swallow the stroke', () => {
  // setPointerCapture throws when the browser no longer considers the pointer
  // active; running it before the stroke state was recorded lost the stroke.
  for (const file of ['js/kanji-sheet.js', 'js/kanji-writing.js']) {
    const source = read(file);
    assert.match(source, /try \{ canvas\.setPointerCapture\?\.\(event\.pointerId\); \} catch/, file);
  }
  const sheet = read('js/kanji-sheet.js');
  const recorded = sheet.indexOf('drawing = { canvas,');
  const captured = sheet.indexOf('canvas.setPointerCapture', recorded);
  assert.ok(recorded > 0 && captured > recorded, 'the stroke must be recorded before capture is attempted');
});

test('Hán Việt readings ship only where two sources agreed', () => {
  const characters = Object.keys(hanviet.readings);
  assert.ok(characters.length >= 650, `only ${characters.length} readings`);
  for (const [character, reading] of Object.entries(hanviet.readings)) {
    assert.match(character, /^\p{Script=Han}$/u);
    assert.match(reading, /^[a-zà-ỹ]+$/u, `${character}=${reading} must be a lowercase Vietnamese syllable`);
  }
  // Provenance is what makes the gap-filling defensible rather than a guess.
  const sources = new Set(Object.values(hanviet.provenance));
  assert.ok([...sources].every((source) => ['confirmed', 'two-pass', 'unihan', 'curated'].includes(source)), [...sources].join(','));
  assert.match(hanviet.sources.unihan.url, /^https:\/\//);
});

test('readings the build could not settle are absent, not guessed', () => {
  // 込 and 畑 are kokuji — Japanese-made characters with no Hán Việt reading at
  // all, so inventing one would be teaching a fiction.
  for (const kokuji of ['込', '畑']) {
    assert.equal(hanviet.readings[kokuji], undefined, `${kokuji} must have no reading`);
  }
  assert.equal(formatHanViet(''), '');
  assert.equal(formatHanViet('cấm'), 'Cấm');
});

test('the hand-curated readings fill the gaps the two-pass build left', () => {
  // Standard dictionary (Thiều Chửu) readings, checked one by one. 販 is phán
  // (thương phán), not phiến; 処 is read xử because every book word with it
  // is xử: 処理 xử lý, 処分 xử phân, 処置 xử trí.
  const curated = {
    賃: 'nhẫm', 販: 'phán', 箱: 'tương', 鋭: 'nhuệ', 経: 'kinh', 延: 'diên', 署: 'thự',
    秒: 'miểu', 処: 'xử', 坂: 'phản', 芸: 'nghệ', 疑: 'nghi', 爆: 'bộc', 環: 'hoàn', 況: 'huống',
  };
  for (const [character, reading] of Object.entries(curated)) {
    assert.equal(hanviet.readings[character], reading, `${character} should read ${reading}`);
    assert.equal(hanviet.provenance[character], 'curated', `${character} is marked as curated`);
  }
  // 伺 is left on the on-reading fallback: dictionaries disagree (tứ / tý).
  assert.equal(hanviet.readings['伺'], undefined);
  // The generator keeps them, so a rebuild cannot silently drop them again.
  const script = read('scripts/build-kanji-hanviet.mjs');
  for (const [character, reading] of Object.entries(curated)) {
    assert.match(script, new RegExp(`${character}: '${reading}'`), `${character} is in the generator's CURATED table`);
  }
});

test('known readings are the Hán Việt one, not the Nôm reading Unihan carries', () => {
  // The whole reason for the two-pass build: Unihan answers 冷 with "lạnh".
  const expected = { 禁: 'cấm', 愛: 'ái', 冷: 'lãnh', 未: 'vị', 米: 'mễ', 関: 'quan', 鉄: 'thiết' };
  for (const [character, reading] of Object.entries(expected)) {
    assert.equal(hanviet.readings[character], reading, `${character} should read ${reading}`);
  }
});

test('both writing surfaces take the whole screen', () => {
  const css = read('css/styles.css');
  const full = /\.kanji-sheet-card,\s*\n\.kanji-writing-card \{([\s\S]*?)\}/.exec(css)?.[1] ?? '';
  assert.match(full, /width: 100dvw/);
  assert.match(full, /height: 100dvh/);
  assert.match(full, /max-width: none/);
  assert.match(full, /max-height: none/);
  // A later media query used to cap the pad again; the cap has to be gone or
  // the phone would get a nearly-full-screen card instead of a full one.
  assert.doesNotMatch(css, /\.kanji-writing-card \{ max-height/);
});

test('a pen drag cannot select the row it is drawn across', () => {
  const css = read('css/styles.css');
  const sheet = read('js/kanji-sheet.js');
  const pad = read('js/kanji-writing.js');

  // Dragging across squares reads as a text drag: the row highlights blue and
  // the copy menu appears in the middle of a stroke.
  assert.match(css, /\.kanji-sheet-cell,\s*\n\.kanji-writing-canvas,\s*\n\.kanji-writing-sheet \{[\s\S]*?user-select: none/);
  for (const [name, source] of [['sheet', sheet], ['pad', pad]]) {
    assert.match(source, /addEventListener\('selectstart', \(event\) => event\.preventDefault\(\)\)/, name);
    assert.match(source, /addEventListener\('dragstart', \(event\) => event\.preventDefault\(\)\)/, name);
  }
});

test('stroke outlines and readings are asked for again after a try offline', async () => {
  const realFetch = globalThis.fetch;
  let online = false;
  globalThis.fetch = async (url) => {
    if (!online) throw new TypeError('Failed to fetch');
    return { ok: true, json: async () => (url.includes('hanviet') ? { readings: { 字: 'tự' } } : { viewBox: 109, strokes: { 字: ['M0,0'] } }) };
  };
  try {
    assert.equal(await loadStrokes(), null);
    await loadHanViet();
    assert.equal(hanVietOf('字'), '');
    online = true;
    assert.deepEqual((await loadStrokes()).strokes, { 字: ['M0,0'] });
    await loadHanViet();
    assert.equal(hanVietOf('字'), 'tự');
  } finally {
    globalThis.fetch = realFetch;
  }
});
