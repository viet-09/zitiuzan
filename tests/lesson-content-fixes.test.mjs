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
