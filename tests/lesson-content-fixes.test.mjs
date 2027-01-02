// Content fixes checked against the book's page scans (data/book/images). Each assertion names
// the scan it was read from, so a later extraction pass cannot silently bring the old text back.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { passageParts } from '../js/book-layout.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const reading = JSON.parse(fs.readFileSync(path.join(root, 'data/book/reading.json'), 'utf8'));
const textOf = (lessonId) => JSON.stringify(reading[lessonId]);

test('furigana follows the printed readings (reading week 1 and 5 scans)', () => {
  // reading/r5d1_p78: 22日中 is printed にち over 日 and ちゅう over 中 ("during the 22nd"), not 日中 (にっちゅう).
  assert.ok(textOf('r5d1').includes('22{日|にち}{中|ちゅう}に'));
  assert.ok(!textOf('r5d1').includes('{日中|'));
  // reading/r5d5_p86: [表] is ひょう; reading/r5d4_p85: 総○○数 is そう…すう.
  assert.ok(textOf('r5d5').includes('[{表|ひょう}]'));
  assert.ok(!textOf('r5d5').includes('{表|おもて}'));
  assert.ok(textOf('r5d5').includes('{総|そう}○○{数|すう}'));
  // reading/r5d2_p80: the counter 品 is printed ひん / ぴん; only 品数 (しなかず) in 問2 reads しな.
  assert.ok(textOf('r5d2').includes('2500{品|ひん}から'));
  assert.ok(textOf('r5d2').includes('25{品|ひん}を'));
  assert.ok(textOf('r5d2').includes('10{品|ぴん}{並|なら}べ'));
  assert.ok(!textOf('r5d2').includes('{品|しな}'));
  assert.ok(textOf('r5d2').includes('{品数|しなかず}'));
  // reading/r5d3_p82: the vertical 一七〇 is printed with no furigana at all (one reading never covered only 一七).
  assert.ok(textOf('r5d3').includes('{約|やく}一七〇メートル'));
  assert.ok(!textOf('r5d3').includes('{一七|'));
  // reading/r1d6_p22: カップ3½杯 is printed ぱい, カップ2杯 はい.
  assert.ok(textOf('r1d6').includes('（カップ3 1/2{杯|ぱい}）'));
  assert.ok(textOf('r1d6').includes('（カップ2{杯|はい}）'));
});

test('wording the QA list suspected stays as the book prints it', () => {
  // Each of these is on the page exactly so (see the scan named beside it).
  assert.ok(textOf('r1d6').includes('900ml（カップ3 1/2'), 'reading/r1d6_p22');
  assert.ok(textOf('r2d2').includes('お{知|し}らせ{読|よ}んで'), 'reading/r2d2_p30');
  assert.ok(textOf('r4d2').includes('{災害|さいがい}に{合|あ}う'), 'reading/r4d2_p62');
  assert.ok(textOf('r5d3').includes('9{時|じ}ごろ。{横浜|よこはま}'), 'reading/r5d3_p82');
  const listening = JSON.parse(fs.readFileSync(path.join(root, 'data/book/listening.json'), 'utf8'));
  assert.ok(JSON.stringify(listening.l4d3).includes('{冊数|さっすう}を{越|こ}えて'), 'listening/l4d3_p57_1');
});

test('r1d3 job table prints each cell as the book lays it out', () => {
  const [table] = passageParts(reading.r1d3.passages[0].text).filter((part) => part.rows);
  assert.equal(table.rows.length, 10);
  assert.ok(table.rows.every((row) => row.length === 6), 'header and nine job rows, six columns each');
  assert.deepEqual(table.rows[0].slice(0, 2), ['', ''], 'the book leaves the label columns of the header blank');
  const plain = (value) => value.replace(/\{([^{}|]+)\|[^{}]+\}/g, '$1');
  const h = table.rows.find((row) => row[0] === 'H');
  // reading/r1d3_p16: 接客・調理※ with the ※ remark on its own line, never "※ ※" side by side.
  assert.equal(plain(h[2]), '接客・調理※\n※調理経験のない方も心配無用！');
  // The job column prints the headline above the employer.
  assert.equal(plain(table.rows[1][1]), 'ランチタイムスタッフ募集！\n○○シティホテル レストランみやび');
  assert.ok(table.rows.slice(1).every((row) => plain(row[1]).includes('\n')));
  // The transport column (needed for 問1) holds every row's value.
  assert.deepEqual(table.rows.slice(1).map((row) => plain(row[5])), ['1日500円まで', '全額支給', '全額支給', '全額支給', 'なし', '全額支給', '全額支給', '全額支給', '片道400円まで']);
});

test('no furigana base repeats the okurigana that follows it (忘れれっぽく, 疲れれ気味)', async () => {
  const { readFileSync, readdirSync } = await import('node:fs');
  const ruby = /\{([^{}|]+)\|([^{}|]+)\}/g;
  const doubled = [];
  for (const name of readdirSync('data/book').filter((f) => f.endsWith('.json'))) {
    const text = readFileSync(`data/book/${name}`, 'utf8');
    for (const m of text.matchAll(ruby)) {
      const tail = /[\u3041-\u309f]+$/.exec(m[1])?.[0];
      if (tail && !m[2].endsWith(tail) && text.startsWith(tail, m.index + m[0].length)) doubled.push(`${name}: ${m[0]}${tail}`);
    }
  }
  assert.deepEqual(doubled, []);
});

test('v113: no furigana is cut short, runs into the next kana or leaves out a kana of its base', async () => {
  const { existsSync, readFileSync, readdirSync } = await import('node:fs');
  // data/exams is private: only on the owner's computer, never in the repository.
  const files = ['data/book', 'data/content', 'data/exams'].filter((dir) => existsSync(dir)).flatMap((dir) => readdirSync(dir)
    .filter((name) => name.endsWith('.json')).map((name) => `${dir}/${name}`));
  const ruby = /\{([^{}|"\n]+)\|([^{}|"\n]+)\}/g;
  const texts = files.map((file) => [file, readFileSync(file, 'utf8')]);
  const readings = new Map();
  for (const [, text] of texts) for (const [, base, reading] of text.matchAll(ruby)) readings.set(base, (readings.get(base) || new Set()).add(reading));
  // Too short to be right, and no rule can tell ({割|わ}り and {割|わり}引 are both right): the ones found in v111.
  const cutShort = new Set(['思|お', '犯|お', '教|お', '疲|つ', '信|し', '動|う', '使|つ', '大変|たいへ', '炒|い', '働|はた', '伴|とも', '歩|あ', '断|だ']);
  // Another reading of the same kanji, wrong in the words these files print: 今年 ことし, 景色 けしき, 学ぶ まなぶ.
  const misread = new Set(['今年|こんねん', '景色|けいしき', '学|なら']);
  const hiragana = /[\u3041-\u3096]/;
  const found = [];
  for (const [file, text] of texts) {
    for (const match of text.matchAll(ruby)) {
      const [group, base, reading] = match;
      const next = text[match.index + group.length] || '';
      const say = (fault) => found.push(`${file} ${group}${next} ${fault}`);
      let at = 0;
      const readsItsKana = [...base].every((ch) => !hiragana.test(ch) || (at = reading.indexOf(ch, at) + 1) > 0);
      if (!readsItsKana) say('leaves out a kana of its base');
      if (cutShort.has(`${base}|${reading}`)) say('is cut short');
      if (misread.has(`${base}|${reading}`)) say('is read another way here');
      if (hiragana.test(next) && reading.length > 1 && reading.endsWith(next) && readings.get(base).has(reading.slice(0, -1))) say('runs into the next kana');
    }
  }
  for (const [file, text] of texts) {
    for (const [wrong] of text.matchAll(/\{今日\|きょう\}\{中\|ちゅう\}|\{熱\|あつ\}し/g)) found.push(`${file} ${wrong}: 今日中 is きょうじゅう, 油を熱し is ねっし`);
  }
  assert.deepEqual([...new Set(found)], []);
});

test('v113: braces hold a word and its reading, or they are not there ({もてな}した showed its braces)', async () => {
  const { readFileSync, readdirSync } = await import('node:fs');
  const found = [];
  const walk = (value, at) => {
    if (typeof value === 'string') for (const [group] of value.matchAll(/\{[^{}|]*\}/g)) found.push(`${at} ${group}`);
    else if (value && typeof value === 'object') for (const [key, child] of Object.entries(value)) walk(child, `${at}.${key}`);
  };
  for (const dir of ['data/book', 'data/content']) {
    for (const name of readdirSync(dir).filter((file) => file.endsWith('.json'))) walk(JSON.parse(readFileSync(`${dir}/${name}`, 'utf8')), name);
  }
  assert.deepEqual(found, []);
});

const bookFile = (name) => JSON.parse(fs.readFileSync(path.join(root, `data/book/${name}.json`), 'utf8'));

test('v113: the day-7 grammar exercises read as printed, with four blanks and the ★ on the third (Bunpo pp.26-139)', () => {
  const day7 = Object.entries(bookFile('grammar')).filter(([id]) => id.endsWith('d7'))
    .flatMap(([id, lesson]) => lesson.practice.map((question, index) => ({ id: `${id}:q${index}`, ...question })));
  assert.equal(day7.length, 160);
  const byId = new Map(day7.map((question) => [question.id, question]));
  for (const { id, prompt, options } of day7) {
    assert.doesNotMatch(prompt, /^\s*(?:問題\s*\d|\d{1,2}\s)/, `${id}: the number in the box and the instruction are not part of the question`);
    assert.equal(options.length, 4, id);
    if (!prompt.includes('★')) continue;
    const blanks = prompt.match(/[＿_]*★[＿_]*|[＿_]{2,}/g);
    assert.equal(blanks.length, 4, `${id}: ${prompt}`);
    assert.ok(blanks[2].includes('★'), `${id}: ${prompt}`);
  }
  for (const [id, text] of [
    ['g1d7:q14', 'でも今日は、初めてなので難しい話は抜きにして'], ['g1d7:q14', 'やらずにはいられません'],
    ['g3d7:q14', 'どころではありません'], ['g4d7:q16', 'テニスがもうできなくなって'],
    ['g5d7:q2', 'お食事が楽しめます'], ['g5d7:q5', '確かにあきっぽい'], ['g5d7:q10', 'カーペットをしいた'], ['g5d7:q10', 'かのようだ'],
    ['g6d7:q4', 'をはじめに'], ['g7d7:q8', 'ことはない'], ['g7d7:q10', '動物から人間にうつる'], ['g7d7:q19', 'したが、失敗した'],
    ['g8d7:q5', '人気者のプロゴルファー'], ['g8d7:q11', 'ほんとうに疲れました'],
  ]) assert.ok([byId.get(id).prompt, ...byId.get(id).options].some((part) => part.includes(text)), `${id} prints ${text}`);
  // Nothing after the last blank in these two; the sentence ends inside an option.
  for (const id of ['g7d7:q18', 'g8d7:q18']) assert.match(byId.get(id).prompt, /[＿_]$/, id);
});

test('v113: the 29 day-7 answers that contradicted the grammar are right now, and still say the key was not seen', () => {
  const grammar = bookFile('grammar');
  // Solved twice without looking at the stored answer; both times the same 29. The option that fits (★ = third blank).
  const solved = {
    g3d7: { 13: 'いきません', 15: 'と', 16: 'になる', 18: '食事' },
    g4d7: { 2: '入り', 16: '何か', 17: 'おく', 18: 'する', 19: '40代、50代の' },
    g5d7: { 10: 'かのようだ', 15: '姿も', 16: 'いるだけの' },
    g6d7: { 2: 'からいえば', 13: 'とか', 15: 'ほか', 16: 'ない', 18: 'などと', 19: '以来' },
    g7d7: { 15: 'という', 16: 'する', 17: 'にかかわらず', 18: 'もう絶対に', 19: 'きっかけに' },
    g8d7: { 1: 'それで', 15: 'よれば', 16: '義務ではなく', 17: '学生が', 18: 'コンビニでの', 19: 'つまり' },
  };
  for (const [lessonId, answers] of Object.entries(solved)) {
    for (const [index, answer] of Object.entries(answers)) {
      const question = grammar[lessonId].practice[index];
      assert.equal(question.options[question.answerIndex], answer, `${lessonId}:q${index} ${question.prompt}`);
      assert.equal(question.answerSource, 'unverified', `${lessonId}:q${index}: the answer booklet is not in the scan`);
    }
  }
});

test('v113: kanji practice reads as printed (Kanji pp.54, 80, 84, 126)', () => {
  const kanji = bookFile('kanji');
  const plainText = (lessonId, index) => kanji[lessonId].practice[index].prompt.replace(/\{([^{}|]+)\|[^{}]*\}/g, '$1');
  assert.match(plainText('k3d6', 2), /を食べると体にいい/);
  assert.match(plainText('k5d3', 1), /柱にかけたり/);
  assert.match(plainText('k5d5', 0), /酒造というのは/);
  assert.match(plainText('k8d2', 3), /私のふるさとは /);
});

test('v113: 守らざるをえない is printed with its ら (Bunpo p.71, 練習I ①)', () => {
  const grammar = JSON.parse(fs.readFileSync(path.join(root, 'data/book/grammar.json'), 'utf8'));
  assert.ok(grammar.g4d5.practice[0].prompt.includes('{守|まも}らざるをえない'));
});
