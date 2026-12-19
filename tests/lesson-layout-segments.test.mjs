// Intro boxes, footnotes and worked examples laid out as the book prints them (js/book-layout.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  listeningBlocks, passageLayout, passageSegments, readingBlocks, withNotesByMarks, pagePointer,
} from '../js/book-layout.js';
import { renderDialogue } from '../js/quiz-items.js';

const reading = JSON.parse(fs.readFileSync(new URL('../data/book/reading.json', import.meta.url), 'utf8'));
const listening = JSON.parse(fs.readFileSync(new URL('../data/book/listening.json', import.meta.url), 'utf8'));
const plain = (value) => String(value).replace(/\{([^{}|]+)\|[^{}]+\}/g, '$1');
const segmentsOf = (id) => passageSegments(reading[id].passages[0].text, passageLayout(id, 0));
const types = (segments) => segments.map((segment) => segment.type);

test('r6d3–r6d6: the structure diagrams are rows of label and text, with the book\'s arrow and bracket', () => {
  const r6d3 = segmentsOf('r6d3');
  assert.deepEqual(types(r6d3), ['structure', 'tip', 'characters']);
  assert.equal(r6d3[0].flow, true);
  assert.deepEqual(r6d3[0].rows.map((row) => plain(row.label)), ['第1段落', '第2段落']);
  assert.equal(plain(r6d3[0].rows[1].text), '筆者が言いたいこと');

  const r6d4 = segmentsOf('r6d4');
  assert.deepEqual(r6d4[0].rows.map((row) => plain(row.label)), ['読者への問いかけ', '問題提起', '結論①', '①の説明', '結論②', '②の説明']);
  assert.deepEqual(r6d4.at(-1).lines.map(plain), ['結論の部分と説明の部分を区別して読めば難しくありません。', 'その区別ができないボクはどうするの？']);

  assert.deepEqual(segmentsOf('r6d5')[0].rows.map((row) => plain(row.label)), ['何について話すか', 'それは何なのか', '詳しい説明', '意見の根拠', '筆者の意見']);

  const [diagram, note, speech] = segmentsOf('r6d6');
  // "（第2～第5段落 ＝ 話）" was read into the 第4段落 row; it is the bracket over rows 2–5.
  assert.equal(plain(diagram.rows[3].text), '何年か後……');
  assert.deepEqual(diagram.rows.map((row) => row.grouped), [false, true, true, true, true]);
  assert.equal(diagram.group.name, '話');
  assert.equal(plain(note.text), 'このように2つの部分に分かれていることがわかります。');
  assert.equal(speech.type, 'characters');
});

test('r6d2: the text inside the sample picture is one collapsed block, ①–④ one list, ★ with its English', () => {
  const segments = segmentsOf('r6d2');
  assert.deepEqual(types(segments), ['picture', 'choices', 'tip']);
  assert.equal(segments[0].lines.length, 6);
  assert.deepEqual(segments[1].lines.map(plain), ['①キーワード', '②ドッグフード', '③ワイルドカード', '④サーフボード']);
  assert.match(plain(segments[2].text), /^★何度も出てくる言葉はキーワードです。\n○をつけながら読みましょう。\nWords appearing/u);
});

test('r5d6 and r6d1: the cartoon character\'s lines are speech, not text of the box', () => {
  assert.deepEqual(types(segmentsOf('r5d6')), ['text', 'characters']);
  assert.equal(segmentsOf('r5d6')[1].lines.length, 2);
  // r6d1's line is kept (the page that prints it is not in the scans) and shown as speech.
  assert.deepEqual(segmentsOf('r6d1').at(-1), { type: 'characters', text: '{切|き}らないと{食|た}べにくい。', lines: ['{切|き}らないと{食|た}べにくい。'] });
});

test('choices need a run of three short ①… lines; a lone one is text', () => {
  assert.deepEqual(types(passageSegments('前文\n①a\n②b\n③c\n後文')), ['text', 'choices', 'text']);
  assert.deepEqual(types(passageSegments('①《近ごろの犯罪》はどうだろう。\n次の文')), ['text']);
});

test('an asterisk footnote moves up to the line that carries its mark; (注) glosses stay at the end', () => {
  const lines = ['本文*。', '次の文**です。', '（注1）語：word', '* first', '** second'];
  assert.deepEqual(withNotesByMarks(lines), ['本文*。', '* first', '次の文**です。', '** second', '（注1）語：word']);
  assert.deepEqual(withNotesByMarks(['no mark here', '* orphan']), ['no mark here', '* orphan']);
  const r2d6 = passageSegments(reading.r2d6.passages[2].text);
  const noteAt = types(r2d6).indexOf('note');
  assert.match(plain(r2d6[noteAt - 1].lines.at(-1)), /お許しください\*。$/u);
});

test('r1d6 and r2d1: a passage of footnotes goes with the text its marks are in', () => {
  const r1d6 = readingBlocks('r1d6', reading.r1d6);
  const practice = r1d6.find(({ label }) => label === '練習').questions[0];
  const at = practice.conversation.findIndex((line) => /浮いてきた＊/.test(plain(line)));
  assert.equal(plain(practice.conversation[at + 1]), '＊something is boiling to the surface');
  assert.deepEqual(practice.notesFrom, [3]);
  assert.ok(!r1d6.flatMap(({ passages }) => passages).some((passage) => passage.storedIndex === 3));
  // The conversation still reads as one dialogue with the note set apart.
  assert.match(renderDialogue(practice.conversation), /quiz-passage-note[^>]*>＊something/u);

  const r2d1 = readingBlocks('r2d1', reading.r2d1).at(-1).passages.at(-1);
  assert.deepEqual([r2d1.storedIndex, r2d1.notesFrom], [3, [4]]);
  assert.deepEqual(types(passageSegments(r2d1.text)), ['text', 'note', 'text', 'note', 'text']);
});

test('左のように points at the diagram above', () => {
  assert.equal(pagePointer('左のように段落によって').place, 'sơ đồ bố cục ngay bên trên');
});

test('an indented dialogue line continues the turn above it', () => {
  const html = renderDialogue(['父：分数にして、足し算してみたら', '　　1/2 + 1/3 + 1/9はどうやって足す？', '子：えっと']);
  assert.match(html, /class="line is-continued"><span class="speaker" aria-hidden="true"><\/span><span>1\/2 \+ 1\/3 \+ 1\/9/u);
});

test('l2d1 and l2d3: the worked example has its step, choices, script and answer', () => {
  const [l2d1] = listeningBlocks('l2d1', listening.l2d1);
  assert.equal(l2d1.label, '例');
  assert.equal(l2d1.example.script.length, 4);
  assert.equal(plain(l2d1.example.answer), '答えは2番です。');
  const [first, second, third] = listeningBlocks('l2d3', listening.l2d3);
  assert.deepEqual([first.label, second.label, third.label], ['例 ①', '例 ②', '1番']);
  assert.deepEqual([first.track.src, second.track.src], ['cd1/27.mp3', 'cd1/28.mp3']);
  assert.equal(first.example.choices.length, 4);
  assert.equal(plain(second.example.answer), '答えは4番です。');
  assert.match(plain(second.example.script[3]), /^男：そう、あそこの店員の女の子/u);
  assert.equal(third.example, null);
});
