// v57 phone walk of a full daily session: the rough edges fixed in js/session-page.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { drillStepMarkup, mistakeAnswer, stepEyebrow } from '../js/session-page.js';

test('a drill step names itself once (not "Từ vựng · Từ vựng"), the dictation keeps its category', () => {
  assert.equal(stepEyebrow('Từ vựng', { title: 'Từ vựng', minutes: 3 }), 'Từ vựng · khoảng 3 phút');
  assert.equal(stepEyebrow('Hán tự', { title: 'Hán tự', minutes: 3 }), 'Hán tự · khoảng 3 phút');
  assert.equal(stepEyebrow('Nghe hiểu', { title: 'Nghe chép', minutes: 3 }), 'Nghe hiểu · Nghe chép · khoảng 3 phút');
});

test('while a drill step is under way its way out is quiet ("Bỏ qua bước này"); it becomes the next step once done', () => {
  for (const kind of ['vocab', 'kanji', 'grammar', 'exam']) {
    const html = drillStepMarkup({ kind, title: 'x', minutes: 3 });
    assert.match(html, /<button type="button" class="study-btn" data-session-skip>Bỏ qua bước này<\/button>/u, kind);
    assert.doesNotMatch(html, /complete-modal-btn/u, kind);
  }
  const page = fs.readFileSync(new URL('../js/session-page.js', import.meta.url), 'utf8');
  assert.match(page, /button\.className = 'complete-modal-btn'/u);
  assert.match(page, /button\.textContent = 'Xong, sang bước tiếp'/u);
});

test('the summary does not repeat a word in kana as its own reading (チラシ → チラシ)', () => {
  assert.equal(mistakeAnswer({ jp: 'チラシ', reading: 'チラシ', meaning: 'tờ rơi quảng cáo' }), 'tờ rơi quảng cáo');
  assert.equal(mistakeAnswer({ jp: '無料', reading: 'むりょう', meaning: 'miễn phí' }), 'むりょう · miễn phí');
  assert.equal(mistakeAnswer({ jp: 'ながめがいい', reading: 'ながめがいい', meaning: '' }), 'ながめがいい');
});

test('"Từ bạn hay sai" rows keep "Luyện" at the end of the row on a phone', () => {
  const css = fs.readFileSync(new URL('../css/ux.css', import.meta.url), 'utf8');
  assert.match(css, /\.vq-weak \.vq-weak__item \{ display: grid; grid-template-columns: auto auto minmax\(0, 1fr\) auto;/u);
});
